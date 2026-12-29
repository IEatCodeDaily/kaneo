import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import globalSearch from "../../apps/api/src/search/controllers/global-search";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

async function fixture() {
  const member = await createOrganizationMember({ userName: "Ayu Saraswati" });
  const { board } = await createBoardFixture({
    organizationId: member.organization.id,
    slug: "KFL",
  });
  const tasks = await db
    .insert(schema.taskTable)
    .values([
      {
        createdAt: new Date("2026-01-01"),
        boardId: board.id,
        number: 123,
        title: "Replace gasket",
        description: "pressure control",
        status: "to-do",
        priority: "high",
        userId: member.user.id,
      },
      {
        boardId: board.id,
        number: 124,
        title: "Pressure control",
        status: "done",
        priority: "low",
      },
      {
        createdAt: new Date("2026-01-03"),
        boardId: board.id,
        number: 125,
        title: "Investigate",
        description: "control pressure",
        status: "canceled",
      },
      {
        boardId: board.id,
        number: 126,
        title: "Pressure sensor",
        description: "calibration",
        status: "in-progress",
      },
    ])
    .returning();
  await db.insert(schema.activityTable).values({
    taskId: tasks[3].id,
    type: "comment",
    content: "control pressure measured",
    userId: member.user.id,
  });
  await db.insert(schema.labelTable).values({
    taskId: tasks[0].id,
    name: "bug",
    color: "red",
    organizationId: member.organization.id,
  });
  const search = (query: string) =>
    globalSearch({
      query,
      userId: member.user.id,
      organizationId: member.organization.id,
    });
  return { ...member, board, tasks, search };
}

describe("ranked global search on Postgres", () => {
  beforeEach(resetTestDatabase);
  it("ranks exact keys first and title before description before comments", async () => {
    const { search, tasks } = await fixture();
    for (const key of ["KFL-123", "123", "#123"]) {
      expect((await search(key)).results[0].id).toBe(tasks[0].id);
    }
    const hits = (await search("pressure control type:ticket")).results;
    expect(hits.map((hit) => hit.id)).toEqual([
      tasks[1].id,
      tasks[0].id,
      tasks[2].id,
      tasks[3].id,
    ]);
    expect(hits[3].content).toContain("measured");
  });
  it("matches words in either order across title, description and comments", async () => {
    const { search, tasks } = await fixture();
    for (const query of ["sensor control", "control sensor"]) {
      expect(
        (await search(`${query} type:ticket`)).results.map((hit) => hit.id),
      ).toEqual([tasks[3].id]);
    }
    expect(
      (await search("calibration pressure type:ticket")).results[0].id,
    ).toBe(tasks[3].id);
  });
  it("snippets only come from comments on the matched task", async () => {
    const { search, tasks, user } = await fixture();
    await db.insert(schema.activityTable).values({
      taskId: tasks[0].id,
      type: "comment",
      content: "measured decoy",
      createdAt: new Date("2027-01-01T00:00:00.000Z"),
      userId: user.id,
    });

    const hit = (await search("sensor measured type:ticket")).results.find(
      (result) => result.id === tasks[3].id,
    );

    expect(hit?.content).toBe("control pressure measured");
  });
  it("uses trigram typo matching when installed, otherwise the substring-only predicate is safe", async () => {
    const { search, tasks } = await fixture();
    const extension = await db.execute(
      sql`select 1 from pg_extension where extname = 'pg_trgm'`,
    );
    const results = (await search("presure type:ticket")).results;
    if (extension.rows.length)
      expect(results.map((hit) => hit.id)).toContain(tasks[1].id);
    else expect(results).toEqual([]);
  });
  it("applies every task filter including custom column names and filters without text", async () => {
    const { search, tasks } = await fixture();
    for (const query of [
      "is:open priority:high",
      "status:to-do",
      'status:"To do"',
      "assignee:me",
      'assignee:"Ayu Saraswati"',
      "board:KFL label:bug",
      "priority:high",
    ]) {
      expect(
        (await search(`${query} type:ticket`)).results.map((hit) => hit.id),
        query,
      ).toEqual([tasks[0].id]);
    }
    expect(
      (await search("is:done type:ticket")).results.map((hit) => hit.id),
    ).toEqual([tasks[1].id]);
    expect(
      new Set(
        (await search("is:closed type:ticket")).results.map((hit) => hit.id),
      ),
    ).toEqual(new Set([tasks[1].id, tasks[2].id]));
    expect((await search("board:no-such-board type:ticket")).results).toEqual(
      [],
    );
  });
  it("scopes entity types and repository states", async () => {
    const { search, organization, tasks, user } = await fixture();
    const [repo] = await db
      .insert(schema.repoTable)
      .values({
        organizationId: organization.id,
        provider: "github",
        owner: "acme",
        name: "pressure",
        slug: "pressure",
        url: "https://github.com/acme/pressure",
      })
      .returning();
    await db.insert(schema.repoIssueTable).values({
      repoId: repo.id,
      number: 1,
      title: "Pressure problem",
      state: "open",
      url: "https://github.com/acme/pressure/issues/1",
    });
    await db.insert(schema.repoPullRequestTable).values({
      repoId: repo.id,
      number: 2,
      title: "Pressure fix",
      state: "closed",
      url: "https://github.com/acme/pressure/pull/2",
    });
    await db.insert(schema.activityTable).values({
      taskId: tasks[0].id,
      type: "status_changed",
      eventData: { oldStatus: "to-do", newStatus: "done" },
      userId: user.id,
    });
    for (const [kind, resultType] of [
      ["ticket", "task"],
      ["board", "board"],
      ["repo", "repository"],
      ["issue", "issue"],
      ["pr", "pull_request"],
      ["comment", "comment"],
      ["activity", "activity"],
    ]) {
      const results = (await search(`type:${kind}`)).results;
      expect(results.length).toBeGreaterThan(0);
      expect(results.every((hit) => hit.type === resultType)).toBe(true);
    }
    expect((await search("is:open type:issue")).results).toHaveLength(1);
    expect((await search("is:closed type:pr")).results).toHaveLength(1);
    expect((await search("is:closed type:issue")).results).toHaveLength(0);
  });
  it("finds boards and repositories by stable identifiers, not only prose", async () => {
    const { search, board, organization } = await fixture();
    const [repo] = await db
      .insert(schema.repoTable)
      .values({
        organizationId: organization.id,
        provider: "github",
        owner: "acme",
        name: "delivery",
        slug: "core",
        url: "https://github.com/acme/delivery",
      })
      .returning();

    const boardHits = (await search("KFL type:board")).results;
    expect(
      boardHits.some((hit) => hit.type === "board" && hit.id === board.id),
    ).toBe(true);
    expect(boardHits.find((hit) => hit.id === board.id)?.reference).toBe("KFL");

    const repoHits = (await search("core type:repo")).results;
    expect(
      repoHits.some((hit) => hit.type === "repository" && hit.id === repo.id),
    ).toBe(true);
    expect(repoHits.find((hit) => hit.id === repo.id)?.reference).toBe(
      "acme/delivery",
    );

    const ownerNameHits = (await search("acme/delivery type:repo")).results;
    expect(ownerNameHits[0]?.id).toBe(repo.id);
  });

  it("returns stable display references for ticket keys", async () => {
    const { search, tasks } = await fixture();
    const hit = (await search("KFL-123 type:ticket")).results.find(
      (result) => result.id === tasks[0].id,
    );
    expect(hit?.reference).toBe("KFL-123");
    expect(hit?.context).toContain("Integration Board");
  });

  it("reranks exact titles ahead of newer longer matches", async () => {
    const { search, board } = await fixture();
    const fillers = Array.from({ length: 24 }, (_, index) => ({
      boardId: board.id,
      number: 320 + index,
      title: `Hydraulic pressure control variant ${index + 1}`,
      status: "to-do",
      createdAt: new Date(
        `2026-02-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      ),
    }));
    const [exact] = await db
      .insert(schema.taskTable)
      .values([
        {
          boardId: board.id,
          number: 301,
          title: "Hydraulic pressure control",
          status: "to-do",
          createdAt: new Date("2025-01-01T00:00:00.000Z"),
        },
        ...fillers,
      ])
      .returning();

    const hits = (await search("hydraulic pressure control type:ticket"))
      .results;
    expect(hits[0]?.id).toBe(exact.id);
  });

  it("never returns hidden-board tickets/comments, foreign organizations or deleted tickets", async () => {
    const { search, organization, user, tasks } = await fixture();
    const { board: hidden } = await createBoardFixture({
      organizationId: organization.id,
      slug: "SECRET",
    });
    await db
      .update(schema.boardTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.boardTable.id, hidden.id));
    const [secret] = await db
      .insert(schema.taskTable)
      .values({ boardId: hidden.id, title: "Pressure secret", number: 999 })
      .returning();
    await db.insert(schema.activityTable).values({
      taskId: secret.id,
      type: "comment",
      content: "pressure secret",
      userId: user.id,
    });
    await db
      .update(schema.taskTable)
      .set({ deletedAt: new Date() })
      .where(eq(schema.taskTable.id, tasks[0].id));
    await db.insert(schema.activityTable).values({
      taskId: tasks[0].id,
      type: "comment",
      content: "pressure deleted",
      userId: user.id,
    });
    for (const query of [
      "pressure",
      "SECRET-999",
      "#999",
      "board:SECRET",
      "type:comment pressure",
    ]) {
      const hits = (await search(query)).results;
      expect(
        hits.some(
          (hit) =>
            hit.boardId === hidden.id ||
            hit.id === tasks[0].id ||
            hit.content?.includes("deleted"),
        ),
      ).toBe(false);
    }
    const other = await createOrganizationMember();
    expect(
      (
        await globalSearch({
          query: "type:ticket",
          userId: user.id,
          organizationId: other.organization.id,
        })
      ).results,
    ).toEqual([]);
  });

  it("reads comma lists as any-of and keeps two uses of label as both", async () => {
    const { search, tasks, organization } = await fixture();
    await db.insert(schema.labelTable).values({
      taskId: tasks[0].id,
      name: "site",
      color: "blue",
      organizationId: organization.id,
    });
    // A scalar field is single-valued: two spellings of the filter ask for
    // any of the values (AND would match nothing at all).
    expect(
      (await search("priority:urgent,high type:ticket")).results.map(
        (hit) => hit.id,
      ),
    ).toEqual([tasks[0].id]);
    // Labels are multi-valued: label:a,b and label:a label:b both mean a
    // ticket carrying every one of them, as two uses always have.
    for (const query of ["label:bug,site", "label:bug label:site"]) {
      expect(
        (await search(`${query} type:ticket`)).results.map((hit) => hit.id),
        query,
      ).toEqual([tasks[0].id]);
    }
    expect(
      (await search("label:bug type:ticket")).results.map((hit) => hit.id),
    ).toEqual([tasks[0].id]);
  });

  it("excludes with a leading minus, several values meaning none of these", async () => {
    const { search, tasks, user, organization } = await fixture();
    const [extra] = await db
      .insert(schema.taskTable)
      .values({
        boardId: tasks[1].boardId,
        number: 130,
        title: "Triage queue",
        status: "to-do",
        priority: "medium",
        userId: user.id,
      })
      .returning();
    await db.insert(schema.labelTable).values({
      taskId: extra.id,
      name: "site",
      color: "blue",
      organizationId: organization.id,
    });
    expect(
      (await search("-label:bug type:ticket")).results.map((hit) => hit.id),
    ).toEqual(expect.arrayContaining([tasks[1].id, tasks[2].id, tasks[3].id]));
    expect(
      (await search("-label:bug type:ticket")).results.map((hit) => hit.id),
    ).not.toContain(tasks[0].id);
    // None of these: excludes the high AND the medium priority tickets.
    expect(
      new Set(
        (await search("-priority:high,medium type:ticket")).results.map(
          (hit) => hit.id,
        ),
      ),
    ).toEqual(new Set([tasks[1].id, tasks[2].id, tasks[3].id]));
    // -assignee:me keeps unassigned tickets; -assignee:none keeps assigned.
    const notMe = (await search("-assignee:me type:ticket")).results.map(
      (hit) => hit.id,
    );
    expect(notMe).not.toContain(tasks[0].id);
    expect(notMe).toEqual(expect.arrayContaining([tasks[1].id, tasks[2].id]));
    expect(
      (await search("-assignee:none type:ticket")).results.map((hit) => hit.id),
    ).toEqual(expect.arrayContaining([tasks[0].id, extra.id]));
  });

  it("does not call a ticket assigned to a team unassigned", async () => {
    const { search, tasks, organization } = await fixture();
    const [team] = await db
      .insert(schema.teamTable)
      .values({
        id: "search-team",
        name: "Platform",
        organizationId: organization.id,
        createdAt: new Date(),
      })
      .returning();
    await db
      .update(schema.taskTable)
      .set({ teamId: team.id })
      .where(eq(schema.taskTable.id, tasks[1].id));
    const ids = async (query: string) =>
      (await search(`${query} type:ticket`)).results.map((hit) => hit.id);
    const none = await ids("assignee:none");
    expect(none).toContain(tasks[2].id);
    expect(none).not.toContain(tasks[1].id);
    const assigned = await ids("-assignee:none");
    expect(assigned).toContain(tasks[1].id);
    expect(assigned).not.toContain(tasks[2].id);
  });

  it("filters by relative updated/created dates", async () => {
    const { search, tasks } = await fixture();
    const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000);
    await db.execute(
      sql`update "task" set "updated_at" = ${fortyDaysAgo} where "id" = ${tasks[0].id}`,
    );
    // tasks[0] (2026-01-01) and tasks[2] (2026-01-03) are old; the rest is now.
    expect(
      (await search("created:<30d type:ticket")).results.map((hit) => hit.id),
    ).toEqual(expect.arrayContaining([tasks[1].id, tasks[3].id]));
    expect(
      (await search("updated:<7d type:ticket")).results.map((hit) => hit.id),
    ).toEqual(expect.arrayContaining([tasks[1].id, tasks[2].id, tasks[3].id]));
    expect(
      (await search("updated:>30d type:ticket")).results.map((hit) => hit.id),
    ).toEqual([tasks[0].id]);
  });

  it("returns labels and the assignee on ticket results", async () => {
    const { search, tasks, user } = await fixture();
    const hits = (await search("type:ticket")).results;
    const first = hits.find((hit) => hit.id === tasks[0].id);
    expect(first?.labels).toEqual([{ name: "bug", color: "red" }]);
    expect(first?.assignee).toEqual({
      id: user.id,
      name: "Ayu Saraswati",
      image: null,
    });
    const unassigned = hits.find((hit) => hit.id === tasks[1].id);
    expect(unassigned?.labels).toEqual([]);
    expect(unassigned?.assignee).toBeNull();
    // Non-ticket results carry neither field.
    const boards = (await search("type:board")).results;
    expect(boards[0]?.labels).toBeUndefined();
    expect(boards[0]?.assignee).toBeUndefined();
  });

  it("leaks nothing about an inaccessible board through the new filters or totalCount", async () => {
    const { search, organization, user } = await fixture();
    const { board: hidden } = await createBoardFixture({
      organizationId: organization.id,
      slug: "SECRET",
    });
    await db
      .update(schema.boardTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.boardTable.id, hidden.id));
    const [secret] = await db
      .insert(schema.taskTable)
      .values({
        boardId: hidden.id,
        number: 999,
        title: "Hidden urgent",
        status: "to-do",
        priority: "high",
        userId: user.id,
      })
      .returning();
    await db.insert(schema.labelTable).values({
      taskId: secret.id,
      name: "secretlabel",
      color: "red",
      organizationId: organization.id,
    });
    for (const query of [
      // every new filter shape against the hidden ticket's own attributes
      "priority:urgent,high type:ticket",
      "-label:bug type:ticket",
      "label:secretlabel type:ticket",
      "-label:secretlabel type:ticket",
      "updated:<7d type:ticket",
      "created:<30d type:ticket",
      "assignee:me type:ticket",
      "-assignee:none type:ticket",
    ]) {
      const { results, totalCount } = await search(query);
      expect(
        results.some((hit) => hit.id === secret.id),
        query,
      ).toBe(false);
      expect(totalCount, query).toBe(results.length);
    }
  });
});
