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

import listProjectMilestonesCtrl from "./list-project-milestones";

describe("listProjectMilestonesCtrl parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("is a pass-through of the projection (milestones + progress)", async () => {
    // listProjectMilestonesMap: milestones select, then membership rows select.
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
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
            },
          ],
          [],
        ],
      }),
    );
    const milestones = await listProjectMilestonesCtrl("o1", "p1", "u1");
    expect(milestones).toHaveLength(1);
    expect(milestones[0]).toMatchObject({
      id: "m1",
      progress: { percent: null },
    });
  });

  it("returns [] when the project has no milestones", async () => {
    state.set(fakeDb({ selectQueue: [[], []] }));
    expect(await listProjectMilestonesCtrl("o1", "p1", "u1")).toEqual([]);
  });
});
