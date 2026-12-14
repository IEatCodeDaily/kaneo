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
import updateProjectResourceLink from "./update-project-resource-link";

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
  linkId: "l1",
  userId: "u1",
  relationship: "dependency" as const,
  label: " L ",
  note: null,
  rank: 1,
  ...extra,
});

// findLink probes board → repo → table; a board-link hit consumes one select.
const foundState = () =>
  state.set(
    fakeDb({
      selectQueue: [
        [{ id: "l1", boardId: "r1" }], // board link probe → hit
        [{ id: "r1", name: "B" }], // resource reload
        [
          {
            id: "l1",
            projectId: "p1",
            relationship: "context",
            label: "l",
            note: null,
            rank: 1,
            createdBy: "u1",
            createdAt: new Date("2026-01-01T00:00:00Z"),
          },
        ], // link reload
      ],
      returningRows: [],
    }),
  );

describe("updateProjectResourceLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    privileges.set("p1", "edit");
    privileges.set("r1", "view");
    foundState();
  });

  it("404s when the link is missing", async () => {
    state.set(fakeDb({ selectQueue: [[], [], []] }));
    const error = await failureOf(() => updateProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource link not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the linked resource is no longer viewable", async () => {
    privileges.set("r1", "none");
    const error = await failureOf(() => updateProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource link not found");
  });

  it("404s when the resource vanished between checks", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "l1", boardId: "r1" }],
          [], // resource reload misses
        ],
      }),
    );
    const error = await failureOf(() => updateProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
  });

  it("404s when the link vanished before the final read", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "l1", boardId: "r1" }],
          [{ id: "r1", name: "B" }],
          [], // link reload misses
        ],
      }),
    );
    const error = await failureOf(() => updateProjectResourceLink(input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
  });

  it("updates metadata, publishes and returns the shaped projection", async () => {
    const result = await updateProjectResourceLink(input());
    expect(result).toMatchObject({
      id: "l1",
      resourceType: "board",
      resourceId: "r1",
      relationship: "context",
      label: "l",
      rank: 1,
    });
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
