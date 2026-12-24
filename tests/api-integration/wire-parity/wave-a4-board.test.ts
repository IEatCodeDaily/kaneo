import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { boardKeyAliasTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A4 wire contract (KFL-438, D1 evidence conversion): board
 * (8 routes). Every case states its expected answer itself — explicit
 * status, body and the x-kaneo-face / content-type headers — with writes
 * read back from the database and volatile ids and timestamps checked by
 * type. While Hono still exists, each case also proves the written values
 * are what the legacy Hono face answers (honoProof); that proof block goes
 * with Hono in D1's removal commit.
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const boardVolatile = [
  "id",
  "createdAt",
  "updatedAt",
  "organizationId",
  "archivedAt",
];

/**
 * D1 proof step (deleted with Hono): the legacy face must answer the same
 * status, headers and body (volatile values normalized away) as the
 * explicit expectations asserted on the Effect face. Returns the legacy
 * answer so a case can chain a follow-up proof call off it.
 */
async function honoProof(
  path: string,
  init: RequestInit | undefined,
  effect: Response,
  effectText: string,
  volatileFields: readonly string[] = boardVolatile,
): Promise<{ status: number; text: string }> {
  const hono = await honoFace(path, init);
  const honoText = await hono.text();
  expect(hono.status).toBe(effect.status);
  expect(sortedHeaders(hono)).toBe(sortedHeaders(effect));
  expect(normalizeBody(volatileFields)(honoText)).toBe(
    normalizeBody(volatileFields)(effectText),
  );
  return { status: hono.status, text: honoText };
}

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

describe("API integration: F2-final wave A4 wire parity (board)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lifecycle: list, create, get, key rename, update, archive, unarchive, delete - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // GET / (query org + the includeArchived true/false conversions +
    // teamId threading). The fresh org has no boards.
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace(
      `/api/board?organizationId=${member.organization.id}&includeArchived=true`,
    );
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList.headers.get("content-type")).toBe("application/json");
    expect(effectListText).toBe("[]");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board?organizationId=${proofMember.organization.id}&includeArchived=true`,
      undefined,
      effectList,
      effectListText,
    );

    // POST / (independent orgs per face)
    const createInit = (organizationId: string): RequestInit =>
      jsonInit("POST", {
        name: "A4 board",
        organizationId,
        icon: "📦",
        slug: "a4-board",
      });
    mockAuthenticatedSession(member.user);
    const effectCreate = await effectFace(
      "/api/board",
      createInit(member.organization.id),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    const board = JSON.parse(effectCreateText) as Record<string, unknown>;
    expect(board).toMatchObject({
      name: "A4 board",
      organizationId: member.organization.id,
      icon: "📦",
      slug: "a4-board",
    });
    expectVolatileFields(board, ["id", "createdAt"]);
    expect(board.archivedAt).toBeNull();
    const persisted = await db
      .select()
      .from(schema.boardTable)
      .where(eq(schema.boardTable.id, String(board.id)))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      name: "A4 board",
      organizationId: member.organization.id,
      slug: "a4-board",
    });
    mockAuthenticatedSession(proofMember.user);
    const proofCreate = await honoProof(
      "/api/board",
      createInit(proofMember.organization.id),
      effectCreate,
      effectCreateText,
    );
    const proofBoardId = (JSON.parse(proofCreate.text) as { id: string }).id;

    // GET /:id
    mockAuthenticatedSession(member.user);
    const effectGet = await effectFace(`/api/board/${board.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectGetText)).toMatchObject({
      id: board.id,
      name: "A4 board",
      slug: "a4-board",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board/${proofBoardId}`,
      undefined,
      effectGet,
      effectGetText,
    );

    // PUT /:id/key - the normalized (uppercased) key becomes the board's
    // slug; the OLD slug is preserved as a board-key alias.
    const keyInit = jsonInit("PUT", { key: "a4-board-renamed" });
    mockAuthenticatedSession(member.user);
    const effectKey = await effectFace(`/api/board/${board.id}/key`, keyInit);
    const effectKeyText = await effectKey.text();
    expect(effectKey.status).toBe(200);
    expect(effectKey.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectKeyText)).toMatchObject({
      id: board.id,
      key: "A4-BOARD-RENAMED",
    });
    const aliases = await db
      .select()
      .from(boardKeyAliasTable)
      .where(eq(boardKeyAliasTable.boardId, String(board.id)));
    expect(aliases.map((row: { key: string }) => row.key)).toEqual([
      "a4-board",
    ]);
    const boardAfterKey = await db
      .select()
      .from(schema.boardTable)
      .where(eq(schema.boardTable.id, String(board.id)))
      .limit(1);
    expect(boardAfterKey[0]?.slug).toBe("A4-BOARD-RENAMED");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board/${proofBoardId}/key`,
      keyInit,
      effectKey,
      effectKeyText,
      ["id", "boardId", ...boardVolatile],
    );

    // PUT /:id (the full board input)
    const updateInit = jsonInit("PUT", {
      name: "A4 board v2",
      icon: "🚀",
      slug: "a4-board-v2",
      description: "updated",
      isPublic: false,
      subtaskDepthLimit: 3,
      defaultAssigneeId: null,
      defaultAssigneeTeamId: null,
    });
    mockAuthenticatedSession(member.user);
    const effectUpdate = await effectFace(`/api/board/${board.id}`, updateInit);
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(200);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectUpdateText)).toMatchObject({
      id: board.id,
      name: "A4 board v2",
      icon: "🚀",
      slug: "a4-board-v2",
      description: "updated",
      isPublic: false,
      subtaskDepthLimit: 3,
    });
    const persistedUpdate = await db
      .select()
      .from(schema.boardTable)
      .where(eq(schema.boardTable.id, String(board.id)))
      .limit(1);
    expect(persistedUpdate[0]).toMatchObject({
      name: "A4 board v2",
      slug: "a4-board-v2",
      description: "updated",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board/${proofBoardId}`,
      updateInit,
      effectUpdate,
      effectUpdateText,
    );

    // The subtaskDepthLimit pipe (1..4, integer) rejects 0, 5, and 1.5.
    for (const bad of [0, 5, 1.5]) {
      const badInit = jsonInit("PUT", {
        name: "A4 board v2",
        icon: "🚀",
        slug: "a4-board-v2",
        description: "updated",
        isPublic: false,
        subtaskDepthLimit: bad,
        defaultAssigneeId: null,
        defaultAssigneeTeamId: null,
      });
      mockAuthenticatedSession(member.user);
      const effectBad = await effectFace(`/api/board/${board.id}`, badInit);
      const effectBadText = await effectBad.text();
      expect(effectBad.status, `subtaskDepthLimit ${bad}`).toBe(400);
      expect(effectBad.headers.get("x-kaneo-face")).toBe("effect");
      expect(JSON.parse(effectBadText)).toMatchObject({ success: false });
      mockAuthenticatedSession(proofMember.user);
      await honoProof(
        `/api/board/${proofBoardId}`,
        badInit,
        effectBad,
        effectBadText,
        [],
      );
    }

    // PUT /:id/archive then /:id/unarchive
    mockAuthenticatedSession(member.user);
    const effectArchive = await effectFace(`/api/board/${board.id}/archive`, {
      method: "PUT",
    });
    const effectArchiveText = await effectArchive.text();
    expect(effectArchive.status).toBe(200);
    expect(effectArchive.headers.get("x-kaneo-face")).toBe("effect");
    // The archive wiring: archivedAt must be SET after archiving.
    expect(JSON.parse(effectArchiveText).archivedAt).toBeTruthy();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board/${proofBoardId}/archive`,
      { method: "PUT" },
      effectArchive,
      effectArchiveText,
    );

    mockAuthenticatedSession(member.user);
    const effectUnarchive = await effectFace(
      `/api/board/${board.id}/unarchive`,
      { method: "PUT" },
    );
    const effectUnarchiveText = await effectUnarchive.text();
    expect(effectUnarchive.status).toBe(200);
    expect(effectUnarchive.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectUnarchiveText).archivedAt).toBeNull();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board/${proofBoardId}/unarchive`,
      { method: "PUT" },
      effectUnarchive,
      effectUnarchiveText,
    );

    // DELETE /:id
    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(`/api/board/${board.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDeleteText)).toMatchObject({ id: board.id });
    const gone = await db
      .select()
      .from(schema.boardTable)
      .where(eq(schema.boardTable.id, String(board.id)))
      .limit(1);
    expect(gone.length).toBe(0);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/board/${proofBoardId}`,
      { method: "DELETE" },
      effectDelete,
      effectDeleteText,
    );
  });

  it("error faces: missing query org 400, missing json org 400, foreign-board GET is the guarded face - both", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const foreign = await createOrganizationMember({ role: "admin" });
    const { createBoardFixture } = await import("../helpers/fixtures");
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // GET / without organizationId: the query validation 400.
    mockAuthenticatedSession(member.user);
    const effectNoOrg = await effectFace("/api/board");
    const effectNoOrgText = await effectNoOrg.text();
    expect(effectNoOrg.status).toBe(400);
    expect(effectNoOrg.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectNoOrg.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectNoOrgText)).toMatchObject({ success: false });
    await honoProof("/api/board", undefined, effectNoOrg, effectNoOrgText, []);

    // POST / without organizationId in the body: the validation 400.
    const noBodyInit = jsonInit("POST", { name: "x", icon: "x", slug: "x" });
    const effectNoBody = await effectFace("/api/board", noBodyInit);
    const effectNoBodyText = await effectNoBody.text();
    expect(effectNoBody.status).toBe(400);
    expect(effectNoBody.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectNoBodyText)).toMatchObject({ success: false });
    await honoProof(
      "/api/board",
      noBodyInit,
      effectNoBody,
      effectNoBodyText,
      [],
    );

    // GET a foreign board: the org-access guard rejects the non-member
    // before any board data is served.
    mockAuthenticatedSession(foreign.user);
    const effectForeign = await effectFace(`/api/board/${fixture.board.id}`);
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );
    await honoProof(
      `/api/board/${fixture.board.id}`,
      undefined,
      effectForeign,
      effectForeignText,
      [],
    );
  });
});
