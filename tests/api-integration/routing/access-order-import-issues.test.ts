import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { addMember, jsonInit } from "./support";

/**
 * K3: access order on both import-issues routes (github-integration and
 * gitea-integration).
 *
 * Order pinned: authentication -> json validation -> board lookup (body's
 * boardId only) -> organization access (agent key scoped to its organization)
 * -> task:create permission -> provider import. Provider calls are mocked;
 * the request drives the real app chain.
 */

const githubMocks = vi.hoisted(() => ({ getInstallationOctokit: vi.fn() }));
vi.mock(
  "../../../apps/api/src/plugins/github/utils/github-app",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../apps/api/src/plugins/github/utils/github-app")
      >();
    return {
      ...actual,
      getInstallationOctokit: githubMocks.getInstallationOctokit,
    };
  },
);

const giteaMocks = vi.hoisted(() => ({ createGiteaClient: vi.fn() }));
vi.mock(
  "../../../apps/api/src/plugins/gitea/utils/gitea-api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../apps/api/src/plugins/gitea/utils/gitea-api")
      >();
    return { ...actual, createGiteaClient: giteaMocks.createGiteaClient };
  },
);

const GITHUB_ISSUE = {
  number: 1,
  title: "Imported from GitHub",
  body: "Body",
  html_url: "https://github.com/acme/repo/issues/1",
  state: "open",
  labels: [{ name: "bug", color: "ff0000" }],
  user: { login: "octocat", avatar_url: "https://example.com/a.png" },
};

const GITEA_ISSUE = {
  id: 11,
  number: 2,
  title: "Imported from Gitea",
  body: "Body",
  html_url: "https://gitea.example/acme/repo/issues/2",
  state: "open",
  labels: [{ name: "bug" }],
  user: { login: "gitea-user" },
};

const mockProviders = () => {
  githubMocks.getInstallationOctokit.mockResolvedValue({
    rest: {
      issues: {
        listForRepo: vi.fn().mockResolvedValue({ data: [GITHUB_ISSUE] }),
        listComments: vi.fn().mockResolvedValue({ data: [] }),
      },
      pulls: { list: vi.fn().mockResolvedValue({ data: [] }) },
    },
  });
  giteaMocks.createGiteaClient.mockReturnValue({
    listIssues: vi.fn().mockResolvedValue([GITEA_ISSUE]),
    listPulls: vi.fn().mockResolvedValue([]),
    listIssueComments: vi.fn().mockResolvedValue([]),
  });
};

describe("access order: import-issues routes (K3)", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let board: Awaited<ReturnType<typeof createBoardFixture>>;
  let app: ReturnType<typeof createApp>["app"];

  const seedIntegration = async (boardId: string, type: "github" | "gitea") => {
    await db.insert(schema.integrationTable).values({
      boardId,
      type,
      isActive: true,
      config:
        type === "github"
          ? {
              installationId: 123,
              repositoryOwner: "acme",
              repositoryName: "repo",
            }
          : {
              accessToken: "token",
              baseUrl: "https://gitea.example",
              repositoryOwner: "acme",
              repositoryName: "repo",
            },
    });
  };

  beforeEach(async () => {
    await resetTestDatabase();
    mockProviders();
    owner = await createOrganizationMember({ role: "owner" });
    board = await createBoardFixture({ organizationId: owner.organization.id });
    mockAuthenticatedSession(owner.user);
    app = createApp().app;
  });

  const routes = () =>
    [
      { name: "github", path: "/api/github-integration/import-issues" },
      { name: "gitea", path: "/api/gitea-integration/import-issues" },
    ] as const;

  it("anonymous callers get 401 before body validation", async () => {
    mockAnonymousSession();
    for (const route of routes()) {
      const response = await app.request(
        route.path,
        jsonInit("POST", { boardId: 42 }),
      );
      expect(response.status, route.name).toBe(401);
      expect(await response.text()).toBe("Unauthorized");
    }
  });

  it("body validation runs before the board lookup", async () => {
    mockAuthenticatedSession(owner.user);
    for (const route of routes()) {
      const response = await app.request(
        route.path,
        jsonInit("POST", { boardId: 42 }),
      );
      expect(response.status, route.name).toBe(400);
      const missing = await app.request(route.path, jsonInit("POST", {}));
      expect(missing.status, route.name).toBe(400);
    }
  });

  it("an unknown board is 404 Board not found, and a query boardId is ignored", async () => {
    mockAuthenticatedSession(owner.user);
    for (const route of routes()) {
      const unknown = await app.request(
        route.path,
        jsonInit("POST", { boardId: "board-that-does-not-exist" }),
      );
      expect(unknown.status, route.name).toBe(404);
      expect(await unknown.text()).toBe("Board not found");

      // Query names a real board, body names a missing one: body wins.
      const queryRealBodyMissing = await app.request(
        `${route.path}?boardId=${board.board.id}`,
        jsonInit("POST", { boardId: "board-that-does-not-exist" }),
      );
      expect(queryRealBodyMissing.status, route.name).toBe(404);
      expect(await queryRealBodyMissing.text()).toBe("Board not found");
    }
  });

  it("a viewer without task:create gets 403, and an agent key from another organization is refused", async () => {
    mockAuthenticatedSession(owner.user);
    const viewer = await addMember(owner.organization.id, "viewer");
    mockAuthenticatedSession(viewer.user);
    for (const route of routes()) {
      const response = await app.request(
        route.path,
        jsonInit("POST", { boardId: board.board.id }),
      );
      expect(response.status, route.name).toBe(403);
      expect(await response.text()).toBe("Insufficient permissions");
    }

    const other = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(other.user);
    const created = await app.request("/api/agent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: other.organization.id,
        name: "Foreign agent",
        permissions: { task: ["create"] },
      }),
    });
    expect(created.status).toBe(201);
    const { key } = (await created.json()) as { key: string };
    for (const route of routes()) {
      const response = await app.request(route.path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key },
        body: JSON.stringify({ boardId: board.board.id }),
      });
      expect(response.status, route.name).toBe(403);
      expect(await response.text()).toBe(
        "Agent is not authorized for this organization",
      );
    }
  });

  it("a valid call persists the imported tasks and links, ignoring a differing query boardId", async () => {
    await seedIntegration(board.board.id, "github");
    await seedIntegration(board.board.id, "gitea");
    const other = await createOrganizationMember({ role: "owner" });
    const otherBoard = await createBoardFixture({
      organizationId: other.organization.id,
    });
    mockAuthenticatedSession(owner.user);

    for (const route of routes()) {
      const response = await app.request(
        `${route.path}?boardId=${otherBoard.board.id}`,
        jsonInit("POST", { boardId: board.board.id }),
      );
      expect(
        response.status,
        `${route.name}: ${await response.clone().text()}`,
      ).toBe(200);
      const result = (await response.json()) as {
        imported: number;
        skipped: number;
      };
      expect(result.imported, route.name).toBe(1);
      expect(result.skipped, route.name).toBe(0);
    }

    const tasks = await db
      .select({
        title: schema.taskTable.title,
        boardId: schema.taskTable.boardId,
      })
      .from(schema.taskTable);
    expect(tasks.map((task) => task.title).sort()).toEqual([
      "Imported from GitHub",
      "Imported from Gitea",
    ]);
    expect(tasks.every((task) => task.boardId === board.board.id)).toBe(true);

    const otherTasks = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.boardId, otherBoard.board.id));
    expect(otherTasks).toHaveLength(0);

    const links = await db.select().from(schema.externalLinkTable);
    expect(links.map((link) => link.externalId).sort()).toEqual(["1", "2"]);
    expect(links.every((link) => link.url.length > 0)).toBe(true);
  });
});
