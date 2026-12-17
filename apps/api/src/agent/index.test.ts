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
  saveAvatar: vi.fn(),
  deleteAvatar: vi.fn(),
}));

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

vi.mock("../user/controllers/save-avatar", () => ({
  default: mocks.saveAvatar,
}));

vi.mock("../user/controllers/delete-avatar", () => ({
  default: mocks.deleteAvatar,
}));

import {
  createAgentEffect,
  deleteAgentAvatarEffect,
  deleteAgentEffect,
  listAgentsEffect,
  rotateAgentTokenEffect,
  saveAgentAvatarEffect,
} from "./index";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const createdAt = new Date("2026-01-01T00:00:00Z");
const ownerRow = { role: "owner" };
const memberRow = { role: "member" };
const agentRow = { id: "agent1", name: "Bot", organizationId: "org1" };
const listRow = { id: "agent1", name: "Bot", createdAt, image: null };
const agentKeyRow = {
  id: "key1",
  referenceId: "agent1",
  start: "kaneo_agent_star",
  enabled: true,
  createdAt,
  metadata: JSON.stringify({
    type: "agent",
    organizationId: "org1",
    createdBy: "u1",
    agentUserId: "agent1",
  }),
};

describe("agent route-core parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveAvatar.mockImplementation(async () => ({ url: "/a.png" }));
    mocks.deleteAvatar.mockResolvedValue(undefined);
    state.set(fakeDb({}));
  });

  describe("listAgents", () => {
    it("400s when organizationId is missing", async () => {
      const error = await failureOf(() =>
        Effect.runPromise(listAgentsEffect("", "u1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("organizationId is required");
    });

    it("403s for non-admin members", async () => {
      state.set(fakeDb({ selectQueue: [[memberRow]] }));
      const error = await failureOf(() =>
        Effect.runPromise(listAgentsEffect("org1", "u1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(403);
      expect(error?.message).toBe("Organization admin access required");
    });

    it("403s when the membership row is missing", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        Effect.runPromise(listAgentsEffect("org1", "u1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(403);
    });

    it("lists agents with their enabled agent key", async () => {
      state.set(
        fakeDb({ selectQueue: [[ownerRow], [listRow], [agentKeyRow]] }),
      );
      const result = await Effect.runPromise(listAgentsEffect("org1", "u1"));
      expect(result).toEqual([
        {
          id: "agent1",
          name: "Bot",
          createdAt,
          image: null,
          type: "agent",
          token: { id: "key1", start: "kaneo_agent_star", createdAt },
        },
      ]);
    });

    it("omits the token when no enabled agent key exists", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [ownerRow],
            [listRow],
            [{ ...agentKeyRow, enabled: false }],
          ],
        }),
      );
      const disabled = await Effect.runPromise(listAgentsEffect("org1", "u1"));
      expect(disabled[0]?.token).toBeNull();
      state.set(fakeDb({ selectQueue: [[ownerRow], [listRow], []] }));
      const noKeys = await Effect.runPromise(listAgentsEffect("org1", "u1"));
      expect(noKeys[0]?.token).toBeNull();
    });
  });

  describe("createAgent", () => {
    it("400s when name or organizationId are missing", async () => {
      const error = await failureOf(() =>
        Effect.runPromise(
          createAgentEffect({
            userId: "u1",
            organizationId: "",
            name: "Bot",
            permissions: {},
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Name (3+ characters) and organizationId are required",
      );
      const shortName = await failureOf(() =>
        Effect.runPromise(
          createAgentEffect({
            userId: "u1",
            organizationId: "org1",
            name: "ab",
            permissions: {},
          }),
        ),
      );
      expect(shortName?.status ?? shortName?.constructor?.status).toBe(400);
    });

    it("403s for non-admin members", async () => {
      state.set(fakeDb({ selectQueue: [[memberRow]] }));
      const error = await failureOf(() =>
        Effect.runPromise(
          createAgentEffect({
            userId: "u1",
            organizationId: "org1",
            name: "Bot",
            permissions: { board: ["read"] },
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(403);
    });

    it("400s on invalid permissions", async () => {
      state.set(fakeDb({ selectQueue: [[ownerRow]] }));
      const error = await failureOf(() =>
        Effect.runPromise(
          createAgentEffect({
            userId: "u1",
            organizationId: "org1",
            name: "Bot",
            permissions: { user: ["read"] },
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("Invalid agent permission: user");
    });

    it("creates the agent, membership and apikey in one transaction", async () => {
      state.set(fakeDb({ selectQueue: [[ownerRow]] }));
      const result = await Effect.runPromise(
        createAgentEffect({
          userId: "u1",
          organizationId: "org1",
          name: "Bot",
          permissions: { board: ["read", "create", "read"] },
        }),
      );
      expect(result.type).toBe("agent");
      expect(result.name).toBe("Bot");
      expect(result.key).toMatch(/^kaneo_agent_/);
      expect(result.start).toBe(result.key.slice(0, 16));
      expect(result.id).toBeTruthy();
    });
  });

  describe("rotateAgentToken", () => {
    it("404s when the agent does not exist", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        Effect.runPromise(rotateAgentTokenEffect("nope", "u1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
      expect(error?.message).toBe("Agent not found");
    });

    it("403s for non-admin members", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [memberRow]] }));
      const error = await failureOf(() =>
        Effect.runPromise(rotateAgentTokenEffect("agent1", "u1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(403);
    });

    it("reissues the token and returns the secret once", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      const result = await Effect.runPromise(
        rotateAgentTokenEffect("agent1", "u1"),
      );
      expect(result.id).toBe("agent1");
      expect(result.key).toMatch(/^kaneo_agent_/);
      expect(result.start).toBe(result.key.slice(0, 16));
    });
  });

  describe("deleteAgent", () => {
    it("404s when the agent does not exist", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        Effect.runPromise(deleteAgentEffect("nope", "u1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
      expect(error?.message).toBe("Agent not found");
    });

    it("removes tokens and the agent user", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      const result = await Effect.runPromise(deleteAgentEffect("agent1", "u1"));
      expect(result).toEqual({ success: true });
    });
  });

  describe("saveAgentAvatar", () => {
    it("404s when the agent does not exist", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        Effect.runPromise(
          saveAgentAvatarEffect({
            agentId: "nope",
            userId: "u1",
            contentType: "image/png",
            data: "aGk=",
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
    });

    it("400s when contentType or data are missing", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      const error = await failureOf(() =>
        Effect.runPromise(
          saveAgentAvatarEffect({
            agentId: "agent1",
            userId: "u1",
            contentType: "",
            data: "aGk=",
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("contentType and data are required");
    });

    it("400s when the payload exceeds the avatar budget", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      const error = await failureOf(() =>
        Effect.runPromise(
          saveAgentAvatarEffect({
            agentId: "agent1",
            userId: "u1",
            contentType: "image/png",
            data: "x".repeat(700000),
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("Avatar must be at most 512KB");
    });

    it("stores the avatar and updates the agent image", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      const result = await Effect.runPromise(
        saveAgentAvatarEffect({
          agentId: "agent1",
          userId: "u1",
          contentType: "image/png",
          data: "aGk=",
        }),
      );
      expect(result).toEqual({ url: "/a.png" });
      expect(mocks.saveAvatar).toHaveBeenCalledWith({
        userId: "agent1",
        contentType: "image/png",
        data: "aGk=",
      });
    });

    it("400s with the rejection message when the save fails", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      mocks.saveAvatar.mockRejectedValue(new Error("boom"));
      const error = await failureOf(() =>
        Effect.runPromise(
          saveAgentAvatarEffect({
            agentId: "agent1",
            userId: "u1",
            contentType: "image/png",
            data: "aGk=",
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("boom");
    });
  });

  describe("deleteAgentAvatar", () => {
    it("removes the avatar and clears the agent image", async () => {
      state.set(fakeDb({ selectQueue: [[agentRow], [ownerRow]] }));
      const result = await Effect.runPromise(
        deleteAgentAvatarEffect({ agentId: "agent1", userId: "u1" }),
      );
      expect(result).toEqual({ success: true });
      expect(mocks.deleteAvatar).toHaveBeenCalledWith("agent1");
    });
  });
});
