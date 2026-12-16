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

import getNotifications from "./get-notifications";

const bareNotification = {
  id: "n1",
  userId: "u1",
  type: "info",
  title: "Hello",
  content: "World",
  eventData: null,
  resourceId: null,
  resourceType: null,
  isRead: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

const boardRow = {
  notification: {
    ...bareNotification,
    id: "n2",
    resourceId: "t1",
    resourceType: "task",
    eventData: { taskTitle: "Stored title" },
  },
  boardId: "b1",
  boardName: "Board",
  boardSlug: "board",
  taskNumber: 12,
  taskTitle: "Live title",
  organizationId: "o1",
  taskStatus: "in_progress",
  taskStatusName: "In Progress",
  taskStatusIcon: "circle",
  taskStatusIsFinal: false,
  flagColor: "#f00",
  flagName: "Blocked",
};

describe("getNotifications parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns notifications without board or organization untouched", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              notification: bareNotification,
              boardId: null,
              organizationId: null,
            },
          ],
        ],
      }),
    );
    const result = await getNotifications("u1");
    expect(result).toEqual([bareNotification]);
  });

  it("enriches task notifications with live board, status and flag data", async () => {
    state.set(fakeDb({ selectQueue: [[boardRow]] }));
    const result = await getNotifications("u1");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "n2",
      eventData: {
        taskTitle: "Live title",
        boardId: "b1",
        boardName: "Board",
        boardSlug: "board",
        taskNumber: 12,
        organizationId: "o1",
        taskStatus: "in_progress",
        taskStatusName: "In Progress",
        taskStatusIcon: "circle",
        taskStatusIsFinal: false,
        flagTypeName: "Blocked",
        flagTypeColor: "#f00",
      },
    });
  });

  it("falls back to the raw task status for the display label when no column exists", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              ...boardRow,
              taskStatusName: null,
              taskStatusIcon: null,
              taskStatusIsFinal: null,
              flagColor: null,
              flagName: null,
            },
          ],
        ],
      }),
    );
    const result = await getNotifications("u1");
    expect(result[0]).toMatchObject({
      eventData: {
        taskStatusName: "in_progress",
        taskStatusIcon: null,
        taskStatusIsFinal: false,
        flagTypeName: null,
        flagTypeColor: null,
      },
    });
  });

  it("prefers live join values, except stored flagTypeName", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              ...boardRow,
              notification: {
                ...boardRow.notification,
                eventData: {
                  boardId: "stored-board",
                  taskStatusName: "stored-label",
                  flagTypeName: "stored-flag",
                },
              },
            },
          ],
        ],
      }),
    );
    const result = await getNotifications("u1");
    expect(result[0]).toMatchObject({
      eventData: {
        boardId: "b1",
        boardName: "Board",
        taskStatusName: "In Progress",
        flagTypeName: "stored-flag",
        flagTypeColor: "#f00",
      },
    });
  });

  it("treats non-object eventData as empty", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              ...boardRow,
              notification: { ...boardRow.notification, eventData: "junk" },
            },
          ],
        ],
      }),
    );
    const result = await getNotifications("u1");
    expect(result[0]).toMatchObject({
      eventData: {
        boardId: "b1",
        taskTitle: "Live title",
        flagTypeName: "Blocked",
      },
    });
  });
});
