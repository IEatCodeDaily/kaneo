// @sentry/bun is aliased to tests/api-integration/mocks/sentry.ts by
// vitest.integration.config.ts; see c1a/pins.test.ts for why vi.mock cannot be
// used here (the app's import resolves under apps/api and bypasses the mock).
import * as Sentry from "@sentry/bun";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { serveGroup } from "../../../apps/api/src/app-fetch";
import { BoardNotFoundError } from "../../../apps/api/src/board/errors";
import db, { schema } from "../../../apps/api/src/database";
import { upgradeSocket } from "../../../apps/api/src/ws/upgrade";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import {
  ensureTestDatabaseMigrated,
  resetTestDatabase,
} from "../helpers/database";
import { fetchFace, honoFace } from "../helpers/faces";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";

/**
 * C1a pins 9-13 for the new code only: behaviour the plain fetch path
 * (app-fetch.ts) adds or fixes, which today's Hono app does not have.
 */

const captured = () => vi.mocked(Sentry.captureException);

describe("API integration: C1a pins (new path only)", () => {
  beforeAll(ensureTestDatabaseMigrated);
  beforeEach(async () => {
    await resetTestDatabase();
    captured().mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pin 9: HEAD on a board by a view-only member equals GET, with an empty body", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    await db.insert(schema.resourceGrantTable).values({
      organizationId: member.organization.id,
      resourceType: "board",
      resourceId: board.id,
      userId: member.user.id,
      privilege: "view",
    });
    mockAuthenticatedSession(member.user);

    const face = fetchFace();
    const get = await face(`/api/board/${board.id}`);
    expect(get.status).toBe(200);

    const head = await face(`/api/board/${board.id}`, { method: "HEAD" });
    expect(head.status).toBe(get.status);
    expect([...head.headers]).toEqual([...get.headers]);
    expect(await head.text()).toBe("");
  });

  it("pin 10: serveGroup answers 500 for a throwing group and for an unmarked answer", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const failures = () =>
      errors.mock.calls.filter(([first]) =>
        String(first).includes("Effect HttpApi face failed:"),
      );

    for (const method of ["GET", "POST"]) {
      const boom = new Error(`group exploded on ${method}`);
      captured().mockClear();
      errors.mockClear();
      const thrown = await serveGroup(
        {
          matches: () => true,
          serve: async () => {
            throw boom;
          },
        },
        new Request("http://localhost/api/thing", { method }),
      );
      expect(thrown.status, method).toBe(500);
      expect(await thrown.json(), method).toEqual({
        message: "Internal Server Error",
        error: boom.message,
      });
      expect(failures(), method).toHaveLength(1);
      expect(captured(), method).toHaveBeenCalledTimes(1);
      expect(captured().mock.calls[0]?.[0], method).toBe(boom);

      captured().mockClear();
      errors.mockClear();
      const unmarked = await serveGroup(
        { matches: () => true, serve: async () => new Response("ok") },
        new Request("http://localhost/api/thing", { method }),
      );
      expect(unmarked.status, method).toBe(500);
      expect(await unmarked.json(), method).toEqual({
        message: "Internal Server Error",
        error: "Effect HttpApi face failed before a face response",
      });
      expect(failures(), method).toHaveLength(1);
      expect(captured(), method).toHaveBeenCalledTimes(1);
      const first = captured().mock.calls[0]?.[0];
      expect(first, method).toBeInstanceOf(Error);
      expect((first as Error).message, method).toBe(
        "Effect HttpApi face failed before a face response",
      );
    }

    // A tagged error keeps its status and is not reported.
    captured().mockClear();
    errors.mockClear();
    const tagged = await serveGroup(
      {
        matches: () => true,
        serve: async () => {
          throw new BoardNotFoundError({ message: "Board not found" });
        },
      },
      new Request("http://localhost/api/thing"),
    );
    expect(tagged.status).toBe(404);
    expect(await tagged.text()).toBe("Board not found");
    expect(captured()).not.toHaveBeenCalled();
  });

  it("pin 11: /api/board/%zz is 401 anonymous, 404 signed in, nothing captured", async () => {
    const member = await createOrganizationMember();
    const face = fetchFace();

    mockAnonymousSession();
    const anonymous = await face("/api/board/%zz");
    expect(anonymous.status).toBe(401);

    mockAuthenticatedSession(member.user);
    const signedIn = await face("/api/board/%zz");
    expect(signedIn.status).toBe(404);
    expect(await signedIn.text()).toBe("404 Not Found");

    expect(captured()).not.toHaveBeenCalled();
  });

  it("pin 12: an encoded fixed segment is no longer decoded (differences 4 and 5)", async () => {
    const member = await createOrganizationMember();
    const face = fetchFace();

    // Difference 4: Hono decodes the path, so /api/%68ealth was /api/health.
    mockAnonymousSession();
    expect((await face("/api/%68ealth")).status).toBe(401);
    mockAuthenticatedSession(member.user);
    expect((await face("/api/%68ealth")).status).toBe(404);
    expect((await honoFace()("/api/%68ealth")).status).toBe(200);

    // Unchanged where a parameter route matches the raw path too: the group's
    // own router decodes it, on both faces.
    for (const each of [face, honoFace()]) {
      expect((await each("/api/invitation/%70ending")).status).toBe(200);
    }

    // Difference 5: /api/%6dcp/unknown no longer skips authentication.
    mockAnonymousSession();
    expect((await face("/api/%6dcp/unknown")).status).toBe(401);
    expect((await honoFace()("/api/%6dcp/unknown")).status).toBe(404);
  });

  it("a refused socket never reaches server.upgrade", async () => {
    const member = await createOrganizationMember({ role: "owner" });
    const outsider = await createOrganizationMember({ role: "owner" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const upgrade = vi.fn(() => true);
    const open = (id: string) =>
      upgradeSocket(new Request(`http://localhost/api/ws/${id}`), id, {
        upgrade,
      } as unknown as Bun.Server<unknown>);

    mockAnonymousSession();
    await expect(open("user")).rejects.toMatchObject({ status: 401 });
    await expect(open(board.id)).rejects.toMatchObject({ status: 401 });
    mockAuthenticatedSession(outsider.user);
    await expect(open(board.id)).rejects.toMatchObject({ status: 403 });
    expect(upgrade).not.toHaveBeenCalled();

    mockAuthenticatedSession(member.user);
    await open("user");
    await open(board.id);
    expect(upgrade).toHaveBeenCalledTimes(2);
  });
});
