import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

const mocks = vi.hoisted(() => ({
  hasOrganizationPermission: vi.fn(),
  requireResourcePrivilege: vi.fn(),
}));

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: () => state.get(),
  };
});

vi.mock("../utils/require-organization-permission", () => ({
  hasOrganizationPermission: mocks.hasOrganizationPermission,
}));

vi.mock("../resource-access", () => ({
  requireResourcePrivilege: mocks.requireResourcePrivilege,
}));

import {
  assertBoardPermissionEffect,
  assertMcpPermissionEffect,
  assertTablePermissionEffect,
  assertTaskPermissionEffect,
  getOrganizationIdForBoardEffect,
  getOrganizationIdForTableEffect,
  getOrganizationIdForTaskEffect,
  McpPermissionError,
} from "./permissions";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const failureOf = async (effect: Effect.Effect<unknown, unknown>) =>
  Effect.runPromise(effect).then(
    () => null,
    (error: unknown) => error,
  );

describe("mcp permissions parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hasOrganizationPermission.mockResolvedValue(true);
    mocks.requireResourcePrivilege.mockResolvedValue(true);
    state.set(fakeDb({}));
  });

  describe("organization resolution", () => {
    it("resolves the organization owning a board", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-1" }]] }));
      expect(await run(getOrganizationIdForBoardEffect("board-1"))).toBe(
        "org-1",
      );
    });

    it("resolves null when the board is missing", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      expect(await run(getOrganizationIdForBoardEffect("nope"))).toBeNull();
    });

    it("resolves the organization owning a data table", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-t" }]] }));
      expect(await run(getOrganizationIdForTableEffect("table-1"))).toBe(
        "org-t",
      );
      state.set(fakeDb({ selectQueue: [[]] }));
      expect(await run(getOrganizationIdForTableEffect("nope"))).toBeNull();
    });

    it("resolves the organization owning a task via its board", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-2" }]] }));
      expect(await run(getOrganizationIdForTaskEffect("task-1"))).toBe("org-2");
      state.set(fakeDb({ selectQueue: [[]] }));
      expect(await run(getOrganizationIdForTaskEffect("nope"))).toBeNull();
    });
  });

  describe("assertMcpPermission", () => {
    it("rejects without a user", async () => {
      const error = await failureOf(
        assertMcpPermissionEffect("", "org-1", { task: ["read"] }),
      );
      expect(error).toBeInstanceOf(McpPermissionError);
      expect((error as Error).message).toBe(
        "Unauthorized: no user for this MCP session.",
      );
    });

    it("rejects without an organization (non-leaking)", async () => {
      const error = await failureOf(
        assertMcpPermissionEffect("user-1", null, { task: ["read"] }),
      );
      expect(error).toBeInstanceOf(McpPermissionError);
      expect((error as Error).message).toBe(
        "Resource not found or not accessible to this user.",
      );
    });

    it("rejects with the described missing permission", async () => {
      mocks.hasOrganizationPermission.mockResolvedValue(false);
      const error = await failureOf(
        assertMcpPermissionEffect("user-1", "org-1", { task: ["update"] }),
      );
      expect(error).toBeInstanceOf(McpPermissionError);
      expect((error as Error).message).toBe(
        "Forbidden: missing required permission (task:update).",
      );
      expect(mocks.hasOrganizationPermission).toHaveBeenCalledTimes(1);
    });

    it("passes when every permission is held", async () => {
      await run(
        assertMcpPermissionEffect("user-1", "org-1", { task: ["update"] }),
      );
    });
  });

  describe("task and board guards", () => {
    it("resolves the task's organization and returns it", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-3" }]] }));
      const org = await run(
        assertTaskPermissionEffect("user-1", "task-1", {
          task: ["read"],
        }),
      );
      expect(org).toBe("org-3");
    });

    it("rejects a task the caller cannot access", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-3" }]] }));
      mocks.hasOrganizationPermission.mockResolvedValue(false);
      const error = await failureOf(
        assertTaskPermissionEffect("user-1", "task-1", { task: ["read"] }),
      );
      expect(error).toBeInstanceOf(McpPermissionError);
    });

    it("resolves the board's organization and returns it", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-4" }]] }));
      const org = await run(
        assertBoardPermissionEffect("user-1", "board-1", {
          board: ["read"],
        }),
      );
      expect(org).toBe("org-4");
    });
  });

  describe("assertTablePermission", () => {
    it("rejects without a user", async () => {
      const error = await failureOf(
        assertTablePermissionEffect("", "org-1", "table-1", "view"),
      );
      expect(error).toBeInstanceOf(McpPermissionError);
      expect((error as Error).message).toBe(
        "Unauthorized: no user for this MCP session.",
      );
    });

    it("rejects a missing table without confirming existence", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(
        assertTablePermissionEffect("user-1", "org-1", "table-1", "view"),
      );
      expect((error as Error).message).toBe(
        "Resource not found or not accessible to this user.",
      );
    });

    it("rejects a foreign table identically", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-other" }]] }));
      const error = await failureOf(
        assertTablePermissionEffect("user-1", "org-1", "table-1", "view"),
      );
      expect((error as Error).message).toBe(
        "Resource not found or not accessible to this user.",
      );
    });

    it("rejects below the required privilege", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-1" }]] }));
      mocks.requireResourcePrivilege.mockResolvedValue(false);
      const error = await failureOf(
        assertTablePermissionEffect("user-1", "org-1", "table-1", "edit"),
      );
      expect((error as Error).message).toBe(
        "Forbidden: table requires edit privilege.",
      );
      expect(mocks.requireResourcePrivilege).toHaveBeenCalledWith({
        organizationId: "org-1",
        resourceType: "table",
        resourceId: "table-1",
        userId: "user-1",
        required: "edit",
      });
    });

    it("passes at or above the required privilege", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "org-1" }]] }));
      await run(
        assertTablePermissionEffect("user-1", "org-1", "table-1", "view"),
      );
    });
  });
});
