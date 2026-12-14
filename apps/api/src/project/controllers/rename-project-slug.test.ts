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

vi.mock("../../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

const findProjectById = vi.hoisted(() => vi.fn(async () => null as unknown));

vi.mock("../../identity/rename-identity", async () => {
  const { Effect } = await import("effect");
  return {
    renameProjectSlugEffect: vi.fn(() => Effect.succeed(undefined)),
  };
});
vi.mock("../project-projection", () => ({ findProjectById }));

import { publishEvent } from "../../events";
import { renameProjectSlugEffect } from "../../identity/rename-identity";
import renameProjectSlugController from "./rename-project-slug";

describe("renameProjectSlug parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findProjectById.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("renames, publishes and returns the reloaded project", async () => {
    const project = { id: "p1", slug: "new-slug" };
    findProjectById.mockResolvedValue(project);
    expect(
      await renameProjectSlugController("p1", "o1", "new-slug", "u1"),
    ).toEqual(project);
    expect(renameProjectSlugEffect).toHaveBeenCalledWith(
      "p1",
      "o1",
      "new-slug",
    );
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
