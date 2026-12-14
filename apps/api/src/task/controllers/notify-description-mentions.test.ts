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

vi.mock("../../notification/controllers/create-notification", () => ({
  default: vi.fn(async () => undefined),
}));

import createNotification from "../../notification/controllers/create-notification";
import { notifyDescriptionMentions } from "./notify-description-mentions";

describe("notifyDescriptionMentions parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("notifies every mentioned user except the author and returns their ids", async () => {
    const mentioned = await notifyDescriptionMentions({
      description:
        'cc <kaneo-mention id="u1"></kaneo-mention> and <kaneo-mention id="u2"></kaneo-mention>, not <kaneo-mention id="actor"></kaneo-mention>',
      actorId: "actor",
      taskId: "t1",
      taskTitle: "Title",
      actorName: "Ada",
      boardId: "b1",
      organizationId: "o1",
    });

    expect(mentioned).toEqual(["u1", "u2"]);
    expect(createNotification).toHaveBeenCalledTimes(2);
    expect(createNotification).toHaveBeenCalledWith({
      userId: "u1",
      type: "task_mention",
      eventData: {
        taskTitle: "Title",
        mentionerName: "Ada",
        boardId: "b1",
        organizationId: "o1",
      },
      resourceId: "t1",
      resourceType: "task",
    });
    // The author is always excluded: mentioning yourself must not ping you.
    expect(createNotification).not.toHaveBeenCalledWith(
      expect.objectContaining({ userId: "actor" }),
    );
  });

  it("notifies nobody when there are no mentions", async () => {
    const mentioned = await notifyDescriptionMentions({
      description: "no one here",
      actorId: "actor",
      taskId: "t1",
    });
    expect(mentioned).toEqual([]);
    expect(createNotification).not.toHaveBeenCalled();
  });
});
