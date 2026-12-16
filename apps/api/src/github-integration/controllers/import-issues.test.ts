import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const dbHolder = { current: {} as unknown };
  const octokitHolder = { current: null as null | Record<string, unknown> };
  const linkManager = {
    findExternalLink: (..._args: unknown[]) =>
      Promise.resolve(null) as Promise<unknown>,
    createExternalLink: (..._args: unknown[]) =>
      Promise.resolve({ id: "el1" }) as Promise<unknown>,
  };
  return {
    getDb: () => dbHolder.current,
    setDb: (value: unknown) => {
      dbHolder.current = value;
    },
    getOctokit: () => octokitHolder.current,
    setOctokit: (value: unknown) => {
      octokitHolder.current = value as Record<string, unknown>;
    },
    linkManager,
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.getDb();
    },
    getDatabase: state.getDb,
  };
});

vi.mock("../../plugins/github/utils/github-app", () => ({
  getInstallationOctokit: () => Promise.resolve(state.getOctokit()),
}));

vi.mock("../../plugins/github/services/link-manager", () => ({
  findExternalLink: (...args: unknown[]) =>
    state.linkManager.findExternalLink(...args),
  createExternalLink: (...args: unknown[]) =>
    state.linkManager.createExternalLink(...args),
}));

vi.mock("../../plugins/github/services/task-service", () => ({
  findTaskByNumber: () => Promise.resolve(null),
}));

vi.mock("../../plugins/github/utils/branch-matcher", () => ({
  extractTaskNumber: () => null,
}));

vi.mock("../../plugins/github/utils/extract-priority", () => ({
  extractIssuePriority: () => null,
  extractIssueStatus: () => null,
}));

vi.mock("../../plugins/github/utils/format", () => ({
  formatTaskDescriptionFromIssue: (body: string | null) => body ?? "",
}));

vi.mock("../../task/controllers/claim-task-numbers", () => ({
  claimTaskNumber: () => Promise.resolve(1),
}));

import { importIssues } from "./import-issues";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const board = { id: "b1", organizationId: "org1", slug: "proj" };
const integration = {
  id: "gi1",
  boardId: "b1",
  isActive: true,
  config: JSON.stringify({
    repositoryOwner: "acme",
    repositoryName: "app",
    installationId: 5,
  }),
};

const octokit = () => ({
  rest: {
    issues: {
      listForRepo: vi.fn().mockResolvedValue({
        data: [
          {
            number: 7,
            title: "Fix bug",
            body: "body",
            html_url: "https://github.com/acme/app/issues/7",
            state: "open",
            labels: [],
            user: { login: "octocat", avatar_url: "" },
          },
        ],
      }),
      listComments: vi.fn().mockResolvedValue({ data: [] }),
    },
    pulls: { list: vi.fn().mockResolvedValue({ data: [] }) },
  },
});

describe("importIssues parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setOctokit(null);
    state.linkManager.findExternalLink = () => Promise.resolve(null);
    state.linkManager.createExternalLink = () => Promise.resolve({ id: "el1" });
  });

  it("404s when the board is missing", async () => {
    state.setDb(fakeDb({ query: { boardTable: { first: null } } }));
    const error = await failureOf(() => importIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("404s when no github integration exists", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null },
        },
      }),
    );
    const error = await failureOf(() => importIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("GitHub integration not found");
  });

  it("400s when the integration is inactive", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: { ...integration, isActive: false } },
        },
      }),
    );
    const error = await failureOf(() => importIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("GitHub integration is not active");
  });

  it("400s when the installation id is missing", async () => {
    state.setOctokit(octokit());
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: {
              ...integration,
              config: JSON.stringify({
                repositoryOwner: "acme",
                repositoryName: "app",
              }),
            },
          },
        },
      }),
    );
    const error = await failureOf(() => importIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("GitHub installation ID not configured");
  });

  it("imports unseen issues as tasks and links them", async () => {
    state.setOctokit(octokit());
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: integration },
          labelTable: { first: null, many: [] },
          activityTable: { many: [] },
        },
        returningRows: [{ id: "t1", number: 1 }],
      }),
    );
    const createdExternalLinks: unknown[] = [];
    state.linkManager.createExternalLink = (input: unknown) => {
      createdExternalLinks.push(input);
      return Promise.resolve({ id: "el1" });
    };
    const result = (await importIssues("b1")) as {
      imported: number;
      updated: number;
      skipped: number;
      errors?: string[];
    };
    expect(result).toEqual({ imported: 1, updated: 0, skipped: 0 });
    expect(createdExternalLinks).toHaveLength(1);
    expect(createdExternalLinks[0]).toMatchObject({
      resourceType: "issue",
      externalId: "7",
      integrationId: "gi1",
    });
  });

  it("updates tasks whose issue already has an external link", async () => {
    state.setOctokit(octokit());
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: integration },
          labelTable: { first: null, many: [] },
          activityTable: { many: [] },
        },
      }),
    );
    state.linkManager.findExternalLink = () =>
      Promise.resolve({ taskId: "t1" });
    const result = (await importIssues("b1")) as {
      imported: number;
      updated: number;
    };
    expect(result).toEqual({ imported: 0, updated: 1, skipped: 0 });
  });

  it("collects per-row failures without aborting the import", async () => {
    state.setOctokit(octokit());
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: integration },
          labelTable: { first: null, many: [] },
          activityTable: { many: [] },
        },
        returningRows: [{ id: "t1", number: 1 }],
      }),
    );
    state.linkManager.createExternalLink = () =>
      Promise.reject(new Error("link insert failed"));
    const result = (await importIssues("b1")) as {
      imported: number;
      errors?: string[];
    };
    expect(result.imported).toBe(0);
    expect(result.errors).toEqual(["Issue #7: link insert failed"]);
  });
});
