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

vi.mock("../../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

vi.mock("../../notification-preferences/delivery", () => ({
  deliverNotification: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import { deliverNotification } from "../../notification-preferences/delivery";
import createNotification from "./create-notification";

const notificationRow = {
  id: "n1",
  userId: "u1",
  type: "task_comment",
  title: null,
  content: null,
  eventData: null,
  resourceId: null,
  resourceType: null,
  isRead: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("createNotification parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns null without inserting when the mapped preference is disabled", async () => {
    state.set(
      fakeDb({
        query: {
          userNotificationPreferenceTable: {
            first: { taskCommentEnabled: false },
          },
        },
      }),
    );
    const result = await createNotification({
      userId: "u1",
      type: "task_comment",
    });
    expect(result).toBeNull();
    expect(publishEvent).not.toHaveBeenCalled();
    expect(deliverNotification).not.toHaveBeenCalled();
  });

  it("creates a notification and fires publish + delivery when preferences allow", async () => {
    state.set(
      fakeDb({
        query: {
          userNotificationPreferenceTable: {
            first: { taskCommentEnabled: true },
          },
        },
        returningRows: [notificationRow],
      }),
    );
    const result = await createNotification({
      userId: "u1",
      type: "task_comment",
      content: "hello",
    });
    expect(result).toEqual(notificationRow);
    expect(publishEvent).toHaveBeenCalledWith("notification.created", {
      notificationId: "n1",
      userId: "u1",
    });
    expect(deliverNotification).toHaveBeenCalledWith("n1");
  });

  it("creates without a preference read when the type maps to no preference key", async () => {
    state.set(fakeDb({ returningRows: [notificationRow] }));
    const result = await createNotification({ userId: "u1", type: "info" });
    expect(result).toEqual(notificationRow);
    expect(publishEvent).toHaveBeenCalledTimes(1);
    expect(deliverNotification).toHaveBeenCalledWith("n1");
  });

  it("creates when no preference row exists (missing preference does not block)", async () => {
    state.set(
      fakeDb({
        query: { userNotificationPreferenceTable: { first: undefined } },
        returningRows: [notificationRow],
      }),
    );
    const result = await createNotification({
      userId: "u1",
      type: "task_status_changed",
    });
    expect(result).toEqual(notificationRow);
    expect(publishEvent).toHaveBeenCalledTimes(1);
  });

  it("returns undefined without publish when the insert resolves empty", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const result = await createNotification({ userId: "u1", type: "info" });
    expect(result).toBeUndefined();
    expect(publishEvent).not.toHaveBeenCalled();
    expect(deliverNotification).not.toHaveBeenCalled();
  });
});
