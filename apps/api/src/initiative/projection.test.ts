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

const access = vi.hoisted(() => ({
  ids: [] as string[],
  privileges: new Map<string, string>(),
}));

vi.mock("../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listAccessibleResourceIds: vi.fn(async () => access.ids),
    getResourcePrivileges: vi.fn(async () => access.privileges),
  };
});

vi.mock("../project/project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getProjectsProgressMap: vi.fn(async () => new Map()),
    listProjectMilestonesMap: vi.fn(async () => new Map()),
  };
});

import { initiativeSummaries, projectInitiatives } from "./projection";

const day = 24 * 60 * 60 * 1000;
const now = new Date();

describe("initiativeSummaries parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.ids = [];
    access.privileges = new Map();
  });

  it("rolls projects up into totals, health and update faces", async () => {
    access.ids = ["i1"];
    access.privileges = new Map([
      ["pj1", "view"],
      ["pj2", "view"],
    ]);
    state.set(
      fakeDb({
        selectQueue: [
          // candidates
          [
            {
              initiative: {
                id: "i1",
                name: "Init A",
                slug: "init-a",
                organizationId: "o1",
                status: "active",
                archivedAt: null,
              },
              ownerName: "Ann",
              leadTeamName: null,
            },
          ],
          // project memberships
          [
            {
              initiativeId: "i1",
              id: "pj1",
              name: "P1",
              slug: "p1",
              summary: null,
              status: "completed",
              priority: null,
              startDate: null,
              targetDate: null,
              leadUserName: null,
              archivedAt: null,
            },
            {
              initiativeId: "i1",
              id: "pj2",
              name: "P2",
              slug: "p2",
              summary: null,
              status: "started",
              priority: null,
              startDate: null,
              targetDate: null,
              leadUserName: "Bo",
              archivedAt: null,
            },
          ],
          // latest initiative updates
          [
            {
              initiativeId: "i1",
              health: "on-track",
              createdAt: new Date(now.getTime() - 1 * day),
            },
          ],
          // latest project health
          [{ id: "pj2", health: "at-risk" }],
        ],
      }),
    );

    const summaries = await initiativeSummaries("o1", "u1");
    expect(summaries).toHaveLength(1);
    const summary = summaries[0] as {
      id: string;
      latestUpdate: unknown;
      rollup: Record<string, unknown>;
      projects: Array<Record<string, unknown>>;
    };
    expect(summary.id).toBe("i1");
    expect(summary.latestUpdate).toMatchObject({ health: "on-track" });
    expect(summary.rollup).toMatchObject({
      total: 2,
      completed: 1,
      active: 1,
      atRisk: 1,
      milestones: { completed: 0, total: 0 },
    });
    expect(summary.projects[0]).toMatchObject({
      id: "pj1",
      viewerPrivilege: "view",
    });
    expect(summary.projects[1]).toMatchObject({
      id: "pj2",
      health: "at-risk",
      leadUserName: "Bo",
    });
  });

  it("returns an empty list when the viewer sees nothing", async () => {
    access.ids = [];
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              initiative: { id: "i1", archivedAt: null },
              ownerName: "Ann",
              leadTeamName: null,
            },
          ],
        ],
      }),
    );
    expect(await initiativeSummaries("o1", "u1")).toEqual([]);
  });
});

describe("projectInitiatives parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.ids = [];
    access.privileges = new Map();
  });

  it("maps only the initiatives the viewer may see", async () => {
    access.ids = ["i1"];
    state.set(
      fakeDb({
        selectQueue: [
          [
            { projectId: "pj1", id: "i1", name: "Init A", slug: "init-a" },
            { projectId: "pj2", id: "i9", name: "Hidden", slug: "hidden" },
          ],
        ],
      }),
    );
    const byProject = await projectInitiatives("o1", ["pj1", "pj2"], "u1");
    expect(byProject.get("pj1")).toEqual({
      id: "i1",
      name: "Init A",
      slug: "init-a",
    });
    expect(byProject.has("pj2")).toBe(false);
  });

  it("returns an empty map without projects", async () => {
    const byProject = await projectInitiatives("o1", [], "u1");
    expect(byProject.size).toBe(0);
  });
});
