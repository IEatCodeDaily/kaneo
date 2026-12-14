import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getActingOctokit: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getActingOctokit: (...args: unknown[]) =>
    Effect.runPromise(mocks.getActingOctokit(...args)),
  getActingOctokitEffect: mocks.getActingOctokit,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("github-pull-request-reviews parity", () => {
  it("lists submitted reviews and inline comments, filtering PENDING", async () => {
    const listReviews = vi.fn().mockResolvedValue({
      data: [
        {
          id: 1,
          state: "APPROVED",
          body: "lgtm",
          submitted_at: "2026-01-01",
          user: { login: "r", avatar_url: "a" },
          html_url: "u1",
        },
        {
          id: 2,
          state: "PENDING",
          body: "draft",
          submitted_at: null,
          user: null,
          html_url: null,
        },
      ],
    });
    const listReviewComments = vi.fn().mockResolvedValue({
      data: [
        {
          id: 9,
          body: "nit",
          path: "a.ts",
          line: 3,
          original_line: 4,
          side: "RIGHT",
          created_at: "2026-01-01",
          user: { login: "r", avatar_url: "a" },
          html_url: "u9",
          in_reply_to_id: null,
        },
      ],
    });
    mocks.getActingOctokit.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: { rest: { pulls: { listReviews, listReviewComments } } },
        actedAsUser: true,
      }),
    );

    const { listGitHubPullRequestReviews } = await import(
      "./github-pull-request-reviews"
    );
    const result = await listGitHubPullRequestReviews({
      repoId: "r1",
      number: 5,
      userId: "u1",
    });
    expect(result.reviews).toEqual([
      {
        id: 1,
        state: "APPROVED",
        body: "lgtm",
        submittedAt: "2026-01-01",
        authorLogin: "r",
        authorAvatarUrl: "a",
        url: "u1",
      },
    ]);
    expect(result.comments).toEqual([
      {
        id: 9,
        body: "nit",
        path: "a.ts",
        line: 3,
        side: "RIGHT",
        createdAt: "2026-01-01",
        authorLogin: "r",
        authorAvatarUrl: "a",
        url: "u9",
        inReplyToId: null,
      },
    ]);
  });

  it("400s when a non-approve review has no comment", async () => {
    const { createGitHubPullRequestReview } = await import(
      "./github-pull-request-reviews"
    );
    const error = await failureOf(() =>
      createGitHubPullRequestReview({
        repoId: "r1",
        number: 5,
        event: "REQUEST_CHANGES",
        body: "  ",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "A comment is required unless you are approving.",
    );
  });

  it("403s when the member has no delegated GitHub identity", async () => {
    mocks.getActingOctokit.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: { rest: { pulls: { createReview: vi.fn() } } },
        actedAsUser: false,
      }),
    );
    const { createGitHubPullRequestReview } = await import(
      "./github-pull-request-reviews"
    );
    const error = await failureOf(() =>
      createGitHubPullRequestReview({
        repoId: "r1",
        number: 5,
        event: "APPROVE",
        body: undefined,
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(403);
    expect(error?.message).toBe(
      "Connect your GitHub account before submitting reviews so the review is attributed to you.",
    );
  });

  it("submits the review as the acting member", async () => {
    const createReview = vi.fn().mockResolvedValue({
      data: { id: 3, state: "APPROVED", html_url: "u3" },
    });
    mocks.getActingOctokit.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: { rest: { pulls: { createReview } } },
        actedAsUser: true,
      }),
    );
    const { createGitHubPullRequestReview } = await import(
      "./github-pull-request-reviews"
    );
    const result = await createGitHubPullRequestReview({
      repoId: "r1",
      number: 5,
      event: "APPROVE",
      body: undefined,
      userId: "u1",
    });
    expect(result).toEqual({ id: 3, state: "APPROVED", url: "u3" });
    expect(createReview).toHaveBeenCalledWith(
      expect.objectContaining({ event: "APPROVE" }),
    );
  });

  it("replies to an inline review comment thread", async () => {
    const createReply = vi
      .fn()
      .mockResolvedValue({ data: { id: 11, html_url: "u11" } });
    mocks.getActingOctokit.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: {
          rest: { pulls: { createReplyForReviewComment: createReply } },
        },
        actedAsUser: false,
      }),
    );
    const { replyToGitHubReviewComment } = await import(
      "./github-pull-request-reviews"
    );
    const result = await replyToGitHubReviewComment({
      repoId: "r1",
      number: 5,
      commentId: 9,
      body: "done",
      userId: "u1",
    });
    expect(result).toEqual({ id: 11, url: "u11" });
  });
});
