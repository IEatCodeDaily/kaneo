import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A4 wire parity (KFL-438): board (8 routes).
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

describe("API integration: F2-final wave A4 wire parity (board)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lifecycle: list, create, get, key rename, update, archive, unarchive, delete - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // GET / (query org + the includeArchived true/false conversions +
    // teamId threading).
    mockAuthenticatedSession(memberA.user);
    const honoList = await honoFace(
      `/api/board?organizationId=${memberA.organization.id}&includeArchived=true`,
    );
    const honoListText = await honoList.text();
    mockAuthenticatedSession(memberB.user);
    const effectList = await effectFace(
      `/api/board?organizationId=${memberB.organization.id}&includeArchived=true`,
    );
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(honoList.status);
    expect(honoList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectListText)).toBe(
      normalizeBody(boardVolatile)(honoListText),
    );
    expect(sortedHeaders(effectList)).toBe(sortedHeaders(honoList));

    // POST /
    mockAuthenticatedSession(memberA.user);
    const honoCreate = await honoFace(
      "/api/board",
      jsonInit("POST", {
        name: "A4 board",
        organizationId: memberA.organization.id,
        icon: "📦",
        slug: "a4-board",
      }),
    );
    const honoCreateText = await honoCreate.text();
    mockAuthenticatedSession(memberB.user);
    const effectCreate = await effectFace(
      "/api/board",
      jsonInit("POST", {
        name: "A4 board",
        organizationId: memberB.organization.id,
        icon: "📦",
        slug: "a4-board",
      }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(honoCreate.status);
    expect(honoCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectCreateText)).toBe(
      normalizeBody(boardVolatile)(honoCreateText),
    );
    expect(sortedHeaders(effectCreate)).toBe(sortedHeaders(honoCreate));
    const honoBoard = JSON.parse(honoCreateText) as { id: string };
    const effectBoard = JSON.parse(effectCreateText) as { id: string };

    // GET /:id
    mockAuthenticatedSession(memberA.user);
    const honoGet = await honoFace(`/api/board/${honoBoard.id}`);
    const honoGetText = await honoGet.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet = await effectFace(`/api/board/${effectBoard.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectGetText)).toBe(
      normalizeBody(boardVolatile)(honoGetText),
    );
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    // PUT /:id/key
    mockAuthenticatedSession(memberA.user);
    const honoKey = await honoFace(
      `/api/board/${honoBoard.id}/key`,
      jsonInit("PUT", { key: "a4-board-renamed" }),
    );
    const honoKeyText = await honoKey.text();
    mockAuthenticatedSession(memberB.user);
    const effectKey = await effectFace(
      `/api/board/${effectBoard.id}/key`,
      jsonInit("PUT", { key: "a4-board-renamed" }),
    );
    const effectKeyText = await effectKey.text();
    expect(effectKey.status).toBe(honoKey.status);
    expect(honoKey.status).toBe(200);
    expect(effectKey.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectKeyText)).toBe(
      normalizeBody(boardVolatile)(honoKeyText),
    );
    expect(sortedHeaders(effectKey)).toBe(sortedHeaders(honoKey));

    // PUT /:id (the full board input)
    mockAuthenticatedSession(memberA.user);
    const honoUpdate = await honoFace(`/api/board/${honoBoard.id}`, {
      ...jsonInit("PUT", {
        name: "A4 board v2",
        icon: "🚀",
        slug: "a4-board-v2",
        description: "updated",
        isPublic: false,
        subtaskDepthLimit: 3,
        defaultAssigneeId: null,
        defaultAssigneeTeamId: null,
      }),
    });
    const honoUpdateText = await honoUpdate.text();
    mockAuthenticatedSession(memberB.user);
    const effectUpdate = await effectFace(`/api/board/${effectBoard.id}`, {
      ...jsonInit("PUT", {
        name: "A4 board v2",
        icon: "🚀",
        slug: "a4-board-v2",
        description: "updated",
        isPublic: false,
        subtaskDepthLimit: 3,
        defaultAssigneeId: null,
        defaultAssigneeTeamId: null,
      }),
    });
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(honoUpdate.status);
    expect(honoUpdate.status).toBe(200);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectUpdateText)).toBe(
      normalizeBody(boardVolatile)(honoUpdateText),
    );
    expect(sortedHeaders(effectUpdate)).toBe(sortedHeaders(honoUpdate));

    // The subtaskDepthLimit pipe (1..4, integer) - the same exact labels on
    // both faces for 0, 5, and 1.5.
    for (const bad of [0, 5, 1.5]) {
      mockAuthenticatedSession(memberA.user);
      const h = await honoFace(`/api/board/${honoBoard.id}`, {
        ...jsonInit("PUT", {
          name: "A4 board v2",
          icon: "🚀",
          slug: "a4-board-v2",
          description: "updated",
          isPublic: false,
          subtaskDepthLimit: bad,
          defaultAssigneeId: null,
          defaultAssigneeTeamId: null,
        }),
      });
      const hText = await h.text();
      mockAuthenticatedSession(memberB.user);
      const e = await effectFace(`/api/board/${effectBoard.id}`, {
        ...jsonInit("PUT", {
          name: "A4 board v2",
          icon: "🚀",
          slug: "a4-board-v2",
          description: "updated",
          isPublic: false,
          subtaskDepthLimit: bad,
          defaultAssigneeId: null,
          defaultAssigneeTeamId: null,
        }),
      });
      const eText = await e.text();
      expect(e.status).toBe(h.status);
      expect(h.status).toBe(400);
      expect(eText).toBe(hText);
    }

    // PUT /:id/archive then /:id/unarchive
    mockAuthenticatedSession(memberA.user);
    const honoArchive = await honoFace(`/api/board/${honoBoard.id}/archive`, {
      method: "PUT",
    });
    const honoArchiveText = await honoArchive.text();
    mockAuthenticatedSession(memberB.user);
    const effectArchive = await effectFace(
      `/api/board/${effectBoard.id}/archive`,
      {
        method: "PUT",
      },
    );
    const effectArchiveText = await effectArchive.text();
    expect(effectArchive.status).toBe(honoArchive.status);
    expect(honoArchive.status).toBe(200);
    expect(effectArchive.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectArchiveText)).toBe(
      normalizeBody(boardVolatile)(honoArchiveText),
    );
    expect(sortedHeaders(effectArchive)).toBe(sortedHeaders(honoArchive));
    // The archive wiring: archivedAt must be SET after archiving (the mask
    // cannot see present-vs-null, so assert it directly).
    expect(JSON.parse(effectArchiveText).archivedAt).toBeTruthy();

    mockAuthenticatedSession(memberA.user);
    const honoUnarchive = await honoFace(
      `/api/board/${honoBoard.id}/unarchive`,
      { method: "PUT" },
    );
    const honoUnarchiveText = await honoUnarchive.text();
    mockAuthenticatedSession(memberB.user);
    const effectUnarchive = await effectFace(
      `/api/board/${effectBoard.id}/unarchive`,
      { method: "PUT" },
    );
    const effectUnarchiveText = await effectUnarchive.text();
    expect(effectUnarchive.status).toBe(honoUnarchive.status);
    expect(honoUnarchive.status).toBe(200);
    expect(effectUnarchive.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectUnarchiveText)).toBe(
      normalizeBody(boardVolatile)(honoUnarchiveText),
    );
    expect(sortedHeaders(effectUnarchive)).toBe(sortedHeaders(honoUnarchive));
    expect(JSON.parse(effectUnarchiveText).archivedAt).toBeNull();

    // DELETE /:id
    mockAuthenticatedSession(memberA.user);
    const honoDelete = await honoFace(`/api/board/${honoBoard.id}`, {
      method: "DELETE",
    });
    const honoDeleteText = await honoDelete.text();
    mockAuthenticatedSession(memberB.user);
    const effectDelete = await effectFace(`/api/board/${effectBoard.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(honoDelete.status);
    expect(honoDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(boardVolatile)(effectDeleteText)).toBe(
      normalizeBody(boardVolatile)(honoDeleteText),
    );
    expect(sortedHeaders(effectDelete)).toBe(sortedHeaders(honoDelete));
  });

  it("error faces: missing query org 400, missing json org 400, foreign-board GET is the guarded face - both", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // GET / without organizationId: both faces 400.
    mockAuthenticatedSession(memberA.user);
    const honoNoOrg = await honoFace("/api/board");
    const honoNoOrgText = await honoNoOrg.text();
    mockAuthenticatedSession(memberA.user);
    const effectNoOrg = await effectFace("/api/board");
    const effectNoOrgText = await effectNoOrg.text();
    expect(effectNoOrg.status).toBe(honoNoOrg.status);
    expect(honoNoOrg.status).toBe(400);
    expect(effectNoOrg.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectNoOrgText)).toBe(
      normalizeBody([])(honoNoOrgText),
    );
    expect(sortedHeaders(effectNoOrg)).toBe(sortedHeaders(honoNoOrg));

    // POST / without organizationId in the body: the validation 400.
    mockAuthenticatedSession(memberB.user);
    const honoNoBody = await honoFace(
      "/api/board",
      jsonInit("POST", { name: "x", icon: "x", slug: "x" }),
    );
    const honoNoBodyText = await honoNoBody.text();
    mockAuthenticatedSession(memberB.user);
    const effectNoBody = await effectFace(
      "/api/board",
      jsonInit("POST", { name: "x", icon: "x", slug: "x" }),
    );
    const effectNoBodyText = await effectNoBody.text();
    expect(effectNoBody.status).toBe(honoNoBody.status);
    expect(honoNoBody.status).toBe(400);
    expect(effectNoBody.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectNoBodyText)).toBe(
      normalizeBody([])(honoNoBodyText),
    );
    expect(sortedHeaders(effectNoBody)).toBe(sortedHeaders(honoNoBody));

    // GET a foreign board: the guard face (404 by KFL-370-ish convention).
    mockAuthenticatedSession(memberB.user);
    const honoForeign = await honoFace(`/api/board/${fixtureA.board.id}`);
    const honoForeignText = await honoForeign.text();
    mockAuthenticatedSession(memberB.user);
    const effectForeign = await effectFace(`/api/board/${fixtureA.board.id}`);
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(honoForeign.status);
    expect([400, 403, 404]).toContain(honoForeign.status);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectForeignText)).toBe(
      normalizeBody([])(honoForeignText),
    );
    expect(sortedHeaders(effectForeign)).toBe(sortedHeaders(honoForeign));
  });
});
