import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  resolveTargetStatus: vi.fn(),
  publishEvent: vi.fn(),
}));

vi.mock("../../plugins/github/utils/resolve-column", () => ({
  resolveTargetStatus: mocks.resolveTargetStatus,
}));

vi.mock("../../events", () => ({ publishEvent: mocks.publishEvent }));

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

import syncFollowerStatusForIssue from "./sync-follower-status-for-issue";

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
});

describe("syncFollowerStatusForIssue parity", () => {
  it("moves each follower to its board's target status and publishes events", async () => {
    mocks.resolveTargetStatus
      .mockResolvedValueOnce("done")
      .mockResolvedValueOnce("done");
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              taskId: "t1",
              boardId: "b1",
              status: "in-progress",
              title: "T1",
              userId: "u1",
            },
            {
              taskId: "t2",
              boardId: "b2",
              status: "done",
              title: "T2",
              userId: null,
            },
          ],
        ],
        returningRows: [
          {
            id: "t1",
            boardId: "b1",
            status: "done",
            title: "T1",
            userId: "u1",
          },
        ],
        query: {
          columnTable: { first: { id: "c9" } },
        },
      }),
    );
    const updated = await syncFollowerStatusForIssue({
      owner: "acme",
      repo: "app",
      issueNumber: 1,
      eventType: "closed",
      fallbackStatus: "done",
    });
    expect(updated).toEqual(["t1"]);
    expect(mocks.publishEvent).toHaveBeenCalledWith(
      "task.status_changed",
      expect.objectContaining({ taskId: "t1", newStatus: "done" }),
    );
  });

  it("skips tasks already handled by the integration path", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              taskId: "t1",
              boardId: "b1",
              status: "in-progress",
              title: "T1",
              userId: null,
            },
          ],
        ],
      }),
    );
    const updated = await syncFollowerStatusForIssue({
      owner: "acme",
      repo: "app",
      issueNumber: 1,
      eventType: "reopened",
      fallbackStatus: "in-progress",
      alreadyHandledTaskIds: ["t1"],
    });
    expect(updated).toEqual([]);
    expect(mocks.resolveTargetStatus).not.toHaveBeenCalled();
  });
});
