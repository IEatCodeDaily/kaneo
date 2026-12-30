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
import { effectFace, sortedHeaders } from "./harness";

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
  face: typeof effectFace,
  path: string,
  init: RequestInit,
  status: number,
) {
  const response = await face(path, init);
  const label = `${init.method} ${path}`;
  expect(response.headers.get("x-kaneo-face"), label).toBe("effect");
  const text = await response.text();
  expect(
    response.status,
    `${label}: body=${JSON.stringify(text.slice(0, 300))} headers=${sortedHeaders(response)}`,
  ).toBe(status);
  if (
    status === 200 ||
    status === 501 ||
    text.startsWith("{") ||
    text.startsWith("[")
  ) {
    expect(response.headers.get("content-type"), label).toBe(
      "application/json",
    );
  }
  return { text, headers: sortedHeaders(response) };
}

async function compare(
  path: string,
  status: number,
  init: RequestInit = { method: "GET" },
  expected?: string,
) {
  const effect = await request(effectFace, path, init, status);
  if (expected !== undefined) {
    expect(effect.text, `expected body for ${init.method} ${path}`).toBe(
      expected,
    );
  }
  return effect;
}

// Run each lifecycle from the same initial state. Keep the real ids for
// assertions and replace only those exact values and non-null timestamps in
// the wire transcript so null timestamps are never masked.
const normalizeTimestamps = (body: string) =>
  body.replace(/"(createdAt|updatedAt)":"[^"]+"/g, '"$1":"V"');
function transcript(face: typeof effectFace) {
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
        text: normalizeTimestamps(
          text.replaceAll(JSON.stringify(id), '"generated"'),
        ),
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
      await compare(path, 401, json(method, body), "Unauthorized");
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
    const invalid: [
      method: string,
      path: string,
      body: unknown,
      expected: string,
    ][] = [
      [
        "POST",
        inbox,
        { message: "missing type" },
        '{"data":{"message":"missing type"},"error":[{"kind":"schema","type":"object","expected":"\\"type\\"","received":"undefined","message":"Invalid key: Expected \\"type\\" but received undefined","path":[{"type":"object","origin":"key","input":{"message":"missing type"},"key":"type"}]}],"success":false}',
      ],
      [
        "PUT",
        preferences,
        { dueDateReminderLeadTimeMinutes: 4 },
        '{"data":{"dueDateReminderLeadTimeMinutes":4},"error":[{"kind":"validation","type":"min_value","input":4,"expected":">=5","received":"4","message":"Invalid value: Expected >=5 but received 4","requirement":5,"path":[{"type":"object","origin":"value","input":{"dueDateReminderLeadTimeMinutes":4},"key":"dueDateReminderLeadTimeMinutes","value":4}]}],"success":false}',
      ],
      [
        "PUT",
        `${preferences}/organizations/other`,
        { ...rule, boardMode: "none" },
        '{"data":{"isActive":true,"emailEnabled":true,"ntfyEnabled":false,"gotifyEnabled":false,"webhookEnabled":false,"boardMode":"none"},"error":[{"kind":"schema","type":"picklist","input":"none","expected":"(\\"all\\" | \\"selected\\")","received":"\\"none\\"","message":"Invalid type: Expected (\\"all\\" | \\"selected\\") but received \\"none\\"","path":[{"type":"object","origin":"value","input":{"isActive":true,"emailEnabled":true,"ntfyEnabled":false,"gotifyEnabled":false,"webhookEnabled":false,"boardMode":"none"},"key":"boardMode","value":"none"}]}],"success":false}',
      ],
      [
        "POST",
        github,
        { organizationId: "other", installationId: "42" },
        '{"data":{"organizationId":"other","installationId":"42"},"error":[{"kind":"schema","type":"number","input":"42","expected":"number","received":"\\"42\\"","message":"Invalid type: Expected number but received \\"42\\"","path":[{"type":"object","origin":"value","input":{"organizationId":"other","installationId":"42"},"key":"installationId","value":"42"}]}],"success":false}',
      ],
    ];
    for (const [method, path, body, expected] of invalid) {
      const init = json(method, body);
      expect(
        JSON.parse((await compare(path, 400, init, expected)).text),
      ).toMatchObject({
        success: false,
      });
      expect((await compare(path, 400, { ...init, body: "{" })).text).toBe(
        "Malformed JSON in request body",
      );
    }
    for (const [method, path] of organizationRoutes("other")) {
      if (!path.startsWith(github) || method === "POST") continue;
      await compare(
        path.split("?")[0] ?? "",
        400,
        { method },
        '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"organizationId\\"","received":"undefined","message":"Invalid key: Expected \\"organizationId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"organizationId"}]}],"success":false}',
      );
      const duplicate = await compare(
        `${path}&organizationId=second`,
        400,
        {
          method,
        },
        '{"data":{"organizationId":["other","second"]},"error":[{"kind":"schema","type":"string","input":["other","second"],"expected":"string","received":"Array","message":"Invalid type: Expected string but received Array","path":[{"type":"object","origin":"value","input":{"organizationId":["other","second"]},"key":"organizationId","value":["other","second"]}]}],"success":false}',
      );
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
    const { user, organization } = await createOrganizationMember();
    const other = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const { board } = await createBoardFixture({
      organizationId: organization.id,
    });
    await db.insert(schema.taskTable).values({
      id: "item",
      boardId: board.id,
      title: "Wire ticket",
      number: 1,
    });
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
      await compare(`${inbox}/${id}`, 200, json("DELETE"), '{"success":true}');
    }
    async function lifecycle(face: typeof effectFace) {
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
      expect(
        await db.select().from(table).where(eq(table.id, id)),
      ).toMatchObject([
        {
          id,
          userId: user.id,
          title: notification.title,
          content: notification.message,
          type: notification.type,
          eventData: notification.eventData,
          isRead: false,
          resourceId: "item",
          resourceType: "task",
        },
      ]);
      const path = `${inbox}/${id}`;
      expect(await send("GET", inbox)).toMatchObject([{ id }, { id: "flag" }]);
      expect(await send("GET", `${inbox}/unread-count`)).toEqual({ count: 1 });
      expect(await send("PATCH", `${path}/read`)).toMatchObject({
        id,
        isRead: true,
      });
      expect(
        await db
          .select({ id: table.id, isRead: table.isRead })
          .from(table)
          .where(eq(table.id, id)),
      ).toEqual([{ id, isRead: true }]);
      expect(await send("PATCH", `${path}/unread`)).toMatchObject({
        id,
        isRead: false,
      });
      expect(
        await db
          .select({ id: table.id, isRead: table.isRead })
          .from(table)
          .where(eq(table.id, id)),
      ).toEqual([{ id, isRead: false }]);
      expect(await send("PATCH", `${inbox}/read-all`)).toEqual({
        success: true,
      });
      expect(
        await db
          .select({ id: table.id, isRead: table.isRead })
          .from(table)
          .where(eq(table.id, id)),
      ).toEqual([{ id, isRead: true }]);
      expect(
        await db
          .select({ id: table.id, isRead: table.isRead })
          .from(table)
          .where(eq(table.id, "flag")),
      ).toEqual([{ id: "flag", isRead: false }]);
      expect(await send("GET", `${inbox}/unread-count`)).toEqual({ count: 0 });
      expect(await send("GET", inbox)).toMatchObject([
        { id, isRead: true },
        { id: "flag", isRead: false },
      ]);
      const offset = shapeHead();
      expect(await send("DELETE", path)).toEqual({ success: true });
      expect(await db.select().from(table).where(eq(table.id, id))).toEqual([]);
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
    const enrichedEventData = JSON.stringify({
      source: "wire",
      boardId: board.id,
      boardName: board.name,
      boardSlug: board.slug,
      taskNumber: 1,
      taskTitle: "Wire ticket",
      organizationId: organization.id,
      taskStatus: "to-do",
      taskStatusName: "to-do",
      taskStatusIcon: null,
      taskStatusIsFinal: false,
      flagTypeName: null,
      flagTypeColor: null,
    });
    const effect = await lifecycle(effectFace);
    expect(
      effect.map((entry) => entry.text),
      "effect transcript states every expected wire answer",
    ).toEqual([
      `{"id":"generated","userId":"${user.id}","title":"Inbox","content":"Wire message","type":"info","eventData":{"source":"wire"},"isRead":false,"resourceId":"item","resourceType":"task","createdAt":"V","updatedAt":"V"}`,
      `[{"id":"generated","userId":"${user.id}","title":"Inbox","content":"Wire message","type":"info","eventData":${enrichedEventData},"isRead":false,"resourceId":"item","resourceType":"task","createdAt":"V","updatedAt":"V"},{"id":"flag","userId":"${user.id}","title":null,"content":null,"type":"task_flag_raised","eventData":null,"isRead":false,"resourceId":null,"resourceType":null,"createdAt":"V","updatedAt":"V"}]`,
      `{"count":1}`,
      `{"id":"generated","userId":"${user.id}","title":"Inbox","content":"Wire message","type":"info","eventData":{"source":"wire"},"isRead":true,"resourceId":"item","resourceType":"task","createdAt":"V","updatedAt":"V"}`,
      `{"id":"generated","userId":"${user.id}","title":"Inbox","content":"Wire message","type":"info","eventData":{"source":"wire"},"isRead":false,"resourceId":"item","resourceType":"task","createdAt":"V","updatedAt":"V"}`,
      `{"success":true}`,
      `{"count":0}`,
      `[{"id":"generated","userId":"${user.id}","title":"Inbox","content":"Wire message","type":"info","eventData":${enrichedEventData},"isRead":true,"resourceId":"item","resourceType":"task","createdAt":"V","updatedAt":"V"},{"id":"flag","userId":"${user.id}","title":null,"content":null,"type":"task_flag_raised","eventData":null,"isRead":false,"resourceId":null,"resourceType":null,"createdAt":"V","updatedAt":"V"}]`,
      `{"success":true}`,
      `[{"id":"flag","userId":"${user.id}","title":null,"content":null,"type":"task_flag_raised","eventData":null,"isRead":false,"resourceId":null,"resourceType":null,"createdAt":"V","updatedAt":"V"}]`,
      `{"success":true}`,
    ]);
  });

  it("preserves Electric snapshot, cursor, handle precedence, refetch and multi-instance refusal", async () => {
    const { user } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    await db
      .insert(schema.notificationTable)
      .values({ id: "snapshot", userId: user.id });
    const path = `${inbox}/shape`;
    const snapshot = await compare(path, 200);
    expect(JSON.parse(snapshot.text)).toEqual([
      {
        key: "snapshot",
        value: {
          id: "snapshot",
          userId: user.id,
          title: null,
          content: null,
          type: "info",
          eventData: null,
          isRead: false,
          resourceId: null,
          resourceType: null,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        },
        headers: { operation: "insert" },
      },
      { headers: { control: "up-to-date" } },
    ]);
    expect(snapshot.headers).toContain(
      `electric-handle: ${notificationShapeHandle()}`,
    );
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
    await compare(
      `${path}?offset=${shapeHead()}`,
      409,
      { method: "GET" },
      '[{"headers":{"control":"must-refetch"}}]',
    );
    await compare(
      `${path}?offset=${shapeHead()}`,
      200,
      {
        headers: { "electric-handle": notificationShapeHandle() },
      },
      '[{"headers":{"control":"up-to-date"}}]',
    );
    await compare(
      `${path}?offset=now&handle=${notificationShapeHandle()}&live=true`,
      200,
      stale,
      '[{"headers":{"control":"up-to-date"}}]',
    );
    vi.stubEnv("REDIS_URL", "redis://localhost:6379");
    await compare(
      path,
      501,
      stale,
      '{"error":"The notification shape log is in-process and cannot sync across instances. Run the API without REDIS_URL (single instance) for shape sync, or back the log with a shared store."}',
    );
  });

  it("uses the session email, validates board selection, persists and removes organization rules", async () => {
    const { user, organization } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const organizationId = organization.id;
    const { board } = await createBoardFixture({ organizationId });
    if (!board) throw new Error("Missing board");
    const boardId = board.id;
    const path = `${preferences}/organizations/${organizationId}`;
    await compare(
      path,
      404,
      json("DELETE"),
      "Organization notification rule not found",
    );
    await compare(
      path,
      400,
      json("PUT", rule),
      "Enable email notifications globally before using them here",
    );
    await compare(
      preferences,
      400,
      json("PUT", { ntfyEnabled: true }),
      "ntfy requires a server URL and topic",
    );
    const selected = { ...rule, boardMode: "selected" };
    const selectedErrors = [
      "Select at least one board for selected board mode",
      "One or more selected boards are invalid",
    ] as const;
    for (const [index, selectedBoardIds] of [[], ["missing"]].entries()) {
      await compare(
        path,
        400,
        json("PUT", { ...selected, selectedBoardIds }),
        selectedErrors[index],
      );
    }
    async function lifecycle(face: typeof effectFace) {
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
      expect(
        await db
          .select()
          .from(schema.userNotificationPreferenceTable)
          .where(eq(schema.userNotificationPreferenceTable.userId, user.id)),
      ).toMatchObject([
        {
          userId: user.id,
          emailEnabled: true,
          taskCommentEnabled: false,
          dueDateReminderLeadTimeMinutes: 5,
        },
      ]);
      expect(await send("POST", inbox, { type: "task_comment" })).toBeNull();
      const input = { ...selected, selectedBoardIds: [boardId] };
      const saved = await send("PUT", path, input);
      expect(saved.organizations).toMatchObject([{ organizationId, ...input }]);
      const id: string = saved.organizations[0].id;
      expect(
        await db
          .select()
          .from(schema.userNotificationOrgRuleTable)
          .where(eq(schema.userNotificationOrgRuleTable.id, id)),
      ).toMatchObject([
        {
          id,
          userId: user.id,
          organizationId,
          isActive: true,
          emailEnabled: true,
          boardMode: "selected",
        },
      ]);
      expect(
        await db
          .select()
          .from(schema.userNotificationOrgBoardTable)
          .where(eq(schema.userNotificationOrgBoardTable.orgRuleId, id)),
      ).toMatchObject([{ orgRuleId: id, organizationId, boardId }]);
      expect(await send("GET", preferences)).toMatchObject({
        organizations: [{ id, ...input }],
      });
      expect(await send("PUT", path, rule)).toMatchObject({
        organizations: [{ id, ...rule, selectedBoardIds: [] }],
      });
      expect(
        await db
          .select()
          .from(schema.userNotificationOrgRuleTable)
          .where(eq(schema.userNotificationOrgRuleTable.id, id)),
      ).toMatchObject([{ id, boardMode: "all" }]);
      expect(
        await db
          .select()
          .from(schema.userNotificationOrgBoardTable)
          .where(eq(schema.userNotificationOrgBoardTable.orgRuleId, id)),
      ).toEqual([]);
      expect(await send("DELETE", path)).toMatchObject({
        emailAddress: user.email,
        organizations: [],
      });
      expect(
        await db
          .select()
          .from(schema.userNotificationOrgRuleTable)
          .where(eq(schema.userNotificationOrgRuleTable.id, id)),
      ).toEqual([]);
      expect(await send("GET", preferences)).toMatchObject({
        organizations: [],
      });
      return finish(id);
    }
    const effect = await lifecycle(effectFace);
    expect(
      effect.map((entry) => entry.text),
      "effect transcript states every expected wire answer",
    ).toEqual([
      `{"emailAddress":"${user.email}","emailEnabled":false,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":true,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":1440,"organizations":[],"createdAt":null,"updatedAt":null}`,
      `{"emailAddress":"${user.email}","emailEnabled":true,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":false,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":5,"organizations":[],"createdAt":"V","updatedAt":"V"}`,
      "null",
      `{"emailAddress":"${user.email}","emailEnabled":true,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":false,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":5,"organizations":[{"id":"generated","organizationId":"${organizationId}","organizationName":"Integration Test Organization","isActive":true,"emailEnabled":true,"ntfyEnabled":false,"gotifyEnabled":false,"webhookEnabled":false,"boardMode":"selected","selectedBoardIds":["${boardId}"],"createdAt":"V","updatedAt":"V"}],"createdAt":"V","updatedAt":"V"}`,
      `{"emailAddress":"${user.email}","emailEnabled":true,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":false,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":5,"organizations":[{"id":"generated","organizationId":"${organizationId}","organizationName":"Integration Test Organization","isActive":true,"emailEnabled":true,"ntfyEnabled":false,"gotifyEnabled":false,"webhookEnabled":false,"boardMode":"selected","selectedBoardIds":["${boardId}"],"createdAt":"V","updatedAt":"V"}],"createdAt":"V","updatedAt":"V"}`,
      `{"emailAddress":"${user.email}","emailEnabled":true,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":false,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":5,"organizations":[{"id":"generated","organizationId":"${organizationId}","organizationName":"Integration Test Organization","isActive":true,"emailEnabled":true,"ntfyEnabled":false,"gotifyEnabled":false,"webhookEnabled":false,"boardMode":"all","selectedBoardIds":[],"createdAt":"V","updatedAt":"V"}],"createdAt":"V","updatedAt":"V"}`,
      `{"emailAddress":"${user.email}","emailEnabled":true,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":false,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":5,"organizations":[],"createdAt":"V","updatedAt":"V"}`,
      `{"emailAddress":"${user.email}","emailEnabled":true,"ntfyEnabled":false,"ntfyConfigured":false,"ntfyServerUrl":null,"ntfyTopic":null,"ntfyTokenConfigured":false,"maskedNtfyToken":null,"gotifyEnabled":false,"gotifyConfigured":false,"gotifyServerUrl":null,"gotifyTokenConfigured":false,"maskedGotifyToken":null,"webhookEnabled":false,"webhookConfigured":false,"webhookUrl":null,"webhookSecretConfigured":false,"maskedWebhookSecret":null,"taskAssignmentEnabled":true,"taskCommentEnabled":false,"taskStatusChangeEnabled":true,"dueDateReminderEnabled":true,"dueDateReminderLeadTimeMinutes":5,"organizations":[],"createdAt":"V","updatedAt":"V"}`,
    ]);
    await compare(
      path,
      404,
      json("DELETE"),
      "Organization notification rule not found",
    );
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
    await compare(github + q, 200, { method: "GET" }, "[]");
    await compare(
      `${github}/repositories${q}`,
      503,
      { method: "GET" },
      "GitHub App is not configured",
    );
  });

  it("checks GitHub configuration before delegated access and binds install state to the actor", async () => {
    const { user, organization } = await createOrganizationMember({
      role: "owner",
    });
    mockAuthenticatedSession(user);
    const organizationId = organization.id;
    const q = `?organizationId=${organizationId}`;
    const urlPath = `${github}/install-url${q}`;
    await compare(
      urlPath,
      503,
      { method: "GET" },
      "GitHub App is not configured",
    );
    vi.stubEnv("GITHUB_APP_NAME", "wire-app");
    const issuedAt = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(issuedAt);
    const { text } = await compare(urlPath, 200);
    const parsedInstallUrl = JSON.parse(text) as { url: string };
    expect(parsedInstallUrl).toEqual({ url: expect.any(String) });
    const url = new URL(parsedInstallUrl.url);
    expect(url.pathname).toBe("/apps/wire-app/installations/new");
    expect(parseInstallState(url.searchParams.get("state") ?? "")).toEqual({
      organizationId,
      userId: user.id,
      issuedAt,
    });
    const init = json("POST", connect(organizationId));
    await compare(github, 503, init, "GitHub App is not configured");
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
    expect(JSON.parse(available.text)).toEqual([
      {
        installationId: 42,
        accountId: 7,
        accountLogin: "wire",
        accountType: "Organization",
        repositorySelection: "all",
        permissions: { issues: "read" },
      },
    ]);
    expect(delegated).toHaveBeenCalledTimes(1);
    await compare(
      github,
      403,
      json("POST", { organizationId, installationId: 43 }),
      "You do not administer this GitHub App installation",
    );
    expect(getInstallation).not.toHaveBeenCalled();
    getInstallation.mockResolvedValue({ data: { account: null } });
    await compare(
      github,
      400,
      json("POST", connect(organizationId)),
      "GitHub installation has no account",
    );
    getInstallation.mockResolvedValue({ data: installation });
    async function lifecycle(face: typeof effectFace) {
      const { send, finish } = transcript(face);
      const link = await send("POST", github, connect(organizationId));
      expect(link).toMatchObject({
        organizationId,
        installationId: 42,
        accountLogin: "wire",
      });
      expect(
        await db.select().from(table).where(eq(table.id, link.id)),
      ).toMatchObject([
        {
          id: link.id,
          organizationId,
          installationId: 42,
          accountId: 7,
          accountLogin: "wire",
          accountType: "Organization",
          repositorySelection: "all",
        },
      ]);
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
      paginate.mockRejectedValueOnce(new Error("octokit boom"));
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
    const effect = await lifecycle(effectFace);
    expect(
      effect.map((entry) => entry.text),
      "effect transcript states every expected wire answer",
    ).toEqual([
      `{"id":"generated","organizationId":"${organizationId}","installationId":42,"accountId":7,"accountLogin":"wire","accountType":"Organization","accountAvatarUrl":null,"repositorySelection":"all","permissions":{"issues":"read"},"createdAt":"V","updatedAt":"V"}`,
      `[{"id":"generated","organizationId":"${organizationId}","installationId":42,"accountId":7,"accountLogin":"wire","accountType":"Organization","accountAvatarUrl":null,"repositorySelection":"all","permissions":{"issues":"read"},"createdAt":"V","updatedAt":"V"}]`,
      `[{"id":1,"owner":"wire","name":"demo","fullName":"wire/demo","isPrivate":true,"defaultBranch":"main","installationId":42}]`,
      `{"success":true}`,
      "[]",
    ]);
    expect(getInstallationOctokit).toHaveBeenCalledWith(42);
  });

  it("leaves the public install callback and unknown shapes outside the executor", async () => {
    const { user } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    for (const [path, status, expected] of [
      [
        `${github}/install-callback`,
        400,
        "Missing GitHub installation callback data",
      ],
      [`${inbox}/unknown/path`, 404, "404 Not Found"],
      [`${preferences}/unknown/path`, 404, "404 Not Found"],
      [`${github}/unknown/path`, 404, "404 Not Found"],
    ] as const) {
      const response = await effectFace(path);
      const effectText = await response.text();
      expect(response.status, path).toBe(status);
      expect(response.headers.has("x-kaneo-face"), path).toBe(false);
      if (status === 404) {
        expect(response.headers.get("content-type"), path).toBe(
          "text/plain; charset=UTF-8",
        );
      }
      expect(effectText, path).toBe(expected);
    }
  });
});
