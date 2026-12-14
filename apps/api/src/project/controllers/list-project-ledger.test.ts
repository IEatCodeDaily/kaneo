import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listProjects: vi.fn(),
  projectInitiatives: vi.fn(),
  listProjectMilestonesMap: vi.fn(),
}));

vi.mock("./list-projects", () => ({
  default: mocks.listProjects,
  listProjectsEffect: (...args: unknown[]) =>
    Effect.tryPromise({
      try: () =>
        mocks.listProjects(
          ...(args as [string, string, boolean]),
        ) as Promise<unknown>,
      catch: (error) => error,
    }),
}));
vi.mock("../../initiative/projection", () => ({
  projectInitiatives: mocks.projectInitiatives,
}));
vi.mock("../project-projection", () => ({
  listProjectMilestonesMap: mocks.listProjectMilestonesMap,
  listProjectMilestonesMapEffect: (...args: unknown[]) =>
    Effect.tryPromise({
      try: () =>
        mocks.listProjectMilestonesMap(
          ...(args as [string, string[], string]),
        ) as Promise<unknown>,
      catch: (error) => error,
    }),
}));

import { Effect } from "effect";
import listProjectLedger from "./list-project-ledger";

const share = (completed: number, eligible: number) => ({
  completed,
  eligible,
  percent: eligible === 0 ? null : (completed / eligible) * 100,
});
const milestone = (
  id: string,
  projectId: string,
  completedAt: Date | null,
  eligible = 0,
) => ({
  id,
  projectId,
  name: `Milestone ${id}`,
  description: "not for the list",
  targetDate: "2026-12-08",
  rank: 0,
  completedAt,
  completedBy: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  progress: share(0, eligible),
});

describe("listProjectLedger", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listProjects.mockResolvedValue([
      { id: "p-1", name: "One", progress: share(1, 2) },
      { id: "p-2", name: "Two", progress: share(2, 2) },
      { id: "p-3", name: "Three", progress: share(0, 0) },
    ]);
    mocks.projectInitiatives.mockResolvedValue(
      new Map([["p-1", { id: "i-1", name: "Init", slug: "init" }]]),
    );
    mocks.listProjectMilestonesMap.mockResolvedValue(
      new Map([
        [
          "p-1",
          [
            milestone("done", "p-1", new Date("2026-02-01T00:00:00.000Z")),
            milestone("next", "p-1", null, 5),
            milestone("later", "p-1", null),
          ],
        ],
        [
          "p-2",
          [milestone("only", "p-2", new Date("2026-02-01T00:00:00.000Z"))],
        ],
        ["p-3", []],
      ]),
    );
  });

  it("adds the initiative and the first open milestone by rank to each project, and keeps the rest of the row", async () => {
    const rows = await listProjectLedger("org-1", "user-1", false);

    expect(rows.map((row) => row.id)).toEqual(["p-1", "p-2", "p-3"]);
    expect(rows[0]).toMatchObject({
      name: "One",
      progress: share(1, 2),
      initiative: { id: "i-1", name: "Init", slug: "init" },
      nextMilestone: {
        id: "next",
        name: "Milestone next",
        targetDate: "2026-12-08",
        progress: share(0, 5),
      },
    });
    // only what the Ledger reads of a milestone leaves the server
    expect(Object.keys(rows[0]?.nextMilestone ?? {}).sort()).toEqual([
      "id",
      "name",
      "progress",
      "targetDate",
    ]);
  });

  it("gives null for no initiative, and null when every milestone is complete or there are none", async () => {
    const rows = await listProjectLedger("org-1", "user-1", false);

    expect(rows[1]).toMatchObject({ initiative: null, nextMilestone: null });
    expect(rows[2]).toMatchObject({ initiative: null, nextMilestone: null });
  });

  it("loads initiatives and milestones once for all projects, never per project", async () => {
    await listProjectLedger("org-1", "user-1", true);

    expect(mocks.listProjects).toHaveBeenCalledOnce();
    expect(mocks.listProjects).toHaveBeenCalledWith("org-1", "user-1", true);
    expect(mocks.projectInitiatives).toHaveBeenCalledOnce();
    expect(mocks.projectInitiatives).toHaveBeenCalledWith(
      "org-1",
      ["p-1", "p-2", "p-3"],
      "user-1",
    );
    expect(mocks.listProjectMilestonesMap).toHaveBeenCalledOnce();
    expect(mocks.listProjectMilestonesMap).toHaveBeenCalledWith(
      "org-1",
      ["p-1", "p-2", "p-3"],
      "user-1",
    );
  });
});
