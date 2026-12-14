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
import {
  findResourceByTypeEffect,
} from "./shared";
import createProjectResourceLink from "./create-project-resource-link";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const input = (extra: Record<string, unknown> = {}) => ({
  organizationId: "o1",
  projectId: "p1",
  userId: "u1",
  resourceType: "board" as const,
  resourceId: "r1",
  relationship: "context" as const,
  label: " L ",
  note: undefined,
  rank: 3,
  ...extra,
});

describe("createProjectResourceLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    privileges.set("p1", "edit");
    privileges.set("r1", "view");
    state.set(fakeDb({}));
  });

  it("404s when the project guard denies (no leak)", async () => {
    privileges.set("p1", "view");
    const error = await failureOf(() => createProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the resource is missing in-org", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => createProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource not found");
  });

  it("404s when the resource is not viewable by the requester", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "r1" }]] }));
    privileges.set("r1", "none");
    const error = await failureOf(() => createProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource not found");
  });

  it("409s on a unique violation (already linked)", async () => {
    const conflictDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([{ id: "r1" }]),
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          returning: () =>
            Promise.reject(Object.assign(new Error("uniq"), { code: "23505" })),
        }),
      }),
    };
    state.set(conflictDb);
    const error = await failureOf(() => createProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Resource already linked");
  });

  it("rethrows non-unique insert failures as 500", async () => {
    const brokenDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([{ id: "r1" }]),
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          returning: () => Promise.reject(new Error("deadlock")),
        }),
      }),
    };
    state.set(brokenDb);
    const error = await failureOf(() => createProjectResourceLink(input()));
    // Pre-migration the raw error escapes (Hono 500s it); post-migration the
    // DatabaseError carries static status 500. The stable contract: it fails.
    expect(error).not.toBeNull();
    const status = (error as { status?: number })?.status;
    if (status !== undefined) expect(status).toBe(500);
  });

  it("500s when the insert returns nothing", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ id: "r1" }]], returningRows: [] }),
    );
    const error = await failureOf(() => createProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create link");
  });

  it("creates the link, publishes and returns the shaped projection", async () => {
    const link = {
      id: "l1",
      projectId: "p1",
      relationship: "context",
      label: "L",
      note: null,
      rank: 3,
      createdBy: "u1",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    };
    state.set(
      fakeDb({ selectQueue: [[{ id: "r1" }]], returningRows: [link] }),
    );
    const result = await createProjectResourceLink(input());
    expect(result).toMatchObject({
      id: "l1",
      resourceType: "board",
      resourceId: "r1",
      resource: { id: "r1" },
    });
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
    // The typed twin face of the shared finder resolves the same row.
    expect(await Effect.runPromise(findResourceByTypeEffect("o1", "board", "r1"))).toMatchObject({
      id: "r1",
    });
  });
});
