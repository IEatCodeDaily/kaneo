import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";

describe("routes match literally", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let app: ReturnType<typeof createApp>["app"];
  let orgId: string;

  const answer = async (method: string, path: string) => {
    const response = await app.request(path, { method });
    return { status: response.status, body: await response.text() };
  };

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    orgId = owner.organization.id;
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: true })
      .where(eq(schema.organizationTable.id, orgId));
    mockAuthenticatedSession(owner.user);
    app = createApp().app;
  });

  it("DELETE /api/notification/CLEAR-ALL deletes nothing", async () => {
    await db.insert(schema.notificationTable).values([
      { userId: owner.user.id, title: "one", type: "info" },
      { userId: owner.user.id, title: "two", type: "info" },
    ]);
    await answer("DELETE", "/api/notification/CLEAR-ALL");
    expect(await db.select().from(schema.notificationTable)).toHaveLength(2);

    await answer("DELETE", "/api/notification/clear-all");
    expect(await db.select().from(schema.notificationTable)).toHaveLength(0);
  });

  it("an uppercase static segment is an unknown id, not the static route", async () => {
    const query = `?organizationId=${orgId}`;
    const table = `/api/data-table/organization/${orgId}`;
    const pairs = [
      ["/api/project/SIDEBAR", "/api/project/unknown", query],
      ["/api/project/RESOLVE", "/api/project/unknown", `${query}&slug=x`],
      ["/api/initiative/DIGEST", "/api/initiative/unknown", query],
      [
        "/api/initiative/RESOLVE/eligible-projects",
        "/api/initiative/unknown/eligible-projects",
        query,
      ],
      ["/api/invitation/PENDING", "/api/invitation/unknown", ""],
      [`${table}/ROWS-FOR-TICKET`, `${table}/unknown`, "?taskId=x"],
    ] as const;
    for (const [upper, unknownId, search] of pairs) {
      expect(await answer("GET", upper + search), upper).toEqual(
        await answer("GET", unknownId + search),
      );
    }
  });

  // Difference 3 (C1b): `;` and overlong ids are routing misses now, not the
  // organization guard's 400: 401 anonymous, 404 `404 Not Found` signed in.
  it("a label or column id is never cut at `;`, and an overlong one is refused", async () => {
    const refused = { status: 404, body: "404 Not Found" };
    const [label] = await db
      .insert(schema.labelTable)
      .values({ name: "L", color: "#000000", organizationId: orgId })
      .returning();
    const { board, columns } = await createBoardFixture({
      organizationId: orgId,
    });
    const long = "a".repeat(101);
    const calls = [
      ["GET", `/api/label/${label.id};junk`],
      ["DELETE", `/api/label/${label.id};junk`],
      ["DELETE", `/api/label/${long}`],
      ["GET", `/api/column/${board.id};junk`],
      ["DELETE", `/api/column/${columns.todo.id};junk`],
      ["DELETE", `/api/column/${long}`],
    ] as const;
    for (const [method, path] of calls) {
      expect
        .soft(await answer(method, path), `${method} ${path}`)
        .toEqual(refused);
    }
    mockAnonymousSession();
    for (const [method, path] of calls) {
      expect
        .soft(await answer(method, path), `anonymous ${method} ${path}`)
        .toEqual({ status: 401, body: "Unauthorized" });
    }
    mockAuthenticatedSession(owner.user);
    expect(await db.select().from(schema.labelTable)).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.columnTable)
        .where(eq(schema.columnTable.id, columns.todo.id)),
    ).toHaveLength(1);

    // The plain ids answer, so the refusals above come from the suffix.
    expect((await answer("GET", `/api/column/${board.id}`)).status).toBe(200);
    expect((await answer("GET", `/api/label/${label.id}`)).status).toBe(200);
  });
});
