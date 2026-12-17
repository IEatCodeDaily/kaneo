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

import {
  getAssignmentNotificationRecipientIds,
  getTaskNotificationContext,
  getTaskNotificationRecipientIds,
  mergeTaskNotificationRecipientIds,
} from "./task-notification-recipients";

describe("task notification recipients", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  describe("mergeTaskNotificationRecipientIds (pure)", () => {
    it("merges participants, direct users, followers and assignee, minus the actor", () => {
      expect(
        mergeTaskNotificationRecipientIds({
          actorId: "actor",
          assigneeId: "assignee",
          participantIds: ["p1", "p2"],
          directUserIds: ["p2", "d1", null, undefined],
          followerIds: ["f1", "p1"],
        }),
      ).toEqual(["p1", "p2", "d1", "f1", "assignee"]);
    });

    it("drops the actor even when they appear in every channel", () => {
      expect(
        mergeTaskNotificationRecipientIds({
          actorId: "actor",
          assigneeId: "actor",
          participantIds: ["actor"],
          directUserIds: ["actor"],
          followerIds: ["actor"],
        }),
      ).toEqual([]);
    });
  });

  describe("getAssignmentNotificationRecipientIds (pure)", () => {
    it("returns the new assignee unless it is the actor", () => {
      expect(
        getAssignmentNotificationRecipientIds({
          actorId: "u1",
          newAssigneeId: "u2",
        }),
      ).toEqual(["u2"]);
      expect(
        getAssignmentNotificationRecipientIds({
          actorId: "u1",
          newAssigneeId: "u1",
        }),
      ).toEqual([]);
      expect(getAssignmentNotificationRecipientIds({ actorId: "u1" })).toEqual(
        [],
      );
    });
  });

  describe("getTaskNotificationRecipientIds", () => {
    it("merges assignee, participants and followers from the three queries", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [{ assigneeId: "assignee" }],
            [{ userId: "p1" }, { userId: "p2" }],
            [{ userId: "f1" }],
          ],
        }),
      );
      const recipients = await getTaskNotificationRecipientIds({
        taskId: "t1",
        actorId: "actor",
        directUserIds: ["p2", null],
      });
      expect(recipients).toEqual(["p1", "p2", "f1", "assignee"]);
    });

    it("returns an empty list when the task is missing", async () => {
      state.set(fakeDb({ selectQueue: [[], [], []] }));
      const recipients = await getTaskNotificationRecipientIds({
        taskId: "t-missing",
        actorId: "actor",
      });
      expect(recipients).toEqual([]);
    });
  });

  describe("getTaskNotificationContext", () => {
    it("returns the task context row", async () => {
      const context = {
        title: "Fix the thing",
        number: 7,
        boardId: "b1",
        organizationId: "o1",
      };
      state.set(fakeDb({ selectQueue: [[context]] }));
      expect(await getTaskNotificationContext("t1")).toEqual(context);
    });

    it("returns null when the task is missing", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      expect(await getTaskNotificationContext("t-missing")).toBeNull();
    });
  });
});
