import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = {
    db: {} as unknown,
    client: null as null | Record<string, unknown>,
    linkManager: {
      findExternalLink: (..._args: unknown[]) =>
        Promise.resolve(null) as Promise<unknown>,
      createExternalLink: (..._args: unknown[]) =>
        Promise.resolve({ id: "el1" }) as Promise<unknown>,
    },
    publish: (..._args: unknown[]) => Promise.resolve() as Promise<unknown>,
  };
  return {
    getDb: () => holder.db,
    setDb: (value: unknown) => {
      holder.db = value;
    },
    getClient: () => holder.client,
    setClient: (value: unknown) => {
      holder.client = value as Record<string, unknown>;
    },
    linkManager: {
      findExternalLink: (...args: unknown[]) =>
        holder.linkManager.findExternalLink(...args),
      createExternalLink: (...args: unknown[]) =>
        holder.linkManager.createExternalLink(...args),
    },
    setPublish: (fn: (...args: unknown[]) => Promise<unknown>) => {
      holder.publish = fn;
    },
    getPublish: () => holder.publish,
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

vi.mock("../../plugins/gitea/utils/gitea-api", () => ({
  createGiteaClient: () => state.getClient(),
  GiteaApiError: class GiteaApiError extends Error {},
}));

vi.mock("../../plugins/gitea/utils/branch-matcher", () => ({
  extractTaskNumberGitea: () => null,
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

vi.mock("../../plugins/github/utils/extract-priority", () => ({
  extractIssuePriority: () => null,
  extractIssueStatus: () => null,
}));

vi.mock("../../plugins/github/utils/format", () => ({
  formatTaskDescriptionFromIssue: (body: string | null) => body ?? "",
}));

vi.mock("../../events", () => ({
  publishEvent: (...args: unknown[]) => state.getPublish()(...args),
}));

import { importGiteaIssues } from "./import-gitea-issues";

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
const integration = (config: unknown) => ({
  id: "gi1",
  boardId: "b1",
  isActive: true,
  config: JSON.stringify(config),
});
const validConfig = {
  baseUrl: "https://gitea.example.com",
  accessToken: "tok",
  repositoryOwner: "acme",
  repositoryName: "app",
};

const client = () => ({
  listIssues: vi.fn().mockResolvedValue([
    {
      number: 7,
      title: "Fix bug",
      body: "body",
      html_url: "https://gitea.example.com/acme/app/issues/7",
      state: "open",
      labels: [],
      user: { login: "gitea-user" },
      pull_request: undefined,
    },
  ]),
  listPulls: vi.fn().mockResolvedValue([]),
  listIssueComments: vi.fn().mockResolvedValue([]),
});

describe("importGiteaIssues parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setClient(null);
    state.linkManager.findExternalLink = () => Promise.resolve(null);
    state.linkManager.createExternalLink = () => Promise.resolve({ id: "el1" });
    state.setPublish(() => Promise.resolve());
  });

  it("404s when the board is missing", async () => {
    state.setDb(fakeDb({ query: { boardTable: { first: null } } }));
    const error = await failureOf(() => importGiteaIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("404s when no gitea integration exists", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null },
        },
      }),
    );
    const error = await failureOf(() => importGiteaIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Gitea integration not found");
  });

  it("400s when the integration is inactive", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: { ...integration(validConfig), isActive: false },
          },
        },
      }),
    );
    const error = await failureOf(() => importGiteaIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Gitea integration is not active");
  });

  it("400s with the composed message on unparseable config", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: { ...integration(validConfig), config: "{oops" },
          },
        },
      }),
    );
    const error = await failureOf(() => importGiteaIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(
      error?.message?.startsWith("Invalid Gitea integration config: "),
    ).toBe(true);
  });

  it("400s when token or base url are missing", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: integration({
              repositoryOwner: "acme",
              repositoryName: "app",
            }),
          },
        },
      }),
    );
    const error = await failureOf(() => importGiteaIssues("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Gitea access token or base URL not configured",
    );
  });

  it("imports unseen issues as tasks inside the number-claim tx", async () => {
    state.setClient(client());
    state.setDb(
      fakeDb({
        selectQueue: [[board], [{ maxNumber: 4 }]],
        query: {
          boardTable: { first: board },
          integrationTable: { first: integration(validConfig) },
          labelTable: { first: null, many: [] },
          activityTable: { many: [] },
        },
        returningRows: [{ id: "t1", number: 5, userId: null }],
      }),
    );
    const published: unknown[] = [];
    state.setPublish((...args: unknown[]) => {
      published.push(args);
      return Promise.resolve();
    });
    const result = (await importGiteaIssues("b1")) as {
      imported: number;
      errors?: string[];
    };
    expect(result.imported).toBe(1);
    expect(result.errors).toBeUndefined();
    expect(published).toHaveLength(1);
    // The flag keeps an import from sending one message for each ticket.
    expect(published[0]).toEqual([
      "task.created",
      expect.objectContaining({ importedToDefault: true }),
    ]);
  });

  it("updates tasks whose issue already has an external link", async () => {
    state.setClient(client());
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: integration(validConfig) },
          labelTable: { first: null, many: [] },
          activityTable: { many: [] },
        },
      }),
    );
    state.linkManager.findExternalLink = () =>
      Promise.resolve({ taskId: "t1" });
    const result = (await importGiteaIssues("b1")) as {
      imported: number;
      updated: number;
    };
    expect(result).toEqual({ imported: 0, updated: 1, skipped: 0 });
  });

  it("collects per-row failures without aborting the import", async () => {
    state.setClient(client());
    state.setDb(
      fakeDb({
        selectQueue: [[board], [{ maxNumber: 0 }]],
        query: {
          boardTable: { first: board },
          integrationTable: { first: integration(validConfig) },
          labelTable: { first: null, many: [] },
          activityTable: { many: [] },
        },
        returningRows: [{ id: "t1", number: 1, userId: null }],
      }),
    );
    state.linkManager.createExternalLink = () =>
      Promise.reject(new Error("link failed"));
    const result = (await importGiteaIssues("b1")) as {
      imported: number;
      errors?: string[];
    };
    expect(result.imported).toBe(0);
    expect(result.errors).toEqual(["Issue #7: link failed"]);
  });
});
