import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

const privileges = vi.hoisted(() => new Map<string, string>());
const projection = vi.hoisted(() => ({
  bySlug: vi.fn(async (..._: unknown[]) => null as unknown),
  byId: vi.fn(async (..._: unknown[]) => null as unknown),
  initiative: vi.fn(async (..._: unknown[]) => null as unknown),
}));

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    findProjectBySlug: projection.bySlug,
    findProjectBySlugEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          projection.bySlug(
            ...(args as [string, string, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
    findProjectById: projection.byId,
    findProjectByIdEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          projection.byId(
            ...(args as [string, string, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
  };
});

vi.mock("../../initiative/projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    projectInitiative: projection.initiative,
  };
});

vi.mock("../../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getResourcePrivilege: vi.fn(
      async (input: { resourceId: string }) =>
        privileges.get(input.resourceId) ?? "none",
    ),
  };
});

import resolveProject from "./resolve-project";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("resolveProject parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projection.bySlug.mockResolvedValue(null);
    projection.byId.mockResolvedValue(null);
    projection.initiative.mockResolvedValue(null);
    privileges.clear();
    privileges.set("p1", "view");
    state.set(fakeDb({}));
  });

  it("identical 404 for missing, invisible and denied slugs", async () => {
    // Nothing matches.
    state.set(fakeDb({ selectQueue: [[]] }));
    const missing = await failureOf(() => resolveProject("o1", "nope", "u1"));
    expect(missing?.status ?? missing?.constructor?.status).toBe(404);
    expect(missing?.message).toBe("Project not found");

    // Alias hit but the project itself is not visible.
    state.set(fakeDb({ selectQueue: [[{ projectId: "p1" }]] }));
    const aliasGhost = await failureOf(() =>
      resolveProject("o1", "ghost", "u1"),
    );
    expect(aliasGhost?.status ?? aliasGhost?.constructor?.status).toBe(404);

    // Canonical hit but privilege denies view.
    state.set(fakeDb({}));
    projection.bySlug.mockResolvedValue({ id: "p1" });
    privileges.set("p1", "none");
    const denied = await failureOf(() => resolveProject("o1", "plan", "u1"));
    expect(denied?.status ?? denied?.constructor?.status).toBe(404);
    expect(denied?.message).toBe("Project not found");
  });

  it("canonical match: viewerPrivilege + initiative, no alias flag", async () => {
    const project = { id: "p1", slug: "Plan" };
    projection.bySlug.mockResolvedValue(project);
    projection.initiative.mockResolvedValue({ id: "i1" });
    const resolved = await resolveProject("o1", "PLAN", "u1");
    expect(resolved).toEqual({
      id: "p1",
      slug: "Plan",
      viewerPrivilege: "view",
      initiative: { id: "i1" },
      usedSlugAlias: false,
    });
    expect(projection.bySlug).toHaveBeenCalledWith("o1", "plan", "u1");
  });

  it("alias match: resolves by id with usedSlugAlias", async () => {
    state.set(fakeDb({ selectQueue: [[{ projectId: "p1" }]] }));
    projection.byId.mockResolvedValue({ id: "p1", slug: "real" });
    const resolved = await resolveProject("o1", "old-slug", "u1");
    expect(resolved).toMatchObject({ id: "p1", usedSlugAlias: true });
    expect(projection.byId).toHaveBeenCalledWith("o1", "p1", "u1");
  });
});
