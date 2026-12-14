import { beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import { fakeDb } from "../../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

vi.mock("../../../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

const privileges = vi.hoisted(() => new Map<string, string>());

vi.mock("../../../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireResourcePrivilege: vi.fn(
      async (input: { resourceId: string; required: string }) =>
        (privileges.get(input.resourceId) ?? "none") === input.required ||
        (privileges.get(input.resourceId) ?? "none") === "manage",
    ),
  };
});

import { publishEvent } from "../../../events";
import deleteProjectResourceLink from "./delete-project-resource-link";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const run = () =>
  deleteProjectResourceLink({
    organizationId: "o1",
    projectId: "p1",
    linkId: "l1",
    userId: "u1",
  });

describe("deleteProjectResourceLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    privileges.set("p1", "edit");
    privileges.set("r1", "view");
    state.set(fakeDb({}));
  });

  it("returns silently when the link is absent (router 204s regardless)", async () => {
    state.set(fakeDb({ selectQueue: [[], [], []] }));
    await expect(run()).resolves.toBeUndefined();
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the linked resource is no longer viewable", async () => {
    state.set(fakeDb({ selectQueue: [[{ boardId: "r1" }]] }));
    privileges.set("r1", "none");
    const error = await failureOf(run);
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource link not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("deletes only the link row and publishes", async () => {
    state.set(fakeDb({ selectQueue: [[{ boardId: "r1" }]] }));
    await expect(run()).resolves.toBeUndefined();
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
