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

vi.mock("../notification/controllers/create-notification", async () => {
  const { Effect } = await import("effect");
  return {
    createNotificationEffect: vi.fn(() => Effect.succeed({ id: "n" })),
    default: vi.fn(async () => ({ id: "n" })),
  };
});

import { createNotificationEffect } from "../notification/controllers/create-notification";
import { checkDueDateReminders } from "./due-date-reminders";

describe("checkDueDateReminders parity", () => {
  beforeEach(() => {
    vi.mocked(createNotificationEffect).mockClear();
    vi.mocked(createNotificationEffect).mockImplementation(
      () =>
        Effect.succeed({ id: "n" }) as unknown as ReturnType<
          typeof createNotificationEffect
        >,
    );
    state.set(fakeDb({}));
  });

  it("records the reminder first and notifies with the overdue shape", async () => {
    const due = new Date("2026-01-01T11:55:00Z");
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "t1",
              title: "Fix it",
              userId: "u2",
              dueDate: due,
              boardId: "b1",
              leadTimeMinutes: null,
            },
          ],
        ],
        returningRows: [{ id: "sent1" }],
      }),
    );
    await checkDueDateReminders();
    expect(createNotificationEffect).toHaveBeenCalledWith({
      userId: "u2",
      type: "task_overdue",
      eventData: {
        taskTitle: "Fix it",
        reminderType: "overdue",
        leadTimeMinutes: 1440,
        dueDate: due.toISOString(),
      },
      resourceId: "t1",
      resourceType: "task",
    });
  });

  it("notifies with the configured_before shape and the lead time", async () => {
    const due = new Date("2026-01-01T13:55:00Z");
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "t1",
              title: "Fix it",
              userId: "u2",
              dueDate: due,
              boardId: "b1",
              leadTimeMinutes: 2880,
            },
          ],
        ],
        returningRows: [{ id: "sent1" }],
      }),
    );
    await checkDueDateReminders();
    expect(createNotificationEffect).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "due_date_reminder",
        eventData: expect.objectContaining({
          reminderType: "configured_before",
          leadTimeMinutes: 2880,
        }),
      }),
    );
  });

  it("skips the notification when the sent-record insert resolves empty", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "t1",
              title: "Fix it",
              userId: "u2",
              dueDate: new Date("2026-01-01T11:55:00Z"),
              boardId: "b1",
              leadTimeMinutes: null,
            },
          ],
        ],
        returningRows: [],
      }),
    );
    await checkDueDateReminders();
    expect(createNotificationEffect).not.toHaveBeenCalled();
  });

  it("skips tasks without an assignee", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "t1",
              title: "Fix it",
              userId: null,
              dueDate: new Date("2026-01-01T11:55:00Z"),
              boardId: "b1",
              leadTimeMinutes: null,
            },
          ],
        ],
        returningRows: [{ id: "sent1" }],
      }),
    );
    await checkDueDateReminders();
    expect(createNotificationEffect).not.toHaveBeenCalled();
  });

  it("keeps running when a window query fails", async () => {
    const failing = {
      select: () => {
        throw new Error("db down");
      },
    };
    state.set(failing);
    await expect(checkDueDateReminders()).resolves.toBeUndefined();
    expect(createNotificationEffect).not.toHaveBeenCalled();
  });
});
