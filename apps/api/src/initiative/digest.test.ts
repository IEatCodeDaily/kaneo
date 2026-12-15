import { Effect } from "effect";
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

const accessIds = vi.hoisted(() => ({
  queue: [] as string[][],
}));

vi.mock("../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listAccessibleResourceIds: vi.fn(async () => accessIds.queue.shift() ?? []),
    getResourcePrivileges: vi.fn(async () => new Map()),
  };
});

vi.mock("../project/project-projection", () => ({
  listProjectMilestonesMap: vi.fn(async () => new Map()),
}));

vi.mock("./projection", () => ({
  projectInitiatives: vi.fn(async () => new Map()),
  projectInitiativesEffect: vi.fn(() => Effect.succeed(new Map())),
}));

import { listProjectMilestonesMap } from "../project/project-projection";
import { workDigest } from "./digest";

const day = 24 * 60 * 60 * 1000;
const now = new Date();
const dateStr = (offsetDays: number) =>
  new Date(now.getTime() + offsetDays * day).toISOString().slice(0, 10);

describe("workDigest parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accessIds.queue = [];
  });

  it("flags no-update work and overdue milestones, ordered initiative-first", async () => {
    accessIds.queue = [["i1"], ["p1", "p2"]];
    state.set(
      fakeDb({
        // The two loadWork fibers run unbounded-concurrent: builders are
        // created in fork order per slot — initiative candidates (q0), then
        // project candidates (q1); the access-check mock resolves in call
        // order, so initiative latest/activity (q2, q3) precede the
        // project's (q4, q5).
        selectQueue: [
          [
            {
              id: "i1",
              name: "Init A",
              slug: "init-a",
              status: "active",
              targetDate: null,
            },
          ],
          [
            {
              id: "p1",
              name: "P1",
              slug: "p1",
              status: "active",
              targetDate: dateStr(-1),
            },
            {
              id: "p2",
              name: "P2",
              slug: "p2",
              status: "started",
              targetDate: null,
            },
          ],
          // initiative latest: none, activity: none
          [],
          [],
          // project latest: p1 has a stale update
          [
            {
              parentId: "p1",
              health: "on-track",
              createdAt: new Date(now.getTime() - 8 * day),
            },
          ],
          [],
        ],
      }),
    );
    vi.mocked(listProjectMilestonesMap).mockResolvedValue(
      new Map([
        [
          "p2",
          [
            {
              id: "m1",
              projectId: "p2",
              name: "M Alpha",
              completedAt: null,
              targetDate: dateStr(-1),
              progress: { eligible: 5, completed: 2 },
            },
          ],
        ],
      ]) as unknown as Map<
        string,
        import("../project/project-projection").ProjectMilestone[]
      >,
    );

    const digest = await workDigest("o1", "u1");

    expect(digest.attention).toHaveLength(4);
    const [i1, p1, p2, milestone] = digest.attention as Array<{
      id: string;
      kind: string;
      reasons: string[];
      openCount?: number;
      projectName?: string | null;
      initiative?: string | null;
    }>;
    expect(i1).toMatchObject({
      id: "i1",
      kind: "initiative",
      reasons: ["no-update"],
    });
    expect(p1).toMatchObject({
      id: "p1",
      kind: "project",
      reasons: ["overdue", "stale"],
      initiative: null,
    });
    expect(p2).toMatchObject({ id: "p2", reasons: ["no-update"] });
    expect(milestone).toMatchObject({
      kind: "milestone",
      id: "m1",
      projectId: "p2",
      reasons: ["overdue"],
      openCount: 3,
    });
    expect(digest.updates).toEqual([]);
  });

  it("surfaces at-risk health as an attention reason", async () => {
    accessIds.queue = [["i1"], []];
    state.set(
      fakeDb({
        // Concurrent loadWork fibers: initiative candidates (q0), project
        // candidates (q1 — empty, its access gate early-returns), then
        // initiative latest (q2) and activity (q3).
        selectQueue: [
          [
            {
              id: "i1",
              name: "Init A",
              slug: "init-a",
              status: "active",
              targetDate: null,
            },
          ],
          [],
          // initiative latest: at-risk, fresh
          [
            {
              parentId: "i1",
              health: "at-risk",
              createdAt: new Date(now.getTime() - 1 * day),
            },
          ],
          [],
        ],
      }),
    );

    const digest = await workDigest("o1", "u1");
    expect(digest.attention).toHaveLength(1);
    expect(digest.attention[0]).toMatchObject({
      id: "i1",
      reasons: ["at-risk"],
    });
  });

  it("merges activity rows into the updates stream, newest first", async () => {
    // initiative sees nothing -> early return -> only the project's selects run
    accessIds.queue = [[], ["p1"]];
    const fresh = new Date(now.getTime() - 1 * day);
    const fresher = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    state.set(
      fakeDb({
        selectQueue: [
          // initiative candidates
          [],
          // project candidates
          [
            {
              id: "p1",
              name: "P1",
              slug: "p1",
              status: "active",
              targetDate: null,
            },
          ],
          // project latest (initiative early-returned before its own queries)
          [],
          // project activity: two updates on p1
          [
            {
              parentId: "p1",
              updateId: "u-old",
              health: "on-track",
              createdAt: fresh,
              content: "older update",
              authorName: "Ann",
            },
            {
              parentId: "p1",
              updateId: "u-new",
              health: "off-track",
              createdAt: fresher,
              content: "newer update",
              authorName: "Bo",
            },
          ],
        ],
      }),
    );

    const digest = await workDigest("o1", "u1");
    expect(digest.updates).toHaveLength(2);
    expect(digest.updates[0]).toMatchObject({ updateId: "u-new", id: "p1" });
    expect(digest.updates[1]).toMatchObject({ updateId: "u-old" });
  });
});
