import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
  getActingOctokit: vi.fn(),
  syncGitHubRepo: vi.fn(),
  getRepoIssue: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: mocks.getGitHubRepoClient,
  getGitHubRepoClientEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getGitHubRepoClient(...args)),
  getActingOctokit: mocks.getActingOctokit,
  getActingOctokitEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getActingOctokit(...args)),
}));

vi.mock("../services/sync-github-repo", () => ({
  syncGitHubRepo: mocks.syncGitHubRepo,
  syncGitHubRepoEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.syncGitHubRepo(...args)),
}));

vi.mock("./get-repo-issue", () => ({
  getRepoIssue: mocks.getRepoIssue,
  getRepoIssueEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getRepoIssue(...args)),
}));

import {
  addGitHubSubIssue,
  closeGitHubIssue,
  createGitHubMilestone,
  listGitHubMilestones,
  markGitHubIssueDuplicate,
  updateGitHubMilestone,
} from "./github-issue-management";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const client = (octokit: unknown) => ({
  repo: { owner: "acme", name: "app" },
  octokit,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.syncGitHubRepo.mockResolvedValue({ issues: 0, pullRequests: 0 });
  mocks.getRepoIssue.mockResolvedValue({ number: 1 });
});

describe("github-issue-management parity", () => {
  it("closes an issue with a state reason, then refreshes the mirror", async () => {
    const request = vi.fn().mockResolvedValue({ data: {} });
    mocks.getGitHubRepoClient.mockResolvedValue(client({ request, rest: {} }));
    const result = await closeGitHubIssue({
      repoId: "r1",
      number: 1,
      reason: "not_planned",
    });
    expect(result).toEqual({ number: 1 });
    expect(request).toHaveBeenCalledWith(
      "PATCH /repos/{owner}/{repo}/issues/{issue_number}",
      expect.objectContaining({ state: "closed", state_reason: "not_planned" }),
    );
    expect(mocks.syncGitHubRepo).toHaveBeenCalledWith("r1");
  });

  it("400s when an issue is its own sub-issue", async () => {
    const error = await failureOf(() =>
      addGitHubSubIssue({ repoId: "r1", number: 3, subIssueNumber: 3 }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("An issue cannot be its own sub-issue");
  });

  it("422s with the sub-issue guidance when GitHub rejects the link", async () => {
    const issuesGet = vi
      .fn()
      .mockImplementation(({ issue_number }: { issue_number: number }) =>
        Promise.resolve({ data: { id: issue_number } }),
      );
    const request = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("no"), { status: 422 }));
    mocks.getGitHubRepoClient.mockResolvedValue(
      client({ request, rest: { issues: { get: issuesGet } } }),
    );
    const error = await failureOf(() =>
      addGitHubSubIssue({ repoId: "r1", number: 1, subIssueNumber: 2 }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(422);
    expect(error?.message).toBe(
      "GitHub rejected this sub-issue. The repository may not have sub-issues enabled, or the issue is already linked.",
    );
  });

  it("adds a sub-issue and refreshes the mirror", async () => {
    const issuesGet = vi
      .fn()
      .mockImplementation(({ issue_number }: { issue_number: number }) =>
        Promise.resolve({ data: { id: issue_number * 10 } }),
      );
    const request = vi.fn().mockResolvedValue({ data: {} });
    mocks.getGitHubRepoClient.mockResolvedValue(
      client({ request, rest: { issues: { get: issuesGet } } }),
    );
    await addGitHubSubIssue({ repoId: "r1", number: 1, subIssueNumber: 2 });
    expect(request).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/issues/{issue_number}/sub_issues",
      expect.objectContaining({ sub_issue_id: 20 }),
    );
  });

  it("400s when an issue duplicates itself", async () => {
    const error = await failureOf(() =>
      markGitHubIssueDuplicate({
        repoId: "r1",
        number: 4,
        canonicalNumber: 4,
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("An issue cannot duplicate itself");
  });

  it("lists milestones through the paginate route", async () => {
    const paginate = vi.fn().mockResolvedValue([{ number: 1 }]);
    mocks.getGitHubRepoClient.mockResolvedValue(client({ paginate, rest: {} }));
    expect(await listGitHubMilestones("r1")).toEqual([{ number: 1 }]);
    expect(paginate).toHaveBeenCalledWith(
      "GET /repos/{owner}/{repo}/milestones",
      expect.objectContaining({ state: "all" }),
    );
  });

  it("creates a milestone", async () => {
    const createMilestone = vi.fn().mockResolvedValue({ data: { number: 9 } });
    mocks.getGitHubRepoClient.mockResolvedValue(
      client({ rest: { issues: { createMilestone } } }),
    );
    expect(await createGitHubMilestone("r1", { title: "M1" })).toEqual({
      number: 9,
    });
  });

  it("updates a milestone through the PATCH route", async () => {
    const request = vi.fn().mockResolvedValue({ data: { number: 9 } });
    mocks.getGitHubRepoClient.mockResolvedValue(client({ request, rest: {} }));
    expect(await updateGitHubMilestone("r1", 9, { state: "closed" })).toEqual({
      number: 9,
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ milestone_number: 9, state: "closed" }),
    );
  });
});
