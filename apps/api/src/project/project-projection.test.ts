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
  visible: new Set<string>(),
  privilege: "view" as string,
}));

vi.mock("../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listAccessibleResourceIds: vi.fn(async () => [...access.visible]),
    getResourcePrivilege: vi.fn(async () => access.privilege),
  };
});

import {
  findProjectById,
  findProjectBySlug,
  getProjectMilestone,
  getProjectProgress,
  getProjectsProgressMap,
  listProjectMilestones,
  listProjectMilestonesMap,
  listProjectTickets,
  listProjectsForOrganization,
} from "./project-projection";

const membershipRow = (overrides: Record<string, unknown> = {}) => ({
  projectId: "p1",
  taskId: "t1",
  boardId: "b1",
  boardSlug: "eng",
  boardName: "Engineering",
  number: 1,
  title: "T",
  status: "done",
  priority: null,
  archivedAt: null,
  startDate: null,
  dueDate: null,
  deletedAt: null,
  rank: 0,
  addedAt: new Date("2026-01-01T00:00:00Z"),
  addedBy: "u1",
  projectMilestoneId: null,
  ...overrides,
});

const milestoneRow = (overrides: Record<string, unknown> = {}) => ({
  id: "m1",
  projectId: "p1",
  name: "M1",
  description: null,
  targetDate: null,
  rank: 0,
  completedAt: null,
  completedById: null,
  completedByName: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

describe("project-projection parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.visible = new Set(["b1"]);
    access.privilege = "view";
    state.set(fakeDb({}));
  });

  it("listProjectTickets keeps deleted/archived tickets in the list but not in progress", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            membershipRow({ taskId: "t2", rank: 1 }),
            membershipRow({ taskId: "t1", rank: 0 }),
            membershipRow({ taskId: "t3", boardId: "b2", status: "started" }),
            membershipRow({ taskId: "t4", deletedAt: new Date() }),
          ],
        ],
      }),
    );
    access.visible = new Set(["b1"]);
    const { tickets, progress } = await listProjectTickets(
      "o1",
      "p1",
      "u1",
    );
    expect(tickets.map((ticket) => ticket.id)).toEqual(["t1", "t4", "t2"]);
    expect(tickets[0]?.key).toBe("eng-1");
    expect(progress).toEqual({ completed: 2, eligible: 2, percent: 100 });
  });

  it("listProjectTickets: invisible boards contribute nothing", async () => {
    state.set(fakeDb({ selectQueue: [[membershipRow()]] }));
    access.visible = new Set<string>();
    const { tickets, progress } = await listProjectTickets("o1", "p1", "u1");
    expect(tickets).toEqual([]);
    expect(progress).toEqual({ completed: 0, eligible: 0, percent: null });
  });

  it("getProjectProgress + getProjectsProgressMap derive per project", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [membershipRow({ projectId: "p1", status: "done" })],
          [
            membershipRow({ projectId: "p1", status: "done" }),
            membershipRow({ projectId: "p2", status: "started" }),
          ],
        ],
      }),
    );
    expect(await getProjectProgress("o1", "p1", "u1")).toEqual({
      completed: 1,
      eligible: 1,
      percent: 100,
    });
    const map = await getProjectsProgressMap("o1", ["p1", "p2"], "u1");
    expect(map.get("p2")).toEqual({ completed: 0, eligible: 1, percent: 0 });
  });

  it("listProjectMilestonesMap orders milestones and scopes per-milestone progress", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            // Canned rows are post-ORDER BY: rank 0 then rank 1.
            milestoneRow({ id: "m1", rank: 0 }),
            milestoneRow({ id: "m2", rank: 1 }),
          ],
          [
            membershipRow({ projectMilestoneId: "m1", status: "done" }),
            membershipRow({ projectMilestoneId: "m2", status: "started" }),
          ],
        ],
      }),
    );
    const map = await listProjectMilestonesMap("o1", ["p1"], "u1");
    const milestones = map.get("p1") ?? [];
    expect(milestones.map((milestone) => milestone.id)).toEqual(["m1", "m2"]);
    expect(milestones[0]?.progress).toEqual({
      completed: 1,
      eligible: 1,
      percent: 100,
    });
  });

  it("listProjectMilestones + getProjectMilestone read the same projection", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [milestoneRow({ id: "m1", rank: 0 })],
          [],
        ],
      }),
    );
    expect((await listProjectMilestones("o1", "p1", "u1"))[0]?.id).toBe("m1");
    state.set(
      fakeDb({
        selectQueue: [
          [milestoneRow({ id: "m2", rank: 1 })],
          [],
        ],
      }),
    );
    expect(await getProjectMilestone("o1", "p1", "m2", "u1")).toMatchObject({
      id: "m2",
    });
    expect(
      await getProjectMilestone("o1", "p1", "missing", "u1"),
    ).toBeNull();
  });

  it("listProjectMilestonesMap: empty request → empty map, milestone-less project → []", async () => {
    expect(await listProjectMilestonesMap("o1", [], "u1")).toEqual(new Map());
    state.set(fakeDb({ selectQueue: [[], []] }));
    expect(await listProjectMilestones("o1", "p1", "u1")).toEqual([]);
  });

  it("milestone completedBy joins the completing user", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            milestoneRow({
              completedAt: new Date("2026-02-01T00:00:00Z"),
              completedById: "u2",
              completedByName: "U Two",
            }),
          ],
          [],
        ],
      }),
    );
    const [milestone] = await listProjectMilestones("o1", "p1", "u1");
    expect(milestone?.completedBy).toEqual({ id: "u2", name: "U Two" });
  });

  it("findProjectById enriches the row with privilege, progress and null health", async () => {
    // findProjectById: row select, then membership select for progress.
    state.set(fakeDb({ selectQueue: [[{ id: "p1", name: "P" }], []] }));
    const project = await findProjectById("o1", "p1", "u1");
    expect(project).toMatchObject({
      id: "p1",
      viewerPrivilege: "view",
      health: null,
      progress: { completed: 0, eligible: 0, percent: null },
    });
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await findProjectById("o1", "p1", "u1")).toBeNull();
  });

  it("findProjectBySlug matches case-insensitively and 404-slugs return null", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "p1", slug: "Plan" }], []] }));
    const project = await findProjectBySlug("o1", "PLAN", "u1");
    expect(project).toMatchObject({ id: "p1", health: null });
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await findProjectBySlug("o1", "plan", "u1")).toBeNull();
  });

  it("listProjectsForOrganization defaults missing progress entries", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "p1" }, { id: "p2" }],
          [membershipRow({ projectId: "p1", status: "done" })],
        ],
      }),
    );
    const projects = await listProjectsForOrganization("o1", false, "u1");
    expect(projects).toHaveLength(2);
    expect(projects[0]).toMatchObject({
      id: "p1",
      progress: { completed: 1, eligible: 1, percent: 100 },
      health: null,
    });
    expect(projects[1]?.progress).toEqual({
      completed: 0,
      eligible: 0,
      percent: null,
    });
  });
});
