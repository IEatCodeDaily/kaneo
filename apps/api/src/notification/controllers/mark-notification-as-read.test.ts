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

import markAsRead from "./mark-notification-as-read";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const row = { id: "n1", userId: "u1", type: "info", isRead: true };

describe("markNotificationAsRead parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the updated notification when it exists", async () => {
    state.set(fakeDb({ returningRows: [row] }));
    expect(await markAsRead("n1", "u1")).toEqual(row);
  });

  it("marks as unread when isRead is false", async () => {
    state.set(fakeDb({ returningRows: [{ ...row, isRead: false }] }));
    const result = await markAsRead("n1", "u1", false);
    expect(result).toMatchObject({ isRead: false });
  });

  it("404s when no notification updates", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() => markAsRead("n-missing", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Notification not found");
  });
});
