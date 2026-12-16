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

vi.mock("../../repo/controllers/manage-github-repo", async () => {
  const { Effect } = await import("effect");
  return {
    createGitHubItemCommentEffect: vi.fn(() => Effect.succeed(undefined)),
    createGitHubItemComment: vi.fn(async () => undefined),
  };
});

vi.mock("../../task/controllers/ensure-task-followers", async () => {
  const { Effect } = await import("effect");
  return {
    ensureTaskFollowersEffect: vi.fn(() => Effect.succeed(undefined)),
    default: vi.fn(async () => undefined),
  };
});

vi.mock("../../notification/controllers/create-notification", async () => {
  const { Effect } = await import("effect");
  return {
    createNotificationEffect: vi.fn(() => Effect.succeed({ id: "n" })),
    default: vi.fn(async () => ({ id: "n" })),
  };
});

import { publishEvent } from "../../events";
import { createNotificationEffect } from "../../notification/controllers/create-notification";
import { createGitHubItemCommentEffect } from "../../repo/controllers/manage-github-repo";
import { ensureTaskFollowersEffect } from "../../task/controllers/ensure-task-followers";
import createComment from "./create-comment";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const activityRow = { id: "a1", taskId: "t1", type: "comment", userId: "u1" };

const taskRow = {
  assigneeId: "assignee",
  boardId: "b1",
  title: "Fix it",
  organizationId: "o1",
};

const fullFlow = () =>
  state.set(
    fakeDb({
      returningRows: [activityRow],
      selectQueue: [
        [{ name: "Author" }],
        [taskRow],
        [{ repoId: "r1", number: 5 }],
        [],
        [{ assigneeId: "assignee" }],
        [{ userId: "p1" }],
        [],
      ],
    }),
  );

describe("createComment parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("500s when the activity insert resolves empty", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() => createComment("t1", "u1", "hello"));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create activity");
  });

  it("publishes, syncs to GitHub, follows and notifies on the full flow", async () => {
    fullFlow();
    const result = await createComment(
      "t1",
      "u1",
      'hello <kaneo-mention id="u2">',
    );
    expect(result).toEqual(activityRow);
    expect(publishEvent).toHaveBeenCalledWith(
      "comment.created",
      expect.objectContaining({
        id: "a1",
        comment: 'hello <kaneo-mention id="u2">',
        authorName: "Author",
        boardId: "b1",
      }),
    );
    expect(createGitHubItemCommentEffect).toHaveBeenCalledWith({
      repoId: "r1",
      number: 5,
      body: 'hello <kaneo-mention id="u2">',
      userId: "u1",
    });
    expect(ensureTaskFollowersEffect).toHaveBeenCalledWith({
      taskId: "t1",
      userIds: ["u1", "u2"],
    });
    const mentionCalls = vi.mocked(createNotificationEffect).mock.calls;
    expect(
      mentionCalls.filter(([input]) => input.type === "task_mention"),
    ).toHaveLength(1);
    expect(
      mentionCalls.filter(([input]) => input.type === "task_mention")[0]?.[0],
    ).toMatchObject({
      userId: "u2",
      eventData: expect.objectContaining({ taskTitle: "Fix it" }),
    });
    const commentCalls = mentionCalls.filter(
      ([input]) => input.type === "task_comment",
    );
    expect(commentCalls.map(([input]) => input.userId).sort()).toEqual([
      "assignee",
      "p1",
    ]);
    expect(commentCalls[0]?.[0]).toMatchObject({
      eventData: expect.objectContaining({
        commenterName: "Author",
        commentPreview: 'hello <kaneo-mention id="u2">'.slice(0, 160),
      }),
    });
  });

  it("skips the GitHub comment when an external issue link already exists", async () => {
    state.set(
      fakeDb({
        returningRows: [activityRow],
        selectQueue: [
          [{ name: "Author" }],
          [taskRow],
          [{ repoId: "r1", number: 5 }],
          [{ id: "link1" }],
          [{ assigneeId: null }],
          [],
          [],
        ],
      }),
    );
    await createComment("t1", "u1", "hello");
    expect(createGitHubItemCommentEffect).not.toHaveBeenCalled();
  });

  it("skips publishEvent when the task is missing", async () => {
    state.set(
      fakeDb({
        returningRows: [activityRow],
        selectQueue: [[{ name: "Author" }], [], [], [], [], [], []],
      }),
    );
    const result = await createComment("t1", "u1", "hello");
    expect(result).toEqual(activityRow);
    expect(publishEvent).not.toHaveBeenCalled();
    expect(vi.mocked(createNotificationEffect).mock.calls).toHaveLength(0);
  });
});
