import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import {
  notificationShapeHandle,
  resetShapeLogForTests,
  shapeHead,
} from "../../../apps/api/src/notification/shape-log";
import { parseInstallState } from "../../../apps/api/src/organization-github/install-callback";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

const getGithubApp = vi.hoisted(() => vi.fn());
vi.mock(
  "../../../apps/api/src/plugins/github/utils/github-app",
  async (original) => ({
    ...(await original<
      typeof import("../../../apps/api/src/plugins/github/utils/github-app")
    >()),
    getGithubApp,
  }),
);

const inbox = "/api/notification";
const preferences = "/api/notification-preferences";
const github = "/api/organization-github";
const notification = {
  title: "Inbox",
  message: "Wire message",
  type: "info",
  eventData: { source: "wire" },
  relatedEntityId: "item",
  relatedEntityType: "task",
};
const settings = {
  emailEnabled: true,
  taskCommentEnabled: false,
  dueDateReminderLeadTimeMinutes: 5,
};
const rule = {
  isActive: true,
  emailEnabled: true,
  ntfyEnabled: false,
  gotifyEnabled: false,
  webhookEnabled: false,
  boardMode: "all",
};
const installation = {
  id: 42,
  account: { id: 7, login: "wire", type: "Organization" },
  repository_selection: "all",
  permissions: { issues: "read" },
};
const connect = (organizationId: string) => ({
  organizationId,
  installationId: installation.id,
});
type Call = [method: string, path: string, body?: unknown];

function organizationRoutes(org: string): Call[] {
  const path = `${preferences}/organizations/${org}`;
  const q = `?organizationId=${org}`;
  return [
    ["PUT", path, rule],
    ["DELETE", path],
    ["GET", `${github}/install-url${q}`],
    ["GET", github + q],
    ["GET", `${github}/available${q}`],
    ["POST", github, connect(org)],
    ["GET", `${github}/repositories${q}`],
    ["DELETE", `${github}/42${q}`],
  ];
}

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };

async function request(
  face: typeof honoFace,
  path: string,
  init: RequestInit,
  status: number,
) {
  const response = await face(path, init);
  const label = `${face === effectFace ? "effect" : "hono"} ${init.method} ${path}`;
  expect(response.headers.get("x-kaneo-face"), label).toBe(
    face === effectFace ? "effect" : null,
  );
  const text = await response.text();
  expect(
    response.status,
    `${label}: body=${JSON.stringify(text.slice(0, 300))} headers=${sortedHeaders(response)}`,
  ).toBe(status);
  return { text, headers: sortedHeaders(response) };
}

async function compare(
  path: string,
  status: number,
  init: RequestInit = { method: "GET" },
) {
  const hono = await request(honoFace, path, init, status);
  const effect = await request(effectFace, path, init, status);
  expect(effect, `${init.method} ${path}`).toEqual(hono);
  return effect;
}

// Run each lifecycle from the same initial state. Keep the real ids for
// assertions and replace only those exact values in the wire transcript.
const timestamps = normalizeBody(["createdAt", "updatedAt"]);
function transcript(face: typeof honoFace) {
  const responses: Awaited<ReturnType<typeof request>>[] = [];
  return {
    async send(method: string, path: string, body?: unknown) {
      const response = await request(face, path, json(method, body), 200);
      responses.push(response);
      return JSON.parse(response.text);
    },
    finish(id: string) {
      expect(id).toBeTruthy();
      return responses.map(({ headers, text }) => ({
        headers,
        text: timestamps(text.replaceAll(JSON.stringify(id), '"generated"')),
      }));
    },
  };
}

beforeEach(async () => {
  await resetTestDatabase();
  resetShapeLogForTests();
  getGithubApp.mockReset().mockReturnValue(null);
  vi.stubEnv("REDIS_URL", "");
  vi.stubEnv("GITHUB_APP_NAME", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("wave C4 wire parity", () => {
  it("authenticates all 19 registrations, then checks membership on the eight organization paths", async () => {
    const { organization } = await createOrganizationMember();
    const { user } = await createOrganizationMember();
    const scoped = organizationRoutes(organization.id);
    const calls: Call[] = [
      ["GET", inbox],
      ["GET", `${inbox}/unread-count`],
      ["GET", `${inbox}/shape`],
      ["POST", inbox, notification],
      ["PATCH", `${inbox}/item/read`],
      ["PATCH", `${inbox}/item/unread`],
      ["PATCH", `${inbox}/read-all`],
      ["DELETE", `${inbox}/clear-all`],
      ["DELETE", `${inbox}/item`],
      ["GET", preferences],
      ["PUT", preferences, settings],
      ...scoped,
    ];
    mockAnonymousSession();
    for (const [method, path, body] of calls)
      await compare(path, 401, json(method, body));
    mockAuthenticatedSession(user);
    for (const [method, path, body] of scoped) {
      expect((await compare(path, 403, json(method, body))).text).toBe(
        "You don't have access to this organization",
      );
    }
  });

  it("validates JSON before membership and queries before access", async () => {
    const { user } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const invalid: Call[] = [
      ["POST", inbox, { message: "missing type" }],
      ["PUT", preferences, { dueDateReminderLeadTimeMinutes: 4 }],
      [
        "PUT",
        `${preferences}/organizations/other`,
        { ...rule, boardMode: "none" },
      ],
      ["POST", github, { organizationId: "other", installationId: "42" }],
    ];
    for (const [method, path, body] of invalid) {
      const init = json(method, body);
      expect(JSON.parse((await compare(path, 400, init)).text)).toMatchObject({
        success: false,
      });
      expect((await compare(path, 400, { ...init, body: "{" })).text).toBe(
        "Malformed JSON in request body",
      );
    }
    for (const [method, path] of organizationRoutes("other")) {
      if (!path.startsWith(github) || method === "POST") continue;
      await compare(path.split("?")[0] ?? "", 400, { method });
      const duplicate = await compare(`${path}&organizationId=second`, 400, {
        method,
      });
      expect(JSON.parse(duplicate.text).data.organizationId).toEqual([
        "other",
        "second",
      ]);
    }
    expect((await compare(`${github}?organizationId=`, 400)).text).toBe(
      "Organization ID could not be determined",
    );
  });

  it("lists and mutates only the recipient's ordinary notifications and logs single deletes", async () => {
    const { user } = await createOrganizationMember();
    const other = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const table = schema.notificationTable;
    await db.insert(table).values([
      {
        id: "flag",
        userId: user.id,
        type: "task_flag_raised",
        createdAt: new Date(0),
      },
      { id: "foreign", userId: other.user.id, type: "info" },
    ]);
    for (const id of ["foreign", "flag", "missing"]) {
      for (const action of ["read", "unread"]) {
        expect(
          (await compare(`${inbox}/${id}/${action}`, 404, json("PATCH"))).text,
        ).toBe("Notification not found");
      }
      await compare(`${inbox}/${id}`, 200, json("DELETE"));
    }
    async function lifecycle(face: typeof honoFace) {
      const { send, finish } = transcript(face);
      const item = await send("POST", inbox, notification);
      expect(item).toMatchObject({
        userId: user.id,
        content: notification.message,
        resourceId: "item",
        resourceType: "task",
        eventData: notification.eventData,
        isRead: false,
      });
      const id: string = item.id;
      const path = `${inbox}/${id}`;
      expect(await send("GET", inbox)).toMatchObject([{ id }, { id: "flag" }]);
      expect(await send("GET", `${inbox}/unread-count`)).toEqual({ count: 1 });
      expect(await send("PATCH", `${path}/read`)).toMatchObject({
        id,
        isRead: true,
      });
      expect(await send("PATCH", `${path}/unread`)).toMatchObject({
        id,
        isRead: false,
      });
      expect(await send("PATCH", `${inbox}/read-all`)).toEqual({
        success: true,
      });
      expect(await send("GET", `${inbox}/unread-count`)).toEqual({ count: 0 });
      expect(await send("GET", inbox)).toMatchObject([
        { id, isRead: true },
        { id: "flag", isRead: false },
      ]);
      const offset = shapeHead();
      expect(await send("DELETE", path)).toEqual({ success: true });
      const delta = await compare(
        `${inbox}/shape?offset=${offset}&handle=${notificationShapeHandle()}`,
        200,
      );
      expect(JSON.parse(delta.text)).toEqual([
        { key: id, value: { id }, headers: { operation: "delete" } },
        { headers: { control: "up-to-date" } },
      ]);
      expect(await send("GET", inbox)).toMatchObject([{ id: "flag" }]);
      await db.insert(table).values({ id: "bulk", userId: user.id });
      expect(await send("DELETE", `${inbox}/clear-all`)).toEqual({
        success: true,
      });
      const rows = await db
        .select({ id: table.id, isRead: table.isRead })
        .from(table)
        .orderBy(table.id);
      expect(rows).toEqual([
        { id: "flag", isRead: false },
        { id: "foreign", isRead: false },
      ]);
      return finish(id);
    }
    const hono = await lifecycle(honoFace);
    expect(await lifecycle(effectFace)).toEqual(hono);
  });

  it("preserves Electric snapshot, cursor, handle precedence, refetch and multi-instance refusal", async () => {
    const { user } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    await db
      .insert(schema.notificationTable)
      .values({ id: "snapshot", userId: user.id });
    const path = `${inbox}/shape`;
    const snapshot = await compare(path, 200);
    expect(JSON.parse(snapshot.text)).toMatchObject([
      { key: "snapshot", headers: { operation: "insert" } },
      { headers: { control: "up-to-date" } },
    ]);
    expect(snapshot.headers).toContain(`electric-offset: ${shapeHead()}`);
    expect(snapshot.headers).toContain(`electric-cursor: ${shapeHead()}`);
    expect(snapshot.headers).toContain("electric-schema:");
    const stale = { headers: { "electric-handle": "stale" } };
    const reset = await compare(path, 409, stale);
    expect(reset.headers).toContain(
      `electric-handle: ${notificationShapeHandle()}`,
    );
    expect(reset.headers).not.toContain("electric-offset:");
    expect(JSON.parse(reset.text)).toEqual([
      { headers: { control: "must-refetch" } },
    ]);
    await compare(`${path}?offset=${shapeHead()}`, 409);
    await compare(`${path}?offset=${shapeHead()}`, 200, {
      headers: { "electric-handle": notificationShapeHandle() },
    });
    await compare(
      `${path}?offset=now&handle=${notificationShapeHandle()}&live=true`,
      200,
      stale,
    );
    vi.stubEnv("REDIS_URL", "redis://localhost:6379");
    await compare(path, 501, stale);
  });

  it("uses the session email, validates board selection, persists and removes organization rules", async () => {
    const { user, organization } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const organizationId = organization.id;
    const { board } = await createBoardFixture({ organizationId });
    if (!board) throw new Error("Missing board");
    const boardId = board.id;
    const path = `${preferences}/organizations/${organizationId}`;
    await compare(path, 404, json("DELETE"));
    await compare(path, 400, json("PUT", rule));
    await compare(preferences, 400, json("PUT", { ntfyEnabled: true }));
    const selected = { ...rule, boardMode: "selected" };
    for (const selectedBoardIds of [[], ["missing"]]) {
      await compare(path, 400, json("PUT", { ...selected, selectedBoardIds }));
    }
    async function lifecycle(face: typeof honoFace) {
      const { send, finish } = transcript(face);
      expect(await send("GET", preferences)).toMatchObject({
        emailAddress: user.email,
        emailEnabled: false,
        organizations: [],
      });
      expect(await send("PUT", preferences, settings)).toMatchObject({
        ...settings,
        emailAddress: user.email,
      });
      expect(await send("POST", inbox, { type: "task_comment" })).toBeNull();
      const input = { ...selected, selectedBoardIds: [boardId] };
      const saved = await send("PUT", path, input);
      expect(saved.organizations).toMatchObject([{ organizationId, ...input }]);
      const id: string = saved.organizations[0].id;
      expect(await send("GET", preferences)).toMatchObject({
        organizations: [{ id, ...input }],
      });
      expect(await send("PUT", path, rule)).toMatchObject({
        organizations: [{ id, ...rule, selectedBoardIds: [] }],
      });
      expect(await send("DELETE", path)).toMatchObject({
        emailAddress: user.email,
        organizations: [],
      });
      expect(await send("GET", preferences)).toMatchObject({
        organizations: [],
      });
      return finish(id);
    }
    const hono = await lifecycle(honoFace);
    const table = schema.userNotificationPreferenceTable;
    await db.delete(table).where(eq(table.userId, user.id));
    expect(await lifecycle(effectFace)).toEqual(hono);
    await compare(path, 404, json("DELETE"));
  });

  it("requires manage_connections only for install-url, available, connect and disconnect", async () => {
    const { user, organization } = await createOrganizationMember({
      role: "member",
    });
    mockAuthenticatedSession(user);
    const q = `?organizationId=${organization.id}`;
    for (const [method, path, body] of [
      ["GET", `${github}/install-url${q}`],
      ["GET", `${github}/available${q}`],
      ["POST", github, connect(organization.id)],
      ["DELETE", `${github}/42${q}`],
    ] satisfies Call[]) {
      expect((await compare(path, 403, json(method, body))).text).toBe(
        "Insufficient permissions",
      );
    }
    await compare(github + q, 200);
    await compare(`${github}/repositories${q}`, 503);
  });

  it("checks GitHub configuration before delegated access and binds install state to the actor", async () => {
    const { user, organization } = await createOrganizationMember({
      role: "owner",
    });
    mockAuthenticatedSession(user);
    const organizationId = organization.id;
    const q = `?organizationId=${organizationId}`;
    const urlPath = `${github}/install-url${q}`;
    await compare(urlPath, 503);
    vi.stubEnv("GITHUB_APP_NAME", "wire-app");
    const issuedAt = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(issuedAt);
    const { text } = await compare(urlPath, 200);
    const url = new URL(JSON.parse(text).url);
    expect(url.pathname).toBe("/apps/wire-app/installations/new");
    expect(parseInstallState(url.searchParams.get("state") ?? "")).toEqual({
      organizationId,
      userId: user.id,
      issuedAt,
    });
    const init = json("POST", connect(organizationId));
    await compare(github, 503, init);
    getGithubApp.mockReturnValue({});
    expect((await compare(`${github}/available${q}`, 200)).text).toBe("[]");
    expect((await compare(github, 403, init)).text).toBe(
      "You do not administer this GitHub App installation",
    );
    expect((await compare(github + q, 200)).text).toBe("[]");
    getGithubApp.mockImplementation(() => {
      throw new Error("app lookup failed");
    });
    expect(JSON.parse((await compare(github, 500, init)).text)).toEqual({
      message: "Internal Server Error",
      error: "app lookup failed",
    });
  });

  it("connects an administered installation, lists its repositories, then deletes only the requested org's link", async () => {
    const { user, organization } = await createOrganizationMember({
      role: "owner",
    });
    const other = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const organizationId = organization.id;
    const q = `?organizationId=${organizationId}`;
    const table = schema.organizationGithubInstallationTable;
    await db.insert(table).values({
      ...connect(other.organization.id),
      accountId: 7,
      accountLogin: "foreign",
      accountType: "Organization",
    });
    await db.insert(schema.githubUserGrantTable).values({
      userId: user.id,
      providerId: "github-delegation",
      githubUserId: "7",
      githubLogin: "wire",
      accessToken: "fixture",
    });
    // The fetch stub must carry a populated `url`: constructor-built
    // Responses have url=""), and octokit's paginate parses response.url
    // (TypeError "Invalid URL" → tagged plain-text 500) after normalization.
    const delegated = vi.fn(async () => {
      const response = Response.json({
        total_count: 1,
        installations: [installation],
      });
      Object.defineProperty(response, "url", {
        value: "https://api.github.com/user/installations?per_page=100",
      });
      return response;
    });
    vi.stubGlobal("fetch", delegated);
    const getInstallation = vi.fn().mockResolvedValue({ data: installation });
    const paginate = vi.fn().mockResolvedValue([
      {
        id: 1,
        name: "demo",
        full_name: "wire/demo",
        owner: { login: "wire" },
        private: true,
        default_branch: "main",
      },
    ]);
    const getInstallationOctokit = vi.fn().mockResolvedValue({
      rest: { apps: { listReposAccessibleToInstallation: vi.fn() } },
      paginate,
    });
    getGithubApp.mockReturnValue({
      octokit: { rest: { apps: { getInstallation } } },
      getInstallationOctokit,
    });
    const available = await compare(`${github}/available${q}`, 200);
    expect(JSON.parse(available.text)).toMatchObject([
      { installationId: 42, accountLogin: "wire", repositorySelection: "all" },
    ]);
    expect(delegated).toHaveBeenCalledTimes(2);
    await compare(
      github,
      403,
      json("POST", { organizationId, installationId: 43 }),
    );
    expect(getInstallation).not.toHaveBeenCalled();
    getInstallation.mockResolvedValue({ data: { account: null } });
    await compare(github, 400, json("POST", connect(organizationId)));
    getInstallation.mockResolvedValue({ data: installation });
    async function lifecycle(face: typeof honoFace) {
      const { send, finish } = transcript(face);
      const link = await send("POST", github, connect(organizationId));
      expect(link).toMatchObject({
        organizationId,
        installationId: 42,
        accountLogin: "wire",
      });
      expect(await send("GET", github + q)).toEqual([link]);
      const repos = `${github}/repositories${q}`;
      expect(await send("GET", repos)).toMatchObject([
        {
          fullName: "wire/demo",
          installationId: 42,
          isPrivate: true,
          defaultBranch: "main",
        },
      ]);
      paginate
        .mockRejectedValueOnce(new Error("octokit boom"))
        .mockRejectedValueOnce(new Error("octokit boom"));
      expect((await compare(repos, 500)).text).toBe("octokit boom");
      expect(await send("DELETE", `${github}/4.2e1${q}`)).toEqual({
        success: true,
      });
      expect(await send("GET", github + q)).toEqual([]);
      const links = await db.select().from(table);
      expect(links).toMatchObject([
        { organizationId: other.organization.id, installationId: 42 },
      ]);
      return finish(link.id);
    }
    const hono = await lifecycle(honoFace);
    expect(await lifecycle(effectFace)).toEqual(hono);
    expect(getInstallationOctokit).toHaveBeenCalledWith(42);
  });

  it("leaves the public install callback and unknown shapes on Hono", async () => {
    const { user } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    for (const [path, status] of [
      [`${github}/install-callback`, 400],
      [`${inbox}/unknown/path`, 404],
      [`${preferences}/unknown/path`, 404],
      [`${github}/unknown/path`, 404],
    ] as const) {
      const hono = await honoFace(path);
      const effect = await effectFace(path);
      for (const response of [hono, effect]) {
        expect(response.status, path).toBe(status);
        expect(response.headers.has("x-kaneo-face"), path).toBe(false);
      }
      expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
      expect(await effect.text()).toBe(await hono.text());
    }
  });
});
