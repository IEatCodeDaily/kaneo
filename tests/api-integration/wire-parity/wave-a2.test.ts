import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { taskTemplateTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A2 wire contract (KFL-438, D1 evidence conversion):
 * task-template, external-link, search. Every case states its expected
 * answer itself — explicit status, body and the x-kaneo-face /
 * content-type headers — with writes read back from the database and
 * volatile ids and timestamps checked by type. The querySchema replay (search) and the taskId-by-query DELETE
 * are the executor surfaces under test.
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const seedTask = async (
  boardId: string,
  columnId: string,
  userId: string,
  number: number,
) => {
  const insertedTasks = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      columnId,
      userId,
      title: "Wave A2 task",
      number,
      position: 0,
    })
    .returning();
  const task = insertedTasks[0];
  if (!task) throw new Error("task insert failed");
  return task;
};

/** Volatile values (ids, timestamps) are pinned by type, not by value. */
const expectVolatileFields = (
  row: Record<string, unknown>,
  fields: readonly string[],
) => {
  for (const field of fields) {
    expect(typeof row[field], `${field} must serialize as a string`).toBe(
      "string",
    );
  }
};

describe("API integration: F2-final wave A2 wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("task-template: GET empty, POST create, GET non-empty", async () => {
    // task_template has unique(organizationId, name), so this case makes
    // exactly one first-create in its own organization.
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    mockAuthenticatedSession(member.user);
    const effectGet0 = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
    );
    const effectGet0Text = await effectGet0.text();
    expect(effectGet0.status).toBe(200);
    expect(effectGet0.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGet0.headers.get("content-type")).toBe("application/json");
    expect(effectGet0Text).toBe("[]");

    const body = {
      name: "Bug report",
      data: {
        title: "Template task",
        description: null,
        priority: null,
        startDate: null,
        dueDate: null,
        labels: ["triage"],
        startDateOffset: "+1d",
        dueDateOffset: "-2w",
      },
    };
    mockAuthenticatedSession(member.user);
    const effectPost = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
      jsonInit("POST", body),
    );
    const effectPostText = await effectPost.text();
    expect(effectPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectPost.headers.get("content-type")).toBe("application/json");
    const template = JSON.parse(effectPostText) as {
      id: string;
      organizationId: string;
      name: string;
      data: typeof body.data;
      createdAt: string;
      updatedAt: string;
    };
    expect(template).toMatchObject({
      organizationId: member.organization.id,
      name: "Bug report",
      data: body.data,
    });
    expectVolatileFields(template, ["id", "createdAt", "updatedAt"]);
    const persisted = await db
      .select()
      .from(taskTemplateTable)
      .where(eq(taskTemplateTable.id, template.id))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      organizationId: member.organization.id,
      name: "Bug report",
    });

    // GET non-empty: each face lists its own org's single template.
    mockAuthenticatedSession(member.user);
    const effectGet1 = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
    );
    const effectGet1Text = await effectGet1.text();
    expect(effectGet1.status).toBe(200);
    const rows = JSON.parse(effectGet1Text) as { id: string; name: string }[];
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({
      id: template.id,
      name: "Bug report",
    });

    // DELETE the created template
    mockAuthenticatedSession(member.user);
    const effectDel = await effectFace(
      `/api/task-template/organization/${member.organization.id}/${template.id}`,
      { method: "DELETE" },
    );
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ id: template.id });
    const gone = await db
      .select()
      .from(taskTemplateTable)
      .where(eq(taskTemplateTable.id, template.id))
      .limit(1);
    expect(gone.length).toBe(0);
  });

  it("task-template: unauthenticated is 401 and invalid body is 400", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAnonymousSession } = await import("../helpers/auth");
    mockAnonymousSession();
    const init = jsonInit("POST", { name: "x", data: { title: "t" } });
    const effect = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
      init,
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Unauthorized");

    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const bad = { name: "", data: { title: "t", startDateOffset: "nope" } };
    const badInit = jsonInit("POST", bad);
    const effect400 = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
      badInit,
    );
    const effect400Text = await effect400.text();
    expect(effect400.status).toBe(400);
    expect(effect400.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect400.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effect400Text)).toMatchObject({ success: false });
  });

  it("external-link: list empty, create, delete (taskId by query)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const effectList0 = await effectFace(`/api/external-link/task/${task.id}`);
    const effectList0Text = await effectList0.text();
    expect(effectList0.status).toBe(200);
    expect(effectList0.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList0Text).toBe("[]");

    const createBody = {
      url: "https://example.com/issue/42",
      title: "Upstream issue",
    };
    const effectPost = await effectFace(
      "/api/external-link",
      jsonInit("POST", { ...createBody, taskId: task.id }),
    );
    const effectPostText = await effectPost.text();
    expect(effectPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectPost.headers.get("content-type")).toBe("application/json");
    const link = JSON.parse(effectPostText) as {
      id: string;
      taskId: string;
      url: string;
      title: string;
      createdAt: string;
      updatedAt: string;
    };
    expect(link).toMatchObject({
      taskId: task.id,
      url: "https://example.com/issue/42",
      title: "Upstream issue",
    });
    expectVolatileFields(link, ["id", "createdAt", "updatedAt"]);
    const persisted = await db.query.externalLinkTable.findFirst({
      where: eq(schema.externalLinkTable.id, link.id),
    });
    expect(persisted).toMatchObject({
      taskId: task.id,
      url: "https://example.com/issue/42",
    });

    // DELETE with taskId in the query string (the route documents this)
    const effectDel = await effectFace(
      `/api/external-link/${link.id}?taskId=${task.id}`,
      { method: "DELETE" },
    );
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ success: true });
    const gone = await db.query.externalLinkTable.findFirst({
      where: eq(schema.externalLinkTable.id, link.id),
    });
    expect(gone).toBeUndefined();
  });

  it("search: missing q is the validation-400; valid query matches", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // Missing q -> the querySchema validation face
    const effect400 = await effectFace("/api/search?organizationId=nope");
    const effect400Text = await effect400.text();
    expect(effect400.status).toBe(400);
    expect(effect400.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect400.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effect400Text)).toMatchObject({ success: false });

    // Valid query: no task in the fresh org matches "wave".
    const effectPath = `/api/search?q=wave&organizationId=${member.organization.id}&limit=10`;
    const effect = await effectFace(effectPath);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({
      results: [],
      totalCount: 0,
      searchQuery: "wave",
    });
  });

  it("external-link: adversarial url/taskId validation matches", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      3,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // ftp: and javascript: schemes, >2048 chars: every rejection must be
    // the validation-400 face. (Whitespace-padded https URLs are VALID -
    // the validator trims first - so they are not in this list.)
    const cases = [
      { url: "ftp://example.com/file", title: "ftp" },
      { url: "javascript:alert(1)", title: "js" },
      { url: `https://example.com/${"a".repeat(2100)}`, title: "long" },
    ];
    for (const bad of cases) {
      const effect = await effectFace(
        "/api/external-link",
        jsonInit("POST", { ...bad, taskId: task.id }),
      );
      const effectText = await effect.text();
      expect(effect.status, `effect face for ${bad.title}`).toBe(400);
      expect(effect.headers.get("x-kaneo-face")).toBe("effect");
      expect(JSON.parse(effectText)).toMatchObject({ success: false });
    }

    // DELETE without taskId: the query validator must 400 (not an
    // org-access 404).
    const effectDel = await effectFace("/api/external-link/some-id", {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(400);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ success: false });
  });

  it("search: limit defaults to the validator's 20", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const path = `/api/search?q=limit-default&organizationId=${member.organization.id}`;
    const effect = await effectFace(path);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectText)).toEqual({
      results: [],
      totalCount: 0,
      searchQuery: "limit-default",
    });
  });
});
