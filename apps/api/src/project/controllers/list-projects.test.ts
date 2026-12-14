import { beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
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
const listProjectsForOrganization = vi.hoisted(() =>
  vi.fn(async () => [] as unknown[]),
);

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listProjectsForOrganization,
    listProjectsForOrganizationEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          listProjectsForOrganization(
            ...(args as [string, boolean, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
  };
});

vi.mock("../../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getResourcePrivileges: vi.fn(
      async () => privileges,
    ),
  };
});

import listProjects from "./list-projects";

describe("listProjects parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    state.set(fakeDb({}));
  });

  it("attaches viewerPrivilege and drops non-viewers", async () => {
    listProjectsForOrganization.mockResolvedValue([
      { id: "p1", name: "One" },
      { id: "p2", name: "Two" },
    ]);
    privileges.set("p1", "view");
    privileges.set("p2", "none");
    const projects = await listProjects("o1", "u1");
    expect(projects).toEqual([{ id: "p1", name: "One", viewerPrivilege: "view" }]);
    expect(listProjectsForOrganization).toHaveBeenCalledWith(
      "o1",
      false,
      "u1",
    );
  });

  it("includeArchived passes through to the projection", async () => {
    listProjectsForOrganization.mockResolvedValue([]);
    expect(await listProjects("o1", "u1", true)).toEqual([]);
    expect(listProjectsForOrganization).toHaveBeenCalledWith(
      "o1",
      true,
      "u1",
    );
  });
});
