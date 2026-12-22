import { randomUUID } from "node:crypto";
// @sentry/bun is aliased to tests/api-integration/mocks/sentry.ts by
// vitest.integration.config.ts (same pattern as @kaneo/email). A vi.mock here
// would not intercept the app's own import: the real package only resolves
// under apps/api, so the app side keeps the real, uninitialized module while
// this file got the mock. The alias makes both sides share one spy module.
import * as Sentry from "@sentry/bun";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { auth } from "../../../apps/api/src/auth";
import db, { schema } from "../../../apps/api/src/database";
import {
  ensureTestDatabaseMigrated,
  resetTestDatabase,
} from "../helpers/database";
import { bothFaces, type Face } from "../helpers/faces";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";

/**
 * C1a pins 1-8: behaviour that holds on today's Hono app and must hold,
 * byte for byte, on the plain fetch path that replaces it. Each pin runs
 * against both faces (helpers/faces.ts).
 */

const captured = () => vi.mocked(Sentry.captureException);

const json = { "content-type": "application/json" };

async function readJson(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

describe("API integration: C1a pins (both faces)", () => {
  beforeAll(ensureTestDatabaseMigrated);
  beforeEach(async () => {
    await resetTestDatabase();
    captured().mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pin 1: HEAD /api/auth/verify-email is 404 and leaves the address unverified", async () => {
    const { user } = await createOrganizationMember();
    await db
      .update(schema.userTable)
      .set({ emailVerified: false })
      .where(eq(schema.userTable.id, user.id));

    const token = await new SignJWT({ email: user.email.toLowerCase() })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("test-secret-with-at-least-32-chars"));

    const emailVerified = async () => {
      const [row] = await db
        .select({ emailVerified: schema.userTable.emailVerified })
        .from(schema.userTable)
        .where(eq(schema.userTable.id, user.id));
      return row?.emailVerified;
    };

    for (const [name, face] of bothFaces()) {
      const res = await face(`/api/auth/verify-email?token=${token}`, {
        method: "HEAD",
      });
      expect(res.status, name).toBe(404);
      expect(await emailVerified(), name).toBe(false);
    }

    // Control: the token itself is valid — the same URL as GET verifies.
    const [, face] = bothFaces()[0] as [string, Face];
    const verified = await face(`/api/auth/verify-email?token=${token}`);
    expect(verified.status).toBe(200);
    expect(await emailVerified()).toBe(true);
  });

  it("pin 2: HEAD /api/mcp with the owner's session id is 405", async () => {
    for (const [name, face] of bothFaces()) {
      const signUp = await face("/api/auth/sign-up/email", {
        method: "POST",
        headers: { ...json, Origin: "http://localhost:5173" },
        body: JSON.stringify({
          name: "MCP owner",
          email: `mcp-${randomUUID()}@example.com`,
          password: "password-12345678",
        }),
      });
      expect(signUp.status, name).toBe(200);
      const { token } = (await signUp.json()) as { token: string };

      const init = await face("/api/mcp", {
        method: "POST",
        headers: {
          ...json,
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "probe", version: "1" },
          },
        }),
      });
      expect(init.status, name).toBe(200);
      const sessionId = init.headers.get("mcp-session-id");
      expect(sessionId, name).toBeTruthy();

      const head = await face("/api/mcp", {
        method: "HEAD",
        headers: {
          accept: "text/event-stream",
          authorization: `Bearer ${token}`,
          "mcp-session-id": sessionId as string,
        },
      });
      expect(head.status, name).toBe(405);
    }
  });

  it("a malformed escape in an id leaves the valid ones around it decoded", async () => {
    const { organization } = await createOrganizationMember();
    await db.insert(schema.boardTable).values({
      id: "a%zz",
      organizationId: organization.id,
      name: "Odd id",
      slug: "ODD",
      isPublic: true,
    });
    for (const [name, face] of bothFaces()) {
      const res = await face("/api/public-board/%61%zz");
      expect(res.status, name).toBe(200);
      expect((await readJson(res)).id, name).toBe("a%zz");
    }
  });

  it("pin 3: the three public routes answer for real and unknown ids", async () => {
    const { user, organization } = await createOrganizationMember({
      role: "owner",
    });
    const { board, columns } = await createBoardFixture({
      organizationId: organization.id,
    });
    await db
      .update(schema.boardTable)
      .set({ isPublic: true })
      .where(eq(schema.boardTable.id, board.id));

    const [task] = await db
      .insert(schema.taskTable)
      .values({
        organizationId: organization.id,
        boardId: board.id,
        columnId: columns.todo.id,
        title: "Public ticket",
        number: 1,
      })
      .returning();

    const [invitation] = await db
      .insert(schema.invitationTable)
      .values({
        organizationId: organization.id,
        inviterId: user.id,
        email: `invitee-${randomUUID()}@example.com`,
        role: "member",
        status: "pending",
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .returning();

    for (const [name, face] of bothFaces()) {
      const publicBoard = await face(`/api/public-board/${board.id}`);
      expect(publicBoard.status, name).toBe(200);
      const boardBody = await readJson(publicBoard);
      expect(boardBody.id, name).toBe(board.id);
      expect(boardBody.isPublic, name).toBe(true);

      const missingBoard = await face(`/api/public-board/${randomUUID()}`);
      expect(missingBoard.status, name).toBe(404);
      expect(await missingBoard.text(), name).toBe("Board not found");

      const embed = await face(`/api/public-ticket-embed/${task.id}`);
      expect(embed.status, name).toBe(200);
      expect(await readJson(embed), name).toEqual({
        ticketKey: `${board.slug.toUpperCase()}-1`,
        title: "Public ticket",
        organizationName: organization.name,
      });

      const missingEmbed = await face(
        `/api/public-ticket-embed/${randomUUID()}`,
      );
      expect(missingEmbed.status, name).toBe(404);
      expect(await missingEmbed.text(), name).toBe("Ticket not found");

      const invitationRes = await face(
        `/api/invitation/public/${invitation.id}`,
      );
      expect(invitationRes.status, name).toBe(200);
      const invitationBody = await readJson(invitationRes);
      expect(invitationBody.valid, name).toBe(true);
      expect((invitationBody.invitation as { id: string }).id, name).toBe(
        invitation.id,
      );

      const missingInvitation = await face(
        `/api/invitation/public/${randomUUID()}`,
      );
      expect(missingInvitation.status, name).toBe(200);
      expect(await readJson(missingInvitation), name).toEqual({
        valid: false,
        error: "Invitation not found",
      });
    }
  });

  it("pin 4: POST /api/auth anonymous is 404, not 401", async () => {
    for (const [name, face] of bothFaces()) {
      const res = await face("/api/auth", { method: "POST" });
      expect(res.status, name).toBe(404);
    }
  });

  it("pin 5: /api/mcp/unknown anonymous is 404, not 401", async () => {
    for (const [name, face] of bothFaces()) {
      const res = await face("/api/mcp/unknown");
      expect(res.status, name).toBe(404);
    }
  });

  it("pin 7: a failure inside authentication on an unknown path is 500 text with one Sentry capture", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("session lookup exploded");
    vi.spyOn(auth.api, "getSession").mockRejectedValue(boom);

    for (const [name, face] of bothFaces()) {
      captured().mockClear();
      const res = await face("/api/unknown-path", {
        headers: { cookie: "better-auth.session_token=whatever" },
      });
      expect(res.status, name).toBe(500);
      expect(await res.text(), name).toBe("Internal Server Error");
      expect(res.headers.get("content-type"), name).toContain("text/plain");
      expect(captured(), name).toHaveBeenCalledTimes(1);
    }
  });

  it("pin 8: the 404 has the exact content type text/plain; charset=UTF-8", async () => {
    for (const [name, face] of bothFaces()) {
      const res = await face("/definitely-not-here");
      expect(res.status, name).toBe(404);
      expect(await res.text(), name).toBe("404 Not Found");
      expect(res.headers.get("content-type"), name).toBe(
        "text/plain; charset=UTF-8",
      );
    }
  });
});
