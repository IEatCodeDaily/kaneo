import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave B1 wire parity (KFL-438): github-integration,
 * gitea-integration, telegram-integration, slack-integration,
 * discord-integration, generic-webhook-integration.
 *
 * External provider boundaries are mocked; the request still drives the real
 * app chain on both faces. The GitHub/Gitea PATCH failure-as-data routes and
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

const VOLATILE = [
  "id",
  "boardId",
  "repositoryName",
  "organizationId",
  "integrationId",
  "createdAt",
  "updatedAt",
  "webhookSecret",
  "webhookUrl",
] as const;

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const compare = (
  label: string,
  honoResponse: Response,
  effectResponse: Response,
  honoText: string,
  effectText: string,
  expectedStatus: number,
) => {
  expect(effectResponse.status, `status for ${label}`).toBe(
    honoResponse.status,
  );
  expect(honoResponse.status, `expected status for ${label}`).toBe(
    expectedStatus,
  );
  expect(
    effectResponse.headers.get("x-kaneo-face"),
    `marker for ${label}`,
  ).toBe("effect");
  expect(normalizeBody(VOLATILE)(effectText), `body for ${label}`).toBe(
    normalizeBody(VOLATILE)(honoText),
  );
  expect(sortedHeaders(effectResponse), `headers for ${label}`).toBe(
    sortedHeaders(honoResponse),
  );
};

type FaceName = "hono" | "effect";

const pair = async (
  label: string,
  memberA: Awaited<ReturnType<typeof createOrganizationMember>>,
  memberB: Awaited<ReturnType<typeof createOrganizationMember>>,
  pathFor: (face: FaceName) => string,
  initFor?: (face: FaceName) => RequestInit | undefined,
  expectedStatus = 200,
) => {
  const { mockAuthenticatedSession } = await import("../helpers/auth");

  mockAuthenticatedSession(memberA.user);
  const honoResponse = await honoFace(pathFor("hono"), initFor?.("hono"));
  const honoText = await honoResponse.text();

  mockAuthenticatedSession(memberB.user);
  const effectResponse = await effectFace(
    pathFor("effect"),
    initFor?.("effect"),
  );
  const effectText = await effectResponse.text();

  compare(
    label,
    honoResponse,
    effectResponse,
    honoText,
    effectText,
    expectedStatus,
  );
  return { honoText, effectText };
};

const anonymousPair = async (
  label: string,
  path: string,
  init?: RequestInit,
) => {
  const { mockAnonymousSession } = await import("../helpers/auth");

  mockAnonymousSession();
  const honoResponse = await honoFace(path, init);
  const honoText = await honoResponse.text();
  mockAnonymousSession();
  const effectResponse = await effectFace(path, init);
  const effectText = await effectResponse.text();

  compare(label, honoResponse, effectResponse, honoText, effectText, 401);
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
        // call and both faces answer an empty list (SF1).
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

  it("github-integration: app-info, repositories, verify, and board lifecycle - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });

    await db.insert(schema.organizationGithubInstallationTable).values(
      [memberA, memberB].map(({ organization }) => ({
        organizationId: organization.id,
        installationId: 42,
        accountId: 1,
        accountLogin: "octo",
        accountType: "User",
      })),
    );

    await pair(
      "github app-info",
      memberA,
      memberB,
      () => "/api/github-integration/app-info",
    );
    const honoRepos = await pair(
      "github repositories",
      memberA,
      memberB,
      () => "/api/github-integration/repositories",
    );
    // SF1: the seeded repository must actually surface (a missing
    // listReposAccessibleToInstallation mock silently empties the list).
    expect(
      (
        JSON.parse(honoRepos.honoText) as {
          repositories: Array<Record<string, string>>;
        }
      ).repositories,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "kaneo", full_name: "octo/kaneo" }),
      ]),
    );
    await pair(
      "github verify",
      memberA,
      memberB,
      () => "/api/github-integration/verify",
      () =>
        jsonInit("POST", {
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
    );
    await pair(
      "github verify validation",
      memberA,
      memberB,
      () => "/api/github-integration/verify",
      () => jsonInit("POST", {}),
      400,
    );

    // Per-face repo names: the create core 409s when a repository is
    // already linked to ANY board in the test database (cross-org unique).
    await pair(
      "github create",
      memberA,
      memberB,
      (face) =>
        `/api/github-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
      (face) =>
        jsonInit("POST", {
          repositoryOwner: "octo",
          repositoryName: face === "hono" ? "kaneo-a" : "kaneo-b",
        }),
    );
    await pair(
      "github get",
      memberA,
      memberB,
      (face) =>
        `/api/github-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
    );
    await pair(
      "github delete",
      memberA,
      memberB,
      (face) =>
        `/api/github-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
      () => ({ method: "DELETE" }),
    );
  });

  it("github-integration: validation and manage_settings failure faces - both faces", async () => {
    const adminA = await createOrganizationMember({ role: "admin" });
    const adminB = await createOrganizationMember({ role: "admin" });
    const memberA = await createOrganizationMember({ role: "member" });
    const memberB = await createOrganizationMember({ role: "member" });
    const adminBoardA = await createBoardFixture({
      organizationId: adminA.organization.id,
    });
    const adminBoardB = await createBoardFixture({
      organizationId: adminB.organization.id,
    });
    const memberBoardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const memberBoardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });

    await pair(
      "github create validation",
      adminA,
      adminB,
      (face) =>
        `/api/github-integration/board/${face === "hono" ? adminBoardA.board.id : adminBoardB.board.id}`,
      () => jsonInit("POST", {}),
      400,
    );
    await pair(
      "github create forbidden",
      memberA,
      memberB,
      (face) =>
        `/api/github-integration/board/${face === "hono" ? memberBoardA.board.id : memberBoardB.board.id}`,
      () =>
        jsonInit("POST", {
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
      403,
    );
    await pair(
      "github delete forbidden",
      memberA,
      memberB,
      (face) =>
        `/api/github-integration/board/${face === "hono" ? memberBoardA.board.id : memberBoardB.board.id}`,
      () => ({ method: "DELETE" }),
      403,
    );
  });

  it("gitea-integration: repositories, verify, and board lifecycle - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const credentials = {
      baseUrl: "https://gitea.example.com",
      accessToken: "gitea-access-token",
    };

    await pair(
      "gitea repositories",
      memberA,
      memberB,
      () => "/api/gitea-integration/repositories",
      () => jsonInit("POST", credentials),
    );
    await pair(
      "gitea repositories validation",
      memberA,
      memberB,
      () => "/api/gitea-integration/repositories",
      () => jsonInit("POST", {}),
      400,
    );
    await pair(
      "gitea verify",
      memberA,
      memberB,
      () => "/api/gitea-integration/verify",
      () =>
        jsonInit("POST", {
          ...credentials,
          repositoryOwner: "octo",
          repositoryName: "kaneo",
        }),
    );
    await pair(
      "gitea verify validation",
      memberA,
      memberB,
      () => "/api/gitea-integration/verify",
      () => jsonInit("POST", {}),
      400,
    );

    await pair(
      "gitea create",
      memberA,
      memberB,
      (face) =>
        `/api/gitea-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
      (face) =>
        jsonInit("POST", {
          ...credentials,
          repositoryOwner: "octo",
          // Per-face repo name: create 409s when the repository is already
          // linked to any board (cross-org unique).
          repositoryName: face === "hono" ? "kaneo-a" : "kaneo-b",
        }),
    );
    const giteaGet = await pair(
      "gitea get",
      memberA,
      memberB,
      (face) =>
        `/api/gitea-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
    );
    // SF2: the byte compare masks webhookSecret, which could hide an
    // always-redacted admin GET. Each face's admin response must carry
    // its OWN nonempty stored secret (members get redaction instead).
    for (const [face, text] of [
      ["hono", giteaGet.honoText],
      ["effect", giteaGet.effectText],
    ] as const) {
      const secret = (JSON.parse(text) as { webhookSecret?: string })
        .webhookSecret;
      expect(
        secret,
        `${face} admin gitea GET must return a nonempty webhookSecret`,
      ).toMatch(/^[0-9a-f]{48}$/);
    }
    await pair(
      "gitea delete",
      memberA,
      memberB,
      (face) =>
        `/api/gitea-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
      () => ({ method: "DELETE" }),
    );
  });

  it("gitea-integration: validation, forbidden, and member secret-redaction faces - both faces", async () => {
    const adminA = await createOrganizationMember({ role: "admin" });
    const adminB = await createOrganizationMember({ role: "admin" });
    const memberA = await createOrganizationMember({ role: "member" });
    const memberB = await createOrganizationMember({ role: "member" });
    const adminBoardA = await createBoardFixture({
      organizationId: adminA.organization.id,
    });
    const adminBoardB = await createBoardFixture({
      organizationId: adminB.organization.id,
    });
    const memberBoardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const memberBoardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });

    await pair(
      "gitea create validation",
      adminA,
      adminB,
      (face) =>
        `/api/gitea-integration/board/${face === "hono" ? adminBoardA.board.id : adminBoardB.board.id}`,
      () => jsonInit("POST", {}),
      400,
    );
    await pair(
      "gitea create forbidden",
      memberA,
      memberB,
      (face) =>
        `/api/gitea-integration/board/${face === "hono" ? memberBoardA.board.id : memberBoardB.board.id}`,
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
    await seedIntegration(memberBoardA.board.id, "gitea", storedConfig);
    await seedIntegration(memberBoardB.board.id, "gitea", storedConfig);
    const { effectText } = await pair(
      "gitea member get redacts webhook secret",
      memberA,
      memberB,
      (face) =>
        `/api/gitea-integration/board/${face === "hono" ? memberBoardA.board.id : memberBoardB.board.id}`,
    );
    expect(JSON.parse(effectText).webhookSecret).toBe("");
  });

  const telegramToken = `123456789:${"A".repeat(35)}`;
  const integrationFamilies = [
    {
      label: "telegram",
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
    },
    {
      label: "slack",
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
    },
    {
      label: "discord",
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
    },
    {
      label: "generic webhook",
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
    },
  ] as const;

  for (const family of integrationFamilies) {
    it(`${family.label}: board lifecycle - both faces`, async () => {
      const memberA = await createOrganizationMember({ role: "admin" });
      const memberB = await createOrganizationMember({ role: "admin" });
      const boardA = await createBoardFixture({
        organizationId: memberA.organization.id,
      });
      const boardB = await createBoardFixture({
        organizationId: memberB.organization.id,
      });
      const pathFor = (face: FaceName) =>
        `${family.prefix}/board/${face === "hono" ? boardA.board.id : boardB.board.id}`;

      await pair(`${family.label} create`, memberA, memberB, pathFor, () =>
        jsonInit("POST", family.createBody),
      );
      await pair(`${family.label} get`, memberA, memberB, pathFor);
      await pair(`${family.label} patch`, memberA, memberB, pathFor, () =>
        jsonInit("PATCH", family.patchBody),
      );
      await pair(`${family.label} delete`, memberA, memberB, pathFor, () => ({
        method: "DELETE",
      }));
    });

    it(`${family.label}: validation and manage_settings failure faces - both faces`, async () => {
      const adminA = await createOrganizationMember({ role: "admin" });
      const adminB = await createOrganizationMember({ role: "admin" });
      const memberA = await createOrganizationMember({ role: "member" });
      const memberB = await createOrganizationMember({ role: "member" });
      const adminBoardA = await createBoardFixture({
        organizationId: adminA.organization.id,
      });
      const adminBoardB = await createBoardFixture({
        organizationId: adminB.organization.id,
      });
      const memberBoardA = await createBoardFixture({
        organizationId: memberA.organization.id,
      });
      const memberBoardB = await createBoardFixture({
        organizationId: memberB.organization.id,
      });
      const adminPathFor = (face: FaceName) =>
        `${family.prefix}/board/${face === "hono" ? adminBoardA.board.id : adminBoardB.board.id}`;
      const memberPathFor = (face: FaceName) =>
        `${family.prefix}/board/${face === "hono" ? memberBoardA.board.id : memberBoardB.board.id}`;

      await pair(
        `${family.label} create validation`,
        adminA,
        adminB,
        adminPathFor,
        () => jsonInit("POST", {}),
        400,
      );
      await pair(
        `${family.label} patch validation`,
        adminA,
        adminB,
        adminPathFor,
        () => jsonInit("PATCH", { isActive: "yes" }),
        400,
      );
      await pair(
        `${family.label} create forbidden`,
        memberA,
        memberB,
        memberPathFor,
        () => jsonInit("POST", family.createBody),
        403,
      );
      await pair(
        `${family.label} delete forbidden`,
        memberA,
        memberB,
        memberPathFor,
        () => ({ method: "DELETE" }),
        403,
      );
    });
  }

  it("telegram-integration: invalid bot token uses the handler validation face - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });

    await pair(
      "telegram invalid config",
      memberA,
      memberB,
      (face) =>
        `/api/telegram-integration/board/${face === "hono" ? boardA.board.id : boardB.board.id}`,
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
    it(`${family.label}: PATCH failure-as-data and import-issues order - both faces`, async () => {
      const adminA = await createOrganizationMember({ role: "admin" });
      const adminB = await createOrganizationMember({ role: "admin" });
      const boardA = await createBoardFixture({
        organizationId: adminA.organization.id,
      });
      const boardB = await createBoardFixture({
        organizationId: adminB.organization.id,
      });
      const memberA = await createOrganizationMember({ role: "member" });
      const memberB = await createOrganizationMember({ role: "member" });
      const memberBoardA = await createBoardFixture({
        organizationId: memberA.organization.id,
      });
      const memberBoardB = await createBoardFixture({
        organizationId: memberB.organization.id,
      });
      const outsider = await createOrganizationMember({ role: "admin" });
      const viewerA = await createOrganizationMember({ role: "viewer" });
      const viewerB = await createOrganizationMember({ role: "viewer" });
      const viewerBoardA = await createBoardFixture({
        organizationId: viewerA.organization.id,
      });
      const viewerBoardB = await createBoardFixture({
        organizationId: viewerB.organization.id,
      });

      const boardPath = (boardId: string) =>
        `${family.prefix}/board/${boardId}`;
      const importPath = `${family.prefix}/import-issues`;
      const patchPath = (face: FaceName) =>
        boardPath(face === "hono" ? boardA.board.id : boardB.board.id);

      // PATCH with no integration row: the core's { ok: false } maps to 404.
      const missing = await pair(
        `${family.label} patch missing`,
        adminA,
        adminB,
        patchPath,
        () => jsonInit("PATCH", { isActive: false }),
        404,
      );
      expect(missing.effectText).toBe('{"error":"Integration not found"}');

      // A plain member lacks manage_settings: 403 before the core runs.
      await pair(
        `${family.label} patch member`,
        memberA,
        memberB,
        (face) =>
          boardPath(
            face === "hono" ? memberBoardA.board.id : memberBoardB.board.id,
          ),
        () => jsonInit("PATCH", { isActive: false }),
        403,
      );

      // An outsider cannot reach the board's organization.
      await pair(
        `${family.label} patch outsider`,
        outsider,
        outsider,
        () => boardPath(boardA.board.id),
        () => jsonInit("PATCH", { isActive: false }),
        403,
      );

      // Body validation runs before the organization lookup.
      await pair(
        `${family.label} patch validation`,
        adminA,
        adminB,
        patchPath,
        () => jsonInit("PATCH", { isActive: "yes" }),
        400,
      );

      await seedIntegration(boardA.board.id, family.type, family.config);
      await seedIntegration(boardB.board.id, family.type, family.config);
      await seedIntegration(viewerBoardA.board.id, family.type, family.config);
      await seedIntegration(viewerBoardB.board.id, family.type, family.config);

      // import-issues: anonymous 401 before body validation.
      await anonymousPair(
        `${family.label} import anonymous`,
        importPath,
        jsonInit("POST", {}),
      );

      // Body validation before the board lookup.
      await pair(
        `${family.label} import validation`,
        adminA,
        adminB,
        () => importPath,
        () => jsonInit("POST", {}),
        400,
      );

      // The board comes from the BODY only; a query boardId is ignored.
      const unknown = await pair(
        `${family.label} import unknown board`,
        adminA,
        adminB,
        () => `${importPath}?boardId=${boardA.board.id}`,
        () => jsonInit("POST", { boardId: "board-that-does-not-exist" }),
        404,
      );
      expect(unknown.effectText).toBe("Board not found");

      // A viewer in the board's organization lacks task:create.
      await pair(
        `${family.label} import viewer`,
        viewerA,
        viewerB,
        () => importPath,
        (face) =>
          jsonInit("POST", {
            boardId:
              face === "hono" ? viewerBoardA.board.id : viewerBoardB.board.id,
          }),
        403,
      );

      // Organization access is checked with the API key id: an outsider's
      // board lookup passes, the organization access refuses.
      await pair(
        `${family.label} import outsider`,
        outsider,
        outsider,
        () => importPath,
        () => jsonInit("POST", { boardId: boardA.board.id }),
        403,
      );

      const imported = await pair(
        `${family.label} import-issues`,
        adminA,
        adminB,
        () => importPath,
        (face) =>
          jsonInit("POST", {
            boardId: face === "hono" ? boardA.board.id : boardB.board.id,
          }),
      );
      for (const text of [imported.honoText, imported.effectText]) {
        expect(JSON.parse(text)).toEqual({
          imported: 1,
          skipped: 0,
          updated: 0,
        });
      }

      // Each import ran exactly once: one task per board, one external link.
      const taskTitles = async (boardId: string) =>
        (
          await db
            .select({ title: schema.taskTable.title })
            .from(schema.taskTable)
            .where(eq(schema.taskTable.boardId, boardId))
        ).map((task) => task.title);
      expect(await taskTitles(boardA.board.id), "hono task").toEqual([
        family.type === "github"
          ? "Imported from GitHub"
          : "Imported from Gitea",
      ]);
      expect(await taskTitles(boardB.board.id), "effect task").toEqual([
        family.type === "github"
          ? "Imported from GitHub"
          : "Imported from Gitea",
      ]);
      const links = await db.select().from(schema.externalLinkTable);
      expect(links).toHaveLength(2);

      await pair(`${family.label} patch`, adminA, adminB, patchPath, () =>
        jsonInit("PATCH", family.patchBody),
      );
      for (const [face, boardId] of [
        ["hono", boardA.board.id],
        ["effect", boardB.board.id],
      ] as const) {
        const rows = await db
          .select()
          .from(schema.integrationTable)
          .where(eq(schema.integrationTable.boardId, boardId));
        expect(rows, `${face} integration rows`).toHaveLength(1);
        expect(rows[0]?.isActive, face).toBe(false);
        expect(JSON.parse(rows[0]?.config ?? "{}")[family.patchKey], face).toBe(
          true,
        );
      }
    });
  }

  it("authentication failure face: one protected route per group - both faces", async () => {
    await anonymousPair(
      "github unauthenticated",
      "/api/github-integration/app-info",
    );
    await anonymousPair(
      "gitea unauthenticated",
      "/api/gitea-integration/repositories",
      jsonInit("POST", {
        baseUrl: "https://gitea.example.com",
        accessToken: "token",
      }),
    );
    await anonymousPair(
      "telegram unauthenticated",
      "/api/telegram-integration/board/board-id",
    );
    await anonymousPair(
      "slack unauthenticated",
      "/api/slack-integration/board/board-id",
    );
    await anonymousPair(
      "discord unauthenticated",
      "/api/discord-integration/board/board-id",
    );
    await anonymousPair(
      "generic webhook unauthenticated",
      "/api/generic-webhook-integration/board/board-id",
    );
  });
});
