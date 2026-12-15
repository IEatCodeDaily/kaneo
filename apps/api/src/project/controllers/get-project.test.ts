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

const mocks = vi.hoisted(() => ({
  findProjectById: vi.fn(async (..._: unknown[]) => null as unknown),
  projectInitiative: vi.fn(async (..._: unknown[]) => null as unknown),
}));

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    findProjectById: mocks.findProjectById,
    findProjectByIdEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          mocks.findProjectById(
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
    projectInitiative: mocks.projectInitiative,
  };
});

import getProject from "./get-project";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("getProject parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findProjectById.mockResolvedValue(null);
    mocks.projectInitiative.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("404s when the project is not visible", async () => {
    const error = await failureOf(() => getProject("o1", "p1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    expect(mocks.projectInitiative).not.toHaveBeenCalled();
  });

  it("attaches the header's initiative path (null when none)", async () => {
    const initiative = { id: "i1", name: "Init", slug: "init" };
    mocks.findProjectById.mockResolvedValue({ id: "p1", name: "P" });
    mocks.projectInitiative.mockResolvedValue(initiative);
    expect(await getProject("o1", "p1", "u1")).toEqual({
      id: "p1",
      name: "P",
      initiative,
    });
    expect(mocks.projectInitiative).toHaveBeenCalledWith("o1", "p1", "u1");

    mocks.findProjectById.mockResolvedValue({ id: "p1", name: "P" });
    mocks.projectInitiative.mockResolvedValue(null);
    expect(await getProject("o1", "p1", "u1")).toEqual({
      id: "p1",
      name: "P",
      initiative: null,
    });
  });
});
