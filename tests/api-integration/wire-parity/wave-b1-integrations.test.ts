import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave B1 wire parity (KFL-438): github-integration,
 * gitea-integration, telegram-integration, slack-integration,
 * discord-integration, generic-webhook-integration.
 *
 * External provider boundaries are mocked; the request still drives the real
 * app chain. The GitHub/Gitea PATCH failure-as-data routes and
 * the two import-issues routes are asserted in the last block (KFL-438 B3).
 */

const githubMocks = vi.hoisted(() => ({
  getGithubApp: vi.fn(),
  getInstallationOctokit: vi.fn(),
}));

vi.mock(
  "../../../apps/api/src/plugins/github/utils/github-app",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../apps/api/src/plugins/github/utils/github-app")
      >();
    return {
      ...actual,
      getGithubApp: githubMocks.getGithubApp,
      getInstallationOctokit: githubMocks.getInstallationOctokit,
    };
  },
);

const giteaMocks = vi.hoisted(() => ({
  createGiteaClient: vi.fn(),
  verifyGiteaToken: vi.fn(),
}));

vi.mock(
  "../../../apps/api/src/plugins/gitea/utils/gitea-api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../apps/api/src/plugins/gitea/utils/gitea-api")
      >();
    return {
      ...actual,
      createGiteaClient: giteaMocks.createGiteaClient,
      verifyGiteaToken: giteaMocks.verifyGiteaToken,
    };
  },
);

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const timestamps = () => ({
  createdAt: expect.any(String),
  updatedAt: expect.any(String),
});

const giteaWebhookUrl = (integrationId: string) => {
  const raw = (process.env.KANEO_API_URL || "http://localhost:1337").replace(
    /\/+$/,
    "",
  );
  const apiBase = raw.endsWith("/api") ? raw : `${raw}/api`;
  return `${apiBase}/gitea-integration/webhook/${integrationId}`;
};

const findIntegration = (boardId: string, type: string) =>
  db.query.integrationTable.findFirst({
    where: and(
      eq(schema.integrationTable.boardId, boardId),
      eq(schema.integrationTable.type, type),
    ),
  });

const missingKeyIssue = (key: string) => ({
  kind: "schema",
  type: "object",
  expected: `"${key}"`,
  received: "undefined",
  message: `Invalid key: Expected "${key}" but received undefined`,
  path: [{ type: "object", origin: "key", input: {}, key }],
});

const missingKeysError = (...keys: string[]) => ({
  data: {},
  error: keys.map(missingKeyIssue),
  success: false,
});

const invalidIsActiveError = {
  data: { isActive: "yes" },
  error: [
    {
      kind: "schema",
      type: "boolean",
      input: "yes",
      expected: "boolean",
      received: '"yes"',
      message: 'Invalid type: Expected boolean but received "yes"',
      path: [
        {
          type: "object",
          origin: "value",
          input: { isActive: "yes" },
          key: "isActive",
          value: "yes",
        },
      ],
    },
  ],
  success: false,
};

type ExpectedResponse =
  | { kind: "json"; body: unknown }
  | { kind: "text"; body: string };

const jsonBody = (body: unknown): ExpectedResponse => ({ kind: "json", body });
const textBody = (body: string): ExpectedResponse => ({ kind: "text", body });

const checkResponse = async (
  label: string,
  member: Awaited<ReturnType<typeof createOrganizationMember>>,
  pathFor: () => string,
  expected: ExpectedResponse,
  initFor?: () => RequestInit | undefined,
  expectedStatus = 200,
) => {
  const { mockAuthenticatedSession } = await import("../helpers/auth");

  mockAuthenticatedSession(member.user);
  const effectResponse = await effectFace(pathFor(), initFor?.());
  const effectText = await effectResponse.text();

  expect(effectResponse.status, `effect status for ${label}`).toBe(
    expectedStatus,
  );
  expect(
    effectResponse.headers.get("x-kaneo-face"),
    `effect marker for ${label}`,
  ).toBe("effect");
  if (expected.kind === "json") {
    expect(
      effectResponse.headers.get("content-type"),
      `effect content-type for ${label}`,
    ).toBe("application/json");
    expect(JSON.parse(effectText), `expected body for ${label}`).toEqual(
      expected.body,
    );
  } else {
    expect(effectText, `expected body for ${label}`).toBe(expected.body);
  }
  return { effectText };
};

const checkAnonymous = async (
  label: string,
  path: string,
  init?: RequestInit,
) => {
  const { mockAnonymousSession } = await import("../helpers/auth");

  mockAnonymousSession();
  const effectResponse = await effectFace(path, init);
  const effectText = await effectResponse.text();

  expect(effectResponse.status, `effect status for ${label}`).toBe(401);
  expect(
    effectResponse.headers.get("x-kaneo-face"),
    `effect marker for ${label}`,
  ).toBe("effect");
  expect(effectText, `expected body for ${label}`).toBe("Unauthorized");
};

const GITHUB_ISSUE = {
  number: 1,
  title: "Imported from GitHub",
  body: "Body",
  html_url: "https://github.com/octo/kaneo/issues/1",
  state: "open",
  labels: [{ name: "bug", color: "ff0000" }],
  user: { login: "octocat", avatar_url: "https://example.com/a.png" },
};

const GITEA_ISSUE = {
  id: 11,
  number: 2,
  title: "Imported from Gitea",
  body: "Body",
  html_url: "https://gitea.example.com/octo/kaneo/issues/2",
  state: "open",
  labels: [{ name: "bug" }],
  user: { login: "gitea-user" },
};

const installGitHubAppMock = () => {
  const repository = {
    id: 1001,
    name: "kaneo",
    full_name: "octo/kaneo",
    private: false,
    owner: {
      login: "octo",
      avatar_url: "https://avatars.example.com/octo.png",
      type: "User",
    },
    description: "Kaneo repository",
    html_url: "https://github.example.com/octo/kaneo",
    permissions: { admin: true, push: true, pull: true },
    updated_at: "2030-01-01T00:00:00.000Z",
  };
  const installationOctokit = {
    paginate: vi.fn().mockResolvedValue([repository]),
    rest: {
      apps: {
        // The repositories list comes from the installation-scoped endpoint;
        // without this mock the controller's TypeError catch swallows the
        // call and the API answers an empty list (SF1).
        listReposAccessibleToInstallation: vi
          .fn()
          .mockResolvedValue({ data: [repository] }),
      },
      repos: {
        get: vi.fn().mockResolvedValue({
          data: { id: 1001, private: false },
        }),
      },
      issues: {
        listForRepo: vi.fn().mockResolvedValue({ data: [GITHUB_ISSUE] }),
        listComments: vi.fn().mockResolvedValue({ data: [] }),
      },
      pulls: { list: vi.fn().mockResolvedValue({ data: [] }) },
    },
  };
  const app = {
    octokit: {
      rest: {
        apps: {
          getRepoInstallation: vi.fn().mockResolvedValue({
            data: { id: 42, permissions: { issues: "write" } },
          }),
        },
        repos: {
          get: vi.fn().mockResolvedValue({
            data: { id: 1001, private: false },
          }),
        },
      },
    },
    getInstallationOctokit: vi.fn().mockResolvedValue(installationOctokit),
  };
  githubMocks.getGithubApp.mockReset();
  githubMocks.getGithubApp.mockReturnValue(app);
  githubMocks.getInstallationOctokit.mockReset();
  githubMocks.getInstallationOctokit.mockResolvedValue(installationOctokit);
};

const installGiteaClientMock = () => {
  const client = {
    getRepo: vi.fn().mockResolvedValue({
      name: "kaneo",
      owner: { login: "octo" },
      html_url: "https://gitea.example.com/octo/kaneo",
      private: false,
      permissions: { admin: true, push: true, pull: true },
    }),
    listIssues: vi.fn().mockResolvedValue([GITEA_ISSUE]),
    listPulls: vi.fn().mockResolvedValue([]),
    listIssueComments: vi.fn().mockResolvedValue([]),
    listUserRepos: vi.fn().mockResolvedValue([
      {
        id: 1001,
        name: "kaneo",
        full_name: "octo/kaneo",
        owner: { login: "octo" },
        private: false,
        html_url: "https://gitea.example.com/octo/kaneo",
      },
    ]),
  };
  giteaMocks.verifyGiteaToken.mockReset();
  giteaMocks.verifyGiteaToken.mockResolvedValue({ id: 1, login: "octo" });
  giteaMocks.createGiteaClient.mockReset();
  giteaMocks.createGiteaClient.mockReturnValue(client);
};

const seedIntegration = async (
  boardId: string,
  type: string,
  config: unknown,
) => {
  const [integration] = await db
    .insert(schema.integrationTable)
    .values({
      boardId,
      type,
      config: JSON.stringify(config),
      isActive: true,
    })
    .returning();
  if (!integration) {
    throw new Error(`Missing seeded ${type} integration`);
  }
  return integration;
};

describe("API integration: F2-final wave B1 wire parity (integrations)", () => {
  beforeEach(async () => {
    vi.stubEnv("GITHUB_APP_NAME", "kaneo-test-app");
    vi.stubEnv("KANEO_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "true");
    installGitHubAppMock();
    installGiteaClientMock();
    await resetTestDatabase();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("github-integration: app-info, repositories, verify, and board lifecycle", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });

    await db.insert(schema.organizationGithubInstallationTable).values({
      organizationId: member.organization.id,
      installationId: 42,
      accountId: 1,
      accountLogin: "octo",
      accountType: "User",
    });

    await checkResponse(
      "github app-info",
      member,
      () => "/api/github-integration/app-info",
      jsonBody({ appName: "kaneo-test-app" }),
    );
    const repos = await checkResponse(
      "github repositories",
      member,
      () => "/api/github-integration/repositories",
      jsonBody({
        repositories: [
          {
            id: 1001,
            name: "kaneo",
            full_name: "octo/kaneo",
            private: false,
            owner: {
              login: "octo",
              avatar_url: "https://avatars.example.com/octo.png",
              type: "User",
            },
            description: "Kaneo repository",
            html_url: "https://github.example.com/octo/kaneo",
            permissions: { admin: true, push: true, pull: true },
            updated_at: "2030-01-01T00:00:00.000Z",
            installation_id: 42,
          },
        ],
        installations: [
          {
            id: 42,
            account: { login: "octo", type: "User" },
            repositories: ["octo/kaneo"],
          },
        ],
        total: 1,
      }),
    );
    // SF1: the seeded repository must actually surface (a missing
    // listReposAccessibleToInstallation mock silently empties the list).
    expect(
      (
        JSON.parse(repos.effectText) as {
          repositories: Array<Record<string, string>>;
        }
      ).repositories,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "kaneo", full_name: "octo/kaneo" }),
      ]),
    );
    await checkResponse(
      "github verify",
      member,
      () => "/api/github-integration/verify",
      jsonBody({
        isInstalled: true,
        installationId: 42,
        repositoryExists: true,
        repositoryPrivate: false,
        permissions: { issues: "write" },
        hasRequiredPermissions: true,
        missingPermissions: [],
        installationUrl:
          "https://github.com/apps/kaneo-test-app/installations/new/permissions?target_id=1001",
        message:
          "GitHub App is properly installed and has all required permissions",
        settingsUrl: "https://github.com/settings/installations/42",
      }),
      () =>
        jsonInit("POST", {
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
    );
    await checkResponse(
      "github verify validation",
      member,
      () => "/api/github-integration/verify",
      jsonBody(missingKeysError("repositoryOwner", "repositoryName")),
      () => jsonInit("POST", {}),
      400,
    );

    const githubCreate = await checkResponse(
      "github create",
      member,
      () => `/api/github-integration/board/${board.board.id}`,
      jsonBody({
        id: expect.any(String),
        boardId: board.board.id,
        repositoryOwner: "octo",
        repositoryName: "kaneo-b",
        installationId: 42,
        isActive: true,
        ...timestamps(),
      }),
      () =>
        jsonInit("POST", {
          repositoryOwner: "octo",
          repositoryName: "kaneo-b",
        }),
    );
    const createdGithub = JSON.parse(githubCreate.effectText) as { id: string };
    const storedGithub = await findIntegration(board.board.id, "github");
    expect(storedGithub).toMatchObject({
      id: createdGithub.id,
      boardId: board.board.id,
      type: "github",
      isActive: true,
    });
    expect(JSON.parse(storedGithub?.config ?? "{}")).toMatchObject({
      repositoryOwner: "octo",
      repositoryName: "kaneo-b",
      installationId: 42,
      branchPattern: "{slug}-{number}",
      commentTaskLinkOnGitHubIssue: true,
    });

    await checkResponse(
      "github get",
      member,
      () => `/api/github-integration/board/${board.board.id}`,
      jsonBody({
        id: createdGithub.id,
        boardId: board.board.id,
        repositoryOwner: "octo",
        repositoryName: "kaneo-b",
        installationId: 42,
        branchPattern: "{slug}-{number}",
        commentTaskLinkOnGitHubIssue: true,
        isActive: true,
        ...timestamps(),
      }),
    );
    await checkResponse(
      "github delete",
      member,
      () => `/api/github-integration/board/${board.board.id}`,
      jsonBody({ success: true, message: "GitHub integration deleted" }),
      () => ({ method: "DELETE" }),
    );
    expect(await findIntegration(board.board.id, "github")).toBeUndefined();
  });

  it("github-integration: validation and manage_settings failure faces", async () => {
    const admin = await createOrganizationMember({ role: "admin" });
    const member = await createOrganizationMember({ role: "member" });
    const adminBoard = await createBoardFixture({
      organizationId: admin.organization.id,
    });
    const memberBoard = await createBoardFixture({
      organizationId: member.organization.id,
    });

    await checkResponse(
      "github create validation",
      admin,
      () => `/api/github-integration/board/${adminBoard.board.id}`,
      jsonBody(missingKeysError("repositoryOwner", "repositoryName")),
      () => jsonInit("POST", {}),
      400,
    );
    await checkResponse(
      "github create forbidden",
      member,
      () => `/api/github-integration/board/${memberBoard.board.id}`,
      textBody("Insufficient permissions"),
      () =>
        jsonInit("POST", {
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
      403,
    );
    await checkResponse(
      "github delete forbidden",
      member,
      () => `/api/github-integration/board/${memberBoard.board.id}`,
      textBody("Insufficient permissions"),
      () => ({ method: "DELETE" }),
      403,
    );
  });

  it("gitea-integration: repositories, verify, and board lifecycle", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const credentials = {
      baseUrl: "https://gitea.example.com",
      accessToken: "gitea-access-token",
    };

    await checkResponse(
      "gitea repositories",
      member,
      () => "/api/gitea-integration/repositories",
      jsonBody({
        repositories: [
          {
            id: 1001,
            name: "kaneo",
            full_name: "octo/kaneo",
            private: false,
            owner: { login: "octo" },
            html_url: "https://gitea.example.com/octo/kaneo",
          },
        ],
      }),
      () => jsonInit("POST", credentials),
    );
    await checkResponse(
      "gitea repositories validation",
      member,
      () => "/api/gitea-integration/repositories",
      jsonBody(missingKeysError("baseUrl", "accessToken")),
      () => jsonInit("POST", {}),
      400,
    );
    await checkResponse(
      "gitea verify",
      member,
      () => "/api/gitea-integration/verify",
      jsonBody({
        isInstalled: true,
        hasRequiredPermissions: true,
        repositoryExists: true,
        repositoryPrivate: false,
        missingPermissions: [],
        message: "Token can access the repository.",
        failureReason: null,
      }),
      () =>
        jsonInit("POST", {
          ...credentials,
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
    );
    await checkResponse(
      "gitea verify validation",
      member,
      () => "/api/gitea-integration/verify",
      jsonBody(
        missingKeysError(
          "baseUrl",
          "accessToken",
          "repositoryOwner",
          "repositoryName",
        ),
      ),
      () => jsonInit("POST", {}),
      400,
    );

    const giteaCreate = await checkResponse(
      "gitea create",
      member,
      () => `/api/gitea-integration/board/${board.board.id}`,
      jsonBody({
        id: expect.any(String),
        boardId: board.board.id,
        baseUrl: "https://gitea.example.com",
        repositoryOwner: "octo",
        repositoryName: "kaneo-b",
        maskedAccessToken: "gite\u2022\u2022\u2022\u2022\u2022\u2022oken",
        webhookUrl: expect.any(String),
        webhookSecret: expect.stringMatching(/^[0-9a-f]{48}$/),
        branchPattern: "{slug}-{number}",
        commentTaskLinkOnGiteaIssue: true,
        isActive: true,
        ...timestamps(),
      }),
      () =>
        jsonInit("POST", {
          ...credentials,
          repositoryOwner: "octo",
          repositoryName: "kaneo-b",
        }),
    );
    const createdGitea = JSON.parse(giteaCreate.effectText) as {
      id: string;
      webhookUrl: string;
      webhookSecret: string;
    };
    expect(createdGitea.webhookUrl).toBe(giteaWebhookUrl(createdGitea.id));
    const storedGitea = await findIntegration(board.board.id, "gitea");
    expect(storedGitea).toMatchObject({
      id: createdGitea.id,
      boardId: board.board.id,
      type: "gitea",
      isActive: true,
    });
    const storedGiteaConfig = JSON.parse(storedGitea?.config ?? "{}") as {
      baseUrl?: string;
      repositoryOwner?: string;
      repositoryName?: string;
      webhookSecret?: string;
      accessToken?: string;
    };
    expect(storedGiteaConfig).toMatchObject({
      baseUrl: "https://gitea.example.com",
      repositoryOwner: "octo",
      repositoryName: "kaneo-b",
      webhookSecret: createdGitea.webhookSecret,
    });
    expect(storedGiteaConfig.accessToken).toEqual(expect.any(String));
    expect(storedGiteaConfig.accessToken?.length).toBeGreaterThan(0);

    const giteaGet = await checkResponse(
      "gitea get",
      member,
      () => `/api/gitea-integration/board/${board.board.id}`,
      jsonBody({
        id: createdGitea.id,
        boardId: board.board.id,
        baseUrl: "https://gitea.example.com",
        repositoryOwner: "octo",
        repositoryName: "kaneo-b",
        maskedAccessToken: "gite\u2022\u2022\u2022\u2022\u2022\u2022oken",
        webhookUrl: giteaWebhookUrl(createdGitea.id),
        webhookSecret: createdGitea.webhookSecret,
        branchPattern: "{slug}-{number}",
        commentTaskLinkOnGiteaIssue: true,
        isActive: true,
        ...timestamps(),
      }),
    );
    const secret = (
      JSON.parse(giteaGet.effectText) as { webhookSecret?: string }
    ).webhookSecret;
    expect(
      secret,
      "admin gitea GET must return a nonempty webhookSecret",
    ).toMatch(/^[0-9a-f]{48}$/);
    await checkResponse(
      "gitea delete",
      member,
      () => `/api/gitea-integration/board/${board.board.id}`,
      jsonBody({ success: true, message: "Gitea integration deleted" }),
      () => ({ method: "DELETE" }),
    );
    expect(await findIntegration(board.board.id, "gitea")).toBeUndefined();
  });

  it("gitea-integration: validation, forbidden, and member secret-redaction faces", async () => {
    const admin = await createOrganizationMember({ role: "admin" });
    const member = await createOrganizationMember({ role: "member" });
    const adminBoard = await createBoardFixture({
      organizationId: admin.organization.id,
    });
    const memberBoard = await createBoardFixture({
      organizationId: member.organization.id,
    });

    await checkResponse(
      "gitea create validation",
      admin,
      () => `/api/gitea-integration/board/${adminBoard.board.id}`,
      jsonBody(
        missingKeysError("baseUrl", "repositoryOwner", "repositoryName"),
      ),
      () => jsonInit("POST", {}),
      400,
    );
    await checkResponse(
      "gitea create forbidden",
      member,
      () => `/api/gitea-integration/board/${memberBoard.board.id}`,
      textBody("Insufficient permissions"),
      () =>
        jsonInit("POST", {
          baseUrl: "https://gitea.example.com",
          accessToken: "gitea-access-token",
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
      403,
    );

    const storedConfig = {
      baseUrl: "https://gitea.example.com",
      accessToken: "abcdefgh1234567890",
      repositoryOwner: "octo",
      repositoryName: "kaneo",
      webhookSecret: "stored-webhook-secret",
    };
    const seeded = await seedIntegration(
      memberBoard.board.id,
      "gitea",
      storedConfig,
    );
    const { effectText } = await checkResponse(
      "gitea member get redacts webhook secret",
      member,
      () => `/api/gitea-integration/board/${memberBoard.board.id}`,
      jsonBody({
        id: seeded.id,
        boardId: memberBoard.board.id,
        baseUrl: "https://gitea.example.com",
        repositoryOwner: "octo",
        repositoryName: "kaneo",
        maskedAccessToken: "abcd\u2022\u2022\u2022\u2022\u2022\u20227890",
        webhookUrl: giteaWebhookUrl(seeded.id),
        webhookSecret: "",
        branchPattern: "{slug}-{number}",
        commentTaskLinkOnGiteaIssue: true,
        isActive: true,
        ...timestamps(),
      }),
    );
    expect(JSON.parse(effectText).webhookSecret).toBe("");
  });

  const telegramToken = `123456789:${"A".repeat(35)}`;
  const integrationFamilies = [
    {
      label: "telegram",
      type: "telegram",
      prefix: "/api/telegram-integration",
      createBody: {
        botToken: telegramToken,
        chatId: "-1001234567890",
        threadId: 12,
        chatLabel: "Operations",
        events: { taskCreated: false, taskStatusChanged: true },
      },
      patchBody: {
        chatLabel: "Operations updated",
        isActive: false,
        events: { taskPriorityChanged: true },
      },
      createValidationKeys: ["botToken", "chatId"] as const,
      expectedCreate: (boardId: string, id: unknown) => ({
        id,
        boardId,
        chatId: "-1001234567890",
        threadId: 12,
        chatLabel: "Operations",
        botTokenConfigured: true,
        maskedBotToken: "123456789:AAAA\u2026AAAA",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
        isActive: true,
        ...timestamps(),
      }),
      expectedPatch: (boardId: string, id: string) => ({
        id,
        boardId,
        chatId: "-1001234567890",
        threadId: 12,
        chatLabel: "Operations updated",
        botTokenConfigured: true,
        maskedBotToken: "123456789:AAAA\u2026AAAA",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: true,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
        isActive: false,
        ...timestamps(),
      }),
      expectedCreateDbConfig: {
        chatId: "-1001234567890",
        threadId: 12,
        chatLabel: "Operations",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
      },
      expectedPatchDbConfig: {
        chatId: "-1001234567890",
        threadId: 12,
        chatLabel: "Operations updated",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: true,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
      },
    },
    {
      label: "slack",
      type: "slack",
      prefix: "/api/slack-integration",
      createBody: {
        webhookUrl: "https://hooks.slack.com/services/x/y/z",
        channelName: "operations",
        events: { taskCreated: false, taskStatusChanged: true },
      },
      patchBody: {
        channelName: "operations-updated",
        isActive: false,
        events: { taskPriorityChanged: true },
      },
      createValidationKeys: ["webhookUrl"] as const,
      expectedCreate: (boardId: string, id: unknown) => ({
        id,
        boardId,
        channelName: "operations",
        webhookConfigured: true,
        maskedWebhookUrl:
          "https://hooks.slack.com/services/x/y/\u2022\u2022\u2022\u2022",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
        isActive: true,
        ...timestamps(),
      }),
      expectedPatch: (boardId: string, id: string) => ({
        id,
        boardId,
        channelName: "operations-updated",
        webhookConfigured: true,
        maskedWebhookUrl:
          "https://hooks.slack.com/services/x/y/\u2022\u2022\u2022\u2022",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: true,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
        isActive: false,
        ...timestamps(),
      }),
      expectedCreateDbConfig: {
        channelName: "operations",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
      },
      expectedPatchDbConfig: {
        channelName: "operations-updated",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: true,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
      },
    },
    {
      label: "discord",
      type: "discord",
      prefix: "/api/discord-integration",
      createBody: {
        webhookUrl: "https://discord.com/api/webhooks/1234567890/abcdef",
        channelName: "operations",
        events: { taskCreated: false, taskStatusChanged: true },
      },
      patchBody: {
        channelName: "operations-updated",
        isActive: false,
        events: { taskPriorityChanged: true },
      },
      createValidationKeys: ["webhookUrl"] as const,
      expectedCreate: (boardId: string, id: unknown) => ({
        id,
        boardId,
        channelName: "operations",
        webhookConfigured: true,
        maskedWebhookUrl:
          "https://discord.com/api/webhooks/1234567890/\u2022\u2022\u2022\u2022",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
        isActive: true,
        ...timestamps(),
      }),
      expectedPatch: (boardId: string, id: string) => ({
        id,
        boardId,
        channelName: "operations-updated",
        webhookConfigured: true,
        maskedWebhookUrl:
          "https://discord.com/api/webhooks/1234567890/\u2022\u2022\u2022\u2022",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: true,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
        isActive: false,
        ...timestamps(),
      }),
      expectedCreateDbConfig: {
        channelName: "operations",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
      },
      expectedPatchDbConfig: {
        channelName: "operations-updated",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: true,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
        },
      },
    },
    {
      label: "generic webhook",
      type: "generic-webhook",
      prefix: "/api/generic-webhook-integration",
      createBody: {
        webhookUrl: "https://receiver.invalid/webhook",
        secret: "top-secret-value",
        events: { taskCreated: false, taskDeleted: true },
        dueDateReminderLeadTimeMinutes: 30,
      },
      patchBody: {
        secret: null,
        isActive: false,
        events: { taskMoved: true },
        dueDateReminderLeadTimeMinutes: 45,
      },
      createValidationKeys: ["webhookUrl"] as const,
      expectedCreate: (boardId: string, id: unknown) => ({
        id,
        boardId,
        webhookConfigured: true,
        maskedWebhookUrl: "http\u2026hook",
        secretConfigured: true,
        maskedSecret: "top-\u2026alue",
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
          taskDeleted: true,
          taskMoved: false,
          taskDueDateChanged: false,
          taskAssigneeChanged: false,
          taskUnassigned: false,
          dueDateReminder: false,
        },
        dueDateReminderLeadTimeMinutes: 30,
        isActive: true,
        ...timestamps(),
      }),
      expectedPatch: (boardId: string, id: string) => ({
        id,
        boardId,
        webhookConfigured: true,
        maskedWebhookUrl: "http\u2026hook",
        secretConfigured: false,
        maskedSecret: null,
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
          taskDeleted: true,
          taskMoved: true,
          taskDueDateChanged: false,
          taskAssigneeChanged: false,
          taskUnassigned: false,
          dueDateReminder: false,
        },
        dueDateReminderLeadTimeMinutes: 45,
        isActive: false,
        ...timestamps(),
      }),
      expectedCreateDbConfig: {
        webhookUrl: "https://receiver.invalid/webhook",
        dueDateReminderLeadTimeMinutes: 30,
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
          taskDeleted: true,
          taskMoved: false,
          taskDueDateChanged: false,
          taskAssigneeChanged: false,
          taskUnassigned: false,
          dueDateReminder: false,
        },
      },
      expectedPatchDbConfig: {
        webhookUrl: "https://receiver.invalid/webhook",
        dueDateReminderLeadTimeMinutes: 45,
        events: {
          taskCreated: false,
          taskStatusChanged: true,
          taskPriorityChanged: false,
          taskTitleChanged: false,
          taskDescriptionChanged: false,
          taskCommentCreated: true,
          taskDeleted: true,
          taskMoved: true,
          taskDueDateChanged: false,
          taskAssigneeChanged: false,
          taskUnassigned: false,
          dueDateReminder: false,
        },
      },
    },
  ] as const;

  for (const family of integrationFamilies) {
    it(`${family.label}: board lifecycle`, async () => {
      const member = await createOrganizationMember({ role: "admin" });
      const board = await createBoardFixture({
        organizationId: member.organization.id,
      });
      const pathFor = () => `${family.prefix}/board/${board.board.id}`;

      const createdRes = await checkResponse(
        `${family.label} create`,
        member,
        pathFor,
        jsonBody(family.expectedCreate(board.board.id, expect.any(String))),
        () => jsonInit("POST", family.createBody),
      );
      const created = JSON.parse(createdRes.effectText) as { id: string };
      const storedAfterCreate = await findIntegration(
        board.board.id,
        family.type,
      );
      expect(storedAfterCreate).toMatchObject({
        id: created.id,
        boardId: board.board.id,
        type: family.type,
        isActive: true,
      });
      expect(JSON.parse(storedAfterCreate?.config ?? "{}")).toMatchObject(
        family.expectedCreateDbConfig,
      );

      await checkResponse(
        `${family.label} get`,
        member,
        pathFor,
        jsonBody(family.expectedCreate(board.board.id, created.id)),
      );
      await checkResponse(
        `${family.label} patch`,
        member,
        pathFor,
        jsonBody(family.expectedPatch(board.board.id, created.id)),
        () => jsonInit("PATCH", family.patchBody),
      );
      const storedAfterPatch = await findIntegration(
        board.board.id,
        family.type,
      );
      expect(storedAfterPatch).toMatchObject({
        id: created.id,
        boardId: board.board.id,
        type: family.type,
        isActive: false,
      });
      const patchedConfig = JSON.parse(
        storedAfterPatch?.config ?? "{}",
      ) as Record<string, unknown>;
      expect(patchedConfig).toMatchObject(family.expectedPatchDbConfig);
      if (family.type === "generic-webhook") {
        expect(patchedConfig.secret).toBeUndefined();
      }

      await checkResponse(
        `${family.label} delete`,
        member,
        pathFor,
        jsonBody({ success: true }),
        () => ({
          method: "DELETE",
        }),
      );
      expect(
        await findIntegration(board.board.id, family.type),
      ).toBeUndefined();
    });

    it(`${family.label}: validation and manage_settings failure faces`, async () => {
      const admin = await createOrganizationMember({ role: "admin" });
      const member = await createOrganizationMember({ role: "member" });
      const adminBoard = await createBoardFixture({
        organizationId: admin.organization.id,
      });
      const memberBoard = await createBoardFixture({
        organizationId: member.organization.id,
      });
      const adminPathFor = () =>
        `${family.prefix}/board/${adminBoard.board.id}`;
      const memberPathFor = () =>
        `${family.prefix}/board/${memberBoard.board.id}`;

      await checkResponse(
        `${family.label} create validation`,
        admin,
        adminPathFor,
        jsonBody(missingKeysError(...family.createValidationKeys)),
        () => jsonInit("POST", {}),
        400,
      );
      await checkResponse(
        `${family.label} patch validation`,
        admin,
        adminPathFor,
        jsonBody(invalidIsActiveError),
        () => jsonInit("PATCH", { isActive: "yes" }),
        400,
      );
      await checkResponse(
        `${family.label} create forbidden`,
        member,
        memberPathFor,
        textBody("Insufficient permissions"),
        () => jsonInit("POST", family.createBody),
        403,
      );
      await checkResponse(
        `${family.label} delete forbidden`,
        member,
        memberPathFor,
        textBody("Insufficient permissions"),
        () => ({ method: "DELETE" }),
        403,
      );
    });
  }

  it("telegram-integration: invalid bot token uses the handler validation face", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });

    await checkResponse(
      "telegram invalid config",
      member,
      () => `/api/telegram-integration/board/${board.board.id}`,
      textBody("Enter a valid Telegram bot token"),
      () =>
        jsonInit("POST", {
          botToken: "not-a-bot-token",
          chatId: "-1001234567890",
        }),
      400,
    );
  });

  const moduleFamilies = [
    {
      label: "github",
      prefix: "/api/github-integration",
      type: "github",
      config: {
        repositoryOwner: "octo",
        repositoryName: "kaneo",
        installationId: 42,
      },
      patchBody: { isActive: false, commentTaskLinkOnGitHubIssue: true },
      patchKey: "commentTaskLinkOnGitHubIssue",
    },
    {
      label: "gitea",
      prefix: "/api/gitea-integration",
      type: "gitea",
      config: {
        baseUrl: "https://gitea.example.com",
        accessToken: "gitea-access-token",
        repositoryOwner: "octo",
        repositoryName: "kaneo",
      },
      patchBody: { isActive: false, commentTaskLinkOnGiteaIssue: true },
      patchKey: "commentTaskLinkOnGiteaIssue",
    },
  ] as const;

  for (const family of moduleFamilies) {
    it(`${family.label}: PATCH failure-as-data and import-issues order`, async () => {
      const admin = await createOrganizationMember({ role: "admin" });
      const board = await createBoardFixture({
        organizationId: admin.organization.id,
      });
      const member = await createOrganizationMember({ role: "member" });
      const memberBoard = await createBoardFixture({
        organizationId: member.organization.id,
      });
      const outsider = await createOrganizationMember({ role: "admin" });
      const viewer = await createOrganizationMember({ role: "viewer" });
      const viewerBoard = await createBoardFixture({
        organizationId: viewer.organization.id,
      });

      const boardPath = (boardId: string) =>
        `${family.prefix}/board/${boardId}`;
      const importPath = `${family.prefix}/import-issues`;
      const patchPath = () => boardPath(board.board.id);

      // PATCH with no integration row: the core's { ok: false } maps to 404.
      const missing = await checkResponse(
        `${family.label} patch missing`,
        admin,
        patchPath,
        jsonBody({ error: "Integration not found" }),
        () => jsonInit("PATCH", { isActive: false }),
        404,
      );
      expect(missing.effectText).toBe('{"error":"Integration not found"}');

      // A plain member lacks manage_settings: 403 before the core runs.
      await checkResponse(
        `${family.label} patch member`,
        member,
        () => boardPath(memberBoard.board.id),
        textBody("Insufficient permissions"),
        () => jsonInit("PATCH", { isActive: false }),
        403,
      );

      // An outsider cannot reach the board's organization.
      await checkResponse(
        `${family.label} patch outsider`,
        outsider,
        () => boardPath(board.board.id),
        textBody("You don't have access to this organization"),
        () => jsonInit("PATCH", { isActive: false }),
        403,
      );

      // Body validation runs before the organization lookup.
      await checkResponse(
        `${family.label} patch validation`,
        admin,
        patchPath,
        jsonBody(invalidIsActiveError),
        () => jsonInit("PATCH", { isActive: "yes" }),
        400,
      );

      const seeded = await seedIntegration(
        board.board.id,
        family.type,
        family.config,
      );
      await seedIntegration(viewerBoard.board.id, family.type, family.config);

      // import-issues: anonymous 401 before body validation.
      await checkAnonymous(
        `${family.label} import anonymous`,
        importPath,
        jsonInit("POST", {}),
      );

      // Body validation before the board lookup.
      await checkResponse(
        `${family.label} import validation`,
        admin,
        () => importPath,
        jsonBody(missingKeysError("boardId")),
        () => jsonInit("POST", {}),
        400,
      );

      // The board comes from the BODY only; a query boardId is ignored.
      const unknown = await checkResponse(
        `${family.label} import unknown board`,
        admin,
        () => `${importPath}?boardId=${board.board.id}`,
        textBody("boardId differs across path, query, and body"),
        () => jsonInit("POST", { boardId: "board-that-does-not-exist" }),
        404,
      );
      expect(unknown.effectText).toBe("Board not found");

      // A viewer in the board's organization lacks task:create.
      await checkResponse(
        `${family.label} import viewer`,
        viewer,
        () => importPath,
        textBody("Insufficient permissions"),
        () =>
          jsonInit("POST", {
            boardId: viewerBoard.board.id,
          }),
        403,
      );

      // Organization access is checked with the API key id: an outsider's
      // board lookup passes, the organization access refuses.
      await checkResponse(
        `${family.label} import outsider`,
        outsider,
        () => importPath,
        textBody("You don't have access to this organization"),
        () => jsonInit("POST", { boardId: board.board.id }),
        403,
      );

      const imported = await checkResponse(
        `${family.label} import-issues`,
        admin,
        () => importPath,
        jsonBody({ imported: 1, updated: 0, skipped: 0 }),
        () =>
          jsonInit("POST", {
            boardId: board.board.id,
          }),
      );
      expect(JSON.parse(imported.effectText)).toEqual({
        imported: 1,
        skipped: 0,
        updated: 0,
      });

      // Each import ran exactly once: one task per board, one external link.
      const taskTitles = async (boardId: string) =>
        (
          await db
            .select({ title: schema.taskTable.title })
            .from(schema.taskTable)
            .where(eq(schema.taskTable.boardId, boardId))
        ).map((task) => task.title);
      const expectedTitle =
        family.type === "github"
          ? "Imported from GitHub"
          : "Imported from Gitea";
      expect(await taskTitles(board.board.id), "effect task").toEqual([
        expectedTitle,
      ]);
      const links = await db.select().from(schema.externalLinkTable);
      expect(links).toHaveLength(1);
      const effectLink = links.find((link) => link.integrationId === seeded.id);
      expect(effectLink).toMatchObject({
        integrationId: seeded.id,
        resourceType: "issue",
        externalId: family.type === "github" ? "1" : "2",
        title: expectedTitle,
      });

      const expectedPatchBody =
        family.type === "github"
          ? {
              id: seeded.id,
              boardId: board.board.id,
              repositoryOwner: "octo",
              repositoryName: "kaneo",
              installationId: 42,
              branchPattern: "{slug}-{number}",
              commentTaskLinkOnGitHubIssue: true,
              isActive: false,
              ...timestamps(),
            }
          : {
              id: seeded.id,
              boardId: board.board.id,
              baseUrl: "https://gitea.example.com",
              repositoryOwner: "octo",
              repositoryName: "kaneo",
              maskedAccessToken: "gite\u2022\u2022\u2022\u2022\u2022\u2022oken",
              webhookUrl: giteaWebhookUrl(seeded.id),
              webhookSecret: "",
              branchPattern: "{slug}-{number}",
              commentTaskLinkOnGiteaIssue: true,
              isActive: false,
              ...timestamps(),
            };

      await checkResponse(
        `${family.label} patch`,
        admin,
        patchPath,
        jsonBody(expectedPatchBody),
        () => jsonInit("PATCH", family.patchBody),
      );
      const rows = await db
        .select()
        .from(schema.integrationTable)
        .where(eq(schema.integrationTable.boardId, board.board.id));
      expect(rows, "integration rows").toHaveLength(1);
      expect(rows[0]?.isActive).toBe(false);
      expect(JSON.parse(rows[0]?.config ?? "{}")[family.patchKey]).toBe(true);
    });
  }

  it("authentication failure face: one protected route per group", async () => {
    await checkAnonymous(
      "github unauthenticated",
      "/api/github-integration/app-info",
    );
    await checkAnonymous(
      "gitea unauthenticated",
      "/api/gitea-integration/repositories",
      jsonInit("POST", {
        baseUrl: "https://gitea.example.com",
        accessToken: "token",
      }),
    );
    await checkAnonymous(
      "telegram unauthenticated",
      "/api/telegram-integration/board/board-id",
    );
    await checkAnonymous(
      "slack unauthenticated",
      "/api/slack-integration/board/board-id",
    );
    await checkAnonymous(
      "discord unauthenticated",
      "/api/discord-integration/board/board-id",
    );
    await checkAnonymous(
      "generic webhook unauthenticated",
      "/api/generic-webhook-integration/board/board-id",
    );
  });
});
