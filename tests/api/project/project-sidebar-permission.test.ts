import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  memberRole: "admin" as string | null,
  projection: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../../apps/api/src/utils/is-instance-admin", () => ({
  isInstanceAdmin: vi.fn().mockResolvedValue(false),
}));

// The wire face authenticates through the shared helper; a unit test has no
// session, so it stamps the x-test-user header as the authenticated user.
vi.mock("../../../apps/api/src/utils/authenticate-api-request", () => ({
  authenticateApiRequest: async (
    c: {
      set: (key: string, value: unknown) => void;
      req: { header: (name: string) => string | undefined };
    },
  ) => {
    c.set("user", null);
    c.set("session", null);
    c.set("userId", c.req.header("x-test-user") ?? "user-1");
  },
}));

vi.mock("../../../apps/api/src/database", async () => {
  const schema = await import("../../../apps/api/src/database/schema");
  const rowsFor = (table: unknown) => {
    if (table === schema.organizationMemberTable) {
      return mocks.memberRole ? [{ role: mocks.memberRole }] : [];
    }
    if (table === schema.organizationRoleTable) return [];
    return [];
  };
  const thenable = (rows: unknown[]) => {
    const self: Record<string, unknown> = {
      limit: () => Promise.resolve(rows),
      // biome-ignore lint/suspicious/noThenProperty: Drizzle query builders are awaitable
      then: (
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => Promise.resolve(rows).then(onFulfilled, onRejected),
    };
    self.where = () => self;
    return self;
  };
  const db = {
    select: () => ({ from: (table: unknown) => thenable(rowsFor(table)) }),
  };
  return { default: db, db, schema };
});

vi.mock("../../../apps/api/src/utils/organization-access-middleware", () => ({
  organizationAccessMiddleware:
    () =>
    async (
      c: {
        set: (key: string, value: unknown) => void;
        req: { header: (name: string) => string | undefined };
      },
      proceed: () => Promise<void>,
    ) => {
      c.set("organizationId", "org-1");
      if (c.req.header("x-test-scoped-key")) {
        c.set("apiKey", {
          metadata: { type: "service" },
          permissions: { project: [] },
        });
      }
      return proceed();
    },
}));

vi.mock(
  "../../../apps/api/src/project/controllers/list-project-sidebar",
  () => ({
    default: mocks.projection,
    // The route now wires the Effect core; delegate it to the same mock.
    listProjectSidebarEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          mocks.projection(...(args as [string, string])) as Promise<unknown>,
        catch: (error) => error,
      }),
  }),
);

import { Effect } from "effect";
import { projectSpec } from "../../../apps/api/src/effect/http/group-specs-c1-project";
import { registerFactoryGroup } from "../../../apps/api/src/effect/http/serve";

// D1: the project router is gone; these routes are served by the group's
// Effect wire face (the same face app-fetch.ts dispatches to).
const projectFace = registerFactoryGroup(projectSpec);

const requestSidebar = (scopedKey = false) =>
  projectFace.serve(
    new Request("http://localhost/api/project/sidebar?organizationId=org-1", {
      headers: {
        "x-test-user": "user-1",
        ...(scopedKey ? { "x-test-scoped-key": "1" } : {}),
      },
    }),
  );

describe("GET /project/sidebar authorization", () => {
  beforeEach(() => {
    mocks.memberRole = "admin";
    mocks.projection.mockClear();
  });

  it("allows a principal with project:read and invokes the projection once", async () => {
    const response = await requestSidebar();
    expect(response.status).toBe(200);
    expect(mocks.projection).toHaveBeenCalledOnce();
    expect(mocks.projection).toHaveBeenCalledWith("org-1", "user-1");
  });

  it.each(["member", "viewer"])(
    "allows built-in %s because it holds project:read",
    async (role) => {
      mocks.memberRole = role;
      const response = await requestSidebar();
      expect(response.status).toBe(200);
      expect(mocks.projection).toHaveBeenCalledOnce();
    },
  );

  it("rejects a scope-limited service key before projection", async () => {
    const response = await requestSidebar(true);
    expect(response.status).toBe(403);
    expect(mocks.projection).not.toHaveBeenCalled();
  });

  it("rejects a non-member before projection", async () => {
    mocks.memberRole = null;
    const response = await requestSidebar();
    expect(response.status).toBe(403);
    expect(mocks.projection).not.toHaveBeenCalled();
  });
});
