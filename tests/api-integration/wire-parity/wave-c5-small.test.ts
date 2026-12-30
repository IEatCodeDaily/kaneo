import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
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
 * F2-final wave C5 wire parity (KFL-438): the small contract groups — agent,
 * ai, team, resource-grant, admin, oidc-team-sync, oauth and
 * account-authentication. The suite drives requests through the real app
 * chain; the scoped-out groups (mcp, config) and executor gaps are listed in
 * group-specs-c5-small.ts.
 */

const json = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };

// Replace only non-null generated ids, timestamps, avatar URLs, and agent
// key prefixes in lifecycle replays. Null values and nonvolatile schema keys
// are never masked.
const VOLATILE_ID_AND_TIME_FIELDS = [
  "id",
  "organizationId",
  "userId",
  "teamId",
  "resourceId",
  "createdAt",
  "updatedAt",
] as const;

const normalizeLifecycle = (body: string) =>
  body
    .replace(
      new RegExp(`"(${VOLATILE_ID_AND_TIME_FIELDS.join("|")})":"[^"]+"`, "g"),
      '"$1":"V"',
    )
    .replace(/\/api\/(user|team)\/avatar\/[^"]+/g, "/api/$1/avatar/V")
    .replace(/kaneo_agent_[^"]+/g, "kaneo_agent_V");

// 1x1 transparent PNG: valid magic bytes and base64 padding.
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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
    status === 201 ||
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
    expect(effect.text, `expected body for ${init.method} ${path}`).toBe(
      expected,
    );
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
  prefix: string,
  run: (send: Send, org: string, userId: string) => Promise<void>,
  expected: { status: number; method: string; text: string }[],
  // Optional per-replay scrub applied to the RAW response text before id
  // normalization — for routes whose cores are verbatim global selects,
  // where a later replay's rows leak into an earlier replay's faces.
  clean?: (text: string, org: string) => string,
) {
  async function replay(face: typeof effectFace) {
    const member = await createOrganizationMember({ role: "admin" });
    mockAuthenticatedSession(member.user);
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
        `${prefix}${suffix}`,
        json(method, body),
        status,
      );
      let value: unknown = null;
      try {
        value = JSON.parse(result.text);
      } catch {
        // Plain-text error faces are intentional; lifecycle callers only parse JSON successes.
      }
      const raw = clean
        ? clean(result.text, member.organization.id)
        : result.text;
      responses.push({ ...result, method, text: normalizeLifecycle(raw) });
      return value as T;
    };
    await run(send, member.organization.id, member.user.id);
    return responses;
  }
  const effect = await replay(effectFace);
  expect(
    effect.map(({ status, method, text }) => ({ status, method, text })),
    "effect transcript states every expected wire answer",
  ).toEqual(expected);
}

async function seed(role = "admin") {
  const member = await createOrganizationMember({ role });
  return {
    user: member.user,
    organization: member.organization,
    org: member.organization.id,
  };
}

async function addMember(organizationId: string, role: string) {
  const userId = `user-${randomUUID()}`;
  const [user] = await db
    .insert(schema.userTable)
    .values({
      id: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      name: "Wire Member",
    })
    .returning();
  if (!user) throw new Error("Missing user fixture");
  const [membership] = await db
    .insert(schema.organizationMemberTable)
    .values({ organizationId, userId, role, joinedAt: new Date() })
    .returning();
  if (!membership) throw new Error("Missing membership fixture");
  return { user, membership };
}

async function seedTeam(
  organizationId: string,
  name: string,
  extra: Partial<typeof schema.teamTable.$inferInsert> = {},
) {
  const id = `team-${randomUUID()}`;
  const [team] = await db
    .insert(schema.teamTable)
    .values({
      id,
      name,
      organizationId,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...extra,
    })
    .returning();
  if (!team) throw new Error("Missing team fixture");
  return team;
}

async function makeInstanceAdmin(userId: string) {
  const [admin] = await db
    .update(schema.userTable)
    .set({ role: "admin" })
    .where(eq(schema.userTable.id, userId))
    .returning();
  if (!admin) throw new Error("Missing admin user");
  return admin;
}

// Every registered method/path on the C5 Effect face. Order follows
// group-specs-c5-small.ts so a dropped endpoint fails here too.
const c5Routes: [string, string][] = [
  ["GET", "/api/agent"],
  ["POST", "/api/agent"],
  ["POST", "/api/agent/agent-1/token"],
  ["DELETE", "/api/agent/agent-1"],
  ["PUT", "/api/agent/agent-1/avatar"],
  ["DELETE", "/api/agent/agent-1/avatar"],
  ["GET", "/api/ai/organization/org-1/settings"],
  ["PATCH", "/api/ai/organization/org-1/settings"],
  ["PATCH", "/api/ai/organization/org-1/members/member-1/limits"],
  ["POST", "/api/ai/organization/org-1/chat"],
  ["POST", "/api/ai/organization/org-1/generate-dashboard"],
  ["GET", "/api/team/hierarchy"],
  ["PUT", "/api/team/team-1/parent"],
  ["GET", "/api/team/team-1/effective-members"],
  ["PUT", "/api/team/team-1/avatar"],
  ["DELETE", "/api/team/team-1/avatar"],
  ["GET", "/api/resource-grant/org-1/board/board-1"],
  ["GET", "/api/resource-grant/org-1/board/board-1/org-privilege"],
  ["PUT", "/api/resource-grant/org-1/board/board-1/org-privilege"],
  ["PUT", "/api/resource-grant/org-1/board/board-1"],
  ["DELETE", "/api/resource-grant/org-1/board/board-1/grant-1"],
  ["GET", "/api/admin/status"],
  ["GET", "/api/admin/organizations"],
  ["GET", "/api/oidc-team-sync"],
  ["PUT", "/api/oidc-team-sync"],
  ["GET", "/api/oauth/id-token"],
  ["GET", "/api/account-authentication/identities"],
];

describe("API integration: F2-final wave C5 wire parity (small groups)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterEach(() => {
    delete process.env.SINGLE_ORG_MODE;
  });

  it("answers every C5 route with the same anonymous 401 face", async () => {
    mockAnonymousSession();
    for (const [method, path] of c5Routes) {
      expect(await compare(path, json(method), 401), `${method} ${path}`).toBe(
        "Unauthorized",
      );
    }
  });

  it("replays the agent lifecycle", async () => {
    await lifecycle(
      "/api/agent",
      async (send, org) => {
        const created = await send<{ id: string; key: string; start: string }>(
          "POST",
          "",
          {
            organizationId: org,
            name: "Wire Agent",
            permissions: { board: ["read"], task: ["read", "create"] },
          },
          201,
        );
        expect(created.key.startsWith("kaneo_agent_")).toBe(true);
        expect(created.start).toBe(created.key.slice(0, 16));
        expect(
          await db
            .select()
            .from(schema.userTable)
            .where(eq(schema.userTable.id, created.id)),
        ).toMatchObject([
          { id: created.id, name: "Wire Agent", role: "agent", image: null },
        ]);
        expect(
          await db
            .select()
            .from(schema.organizationMemberTable)
            .where(eq(schema.organizationMemberTable.userId, created.id)),
        ).toMatchObject([
          { organizationId: org, userId: created.id, role: "member" },
        ]);
        expect(
          await db
            .select()
            .from(schema.apikeyTable)
            .where(eq(schema.apikeyTable.referenceId, created.id)),
        ).toMatchObject([
          { referenceId: created.id, start: created.start, enabled: true },
        ]);
        expect(await send("GET", `?organizationId=${org}`)).toMatchObject([
          { id: created.id, name: "Wire Agent", image: null, type: "agent" },
        ]);
        const avatar = await send<{ id: string; url: string; size: number }>(
          "PUT",
          `/${created.id}/avatar`,
          { contentType: "image/png", data: PNG_1X1 },
        );
        expect(avatar.url).toContain("/api/user/avatar/");
        expect(
          await db
            .select({ id: schema.userTable.id, image: schema.userTable.image })
            .from(schema.userTable)
            .where(eq(schema.userTable.id, created.id)),
        ).toEqual([{ id: created.id, image: avatar.url }]);
        expect(await send("GET", `?organizationId=${org}`)).toMatchObject([
          { id: created.id, image: avatar.url },
        ]);
        expect(await send("DELETE", `/${created.id}/avatar`)).toEqual({
          success: true,
        });
        expect(
          await db
            .select({ id: schema.userTable.id, image: schema.userTable.image })
            .from(schema.userTable)
            .where(eq(schema.userTable.id, created.id)),
        ).toEqual([{ id: created.id, image: null }]);
        const rotated = await send<{ id: string; key: string; start: string }>(
          "POST",
          `/${created.id}/token`,
          undefined,
          201,
        );
        expect(rotated.id).toBe(created.id);
        expect(rotated.key.startsWith("kaneo_agent_")).toBe(true);
        expect(
          await db
            .select()
            .from(schema.apikeyTable)
            .where(eq(schema.apikeyTable.referenceId, created.id)),
        ).toMatchObject([
          { referenceId: created.id, start: rotated.start, enabled: true },
        ]);
        expect(await send("DELETE", `/${created.id}`)).toEqual({
          success: true,
        });
        expect(
          await db
            .select()
            .from(schema.userTable)
            .where(eq(schema.userTable.id, created.id)),
        ).toEqual([]);
        expect(
          await db
            .select()
            .from(schema.apikeyTable)
            .where(eq(schema.apikeyTable.referenceId, created.id)),
        ).toEqual([]);
        expect(await send("GET", `?organizationId=${org}`)).toEqual([]);
        await send("POST", `/${created.id}/token`, undefined, 404);
      },
      [
        {
          status: 201,
          method: "POST",
          text: '{"id":"V","name":"Wire Agent","key":"kaneo_agent_V","start":"kaneo_agent_V","type":"agent"}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","name":"Wire Agent","createdAt":"V","image":null,"type":"agent","token":{"id":"V","start":"kaneo_agent_V","createdAt":"V"}}]',
        },
        {
          status: 200,
          method: "PUT",
          text: '{"id":"V","url":"/api/user/avatar/V","size":70}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","name":"Wire Agent","createdAt":"V","image":"/api/user/avatar/V","type":"agent","token":{"id":"V","start":"kaneo_agent_V","createdAt":"V"}}]',
        },
        { status: 200, method: "DELETE", text: '{"success":true}' },
        {
          status: 201,
          method: "POST",
          text: '{"id":"V","key":"kaneo_agent_V","start":"kaneo_agent_V"}',
        },
        { status: 200, method: "DELETE", text: '{"success":true}' },
        { status: 200, method: "GET", text: "[]" },
        { status: 404, method: "POST", text: "Agent not found" },
      ],
    );
  });

  it("pins agent admin gate, validation and raw-body faces", async () => {
    const { user, org } = await seed("admin");
    const { user: member } = await addMember(org, "member");

    mockAuthenticatedSession(member);
    expect(
      await compare(`/api/agent?organizationId=${org}`, json("GET"), 403),
    ).toBe("Organization admin access required");
    expect(
      await compare(
        "/api/agent",
        json("POST", {
          organizationId: org,
          name: "Wire Agent",
          permissions: { board: ["read"] },
        }),
        403,
      ),
    ).toBe("Organization admin access required");
    // Name/org validation runs before the admin gate.
    expect(
      await compare(
        "/api/agent",
        json("POST", {
          organizationId: org,
          name: "ab",
          permissions: { board: ["read"] },
        }),
        400,
      ),
    ).toBe("Name (3+ characters) and organizationId are required");

    mockAuthenticatedSession(user);
    expect(await compare("/api/agent", json("GET"), 400)).toBe(
      "organizationId is required",
    );
    const valid = {
      organizationId: org,
      name: "Wire Agent",
      permissions: { board: ["read"] },
    };
    expect(
      await compare("/api/agent", json("POST", { ...valid, name: "ab" }), 400),
    ).toBe("Name (3+ characters) and organizationId are required");
    expect(
      await compare(
        "/api/agent",
        json("POST", { ...valid, permissions: null }),
        400,
      ),
    ).toBe("Explicit permissions are required");
    expect(
      await compare(
        "/api/agent",
        json("POST", { ...valid, permissions: { bogus: ["read"] } }),
        400,
      ),
    ).toBe("Invalid agent permission: bogus");
    expect(
      await compare(
        "/api/agent",
        json("POST", { ...valid, permissions: { task: ["fly"] } }),
        400,
      ),
    ).toBe("Invalid agent permission: task");
    expect(
      await compare(
        "/api/agent",
        json("POST", { ...valid, permissions: {} }),
        400,
      ),
    ).toBe("At least one permission is required");

    // Two distinct 500 classes, both byte-identical across faces (compare
    // pins equality): a raw c.req.json() parse failure surfaces as the JSON
    // onError 500, while a body that parses (null) then derefs escapes as
    // runRoute's plain-text defect 500.
    const malformed = { ...json("POST", {}), body: "{" };
    const malformedFace = await compare("/api/agent", malformed, 500);
    expect(JSON.parse(malformedFace)).toEqual({
      message: "Internal Server Error",
      error: expect.any(String),
    });
    const nullFace = await compare(
      "/api/agent",
      { ...json("POST", {}), body: "null" },
      500,
    );
    expect(nullFace.startsWith("Cannot read properties of null")).toBe(true);

    expect(
      await compare("/api/agent/missing-agent/token", json("POST"), 404),
    ).toBe("Agent not found");
    expect(await compare("/api/agent/missing-agent", json("DELETE"), 404)).toBe(
      "Agent not found",
    );
    expect(
      await compare(
        "/api/agent/missing-agent/avatar",
        json("PUT", { contentType: "image/png", data: PNG_1X1 }),
        404,
      ),
    ).toBe("Agent not found");
    expect(
      await compare("/api/agent/missing-agent/avatar", json("DELETE"), 404),
    ).toBe("Agent not found");

    const agent = await db
      .insert(schema.userTable)
      .values({
        id: `agent-${randomUUID()}`,
        email: `agent-${randomUUID()}@agents.invalid`,
        emailVerified: false,
        name: "Wire Agent",
        role: "agent",
      })
      .returning();
    const agentRow = agent[0];
    if (!agentRow) throw new Error("Missing agent fixture");
    await db.insert(schema.organizationMemberTable).values({
      organizationId: org,
      userId: agentRow.id,
      role: "member",
      joinedAt: new Date(),
    });
    expect(
      await compare(
        `/api/agent/${agentRow.id}/avatar`,
        json("PUT", { contentType: "image/gif", data: PNG_1X1 }),
        400,
      ),
    ).toBe("Unsupported image type. Upload a PNG, JPEG, or WebP image.");
    expect(
      await compare(
        `/api/agent/${agentRow.id}/avatar`,
        json("PUT", { contentType: "image/png", data: "not-base64!" }),
        400,
      ),
    ).toBe("Image data must be base64 encoded.");
    expect(
      await compare(
        `/api/agent/${agentRow.id}/avatar`,
        json("PUT", { data: PNG_1X1 }),
        400,
      ),
    ).toBe("contentType and data are required");
  });

  it("pins ai settings, member limits and validation faces", async () => {
    const { user, org } = await seed("admin");
    const { user: member, membership } = await addMember(org, "member");
    const { user: outsider } = await seed("admin");

    mockAuthenticatedSession(user);
    expect(
      await compare(
        `/api/ai/organization/${org}/settings`,
        json("GET"),
        200,
        '{"enabled":false,"defaultTokenLimit":1024,"defaultCharacterLimit":4000,"providerBaseUrl":null,"providerModel":null,"memberTokenLimit":null,"memberCharacterLimit":null,"effectiveTokenLimit":1024,"effectiveCharacterLimit":4000,"providerApiKeySet":false,"configured":false}',
      ),
    ).toContain('"enabled":false');
    const patched = await compare(
      `/api/ai/organization/${org}/settings`,
      json("PATCH", {
        enabled: true,
        defaultTokenLimit: 120,
        defaultCharacterLimit: 600,
        providerBaseUrl: "https://ai.example.com/v1",
        providerModel: "gpt-wire",
        providerApiKey: "wire-provider-key",
      }),
      200,
      '{"enabled":true,"defaultTokenLimit":120,"defaultCharacterLimit":600,"providerBaseUrl":"https://ai.example.com/v1","providerModel":"gpt-wire","memberTokenLimit":null,"memberCharacterLimit":null,"effectiveTokenLimit":120,"effectiveCharacterLimit":600,"providerApiKeySet":true,"configured":true}',
    );
    expect(patched).not.toContain("wire-provider-key");
    const [orgRow] = await db
      .select({
        aiEnabled: schema.organizationTable.aiEnabled,
        aiDefaultTokenLimit: schema.organizationTable.aiDefaultTokenLimit,
        aiDefaultCharacterLimit:
          schema.organizationTable.aiDefaultCharacterLimit,
        aiProviderBaseUrl: schema.organizationTable.aiProviderBaseUrl,
        aiProviderModel: schema.organizationTable.aiProviderModel,
        aiProviderApiKey: schema.organizationTable.aiProviderApiKey,
      })
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, org));
    expect(orgRow).toMatchObject({
      aiEnabled: true,
      aiDefaultTokenLimit: 120,
      aiDefaultCharacterLimit: 600,
      aiProviderBaseUrl: "https://ai.example.com/v1",
      aiProviderModel: "gpt-wire",
    });
    expect(orgRow?.aiProviderApiKey).toEqual(expect.any(String));
    expect(orgRow?.aiProviderApiKey).not.toBe("wire-provider-key");
    await compare(
      `/api/ai/organization/${org}/settings`,
      json("PATCH", { providerApiKey: null, providerBaseUrl: null }),
      200,
      '{"enabled":true,"defaultTokenLimit":120,"defaultCharacterLimit":600,"providerBaseUrl":null,"providerModel":"gpt-wire","memberTokenLimit":null,"memberCharacterLimit":null,"effectiveTokenLimit":120,"effectiveCharacterLimit":600,"providerApiKeySet":false,"configured":false}',
    );
    expect(
      await db
        .select({
          aiProviderBaseUrl: schema.organizationTable.aiProviderBaseUrl,
          aiProviderApiKey: schema.organizationTable.aiProviderApiKey,
        })
        .from(schema.organizationTable)
        .where(eq(schema.organizationTable.id, org)),
    ).toEqual([{ aiProviderBaseUrl: null, aiProviderApiKey: null }]);

    await compare(
      `/api/ai/organization/${org}/settings`,
      json("PATCH", { defaultTokenLimit: 0 }),
      400,
      '{"data":{"defaultTokenLimit":0},"error":[{"kind":"validation","type":"min_value","input":0,"expected":">=1","received":"0","message":"Invalid value: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"defaultTokenLimit":0},"key":"defaultTokenLimit","value":0}]}],"success":false}',
    );
    await compare(
      `/api/ai/organization/${org}/settings`,
      json("PATCH", { defaultCharacterLimit: 100001 }),
      400,
      '{"data":{"defaultCharacterLimit":100001},"error":[{"kind":"validation","type":"max_value","input":100001,"expected":"<=100000","received":"100001","message":"Invalid value: Expected <=100000 but received 100001","requirement":100000,"path":[{"type":"object","origin":"value","input":{"defaultCharacterLimit":100001},"key":"defaultCharacterLimit","value":100001}]}],"success":false}',
    );
    await compare(
      `/api/ai/organization/${org}/settings`,
      json("PATCH", { enabled: "yes" }),
      400,
      '{"data":{"enabled":"yes"},"error":[{"kind":"schema","type":"boolean","input":"yes","expected":"boolean","received":"\\"yes\\"","message":"Invalid type: Expected boolean but received \\"yes\\"","path":[{"type":"object","origin":"value","input":{"enabled":"yes"},"key":"enabled","value":"yes"}]}],"success":false}',
    );
    expect(
      await compare(
        `/api/ai/organization/${org}/settings`,
        { ...json("PATCH", {}), body: "{" },
        400,
      ),
    ).toBe("Malformed JSON in request body");

    await compare(
      `/api/ai/organization/${org}/members/${membership.id}/limits`,
      json("PATCH", { tokenLimit: 50, characterLimit: 100 }),
      200,
      JSON.stringify({
        id: membership.id,
        organizationId: org,
        userId: member.id,
        role: "member",
        aiTokenLimit: 50,
        aiCharacterLimit: 100,
        joinedAt: membership.joinedAt.toISOString(),
      }),
    );
    expect(
      await db
        .select({
          aiTokenLimit: schema.organizationMemberTable.aiTokenLimit,
          aiCharacterLimit: schema.organizationMemberTable.aiCharacterLimit,
        })
        .from(schema.organizationMemberTable)
        .where(eq(schema.organizationMemberTable.id, membership.id)),
    ).toEqual([{ aiTokenLimit: 50, aiCharacterLimit: 100 }]);
    await compare(
      `/api/ai/organization/${org}/members/${membership.id}/limits`,
      json("PATCH", { tokenLimit: null, characterLimit: null }),
      200,
      JSON.stringify({
        id: membership.id,
        organizationId: org,
        userId: member.id,
        role: "member",
        aiTokenLimit: null,
        aiCharacterLimit: null,
        joinedAt: membership.joinedAt.toISOString(),
      }),
    );
    expect(
      await db
        .select({
          aiTokenLimit: schema.organizationMemberTable.aiTokenLimit,
          aiCharacterLimit: schema.organizationMemberTable.aiCharacterLimit,
        })
        .from(schema.organizationMemberTable)
        .where(eq(schema.organizationMemberTable.id, membership.id)),
    ).toEqual([{ aiTokenLimit: null, aiCharacterLimit: null }]);
    expect(
      await compare(
        `/api/ai/organization/${org}/members/missing-member/limits`,
        json("PATCH", { tokenLimit: 10, characterLimit: 10 }),
        404,
      ),
    ).toBe("Member not found");
    await compare(
      `/api/ai/organization/${org}/members/${membership.id}/limits`,
      json("PATCH", { tokenLimit: 0, characterLimit: 10 }),
      400,
      '{"data":{"tokenLimit":0,"characterLimit":10},"error":[{"kind":"validation","type":"min_value","input":0,"expected":">=1","received":"0","message":"Invalid value: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"tokenLimit":0,"characterLimit":10},"key":"tokenLimit","value":0}]}],"success":false}',
    );

    mockAuthenticatedSession(member);
    expect(
      await compare(
        `/api/ai/organization/${org}/settings`,
        json("GET"),
        200,
        '{"enabled":true,"defaultTokenLimit":120,"defaultCharacterLimit":600,"providerBaseUrl":null,"providerModel":"gpt-wire","memberTokenLimit":null,"memberCharacterLimit":null,"effectiveTokenLimit":120,"effectiveCharacterLimit":600,"providerApiKeySet":false,"configured":false}',
      ),
    ).toContain('"effectiveTokenLimit"');
    expect(
      await compare(
        `/api/ai/organization/${org}/settings`,
        json("PATCH", { enabled: true }),
        403,
      ),
    ).toBe("Forbidden");
    expect(
      await compare(
        `/api/ai/organization/${org}/members/${membership.id}/limits`,
        json("PATCH", { tokenLimit: 10, characterLimit: 10 }),
        403,
      ),
    ).toBe("Forbidden");

    mockAuthenticatedSession(outsider);
    expect(
      await compare(`/api/ai/organization/${org}/settings`, json("GET"), 403),
    ).toBe("You don't have access to this organization");
  });

  it("pins ai chat and dashboard faces without a provider", async () => {
    const { user, org } = await seed("admin");
    const { user: member } = await addMember(org, "member");

    mockAuthenticatedSession(user);
    expect(
      await compare(
        `/api/ai/organization/${org}/chat`,
        json("POST", { message: "Hello" }),
        503,
      ),
    ).toBe("AI is disabled");
    expect(
      await compare(
        `/api/ai/organization/${org}/generate-dashboard`,
        json("POST", { tableId: "table-1", description: "Tasks by status" }),
        503,
      ),
    ).toBe("AI is disabled");
    await compare(
      `/api/ai/organization/${org}/chat`,
      json("POST", { message: "   " }),
      400,
      '{"data":{"message":"   "},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"message":"   "},"key":"message","value":"   "}]}],"success":false}',
    );
    await compare(
      `/api/ai/organization/${org}/chat`,
      json("POST", { message: "Hello", taskId: 5 }),
      400,
      '{"data":{"message":"Hello","taskId":5},"error":[{"kind":"schema","type":"string","input":5,"expected":"string","received":"5","message":"Invalid type: Expected string but received 5","path":[{"type":"object","origin":"value","input":{"message":"Hello","taskId":5},"key":"taskId","value":5}]}],"success":false}',
    );
    await compare(
      `/api/ai/organization/${org}/generate-dashboard`,
      json("POST", { tableId: "", description: "Tasks by status" }),
      400,
      '{"data":{"tableId":"","description":"Tasks by status"},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"tableId":"","description":"Tasks by status"},"key":"tableId","value":""}]}],"success":false}',
    );
    await compare(
      `/api/ai/organization/${org}/generate-dashboard`,
      json("POST", { tableId: "table-1", description: "   " }),
      400,
      '{"data":{"tableId":"table-1","description":"   "},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"tableId":"table-1","description":"   "},"key":"description","value":"   "}]}],"success":false}',
    );
    await compare(
      `/api/ai/organization/${org}/generate-dashboard`,
      json("POST", { tableId: "table-1", description: "x".repeat(4001) }),
      400,
      `{"data":{"tableId":"table-1","description":"${"x".repeat(4001)}"},"error":[{"kind":"validation","type":"max_length","input":"${"x".repeat(4001)}","expected":"<=4000","received":"4001","message":"Invalid length: Expected <=4000 but received 4001","requirement":4000,"path":[{"type":"object","origin":"value","input":{"tableId":"table-1","description":"${"x".repeat(4001)}"},"key":"description","value":"${"x".repeat(4001)}"}]}],"success":false}`,
    );

    mockAuthenticatedSession(member);
    expect(
      await compare(
        `/api/ai/organization/${org}/chat`,
        json("POST", { message: "Hello" }),
        503,
      ),
    ).toBe("AI is disabled");
  });

  it("pins team hierarchy, parent links and effective members", async () => {
    const { user, org } = await seed("admin");
    const parent = await seedTeam(org, "Platform");
    const child = await seedTeam(org, "Billing");
    const grandchild = await seedTeam(org, "Invoices");
    const { user: teamMember } = await addMember(org, "member");
    await db.insert(schema.teamMemberTable).values({
      id: `tm-${randomUUID()}`,
      teamId: grandchild.id,
      userId: teamMember.id,
      createdAt: new Date(),
    });
    mockAuthenticatedSession(user);

    const hierarchy = JSON.parse(
      await compare(
        `/api/team/hierarchy?organizationId=${org}`,
        json("GET"),
        200,
      ),
    ) as { id: string; parentTeamId: string | null }[];
    expect([...hierarchy].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [parent, child, grandchild]
        .map((team) => ({ id: team.id, parentTeamId: null }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    );
    await compare(
      `/api/team/${child.id}/parent`,
      json("PUT", { organizationId: org, parentTeamId: parent.id }),
      200,
      JSON.stringify({ id: child.id, parentTeamId: parent.id }),
    );
    expect(
      await db
        .select({
          id: schema.teamTable.id,
          parentTeamId: schema.teamTable.parentTeamId,
        })
        .from(schema.teamTable)
        .where(eq(schema.teamTable.id, child.id)),
    ).toEqual([{ id: child.id, parentTeamId: parent.id }]);
    await compare(
      `/api/team/${grandchild.id}/parent`,
      json("PUT", { organizationId: org, parentTeamId: child.id }),
      200,
      JSON.stringify({ id: grandchild.id, parentTeamId: child.id }),
    );
    expect(
      await db
        .select({
          id: schema.teamTable.id,
          parentTeamId: schema.teamTable.parentTeamId,
        })
        .from(schema.teamTable)
        .where(eq(schema.teamTable.id, grandchild.id)),
    ).toEqual([{ id: grandchild.id, parentTeamId: child.id }]);
    expect(
      await compare(
        `/api/team/${parent.id}/parent`,
        json("PUT", { organizationId: org, parentTeamId: grandchild.id }),
        409,
      ),
    ).toBe(
      "That parent would create a cycle: a team cannot nest under itself or one of its own sub-teams",
    );
    expect(
      await compare(
        `/api/team/${child.id}/parent`,
        json("PUT", { organizationId: org, parentTeamId: child.id }),
        409,
      ),
    ).toBe(
      "That parent would create a cycle: a team cannot nest under itself or one of its own sub-teams",
    );
    await compare(
      `/api/team/${parent.id}/parent`,
      json("PUT", { organizationId: org, parentTeamId: null }),
      200,
      JSON.stringify({ id: parent.id, parentTeamId: null }),
    );
    expect(
      await db
        .select({
          id: schema.teamTable.id,
          parentTeamId: schema.teamTable.parentTeamId,
        })
        .from(schema.teamTable)
        .where(eq(schema.teamTable.id, parent.id)),
    ).toEqual([{ id: parent.id, parentTeamId: null }]);
    expect(
      await compare(
        "/api/team/missing-team/parent",
        json("PUT", { organizationId: org, parentTeamId: null }),
        404,
      ),
    ).toBe("Team not found");
    expect(
      await compare(
        `/api/team/${child.id}/parent`,
        json("PUT", { organizationId: org, parentTeamId: "missing-parent" }),
        404,
      ),
    ).toBe("Parent team not found");
    await compare(
      `/api/team/${child.id}/parent`,
      json("PUT", { organizationId: org }),
      400,
      JSON.stringify({
        data: { organizationId: org },
        error: [
          {
            kind: "schema",
            type: "object",
            expected: '"parentTeamId"',
            received: "undefined",
            message:
              'Invalid key: Expected "parentTeamId" but received undefined',
            path: [
              {
                type: "object",
                origin: "key",
                input: { organizationId: org },
                key: "parentTeamId",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    expect(
      await compare(
        `/api/team/${child.id}/parent`,
        { ...json("PUT", {}), body: "{" },
        400,
      ),
    ).toBe("Malformed JSON in request body");

    expect(
      await compare(
        `/api/team/${parent.id}/effective-members?organizationId=${org}`,
        json("GET"),
        200,
      ),
    ).toBe(
      JSON.stringify([
        {
          userId: teamMember.id,
          viaTeamId: grandchild.id,
          viaTeamName: "Invoices",
        },
      ]),
    );
    expect(
      await compare(
        `/api/team/${grandchild.id}/effective-members?organizationId=${org}`,
        json("GET"),
        200,
      ),
    ).toBe(
      JSON.stringify([
        { userId: teamMember.id, viaTeamId: null, viaTeamName: null },
      ]),
    );
    expect(
      await compare(
        `/api/team/missing-team/effective-members?organizationId=${org}`,
        json("GET"),
        404,
      ),
    ).toBe("Team not found");
    await compare(
      "/api/team/hierarchy",
      json("GET"),
      400,
      '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"organizationId\\"","received":"undefined","message":"Invalid key: Expected \\"organizationId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"organizationId"}]}],"success":false}',
    );

    const { user: outsider } = await seed("admin");
    mockAuthenticatedSession(outsider);
    expect(
      await compare(
        `/api/team/hierarchy?organizationId=${org}`,
        json("GET"),
        403,
      ),
    ).toBe("You don't have access to this organization");
  });

  it("pins the team avatar validation faces", async () => {
    const { user, org } = await seed("admin");
    const team = await seedTeam(org, "Platform");
    mockAuthenticatedSession(user);
    expect(
      await compare(
        `/api/team/${team.id}/avatar`,
        json("PUT", { contentType: "image/gif", data: PNG_1X1 }),
        400,
      ),
    ).toBe("Unsupported image type. Upload a PNG, JPEG, or WebP image.");
    await compare(
      `/api/team/${team.id}/avatar`,
      json("PUT", { contentType: "image/png" }),
      400,
      '{"data":{"contentType":"image/png"},"error":[{"kind":"schema","type":"object","expected":"\\"data\\"","received":"undefined","message":"Invalid key: Expected \\"data\\" but received undefined","path":[{"type":"object","origin":"key","input":{"contentType":"image/png"},"key":"data"}]}],"success":false}',
    );
  });

  it("replays the team avatar lifecycle per face", async () => {
    await lifecycle(
      "/api/team",
      async (send, org) => {
        const team = await seedTeam(org, "Platform");
        const saved = await send<{ id: string; url: string }>(
          "PUT",
          `/${team.id}/avatar`,
          {
            contentType: "image/png",
            data: PNG_1X1,
          },
        );
        expect(saved.url).toContain("/api/team/avatar/");
        expect(
          await db
            .select({ id: schema.teamTable.id, image: schema.teamTable.image })
            .from(schema.teamTable)
            .where(eq(schema.teamTable.id, team.id)),
        ).toEqual([{ id: team.id, image: saved.url }]);
        expect(
          await db
            .select({
              id: schema.teamAvatarTable.id,
              teamId: schema.teamAvatarTable.teamId,
              mimeType: schema.teamAvatarTable.mimeType,
              size: schema.teamAvatarTable.size,
            })
            .from(schema.teamAvatarTable)
            .where(eq(schema.teamAvatarTable.teamId, team.id)),
        ).toEqual([
          { id: saved.id, teamId: team.id, mimeType: "image/png", size: 70 },
        ]);
        expect(await send("DELETE", `/${team.id}/avatar`)).toEqual({
          deleted: true,
        });
        expect(
          await db
            .select({ id: schema.teamTable.id, image: schema.teamTable.image })
            .from(schema.teamTable)
            .where(eq(schema.teamTable.id, team.id)),
        ).toEqual([{ id: team.id, image: null }]);
        expect(
          await db
            .select()
            .from(schema.teamAvatarTable)
            .where(eq(schema.teamAvatarTable.teamId, team.id)),
        ).toEqual([]);
        expect(await send("DELETE", `/${team.id}/avatar`)).toEqual({
          deleted: false,
        });
      },
      [
        {
          status: 200,
          method: "PUT",
          text: '{"id":"V","url":"/api/team/avatar/V","size":70}',
        },
        { status: 200, method: "DELETE", text: '{"deleted":true}' },
        { status: 200, method: "DELETE", text: '{"deleted":false}' },
      ],
    );
  });

  it("replays the resource grant lifecycle and access faces", async () => {
    const { user, org } = await seed("admin");
    const { board } = await createBoardFixture({ organizationId: org });
    const { user: member } = await addMember(org, "member");
    const { user: outsider } = await seed("admin");
    const { organization: otherOrg } = await seed("admin");
    const otherTeam = await seedTeam(otherOrg.id, "Outsiders");
    const base = `/api/resource-grant/${org}/board/${board.id}`;

    mockAuthenticatedSession(user);
    expect(await compare(base, json("GET"), 200)).toBe("[]");
    expect(
      await compare(
        base,
        json("PUT", {
          principalType: "user",
          principalId: "missing-user",
          privilege: "view",
        }),
        400,
      ),
    ).toBe("User is not an organization member");
    expect(
      await compare(
        base,
        json("PUT", {
          principalType: "team",
          principalId: otherTeam.id,
          privilege: "view",
        }),
        400,
      ),
    ).toBe("Team does not belong to the organization");
    const invalidPrincipalBody = {
      principalType: "group",
      principalId: member.id,
      privilege: "view",
    };
    await compare(
      base,
      json("PUT", invalidPrincipalBody),
      400,
      JSON.stringify({
        data: invalidPrincipalBody,
        error: [
          {
            kind: "schema",
            type: "picklist",
            input: "group",
            expected: '("user" | "team")',
            received: '"group"',
            message:
              'Invalid type: Expected ("user" | "team") but received "group"',
            path: [
              {
                type: "object",
                origin: "value",
                input: invalidPrincipalBody,
                key: "principalType",
                value: "group",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    expect(
      await compare(
        `/api/resource-grant/${org}/board/missing-board`,
        json("GET"),
        404,
      ),
    ).toBe("Resource not found");
    expect(
      await compare(
        `/api/resource-grant/${org}/board/missing-board`,
        json("PUT", {
          principalType: "user",
          principalId: member.id,
          privilege: "view",
        }),
        404,
      ),
    ).toBe("Resource not found");
    const bogusResourceParams = {
      organizationId: org,
      resourceType: "bogus",
      resourceId: board.id,
    };
    await compare(
      `/api/resource-grant/${org}/bogus/${board.id}`,
      json("GET"),
      400,
      JSON.stringify({
        data: bogusResourceParams,
        error: [
          {
            kind: "schema",
            type: "picklist",
            input: "bogus",
            expected: '("board" | "repo" | "table" | "project" | "initiative")',
            received: '"bogus"',
            message:
              'Invalid type: Expected ("board" | "repo" | "table" | "project" | "initiative") but received "bogus"',
            path: [
              {
                type: "object",
                origin: "value",
                input: bogusResourceParams,
                key: "resourceType",
                value: "bogus",
              },
            ],
          },
        ],
        success: false,
      }),
    );

    expect(await compare(`${base}/org-privilege`, json("GET"), 200)).toBe(
      '{"orgPrivilege":null}',
    );
    expect(
      await compare(
        `${base}/org-privilege`,
        json("PUT", { orgPrivilege: "view" }),
        200,
      ),
    ).toBe('{"orgPrivilege":"view"}');
    expect(
      await db
        .select({ orgPrivilege: schema.boardTable.orgPrivilege })
        .from(schema.boardTable)
        .where(eq(schema.boardTable.id, board.id)),
    ).toEqual([{ orgPrivilege: "view" }]);
    expect(await compare(`${base}/org-privilege`, json("GET"), 200)).toBe(
      '{"orgPrivilege":"view"}',
    );
    expect(
      await compare(
        `${base}/org-privilege`,
        json("PUT", { orgPrivilege: null }),
        200,
      ),
    ).toBe('{"orgPrivilege":null}');
    expect(
      await db
        .select({ orgPrivilege: schema.boardTable.orgPrivilege })
        .from(schema.boardTable)
        .where(eq(schema.boardTable.id, board.id)),
    ).toEqual([{ orgPrivilege: null }]);
    await compare(
      `${base}/org-privilege`,
      json("PUT", { orgPrivilege: "admin" }),
      400,
      '{"data":{"orgPrivilege":"admin"},"error":[{"kind":"schema","type":"picklist","input":"admin","expected":"(\\"none\\" | \\"view\\" | \\"edit\\" | \\"manage\\")","received":"\\"admin\\"","message":"Invalid type: Expected (\\"none\\" | \\"view\\" | \\"edit\\" | \\"manage\\") but received \\"admin\\"","path":[{"type":"object","origin":"value","input":{"orgPrivilege":"admin"},"key":"orgPrivilege","value":"admin"}]}],"success":false}',
    );
    expect(
      await compare(
        `/api/resource-grant/${org}/board/missing-board/org-privilege`,
        json("GET"),
        404,
      ),
    ).toBe("Resource not found");

    expect(await compare(`${base}/${randomUUID()}`, json("DELETE"), 404)).toBe(
      "Grant not found",
    );
    expect(
      await compare(
        base,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: "{oops",
        },
        400,
      ),
    ).toBe("Malformed JSON in request body");

    mockAuthenticatedSession(member);
    expect(
      await compare(
        base,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: "{oops",
        },
        403,
      ),
    ).toBe("Insufficient permissions");
    expect(await compare(base, json("GET"), 403)).toBe(
      "Insufficient permissions",
    );
    expect(
      await compare(
        base,
        json("PUT", {
          principalType: "user",
          principalId: member.id,
          privilege: "view",
        }),
        403,
      ),
    ).toBe("Insufficient permissions");
    expect(await compare(`${base}/org-privilege`, json("GET"), 403)).toBe(
      "Insufficient permissions",
    );

    mockAuthenticatedSession(outsider);
    expect(await compare(base, json("GET"), 403)).toBe(
      "You don't have access to this organization",
    );
  });

  it("replays the grant lifecycle per face", async () => {
    await lifecycle(
      "/api/resource-grant",
      async (send, org, userId) => {
        const { board } = await createBoardFixture({ organizationId: org });
        const base = `/${org}/board/${board.id}`;
        const grant = await send<{ id: string }>("PUT", base, {
          principalType: "user",
          principalId: userId,
          privilege: "view",
        });
        expect(
          await db
            .select()
            .from(schema.resourceGrantTable)
            .where(eq(schema.resourceGrantTable.id, grant.id)),
        ).toMatchObject([
          {
            id: grant.id,
            organizationId: org,
            resourceType: "board",
            resourceId: board.id,
            userId,
            teamId: null,
            privilege: "view",
          },
        ]);
        expect(await send("GET", base)).toMatchObject([
          { id: grant.id, privilege: "view" },
        ]);
        const edited = await send<{ id: string; privilege: string }>(
          "PUT",
          base,
          { principalType: "user", principalId: userId, privilege: "edit" },
        );
        expect(edited).toMatchObject({ id: grant.id, privilege: "edit" });
        expect(
          await db
            .select()
            .from(schema.resourceGrantTable)
            .where(eq(schema.resourceGrantTable.id, grant.id)),
        ).toMatchObject([
          { id: grant.id, userId, teamId: null, privilege: "edit" },
        ]);
        const team = await seedTeam(org, "Lifecycle Team");
        const viaTeam = await send<{ id: string; teamId: string | null }>(
          "PUT",
          base,
          {
            principalType: "team",
            principalId: team.id,
            privilege: "manage",
          },
        );
        expect(viaTeam.teamId).toBe(team.id);
        expect(
          await db
            .select()
            .from(schema.resourceGrantTable)
            .where(eq(schema.resourceGrantTable.id, viaTeam.id)),
        ).toMatchObject([
          {
            id: viaTeam.id,
            userId: null,
            teamId: team.id,
            privilege: "manage",
          },
        ]);
        expect(await send("DELETE", `${base}/${grant.id}`)).toEqual({
          id: grant.id,
        });
        expect(
          await db
            .select()
            .from(schema.resourceGrantTable)
            .where(eq(schema.resourceGrantTable.id, grant.id)),
        ).toEqual([]);
        await send("DELETE", `${base}/${grant.id}`, undefined, 404);
      },
      [
        {
          status: 200,
          method: "PUT",
          text: '{"id":"V","organizationId":"V","resourceType":"board","resourceId":"V","userId":"V","teamId":null,"privilege":"view","createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","organizationId":"V","resourceType":"board","resourceId":"V","userId":"V","teamId":null,"privilege":"view","createdAt":"V","updatedAt":"V"}]',
        },
        {
          status: 200,
          method: "PUT",
          text: '{"id":"V","organizationId":"V","resourceType":"board","resourceId":"V","userId":"V","teamId":null,"privilege":"edit","createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "PUT",
          text: '{"id":"V","organizationId":"V","resourceType":"board","resourceId":"V","userId":null,"teamId":"V","privilege":"manage","createdAt":"V","updatedAt":"V"}',
        },
        { status: 200, method: "DELETE", text: '{"id":"V"}' },
        { status: 404, method: "DELETE", text: "Grant not found" },
      ],
    );
  });

  it("pins the admin gate and instance-admin reads", async () => {
    const { user, organization, org } = await seed("admin");
    const { user: member } = await addMember(org, "member");

    mockAuthenticatedSession(member);
    expect(await compare("/api/admin/status", json("GET"), 403)).toBe(
      "Instance administrator required",
    );
    expect(await compare("/api/admin/organizations", json("GET"), 403)).toBe(
      "Instance administrator required",
    );

    const admin = await makeInstanceAdmin(user.id);
    mockAuthenticatedSession(admin);
    const status = JSON.parse(
      await compare(
        "/api/admin/status",
        json("GET"),
        200,
        '{"counts":{"users":2,"organizations":1,"githubInstallations":0},"githubApp":{"configured":false,"appId":null,"appName":null,"privateKeyConfigured":false,"webhookSecretConfigured":false,"installationCount":0,"source":"Environment variables"},"authentication":{"password":true,"emailOtp":false,"guest":true,"github":false,"google":false,"discord":false,"oidc":false,"oidcDiscoveryUrl":null,"source":"Environment variables"},"instance":{"apiUrl":"http://localhost:1337","clientUrl":"http://localhost:5173","registration":true,"loginForm":true,"cloudMode":false,"databaseConfigured":true,"redisConfigured":false,"objectStorageConfigured":false,"source":"Environment variables"}}',
      ),
    ) as {
      counts: { users: number; organizations: number };
      githubApp: { configured: boolean };
      instance: { apiUrl: string };
    };
    expect(status.counts.users).toBe(2);
    expect(status.counts.organizations).toBe(1);
    expect(status.instance.apiUrl).toBe("http://localhost:1337");
    const organizations = JSON.parse(
      await compare("/api/admin/organizations", json("GET"), 200),
    ) as unknown[];
    expect(organizations).toEqual([
      {
        id: org,
        name: organization.name,
        slug: organization.slug,
        reposEnabled: false,
        createdAt: expect.any(String),
        memberCount: 2,
        githubInstallationCount: 0,
      },
    ]);
  });

  it("pins the oidc-team-sync gate, read and upsert", async () => {
    const { user, org } = await seed("admin");
    const { user: member } = await addMember(org, "member");
    const oidcTeam = await seedTeam(org, "Idp Team", { source: "oidc" });
    const localTeam = await seedTeam(org, "Local Team");
    const body = {
      organizationId: org,
      claimPath: "roles",
      roleMappings: [{ role: "admin", teamId: oidcTeam.id }],
    };

    mockAuthenticatedSession(user);
    expect(await compare("/api/oidc-team-sync", json("GET"), 404)).toBe(
      "OIDC claim mapping is only available in single-organization mode",
    );
    // The single-org gate precedes the json validator: an invalid body still
    // answers 404 in multi-org mode.
    expect(
      await compare(
        "/api/oidc-team-sync",
        json("PUT", { organizationId: "" }),
        404,
      ),
    ).toBe("OIDC claim mapping is only available in single-organization mode");

    process.env.SINGLE_ORG_MODE = "true";
    mockAuthenticatedSession(member);
    expect(await compare("/api/oidc-team-sync", json("GET"), 403)).toBe(
      "Instance administrator required",
    );

    const admin = await makeInstanceAdmin(user.id);
    mockAuthenticatedSession(admin);
    const listed = JSON.parse(
      await compare("/api/oidc-team-sync", json("GET"), 200),
    ) as {
      configs: unknown[];
      teams: {
        id: string;
        name: string;
        source: string;
        organizationId: string;
        organizationName: string;
      }[];
    };
    expect({
      ...listed,
      teams: [...listed.teams].sort((a, b) => a.id.localeCompare(b.id)),
    }).toEqual({
      configs: [],
      teams: [
        {
          id: oidcTeam.id,
          name: "Idp Team",
          source: "oidc",
          organizationId: org,
          organizationName: "Integration Test Organization",
        },
        {
          id: localTeam.id,
          name: "Local Team",
          source: "kaneo",
          organizationId: org,
          organizationName: "Integration Test Organization",
        },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    });
    expect(
      await compare(
        "/api/oidc-team-sync",
        json("PUT", {
          ...body,
          roleMappings: [{ role: "admin", teamId: localTeam.id }],
        }),
        400,
      ),
    ).toBe("Mappings may only target IdP-synced teams in this organization");
    const invalidClaimBody = { ...body, claimPath: "roles[0]" };
    await compare(
      "/api/oidc-team-sync",
      json("PUT", invalidClaimBody),
      400,
      JSON.stringify({
        data: invalidClaimBody,
        error: [
          {
            kind: "validation",
            type: "regex",
            input: "roles[0]",
            expected: "/^[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*$/",
            received: '"roles[0]"',
            message:
              'Invalid format: Expected /^[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*$/ but received "roles[0]"',
            requirement: {},
            path: [
              {
                type: "object",
                origin: "value",
                input: invalidClaimBody,
                key: "claimPath",
                value: "roles[0]",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    const missingMappingsBody = { organizationId: org, claimPath: "roles" };
    await compare(
      "/api/oidc-team-sync",
      json("PUT", missingMappingsBody),
      400,
      JSON.stringify({
        data: missingMappingsBody,
        error: [
          {
            kind: "schema",
            type: "object",
            expected: '"roleMappings"',
            received: "undefined",
            message:
              'Invalid key: Expected "roleMappings" but received undefined',
            path: [
              {
                type: "object",
                origin: "key",
                input: missingMappingsBody,
                key: "roleMappings",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    expect(
      await compare(
        "/api/oidc-team-sync",
        { ...json("PUT", {}), body: "{" },
        400,
      ),
    ).toBe("Malformed JSON in request body");
  });

  it("replays the oidc-team-sync upsert per face", async () => {
    await lifecycle(
      "/api/oidc-team-sync",
      async (send, org, userId) => {
        process.env.SINGLE_ORG_MODE = "true";
        await makeInstanceAdmin(userId);
        const oidcTeam = await seedTeam(org, "Idp Team", { source: "oidc" });
        const saved = await send<{ claimPath: string }>("PUT", "", {
          organizationId: org,
          claimPath: "roles",
          roleMappings: [{ role: "admin", teamId: oidcTeam.id }],
        });
        expect(saved.claimPath).toBe("roles");
        expect(
          await db
            .select()
            .from(schema.oidcTeamSyncConfigTable)
            .where(eq(schema.oidcTeamSyncConfigTable.organizationId, org)),
        ).toMatchObject([
          {
            organizationId: org,
            claimPath: "roles",
            roleMappings: [{ role: "admin", teamId: oidcTeam.id }],
          },
        ]);
        const list = await send<{
          configs: { organizationId: string; claimPath: string }[];
        }>("GET", "");
        expect(
          list.configs.filter((config) => config.organizationId === org),
        ).toMatchObject([{ organizationId: org, claimPath: "roles" }]);
      },
      [
        {
          status: 200,
          method: "PUT",
          text: '{"organizationId":"V","claimPath":"roles","roleMappings":[{"role":"admin","teamId":"V"}],"updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"configs":[{"organizationId":"V","claimPath":"roles","roleMappings":[{"role":"admin","teamId":"V"}],"updatedAt":"V"}],"teams":[{"id":"V","name":"Idp Team","source":"oidc","organizationId":"V","organizationName":"Integration Test Organization"}]}',
        },
      ],
      // The list core is a verbatim global unfiltered select — the second
      // replay's GET sees the first replay's row, so the raw-text comparison
      // scopes every response to its own replay's org.
      (text, org) => {
        try {
          const parsed = JSON.parse(text) as {
            configs?: { organizationId: string }[];
            teams?: { organizationId: string }[];
          };
          if (!Array.isArray(parsed.configs)) return text;
          return JSON.stringify({
            ...parsed,
            configs: parsed.configs.filter(
              (config) => config.organizationId === org,
            ),
            teams: Array.isArray(parsed.teams)
              ? parsed.teams.filter((team) => team.organizationId === org)
              : parsed.teams,
          });
        } catch {
          return text;
        }
      },
    );
  });

  it("pins oauth id-token and linked authentication identities", async () => {
    const { user } = await seed("admin");
    mockAuthenticatedSession(user);
    expect(await compare("/api/oauth/id-token", json("GET"), 200)).toBe(
      '{"idToken":null}',
    );
    const created = new Date();
    const credId = `account-${randomUUID()}`;
    const customId = `account-${randomUUID()}`;
    const githubId = `account-${randomUUID()}`;
    const fixtureIdToken = "wire-id-token";
    await db.insert(schema.accountTable).values([
      {
        id: credId,
        accountId: "cred-1",
        providerId: "credential",
        userId: user.id,
        createdAt: created,
        updatedAt: created,
      },
      {
        id: customId,
        accountId: "custom-1",
        providerId: "custom",
        userId: user.id,
        idToken: fixtureIdToken,
        createdAt: created,
        updatedAt: created,
      },
      {
        id: githubId,
        accountId: "gh-1",
        providerId: "github",
        userId: user.id,
        createdAt: created,
        updatedAt: created,
      },
    ]);
    expect(await compare("/api/oauth/id-token", json("GET"), 200)).toBe(
      JSON.stringify({ idToken: fixtureIdToken }),
    );
    const identities = JSON.parse(
      await compare("/api/account-authentication/identities", json("GET"), 200),
    ) as {
      identities: {
        id: string;
        providerId: string;
        providerName: string;
        accountId: string;
        linkedAt: string;
      }[];
      providers: unknown[];
    };
    expect({
      ...identities,
      identities: [...identities.identities].sort((a, b) =>
        a.providerId.localeCompare(b.providerId),
      ),
    }).toEqual({
      identities: [
        {
          id: credId,
          providerId: "credential",
          providerName: "Email and password",
          accountId: "cred-1",
          linkedAt: created.toISOString(),
        },
        {
          id: customId,
          providerId: "custom",
          providerName: "ZITADEL",
          accountId: "custom-1",
          linkedAt: created.toISOString(),
        },
        {
          id: githubId,
          providerId: "github",
          providerName: "GitHub",
          accountId: "gh-1",
          linkedAt: created.toISOString(),
        },
      ],
      providers: [],
    });
  });
});
