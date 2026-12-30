import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { taskRepoItemLinkTable } from "../../../apps/api/src/database/schema";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, sortedHeaders } from "./harness";

/**
 * F2-final wave C2 wire parity (KFL-438): repo. The suite drives both
 * faces through the real app chain. Registration order and the two scoped-out
 * executor gaps are documented in group-specs-c2-repo.ts; negative coverage
 * below enumerates every declared method/path.
 */

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };

// Replace only non-null string values of generated ids and timestamps;
// null values stay null so nullable fields are never masked.
const VOLATILE_FIELDS = [
  "id",
  "organizationId",
  "repoId",
  "repoIssueId",
  "repoPullRequestId",
  "taskId",
  "boardId",
  "columnId",
  "createdAt",
  "updatedAt",
  "lastSyncedAt",
  "syncBrokenAt",
] as const;

const normalize = (body: string) =>
  body.replace(
    new RegExp(`"(${VOLATILE_FIELDS.join("|")})":"[^"]+"`, "g"),
    '"$1":"V"',
  );

async function enableRepos(organizationId: string, enabled = true) {
  await db
    .update(schema.organizationTable)
    .set({ reposEnabled: enabled })
    .where(eq(schema.organizationTable.id, organizationId));
}

async function seed(enabled = true) {
  const member = await createOrganizationMember({ role: "admin" });
  await enableRepos(member.organization.id, enabled);
  return { ...member, org: member.organization.id };
}

async function seedRepo(organizationId: string, name = "wire-repo") {
  const [repo] = await db
    .insert(schema.repoTable)
    .values({
      organizationId,
      provider: "gitea",
      owner: "octo",
      name,
      slug: name,
      url: `https://gitea.example.com/octo/${name}`,
      description: "Wire parity repository",
      defaultBranch: "main",
      isPrivate: false,
      config: {
        accessToken: "secret-token",
        webhookSecret: "secret-webhook",
        installationId: 42,
      },
      isActive: true,
    })
    .returning();
  if (!repo) throw new Error("Missing repo fixture");
  return repo;
}

const finalizeBody = {
  key: "other-org/asset/sneaky.png",
  filename: "sneaky.png",
  contentType: "image/png",
  size: 100,
  surface: "description",
};

const fixedDate = new Date("2025-01-01T00:00:00.000Z");

async function seedIssue(repoId: string, number = 1) {
  const [issue] = await db
    .insert(schema.repoIssueTable)
    .values({
      repoId,
      number,
      externalId: String(1000 + number),
      title: `Mirrored issue ${number}`,
      body: "Issue body",
      state: "open",
      authorLogin: "octo",
      authorAvatarUrl: "https://avatars.example.com/octo.png",
      assigneeLogins: ["octo"],
      labels: [{ name: "bug", color: "ff0000" }],
      commentCount: 2,
      url: `https://gitea.example.com/octo/wire-repo/issues/${number}`,
      externalCreatedAt: fixedDate,
      externalUpdatedAt: fixedDate,
    })
    .returning();
  if (!issue) throw new Error("Missing issue fixture");
  return issue;
}

async function seedPullRequest(repoId: string, number = 1) {
  const [pullRequest] = await db
    .insert(schema.repoPullRequestTable)
    .values({
      repoId,
      number,
      externalId: String(2000 + number),
      title: `Mirrored pull request ${number}`,
      body: "Pull request body",
      state: "open",
      isDraft: false,
      authorLogin: "octo",
      authorAvatarUrl: "https://avatars.example.com/octo.png",
      headBranch: "feature",
      baseBranch: "main",
      labels: [{ name: "review", color: "0000ff" }],
      commentCount: 3,
      url: `https://gitea.example.com/octo/wire-repo/pulls/${number}`,
      externalCreatedAt: fixedDate,
      externalUpdatedAt: fixedDate,
    })
    .returning();
  if (!pullRequest) throw new Error("Missing pull request fixture");
  return pullRequest;
}

async function seedTask(boardId: string, columnId: string) {
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      columnId,
      title: "Wire linked task",
      status: "to-do",
      number: 1,
      position: 1,
    })
    .returning();
  if (!task) throw new Error("Missing task fixture");
  return task;
}

async function request(
  face: typeof effectFace,
  path: string,
  init: RequestInit,
  status: number,
) {
  const response = await face(path, init);
  const text = await response.text();
  const label = `${init.method} ${path}`;
  expect(response.headers.get("x-kaneo-face"), label).toBe("effect");
  expect(response.status, `${label}: ${text}`).toBe(status);
  if (
    status === 200 ||
    status === 202 ||
    text.startsWith("{") ||
    text.startsWith("[")
  ) {
    expect(response.headers.get("content-type"), label).toBe(
      "application/json",
    );
  }
  return { status: response.status, headers: sortedHeaders(response), text };
}

async function compare(
  path: string,
  init: RequestInit,
  status: number,
  expected?: string,
) {
  const effect = await request(effectFace, path, init, status);
  if (expected !== undefined) {
    expect(
      normalize(effect.text),
      `expected body for ${init.method} ${path}`,
    ).toBe(expected);
  }
  return effect.text;
}

type Send = <T = unknown>(
  method: string,
  suffix: string,
  body?: unknown,
  status?: number,
) => Promise<T>;

async function lifecycle(
  run: (send: Send, org: string, userId: string) => Promise<void>,
  expected: { status: number; method: string; text: string }[],
) {
  async function replay(face: typeof effectFace) {
    const { user, org } = await seed();
    mockAuthenticatedSession(user);
    const responses: (Awaited<ReturnType<typeof request>> & {
      method: string;
    })[] = [];
    const send: Send = async <T>(
      method: string,
      suffix: string,
      body?: unknown,
      status = 200,
    ): Promise<T> => {
      const result = await request(
        face,
        `/api/repo${suffix}`,
        json(method, body),
        status,
      );
      let value: unknown = null;
      try {
        value = JSON.parse(result.text);
      } catch {
        // Plain-text error faces are intentional; lifecycle callers only parse JSON successes.
      }
      responses.push({
        ...result,
        method,
        text: normalize(result.text),
      });
      return value as T;
    };
    await run(send, org, user.id);
    return responses;
  }
  const effect = await replay(effectFace);
  expect(
    effect.map(({ status, method, text }) => ({ status, method, text })),
    "effect transcript states every expected wire answer",
  ).toEqual(expected);
}

const createBody = (organizationId: string) => ({
  organizationId,
  provider: "gitea",
  owner: "octo",
  name: "wire-repo",
  url: "https://gitea.example.com/octo/wire-repo",
  description: "Wire parity repository",
  defaultBranch: "main",
  isPrivate: false,
  config: {
    accessToken: "secret-token",
    webhookSecret: "secret-webhook",
  },
});

describe("API integration: F2-final wave C2 wire parity (repo)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("creates, lists, reads, updates and deletes a gitea repository", async () => {
    await lifecycle(
      async (send, org) => {
        const repo = await send<{ id: string }>("POST", "", createBody(org));
        expect(
          await db
            .select()
            .from(schema.repoTable)
            .where(eq(schema.repoTable.id, repo.id)),
        ).toMatchObject([
          {
            id: repo.id,
            organizationId: org,
            provider: "gitea",
            owner: "octo",
            name: "wire-repo",
            slug: "wire-repo",
            isActive: true,
            lastSyncedAt: null,
          },
        ]);
        const path = `/${repo.id}`;
        expect(await send("GET", `?organizationId=${org}`)).toMatchObject([
          { id: repo.id, name: "wire-repo" },
        ]);
        expect(await send("GET", path)).toMatchObject({
          id: repo.id,
          config: {},
        });
        expect(
          await send("PATCH", path, {
            description: "Updated repository",
            isActive: false,
            config: { icon: "git" },
          }),
        ).toMatchObject({ description: "Updated repository", isActive: false });
        expect(
          await db
            .select()
            .from(schema.repoTable)
            .where(eq(schema.repoTable.id, repo.id)),
        ).toMatchObject([
          {
            id: repo.id,
            description: "Updated repository",
            isActive: false,
            config: expect.objectContaining({ icon: "git" }),
          },
        ]);
        await send("DELETE", path);
        expect(
          await db
            .select()
            .from(schema.repoTable)
            .where(eq(schema.repoTable.id, repo.id)),
        ).toEqual([]);
        expect(await send("GET", `?organizationId=${org}`)).toEqual([]);
        await send("GET", path, undefined, 404);
      },
      [
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false,"config":{},"isActive":true,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false,"config":{},"isActive":true,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V","openIssueCount":0,"openPullRequestCount":0}]',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false,"config":{},"isActive":true,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "PATCH",
          text: '{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Updated repository","defaultBranch":"main","isPrivate":false,"config":{"icon":"git"},"isActive":false,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "DELETE",
          text: '{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Updated repository","defaultBranch":"main","isPrivate":false,"config":{"icon":"git"},"isActive":false,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V"}',
        },
        { status: 200, method: "GET", text: "[]" },
        { status: 404, method: "GET", text: "Repo not found" },
      ],
    );
  });

  it("reads mirrored items and replays task-link and synced-task mutations", async () => {
    await lifecycle(
      async (send, org) => {
        const repo = await send<{ id: string }>("POST", "", createBody(org));
        const issue1 = await seedIssue(repo.id, 1);
        const issue2 = await seedIssue(repo.id, 2);
        await seedPullRequest(repo.id, 1);
        const repoPath = `/${repo.id}`;
        const { board, columns } = await createBoardFixture({
          organizationId: org,
          slug: "wire-board",
        });
        if (!board) throw new Error("Missing board fixture");
        const task = await seedTask(board.id, columns.todo.id);

        expect(await send("GET", `${repoPath}/issues`)).toMatchObject({
          data: [{ number: 2 }, { number: 1 }],
          pagination: { total: 2 },
        });
        expect(await send("GET", `${repoPath}/issues/1`)).toMatchObject({
          number: 1,
          taskLinks: [],
        });
        expect(await send("GET", `${repoPath}/pull-requests`)).toMatchObject({
          data: [{ number: 1 }],
        });
        expect(await send("GET", `${repoPath}/pull-requests/1`)).toMatchObject({
          number: 1,
          taskLinks: [],
        });

        await send("POST", `${repoPath}/issues/1/task-links`, {
          taskId: task.id,
        });
        expect(
          await db
            .select()
            .from(taskRepoItemLinkTable)
            .where(eq(taskRepoItemLinkTable.taskId, task.id)),
        ).toMatchObject([
          {
            taskId: task.id,
            repoIssueId: issue1.id,
            repoPullRequestId: null,
            syncEnabled: false,
            syncBrokenAt: null,
            syncBrokenReason: null,
          },
        ]);
        expect(await send("GET", `${repoPath}/issues/1`)).toMatchObject({
          taskLinks: [{ taskId: task.id, syncEnabled: false }],
        });
        await send("DELETE", `${repoPath}/issues/1/task-links/${task.id}`);
        expect(
          await db
            .select()
            .from(taskRepoItemLinkTable)
            .where(eq(taskRepoItemLinkTable.taskId, task.id)),
        ).toEqual([]);
        expect(await send("GET", `${repoPath}/issues/1`)).toMatchObject({
          taskLinks: [],
        });

        const synced = await send<{ id: string }>(
          "POST",
          `${repoPath}/issues/2/synced-tasks`,
          { boardId: board.id, columnId: columns.todo.id },
        );
        expect(
          await db
            .select()
            .from(schema.taskTable)
            .where(eq(schema.taskTable.id, synced.id)),
        ).toMatchObject([
          {
            id: synced.id,
            boardId: board.id,
            columnId: columns.todo.id,
            title: "Mirrored issue 2",
            description: "Issue body",
            status: "to-do",
            number: 2,
          },
        ]);
        expect(
          await db
            .select()
            .from(taskRepoItemLinkTable)
            .where(eq(taskRepoItemLinkTable.taskId, synced.id)),
        ).toMatchObject([
          {
            taskId: synced.id,
            repoIssueId: issue2.id,
            repoPullRequestId: null,
            syncEnabled: true,
          },
        ]);
        expect(await send("GET", `${repoPath}/issues/2`)).toMatchObject({
          taskLinks: [{ taskId: synced.id, syncEnabled: true }],
        });
        await send(
          "POST",
          `${repoPath}/issues/2/synced-tasks/${synced.id}/retry`,
          undefined,
          400,
        );
        await send("DELETE", `${repoPath}/issues/2/synced-tasks/${synced.id}`);
        expect(
          await db
            .select()
            .from(taskRepoItemLinkTable)
            .where(eq(taskRepoItemLinkTable.taskId, synced.id)),
        ).toMatchObject([
          {
            taskId: synced.id,
            repoIssueId: issue2.id,
            syncEnabled: false,
            syncBrokenAt: null,
            syncBrokenReason: null,
          },
        ]);
        expect(await send("GET", `${repoPath}/issues/2`)).toMatchObject({
          taskLinks: [{ taskId: synced.id, syncEnabled: false }],
        });
      },
      [
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false,"config":{},"isActive":true,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"data":[{"id":"V","repoId":"V","number":2,"externalId":"1002","title":"Mirrored issue 2","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/2","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V"},{"id":"V","repoId":"V","number":1,"externalId":"1001","title":"Mirrored issue 1","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/1","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V"}],"pagination":{"total":2,"page":1,"pageSize":50,"totalPages":1}}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","repoId":"V","number":1,"externalId":"1001","title":"Mirrored issue 1","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/1","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V","taskLinks":[]}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"data":[{"id":"V","repoId":"V","number":1,"externalId":"2001","title":"Mirrored pull request 1","body":"Pull request body","state":"open","isDraft":false,"authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","headBranch":"feature","baseBranch":"main","labels":[{"name":"review","color":"0000ff"}],"commentCount":3,"additions":null,"deletions":null,"changedFiles":null,"url":"https://gitea.example.com/octo/wire-repo/pulls/1","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","mergedAt":null,"closedAt":null,"createdAt":"V","updatedAt":"V"}],"pagination":{"total":1,"page":1,"pageSize":50,"totalPages":1}}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","repoId":"V","number":1,"externalId":"2001","title":"Mirrored pull request 1","body":"Pull request body","state":"open","isDraft":false,"authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","headBranch":"feature","baseBranch":"main","labels":[{"name":"review","color":"0000ff"}],"commentCount":3,"additions":null,"deletions":null,"changedFiles":null,"url":"https://gitea.example.com/octo/wire-repo/pulls/1","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","mergedAt":null,"closedAt":null,"createdAt":"V","updatedAt":"V","taskLinks":[]}',
        },
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","taskId":"V","repoIssueId":"V","repoPullRequestId":null,"syncEnabled":false,"syncBrokenAt":null,"syncBrokenReason":null,"createdAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","repoId":"V","number":1,"externalId":"1001","title":"Mirrored issue 1","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/1","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V","taskLinks":[{"id":"V","taskId":"V","createdAt":"V","syncEnabled":false,"syncBrokenAt":null,"syncBrokenReason":null,"task":{"id":"V","title":"Wire linked task","status":"to-do","priority":"low","number":1,"boardId":"V"}}]}',
        },
        { status: 200, method: "DELETE", text: '{"id":"V"}' },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","repoId":"V","number":1,"externalId":"1001","title":"Mirrored issue 1","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/1","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V","taskLinks":[]}',
        },
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","boardId":"V","position":2,"number":2,"userId":null,"teamId":null,"title":"Mirrored issue 2","description":"Issue body","descriptionHistory":[],"status":"to-do","columnId":"V","priority":"low","milestoneId":null,"archivedAt":null,"archivedBy":null,"deletedAt":null,"deletedBy":null,"startDate":null,"dueDate":null,"createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","repoId":"V","number":2,"externalId":"1002","title":"Mirrored issue 2","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/2","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V","taskLinks":[{"id":"V","taskId":"V","createdAt":"V","syncEnabled":true,"syncBrokenAt":null,"syncBrokenReason":null,"task":{"id":"V","title":"Mirrored issue 2","status":"to-do","priority":"low","number":2,"boardId":"V"}}]}',
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        { status: 200, method: "DELETE", text: '{"id":"V"}' },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","repoId":"V","number":2,"externalId":"1002","title":"Mirrored issue 2","body":"Issue body","state":"open","authorLogin":"octo","authorAvatarUrl":"https://avatars.example.com/octo.png","assigneeLogins":["octo"],"labels":[{"name":"bug","color":"ff0000"}],"commentCount":2,"url":"https://gitea.example.com/octo/wire-repo/issues/2","externalCreatedAt":"2025-01-01T00:00:00.000Z","externalUpdatedAt":"2025-01-01T00:00:00.000Z","closedAt":null,"createdAt":"V","updatedAt":"V","taskLinks":[{"id":"V","taskId":"V","createdAt":"V","syncEnabled":false,"syncBrokenAt":null,"syncBrokenReason":null,"task":{"id":"V","title":"Mirrored issue 2","status":"to-do","priority":"low","number":2,"boardId":"V"}}]}',
        },
      ],
    );
  });

  it("covers local provider-gated read faces without external network calls", async () => {
    await lifecycle(
      async (send, org) => {
        const repo = await send<{ id: string }>("POST", "", createBody(org));
        const path = `/${repo.id}`;
        await seedIssue(repo.id, 1);
        await seedPullRequest(repo.id, 1);

        expect(await send("GET", `${path}/releases`)).toEqual([]);
        expect(await send("GET", `${path}/packages`)).toEqual([]);
        expect(await send("GET", `${path}/github-metadata`)).toEqual({
          labels: [],
          assignableUsers: [],
          milestones: [],
        });

        // The remaining provider-backed routes reject a Gitea repository before
        // any network use. These are real wire faces, not provider mocks.
        await send("GET", `${path}/contents`, undefined, 400);
        await send("GET", `${path}/tree`, undefined, 400);
        await send("GET", `${path}/pull-requests/1/files`, undefined, 400);
        await send("GET", `${path}/pull-requests/1/commits`, undefined, 400);
        await send("GET", `${path}/pull-requests/1/checks`, undefined, 400);
        await send("GET", `${path}/pull-requests/1/reviews`, undefined, 400);
        await send(
          "POST",
          `${path}/pull-requests/1/reviews`,
          { event: "APPROVE" },
          400,
        );
        await send(
          "POST",
          `${path}/pull-requests/1/review-comments/7/replies`,
          { body: "Reply" },
          400,
        );
        await send("GET", `${path}/milestones`, undefined, 400);
        await send("POST", `${path}/milestones`, { title: "v1" }, 400);
        await send("PATCH", `${path}/milestones/1`, {}, 400);
        await send(
          "POST",
          `${path}/issues/1/close`,
          { reason: "completed" },
          400,
        );
        await send("POST", `${path}/issues/1/reopen`, undefined, 400);
        await send(
          "POST",
          `${path}/issues/1/sub-issues`,
          { subIssueNumber: 2 },
          400,
        );
        await send("DELETE", `${path}/issues/1/sub-issues/2`, undefined, 400);
        await send(
          "POST",
          `${path}/issues/1/duplicate`,
          { canonicalNumber: 2 },
          400,
        );
        await send("DELETE", `${path}/issues/1/duplicate`, undefined, 400);
        await send("PATCH", `${path}/issues/1`, { title: "Updated" }, 400);
        await send(
          "POST",
          `${path}/issues/1/comments`,
          { body: "Comment" },
          400,
        );
        await send(
          "PATCH",
          `${path}/pull-requests/1`,
          { title: "Updated" },
          400,
        );
        await send(
          "POST",
          `${path}/pull-requests/1/comments`,
          { body: "Comment" },
          400,
        );
        await send("POST", `${path}/pull-requests/1/merge`, {}, 400);
      },
      [
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","slug":"wire-repo","externalId":null,"url":"https://gitea.example.com/octo/wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false,"config":{},"isActive":true,"orgPrivilege":null,"lastSyncedAt":null,"createdAt":"V","updatedAt":"V"}',
        },
        { status: 200, method: "GET", text: "[]" },
        { status: 200, method: "GET", text: "[]" },
        {
          status: 200,
          method: "GET",
          text: '{"labels":[],"assignableUsers":[],"milestones":[]}',
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "GET",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "PATCH",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "DELETE",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "DELETE",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "PATCH",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "PATCH",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
        {
          status: 400,
          method: "POST",
          text: "GitHub mutations are only supported for GitHub repos",
        },
      ],
    );
  });

  it("preserves feature-gate, validation, and permission ordering", async () => {
    const { org, user } = await seed(false);
    mockAuthenticatedSession(user);
    expect(
      await compare(`/api/repo?organizationId=${org}`, json("GET"), 200),
    ).toBe("[]");
    await compare(
      "/api/repo",
      json("POST", createBody(org)),
      404,
      "Repos is not enabled for this organization",
    );
    const repo = await seedRepo(org);
    expect(await compare(`/api/repo/${repo.id}`, json("GET"), 404)).toBe(
      "Repos is not enabled for this organization",
    );
    const viewerUser = (await createOrganizationMember()).user;
    await db.insert(schema.organizationMemberTable).values({
      organizationId: org,
      userId: viewerUser.id,
      role: "viewer",
      joinedAt: new Date(),
    });
    // The feature gate sits before permission middleware: even a viewer sees
    // the non-leaking disabled face rather than a permission failure.
    mockAuthenticatedSession(viewerUser);
    await compare(
      "/api/repo",
      json("POST", createBody(org)),
      404,
      "Repos is not enabled for this organization",
    );
    await compare(
      `/api/repo/${repo.id}`,
      json("PATCH", {}),
      404,
      "Repos is not enabled for this organization",
    );

    mockAuthenticatedSession(user);
    await enableRepos(org);
    const malformed = { ...json("POST", {}), body: "{" };
    expect(await compare("/api/repo", malformed, 400)).toBe(
      "Malformed JSON in request body",
    );
    await compare(
      "/api/repo",
      json("POST", { organizationId: org }),
      400,
      '{"data":{"organizationId":"V"},"error":[{"kind":"schema","type":"object","expected":"\\"provider\\"","received":"undefined","message":"Invalid key: Expected \\"provider\\" but received undefined","path":[{"type":"object","origin":"key","input":{"organizationId":"V"},"key":"provider"}]},{"kind":"schema","type":"object","expected":"\\"owner\\"","received":"undefined","message":"Invalid key: Expected \\"owner\\" but received undefined","path":[{"type":"object","origin":"key","input":{"organizationId":"V"},"key":"owner"}]},{"kind":"schema","type":"object","expected":"\\"name\\"","received":"undefined","message":"Invalid key: Expected \\"name\\" but received undefined","path":[{"type":"object","origin":"key","input":{"organizationId":"V"},"key":"name"}]}],"success":false}',
    );
    await compare(
      `/api/repo/${repo.id}`,
      json("PATCH", { isActive: "yes" }),
      400,
      '{"data":{"isActive":"yes"},"error":[{"kind":"schema","type":"boolean","input":"yes","expected":"boolean","received":"\\"yes\\"","message":"Invalid type: Expected boolean but received \\"yes\\"","path":[{"type":"object","origin":"value","input":{"isActive":"yes"},"key":"isActive","value":"yes"}]}],"success":false}',
    );
    expect(await compare("/api/repo/missing-repo", json("GET"), 404)).toBe(
      "Repo not found",
    );

    mockAuthenticatedSession(viewerUser);
    expect(await compare("/api/repo", json("POST", createBody(org)), 403)).toBe(
      "Insufficient permissions",
    );
    expect(await compare(`/api/repo/${repo.id}`, json("PATCH", {}), 403)).toBe(
      "Insufficient permissions",
    );
  });

  it("rejects invalid body shapes at validation before access", async () => {
    const { org, user } = await seed();
    const repo = await seedRepo(org);
    mockAuthenticatedSession(user);
    const path = `/${repo.id}`;
    const invalid: [string, string, unknown?, string?][] = [
      [
        "POST",
        "",
        {
          ...createBody(org),
          provider: "gitea",
          url: undefined,
          config: undefined,
        },
        '{"data":{"organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false},"error":[{"kind":"validation","type":"check","input":{"organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false},"expected":null,"received":"Object","message":"url is required for Gitea and Forgejo repositories","path":[{"type":"unknown","origin":"value","input":{"organizationId":"V","provider":"gitea","owner":"octo","name":"wire-repo","description":"Wire parity repository","defaultBranch":"main","isPrivate":false},"key":"url"}]}],"success":false}',
      ],
      [
        "PATCH",
        `/${repo.id}`,
        { config: { icon: 4 } },
        '{"data":{"config":{"icon":4}},"error":[{"kind":"schema","type":"string","input":4,"expected":"string","received":"4","message":"Invalid type: Expected string but received 4","path":[{"type":"object","origin":"value","input":{"config":{"icon":4}},"key":"config","value":{"icon":4}},{"type":"object","origin":"value","input":{"icon":4},"key":"icon","value":4}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/pull-requests/1/reviews`,
        { event: "LGTM" },
        '{"data":{"event":"LGTM"},"error":[{"kind":"schema","type":"picklist","input":"LGTM","expected":"(\\"APPROVE\\" | \\"REQUEST_CHANGES\\" | \\"COMMENT\\")","received":"\\"LGTM\\"","message":"Invalid type: Expected (\\"APPROVE\\" | \\"REQUEST_CHANGES\\" | \\"COMMENT\\") but received \\"LGTM\\"","path":[{"type":"object","origin":"value","input":{"event":"LGTM"},"key":"event","value":"LGTM"}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/pull-requests/1/review-comments/7/replies`,
        { body: "" },
        '{"data":{"body":""},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"body":""},"key":"body","value":""}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/issues/1/task-links`,
        {},
        '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"taskId\\"","received":"undefined","message":"Invalid key: Expected \\"taskId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"taskId"}]}],"success":false}',
      ],
      [
        "PUT",
        `${path}/media-upload`,
        { filename: "x" },
        '{"data":{"filename":"x"},"error":[{"kind":"schema","type":"object","expected":"\\"contentType\\"","received":"undefined","message":"Invalid key: Expected \\"contentType\\" but received undefined","path":[{"type":"object","origin":"key","input":{"filename":"x"},"key":"contentType"}]},{"kind":"schema","type":"object","expected":"\\"size\\"","received":"undefined","message":"Invalid key: Expected \\"size\\" but received undefined","path":[{"type":"object","origin":"key","input":{"filename":"x"},"key":"size"}]},{"kind":"schema","type":"object","expected":"\\"surface\\"","received":"undefined","message":"Invalid key: Expected \\"surface\\" but received undefined","path":[{"type":"object","origin":"key","input":{"filename":"x"},"key":"surface"}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/synced-issues`,
        {},
        '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"taskId\\"","received":"undefined","message":"Invalid key: Expected \\"taskId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"taskId"}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/issues/1/synced-tasks`,
        {},
        '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"boardId\\"","received":"undefined","message":"Invalid key: Expected \\"boardId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"boardId"}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/milestones`,
        { title: "" },
        '{"data":{"title":""},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"title":""},"key":"title","value":""}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/issues/1/close`,
        { reason: "done" },
        '{"data":{"reason":"done"},"error":[{"kind":"schema","type":"picklist","input":"done","expected":"(\\"completed\\" | \\"not_planned\\")","received":"\\"done\\"","message":"Invalid type: Expected (\\"completed\\" | \\"not_planned\\") but received \\"done\\"","path":[{"type":"object","origin":"value","input":{"reason":"done"},"key":"reason","value":"done"}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/issues/1/sub-issues`,
        { subIssueNumber: 0 },
        '{"data":{"subIssueNumber":0},"error":[{"kind":"validation","type":"min_value","input":0,"expected":">=1","received":"0","message":"Invalid value: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"subIssueNumber":0},"key":"subIssueNumber","value":0}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/issues/1/duplicate`,
        { canonicalNumber: 0 },
        '{"data":{"canonicalNumber":0},"error":[{"kind":"validation","type":"min_value","input":0,"expected":">=1","received":"0","message":"Invalid value: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"canonicalNumber":0},"key":"canonicalNumber","value":0}]}],"success":false}',
      ],
      [
        "PATCH",
        `${path}/issues/1`,
        { state: "merged" },
        '{"data":{"state":"merged"},"error":[{"kind":"schema","type":"picklist","input":"merged","expected":"(\\"open\\" | \\"closed\\")","received":"\\"merged\\"","message":"Invalid type: Expected (\\"open\\" | \\"closed\\") but received \\"merged\\"","path":[{"type":"object","origin":"value","input":{"state":"merged"},"key":"state","value":"merged"}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/issues/1/comments`,
        { body: "" },
        '{"data":{"body":""},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"body":""},"key":"body","value":""}]}],"success":false}',
      ],
      [
        "POST",
        `${path}/pull-requests/1/merge`,
        { method: "fast-forward" },
        '{"data":{"method":"fast-forward"},"error":[{"kind":"schema","type":"picklist","input":"fast-forward","expected":"(\\"merge\\" | \\"squash\\" | \\"rebase\\")","received":"\\"fast-forward\\"","message":"Invalid type: Expected (\\"merge\\" | \\"squash\\" | \\"rebase\\") but received \\"fast-forward\\"","path":[{"type":"object","origin":"value","input":{"method":"fast-forward"},"key":"method","value":"fast-forward"}]}],"success":false}',
      ],
    ];
    for (const [method, suffix, body, expected] of invalid) {
      await compare(`/api/repo${suffix}`, json(method, body), 400, expected);
    }
  });

  it("replays numeric path validation and non-strict numeric coercion", async () => {
    const { org, user } = await seed();
    const repo = await seedRepo(org);
    mockAuthenticatedSession(user);

    await compare(
      `/api/repo/${repo.id}/pull-requests/abc/files`,
      json("GET"),
      400,
      '{"data":{"id":"V","number":"abc"},"error":[{"kind":"validation","type":"integer","input":null,"expected":null,"received":"NaN","message":"Invalid integer: Received NaN","path":[{"type":"object","origin":"value","input":{"id":"V","number":"abc"},"key":"number","value":"abc"}]},{"kind":"validation","type":"min_value","input":null,"expected":">=1","received":"NaN","message":"Invalid value: Expected >=1 but received NaN","requirement":1,"path":[{"type":"object","origin":"value","input":{"id":"V","number":"abc"},"key":"number","value":"abc"}]}],"success":false}',
    );
    await compare(
      `/api/repo/${repo.id}/issues/0/close`,
      json("POST", { reason: "completed" }),
      400,
      '{"data":{"id":"V","number":"0"},"error":[{"kind":"validation","type":"min_value","input":0,"expected":">=1","received":"0","message":"Invalid value: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"id":"V","number":"0"},"key":"number","value":"0"}]}],"success":false}',
    );
    await compare(
      `/api/repo/${repo.id}/issues/abc/synced-tasks`,
      json("POST", { boardId: "board" }),
      400,
      '{"data":{"id":"V","number":"abc"},"error":[{"kind":"validation","type":"integer","input":null,"expected":null,"received":"NaN","message":"Invalid integer: Received NaN","path":[{"type":"object","origin":"value","input":{"id":"V","number":"abc"},"key":"number","value":"abc"}]},{"kind":"validation","type":"min_value","input":null,"expected":">=1","received":"NaN","message":"Invalid value: Expected >=1 but received NaN","requirement":1,"path":[{"type":"object","origin":"value","input":{"id":"V","number":"abc"},"key":"number","value":"abc"}]}],"success":false}',
    );
    // The detail validators only transform Number(...) without integer/min
    // constraints, so the request reaches the mirrored-row lookup with NaN;
    // Postgres rejects that comparison before a row lookup can answer 404.
    await compare(
      `/api/repo/${repo.id}/issues/abc`,
      json("GET"),
      500,
      "Database error",
    );
  });

  it("returns 401 anonymous and 403 outsider for every declared method/path", async () => {
    const { org } = await seed();
    const repo = await seedRepo(org);
    const outsider = await createOrganizationMember();
    const path = `/${repo.id}`;
    const cases: [string, string, unknown?][] = [
      ["GET", `?organizationId=${org}`],
      ["POST", "", createBody(org)],
      ["GET", `/${repo.id}`],
      ["PATCH", `/${repo.id}`, {}],
      ["DELETE", `/${repo.id}`],
      ["GET", `${path}/contents`],
      ["GET", `${path}/tree`],
      ["GET", `${path}/issues/1`],
      ["GET", `${path}/pull-requests/1`],
      ["GET", `${path}/issues`],
      ["GET", `${path}/pull-requests`],
      ["GET", `${path}/pull-requests/1/files`],
      ["GET", `${path}/pull-requests/1/commits`],
      ["GET", `${path}/pull-requests/1/checks`],
      ["GET", `${path}/pull-requests/1/reviews`],
      ["POST", `${path}/pull-requests/1/reviews`, { event: "APPROVE" }],
      [
        "POST",
        `${path}/pull-requests/1/review-comments/7/replies`,
        { body: "Reply" },
      ],
      ["POST", `${path}/issues/1/task-links`, { taskId: "task" }],
      ["POST", `${path}/pull-requests/1/task-links`, { taskId: "task" }],
      ["DELETE", `${path}/issues/1/task-links/task`],
      ["DELETE", `${path}/pull-requests/1/task-links/task`],
      [
        "PUT",
        `${path}/media-upload`,
        {
          filename: "image.png",
          contentType: "image/png",
          size: 1,
          surface: "description",
        },
      ],
      ["POST", `${path}/synced-issues`, { taskId: "task" }],
      ["POST", `${path}/issues/1/synced-tasks`, { boardId: "board" }],
      ["POST", `${path}/issues/1/synced-tasks/task/retry`],
      ["DELETE", `${path}/issues/1/synced-tasks/task`],
      ["GET", `${path}/releases`],
      ["GET", `${path}/packages`],
      ["GET", `${path}/github-metadata`],
      ["GET", `${path}/milestones`],
      ["POST", `${path}/milestones`, { title: "v1" }],
      ["PATCH", `${path}/milestones/1`, {}],
      ["POST", `${path}/issues/1/close`, { reason: "completed" }],
      ["POST", `${path}/issues/1/reopen`],
      ["POST", `${path}/issues/1/sub-issues`, { subIssueNumber: 2 }],
      ["DELETE", `${path}/issues/1/sub-issues/2`],
      ["POST", `${path}/issues/1/duplicate`, { canonicalNumber: 2 }],
      ["DELETE", `${path}/issues/1/duplicate`],
      ["PATCH", `${path}/issues/1`, {}],
      ["POST", `${path}/issues/1/comments`, { body: "Comment" }],
      ["PATCH", `${path}/pull-requests/1`, {}],
      ["POST", `${path}/pull-requests/1/comments`, { body: "Comment" }],
      ["POST", `${path}/pull-requests/1/merge`, {}],
      ["POST", `${path}/media-upload/finalize`, finalizeBody],
      ["POST", `${path}/sync`],
    ];
    // All 43 declared endpoints; both concrete spellings of the two generic
    // :itemType task-link routes are included (+2) -> 45 cases.
    expect(cases).toHaveLength(45);
    for (const [method, suffix, body] of cases) {
      mockAnonymousSession();
      await compare(
        `/api/repo${suffix}`,
        json(method, body),
        401,
        "Unauthorized",
      );
      mockAuthenticatedSession(outsider.user);
      await compare(
        `/api/repo${suffix}`,
        json(method, body),
        403,
        "You don't have access to this organization",
      );
    }
  });
  it("sync answers 202 with started:true for ?background=true", async () => {
    const seeded = await seed();
    const repo = await seedRepo(seeded.org);
    mockAuthenticatedSession(seeded.user);
    const path = `/api/repo/${repo.id}/sync?background=true`;
    const effect = await effectFace(path, { method: "POST" });
    const effectText = await effect.text();
    expect(effect.status).toBe(202);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({ started: true });
  });

  it("media-upload finalize 400s identically on a key outside the repo context", async () => {
    const seeded = await seed();
    const repo = await seedRepo(seeded.org);
    mockAuthenticatedSession(seeded.user);
    const path = `/api/repo/${repo.id}/media-upload/finalize`;
    const body = JSON.stringify({
      key: "other-org/asset/sneaky.png",
      filename: "sneaky.png",
      contentType: "image/png",
      size: 100,
      surface: "description",
    });
    // The 400 branch needs storage configured (the config check runs before
    // the key check); env() reads process.env live, so the test sees it.
    const prev = {
      endpoint: process.env.S3_ENDPOINT,
      bucket: process.env.S3_BUCKET,
    };
    process.env.S3_ENDPOINT = "http://127.0.0.1:9";
    process.env.S3_BUCKET = "wire-parity";
    try {
      const effect = await effectFace(path, {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
      });
      const effectText = await effect.text();
      expect(effect.status).toBe(400);
      expect(effect.headers.get("x-kaneo-face")).toBe("effect");
      expect(effect.headers.get("content-type")).toBe("application/json");
      expect(JSON.parse(effectText)).toEqual({
        message: "Upload key does not match repo context",
      });
    } finally {
      if (prev.endpoint === undefined) delete process.env.S3_ENDPOINT;
      else process.env.S3_ENDPOINT = prev.endpoint;
      if (prev.bucket === undefined) delete process.env.S3_BUCKET;
      else process.env.S3_BUCKET = prev.bucket;
    }
  });
});
