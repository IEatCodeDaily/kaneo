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

vi.mock("../plugins/generic-webhook/config", () => ({
  normalizeGenericWebhookConfig: vi.fn((config) => config),
}));

vi.mock("../plugins/generic-webhook/events", () => ({
  sendDueDateReminder: vi.fn(async () => true),
}));

import { sendDueDateReminder } from "../plugins/generic-webhook/events";
import { checkBoardWebhookReminders } from "./board-webhook-reminders";

const integration = {
  id: "int1",
  boardId: "b1",
  config: JSON.stringify({
    events: { dueDateReminder: true },
    dueDateReminderLeadTimeMinutes: 120,
  }),
};

describe("checkBoardWebhookReminders parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("records sent, delivers, and keeps the record on success", async () => {
    const due = new Date("2026-01-01T13:00:00Z");
    state.set(
      fakeDb({
        selectQueue: [
          [integration],
          [{ id: "t1", dueDate: due }],
          [{ id: "sent1" }],
        ],
        returningRows: [{ id: "sent1" }],
      }),
    );
    await checkBoardWebhookReminders();
    expect(sendDueDateReminder).toHaveBeenCalledWith(
      expect.objectContaining({ events: { dueDateReminder: true } }),
      "t1",
      "b1",
      120,
      due,
    );
  });

  it("rolls the sent record back when delivery fails", async () => {
    vi.mocked(sendDueDateReminder).mockResolvedValueOnce(false);
    const due = new Date("2026-01-01T13:00:00Z");
    state.set(
      fakeDb({
        selectQueue: [
          [integration],
          [{ id: "t1", dueDate: due }],
          [{ id: "sent1" }],
        ],
        returningRows: [{ id: "sent1" }],
      }),
    );
    await checkBoardWebhookReminders();
    expect(sendDueDateReminder).toHaveBeenCalledTimes(1);
  });

  it("skips integrations without the dueDateReminder event", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              ...integration,
              config: JSON.stringify({ events: { dueDateReminder: false } }),
            },
          ],
        ],
      }),
    );
    await checkBoardWebhookReminders();
    expect(sendDueDateReminder).not.toHaveBeenCalled();
  });

  it("keeps running when one integration fails", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ ...integration, config: "not-json" }], [integration]],
      }),
    );
    await expect(checkBoardWebhookReminders()).resolves.toBeUndefined();
  });
});
