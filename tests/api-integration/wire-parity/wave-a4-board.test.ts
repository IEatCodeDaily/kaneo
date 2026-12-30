import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { boardKeyAliasTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

function missingOrg(data: object) {
  return {
    data,
    error: [
      {
        kind: "schema",
        type: "object",
        expected: '"organizationId"',
        received: "undefined",
        message:
          'Invalid key: Expected "organizationId" but received undefined',
        path: [
          { type: "object", origin: "key", input: data, key: "organizationId" },
        ],
      },
    ],
    success: false,
  };
}

describe("API integration: F2-final wave A4 wire parity (board)", () => {
  beforeEach(resetTestDatabase);

  it("lifecycle: list, create, get, key rename, update, archive, unarchive, delete", async () => {
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const { user, organization } = await createOrganizationMember({
      role: "admin",
    });
    mockAuthenticatedSession(user);
    const send = async (path: string, init?: RequestInit, status = 200) => {
      const response = await effectFace(`/api/board${path}`, init);
      expect(response.status, path).toBe(status);
      expect(response.headers.get("x-kaneo-face")).toBe("effect");
      expect(response.headers.get("content-type")).toBe("application/json");
      return response.json();
    };
    const input = {
      name: "A4 board",
      organizationId: organization.id,
      icon: "📦",
      slug: "a4-board",
    };
    expect(
      await send(`?organizationId=${organization.id}&includeArchived=true`),
    ).toEqual([]);
    const created = await send("", jsonInit("POST", input));
    const board = {
      ...input,
      id: expect.any(String),
      description: null,
      createdAt: expect.any(String),
      isPublic: false,
      archivedAt: null,
      lastTaskNumber: 0,
      orgPrivilege: null,
      subtaskDepthLimit: 4,
      defaultAssigneeId: user.id,
      defaultAssigneeTeamId: null,
      ownerId: null,
      ownerTeamId: null,
    };
    expect(created).toEqual(board);
    const { id, createdAt } = created;
    const path = `/${id}`;
    const stored = () =>
      db.query.boardTable.findFirst({ where: eq(schema.boardTable.id, id) });
    expect(await stored()).toMatchObject({
      ...input,
      defaultAssigneeId: user.id,
    });
    expect(await send(path)).toEqual({ ...board, id, createdAt, tasks: [] });

    const key = "A4-BOARD-RENAMED";
    expect(
      await send(`${path}/key`, jsonInit("PUT", { key: key.toLowerCase() })),
    ).toEqual({ id, key });
    expect((await stored())?.slug).toBe(key);
    expect(
      await db
        .select({ key: boardKeyAliasTable.key })
        .from(boardKeyAliasTable)
        .where(eq(boardKeyAliasTable.boardId, id)),
    ).toEqual([{ key: input.slug }]);

    const changes = {
      name: "A4 board v2",
      icon: "🚀",
      slug: "a4-board-v2",
      description: "updated",
      isPublic: false,
      subtaskDepthLimit: 3,
    };
    const updated = { ...board, id, createdAt, ...changes };
    expect(await send(path, jsonInit("PUT", changes))).toEqual(updated);
    expect(await stored()).toMatchObject({
      ...changes,
      defaultAssigneeId: user.id,
    });
    for (const [value, rule] of [
      [0, { type: "min_value", expected: ">=1", requirement: 1 }],
      [5, { type: "max_value", expected: "<=4", requirement: 4 }],
      [1.5, { type: "integer", expected: null }],
    ] as const) {
      const data = { ...changes, subtaskDepthLimit: value };
      expect(await send(path, jsonInit("PUT", data), 400)).toEqual({
        data,
        error: [
          {
            ...rule,
            kind: "validation",
            input: value,
            received: String(value),
            message:
              rule.type === "integer"
                ? "Invalid integer: Received 1.5"
                : "subtaskDepthLimit must be between 1 and 4",
            path: [
              {
                type: "object",
                origin: "value",
                input: data,
                key: "subtaskDepthLimit",
                value,
              },
            ],
          },
        ],
        success: false,
      });
    }
    const archived = await send(`${path}/archive`, { method: "PUT" });
    expect(archived).toEqual({ ...updated, archivedAt: expect.any(String) });
    expect((await stored())?.archivedAt?.toISOString()).toBe(
      archived.archivedAt,
    );
    expect(await send(`${path}/unarchive`, { method: "PUT" })).toEqual(updated);
    expect((await stored())?.archivedAt).toBeNull();
    expect(await send(path, { method: "DELETE" })).toEqual({
      ...updated,
      tasks: [],
    });
    expect(await stored()).toBeUndefined();
  });

  it("error faces: missing query org 400, missing json org 400, foreign-board GET is the guarded face", async () => {
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const member = await createOrganizationMember({ role: "admin" });
    const foreign = await createOrganizationMember({ role: "admin" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const input = { name: "x", icon: "x", slug: "x" };
    mockAuthenticatedSession(member.user);
    const query = await effectFace("/api/board");
    const body = await effectFace("/api/board", jsonInit("POST", input));
    mockAuthenticatedSession(foreign.user);
    const denied = await effectFace(`/api/board/${board.id}`);
    for (const response of [query, body, denied]) {
      expect(response.headers.get("x-kaneo-face")).toBe("effect");
    }
    expect(query.status).toBe(400);
    expect(await query.json()).toEqual(missingOrg({}));
    expect(body.status).toBe(400);
    expect(await body.json()).toEqual(missingOrg(input));
    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe(
      "You don't have access to this organization",
    );
  });
});
