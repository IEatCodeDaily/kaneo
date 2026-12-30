import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import {
  initiativeProjectTable,
  initiativeResourceTable,
  initiativeSlugTable,
  initiativeUpdateTable,
} from "../../../apps/api/src/database/schema";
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
 * F2-final wave C3 wire parity (KFL-438): initiative + github-delegation.
 * The suite drives the served app through 12 initiative routes and 4 authenticated delegation
 * routes; the public delegation callback is a fifth delegation surface and
 * stays outside the executor because it must run before authentication.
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
  "initiativeId",
  "projectId",
  "resourceId",
  "boardId",
  "repoId",
  "tableId",
  "updateId",
  "ownerId",
  "createdBy",
  "addedBy",
  "authorId",
  "archivedBy",
  "userId",
  "createdAt",
  "updatedAt",
  "addedAt",
  "archivedAt",
  "since",
  "accessTokenExpiresAt",
  "refreshTokenExpiresAt",
] as const;

const normalize = (body: string) =>
  body.replace(
    new RegExp(`"(${VOLATILE_FIELDS.join("|")})":"[^"]+"`, "g"),
    '"$1":"V"',
  );

const normalizeHeaders = (headers: string) =>
  headers.replace(/(location: [^\n]*[?&]state=)[^&\n]+/g, "$1V");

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
  if (status === 204 || status === 302) {
    expect(response.headers.get("content-type"), label).toBeNull();
    if (status === 302) {
      expect(response.headers.get("location"), label).toContain(
        "https://github.com/login/oauth/authorize?",
      );
    }
  } else if (status === 200 || text.startsWith("{") || text.startsWith("[")) {
    expect(response.headers.get("content-type"), label).toBe(
      "application/json",
    );
  }
  return {
    status: response.status,
    headers: normalizeHeaders(sortedHeaders(response)),
    text,
  };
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

type Member = Awaited<ReturnType<typeof createOrganizationMember>>;

async function lifecycle(
  prefix: string,
  seed: () => Promise<Member>,
  run: (send: Send, member: Member) => Promise<void>,
  expected: { status: number; method: string; text: string }[],
) {
  async function replay(face: typeof effectFace) {
    const member = await seed();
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
        // Empty and plain-text faces are intentional; lifecycle callers only parse JSON successes.
      }
      responses.push({
        ...result,
        method,
        text: normalize(result.text),
      });
      return value as T;
    };
    await run(send, member);
    return responses;
  }
  const effect = await replay(effectFace);
  expect(
    effect.map(({ status, method, text }) => ({ status, method, text })),
    "effect transcript states every expected wire answer",
  ).toEqual(expected);
}

const seedOwner = () => createOrganizationMember({ role: "owner" });

const initiativeLifecycle = (
  run: (send: Send, member: Member) => Promise<void>,
  expected: { status: number; method: string; text: string }[],
) => lifecycle("/api/initiative", seedOwner, run, expected);

const delegationLifecycle = (
  run: (send: Send, member: Member) => Promise<void>,
  expected: { status: number; method: string; text: string }[],
) =>
  lifecycle(
    "/api/github-delegation",
    async () => {
      const member = await createOrganizationMember({ role: "owner" });
      await seedSession(member.user.id);
      return member;
    },
    run,
    expected,
  );

const createInitiativeBody = (organizationId: string, ownerId: string) => ({
  organizationId,
  name: "Faster customer onboarding",
  objective: "Sign in within a day",
  successCriteria: "Nine of ten installs unaided",
  ownerId,
  status: "active",
  priority: "high",
  targetDate: "2099-12-31",
});

async function seedInitiative(
  organizationId: string,
  userId: string,
  slug = "wire-initiative",
) {
  const [initiative] = await db
    .insert(schema.initiativeTable)
    .values({
      organizationId,
      name: "Wire initiative",
      slug,
      objective: "Wire objective",
      successCriteria: "Wire criteria",
      ownerId: userId,
      createdBy: userId,
      status: "active",
      targetDate: "2099-12-31",
    })
    .returning();
  if (!initiative) throw new Error("Missing initiative fixture");
  await db.insert(initiativeSlugTable).values({
    organizationId,
    initiativeId: initiative.id,
    slug,
  });
  return initiative;
}

async function seedProject(organizationId: string, userId: string) {
  const [project] = await db
    .insert(schema.projectTable)
    .values({
      organizationId,
      slug: "wire-project",
      name: "Wire project",
      summary: "A project held by the initiative",
      status: "started",
      leadUserId: userId,
      createdBy: userId,
      targetDate: "2099-11-30",
    })
    .returning();
  if (!project) throw new Error("Missing project fixture");
  return project;
}

async function seedSession(userId: string) {
  await db.insert(schema.sessionTable).values({
    id: `session-${userId}`,
    token: `token-${userId}`,
    userId,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
}

async function seedGrant(
  userId: string,
  overrides: Partial<typeof schema.githubUserGrantTable.$inferInsert> = {},
) {
  const fixed = new Date("2030-01-01T00:00:00.000Z");
  const [grant] = await db
    .insert(schema.githubUserGrantTable)
    .values({
      userId,
      providerId: "github-delegation",
      githubUserId: "42",
      githubLogin: "octocat",
      accessToken: "stored-access-token",
      refreshToken: "stored-refresh-token",
      accessTokenExpiresAt: fixed,
      refreshTokenExpiresAt: fixed,
      scope: "repo read:user",
      ...overrides,
    })
    .returning();
  if (!grant) throw new Error("Missing grant fixture");
  return grant;
}

const fetchMock = vi.hoisted(() => vi.fn());

/** Flips the raw-rejection parity injections (B1 boundary face). */
const failBoundary = vi.hoisted(() => ({ summaries: false, digest: false }));

vi.mock(
  "../../../apps/api/src/initiative/projection",
  async (importOriginal) => {
    const actual = await importOriginal<{
      initiativeSummaries: (
        organizationId: string,
        userId: string,
        includeArchived: boolean,
      ) => Promise<unknown>;
    }>();
    return {
      ...actual,
      initiativeSummaries: (
        organizationId: string,
        userId: string,
        includeArchived: boolean,
      ) =>
        failBoundary.summaries
          ? Promise.reject(new Error("wire boundary boom"))
          : actual.initiativeSummaries(organizationId, userId, includeArchived),
    };
  },
);

vi.mock("../../../apps/api/src/initiative/digest", async (importOriginal) => {
  const actual = await importOriginal<{
    workDigest: (organizationId: string, userId: string) => Promise<unknown>;
  }>();
  return {
    ...actual,
    workDigest: (organizationId: string, userId: string) =>
      failBoundary.digest
        ? Promise.reject(new Error("wire boundary boom"))
        : actual.workDigest(organizationId, userId),
  };
});

describe("API integration: F2-final wave C3 wire parity (initiative + github-delegation)", () => {
  beforeEach(async () => {
    vi.stubEnv("GITHUB_APP_CLIENT_ID", "");
    vi.stubEnv("GITHUB_APP_CLIENT_SECRET", "");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "oauth-client-id");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "oauth-client-secret");
    vi.stubEnv("KANEO_API_URL", "https://api.example.com");
    vi.stubEnv("KANEO_CLIENT_URL", "https://client.example.com");
    fetchMock.mockReset();
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    await resetTestDatabase();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("covers the full initiative lifecycle across all twelve observed routes", async () => {
    await initiativeLifecycle(
      async (send, owner) => {
        const organizationId = owner.organization.id;
        const created = await send<{ id: string; slug: string }>(
          "POST",
          "",
          createInitiativeBody(organizationId, owner.user.id),
        );
        const id = created.id;
        expect(
          await db
            .select()
            .from(schema.initiativeTable)
            .where(eq(schema.initiativeTable.id, id)),
        ).toMatchObject([
          {
            id,
            organizationId,
            slug: "faster-customer-onboarding",
            name: "Faster customer onboarding",
            objective: "Sign in within a day",
            archivedAt: null,
            archivedBy: null,
          },
        ]);
        expect(
          await db
            .select()
            .from(initiativeSlugTable)
            .where(eq(initiativeSlugTable.initiativeId, id)),
        ).toMatchObject([
          {
            organizationId,
            initiativeId: id,
            slug: "faster-customer-onboarding",
          },
        ]);
        const scoped = `organizationId=${organizationId}`;

        expect(await send("GET", `?${scoped}`)).toMatchObject([
          { id, name: "Faster customer onboarding", rollup: { total: 0 } },
        ]);
        expect(await send("GET", `/${id}?${scoped}`)).toMatchObject({
          id,
          viewerPrivilege: "manage",
          resources: [],
        });
        expect(
          await send("PATCH", `/${id}?${scoped}`, {
            objective: "Sign in within an hour",
            slug: "customer-onboarding",
          }),
        ).toMatchObject({ slug: "customer-onboarding" });
        expect(
          await db
            .select()
            .from(schema.initiativeTable)
            .where(eq(schema.initiativeTable.id, id)),
        ).toMatchObject([
          {
            id,
            objective: "Sign in within an hour",
            slug: "customer-onboarding",
          },
        ]);
        expect(
          await send("GET", `/resolve/customer-onboarding?${scoped}`),
        ).toMatchObject({ id, slug: "customer-onboarding" });

        const project = await seedProject(organizationId, owner.user.id);
        expect(await send("GET", `/${id}/eligible-projects?${scoped}`)).toEqual(
          [{ id: project.id, name: project.name }],
        );
        expect(
          await send("PUT", `/${id}/projects?${scoped}`, {
            projectId: project.id,
          }),
        ).toEqual({ ok: true });
        expect(
          await db
            .select()
            .from(initiativeProjectTable)
            .where(eq(initiativeProjectTable.initiativeId, id)),
        ).toMatchObject([
          { organizationId, initiativeId: id, projectId: project.id },
        ]);

        const update = await send<{ id: string }>(
          "POST",
          `/${id}/updates?${scoped}`,
          { content: "The pilot is live.", health: "at-risk" },
        );
        expect(update.id).toBeTruthy();
        expect(
          await db
            .select()
            .from(initiativeUpdateTable)
            .where(eq(initiativeUpdateTable.id, update.id)),
        ).toMatchObject([
          {
            id: update.id,
            initiativeId: id,
            authorId: owner.user.id,
            content: "The pilot is live.",
            health: "at-risk",
          },
        ]);

        const { board } = await createBoardFixture({
          organizationId,
          slug: "wire-board",
        });
        const resource = await send<{ id: string }>(
          "POST",
          `/${id}/resources?${scoped}`,
          {
            resourceType: "board",
            resourceId: board.id,
            relationship: "supporting",
            note: "Primary delivery board",
          },
        );
        expect(
          await db
            .select()
            .from(initiativeResourceTable)
            .where(eq(initiativeResourceTable.id, resource.id)),
        ).toMatchObject([
          {
            id: resource.id,
            initiativeId: id,
            boardId: board.id,
            repoId: null,
            tableId: null,
            relationship: "supporting",
            note: "Primary delivery board",
          },
        ]);
        expect(await send("GET", `/${id}?${scoped}`)).toMatchObject({
          rollup: { total: 1, active: 1 },
          latestUpdate: { health: "at-risk" },
          resources: [{ id: resource.id, resourceId: board.id }],
        });
        expect(
          await send("DELETE", `/${id}/resources/${resource.id}?${scoped}`),
        ).toEqual({ ok: true });
        expect(
          await db
            .select()
            .from(initiativeResourceTable)
            .where(eq(initiativeResourceTable.id, resource.id)),
        ).toEqual([]);
        expect(
          await send("DELETE", `/${id}/projects/${project.id}?${scoped}`),
        ).toEqual({ ok: true });
        expect(
          await db
            .select()
            .from(initiativeProjectTable)
            .where(eq(initiativeProjectTable.initiativeId, id)),
        ).toEqual([]);

        const digest = await send<{
          attention: Array<{ id: string; reasons: string[] }>;
        }>("GET", `/digest?${scoped}`);
        expect(digest.attention).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id, reasons: ["at-risk"] }),
            expect.objectContaining({ id: project.id, reasons: ["no-update"] }),
          ]),
        );

        await send("PATCH", `/${id}?${scoped}`, { archived: true });
        expect(
          await db
            .select()
            .from(schema.initiativeTable)
            .where(eq(schema.initiativeTable.id, id)),
        ).toMatchObject([
          {
            id,
            archivedAt: expect.any(Date),
            archivedBy: owner.user.id,
          },
        ]);
        expect(await send("GET", `?${scoped}`)).toEqual([]);
        expect(
          await send("GET", `?${scoped}&includeArchived=true`),
        ).toMatchObject([{ id, archivedAt: expect.any(String) }]);
        await send("PATCH", `/${id}?${scoped}`, { archived: false });
        expect(
          await db
            .select()
            .from(schema.initiativeTable)
            .where(eq(schema.initiativeTable.id, id)),
        ).toMatchObject([{ id, archivedAt: null, archivedBy: null }]);
        expect(await send("GET", `?${scoped}`)).toMatchObject([{ id }]);
      },
      [
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","organizationId":"V","slug":"faster-customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within a day","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","organizationId":"V","slug":"faster-customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within a day","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V","ownerName":"Integration Test User","leadTeamName":null,"latestUpdate":null,"projects":[],"rollup":{"total":0,"completed":0,"active":0,"atRisk":0,"tickets":{"completed":0,"eligible":0,"percent":null},"milestones":{"completed":0,"total":0}}}]',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","organizationId":"V","slug":"faster-customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within a day","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V","ownerName":"Integration Test User","leadTeamName":null,"latestUpdate":null,"projects":[],"rollup":{"total":0,"completed":0,"active":0,"atRisk":0,"tickets":{"completed":0,"eligible":0,"percent":null},"milestones":{"completed":0,"total":0}},"updates":[],"resources":[],"viewerPrivilege":"manage"}',
        },
        {
          status: 200,
          method: "PATCH",
          text: '{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V","ownerName":"Integration Test User","leadTeamName":null,"latestUpdate":null,"projects":[],"rollup":{"total":0,"completed":0,"active":0,"atRisk":0,"tickets":{"completed":0,"eligible":0,"percent":null},"milestones":{"completed":0,"total":0}},"updates":[],"resources":[],"viewerPrivilege":"manage"}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","name":"Wire project"}]',
        },
        { status: 200, method: "PUT", text: '{"ok":true}' },
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","initiativeId":"V","authorId":"V","content":"The pilot is live.","health":"at-risk","createdAt":"V"}',
        },
        {
          status: 200,
          method: "POST",
          text: '{"id":"V","initiativeId":"V","boardId":"V","repoId":null,"tableId":null,"relationship":"supporting","note":"Primary delivery board","createdAt":"V","createdBy":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V","ownerName":"Integration Test User","leadTeamName":null,"latestUpdate":{"initiativeId":"V","health":"at-risk","createdAt":"V"},"projects":[{"initiativeId":"V","id":"V","name":"Wire project","slug":"wire-project","summary":"A project held by the initiative","status":"started","priority":null,"startDate":null,"targetDate":"2099-11-30","leadUserName":"Integration Test User","archivedAt":null,"viewerPrivilege":"manage","health":null,"progress":{"completed":0,"eligible":0,"percent":null},"milestones":[]}],"rollup":{"total":1,"completed":0,"active":1,"atRisk":0,"tickets":{"completed":0,"eligible":0,"percent":null},"milestones":{"completed":0,"total":0}},"updates":[{"id":"V","kind":"initiative","resourceId":"V","name":"Faster customer onboarding","slug":"customer-onboarding","content":"The pilot is live.","health":"at-risk","createdAt":"V","authorName":"Integration Test User"}],"resources":[{"id":"V","resourceId":"V","name":"Integration Board","slug":"wire-board","resourceType":"board","relationship":"supporting","note":"Primary delivery board"}],"viewerPrivilege":"manage"}',
        },
        { status: 200, method: "DELETE", text: '{"ok":true}' },
        { status: 200, method: "DELETE", text: '{"ok":true}' },
        {
          status: 200,
          method: "GET",
          text: '{"since":"V","attention":[{"id":"V","name":"Faster customer onboarding","slug":"customer-onboarding","status":"active","targetDate":"2099-12-31","kind":"initiative","reasons":["at-risk"]},{"id":"V","name":"Wire project","slug":"wire-project","status":"started","targetDate":"2099-11-30","kind":"project","reasons":["no-update"],"initiative":null}],"updates":[{"id":"V","name":"Faster customer onboarding","slug":"customer-onboarding","status":"active","targetDate":"2099-12-31","kind":"initiative","updateId":"V","health":"at-risk","createdAt":"V","content":"The pilot is live.","authorName":"Integration Test User"}]}',
        },
        {
          status: 200,
          method: "PATCH",
          text: '{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":"V","archivedBy":"V","createdBy":"V","createdAt":"V","updatedAt":"V"}',
        },
        { status: 200, method: "GET", text: "[]" },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":"V","archivedBy":"V","createdBy":"V","createdAt":"V","updatedAt":"V","ownerName":"Integration Test User","leadTeamName":null,"latestUpdate":{"initiativeId":"V","health":"at-risk","createdAt":"V"},"projects":[],"rollup":{"total":0,"completed":0,"active":0,"atRisk":0,"tickets":{"completed":0,"eligible":0,"percent":null},"milestones":{"completed":0,"total":0}}}]',
        },
        {
          status: 200,
          method: "PATCH",
          text: '{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V"}',
        },
        {
          status: 200,
          method: "GET",
          text: '[{"id":"V","organizationId":"V","slug":"customer-onboarding","name":"Faster customer onboarding","objective":"Sign in within an hour","successCriteria":"Nine of ten installs unaided","ownerId":"V","leadTeamId":null,"icon":null,"color":null,"priority":"high","targetDate":"2099-12-31","status":"active","orgPrivilege":null,"archivedAt":null,"archivedBy":null,"createdBy":"V","createdAt":"V","updatedAt":"V","ownerName":"Integration Test User","leadTeamName":null,"latestUpdate":{"initiativeId":"V","health":"at-risk","createdAt":"V"},"projects":[],"rollup":{"total":0,"completed":0,"active":0,"atRisk":0,"tickets":{"completed":0,"eligible":0,"percent":null},"milestones":{"completed":0,"total":0}}}]',
        },
      ],
    );
  });

  it("preserves initiative validation and late body-validation ordering", async () => {
    const owner = await seedOwner();
    const organizationId = owner.organization.id;
    const initiative = await seedInitiative(organizationId, owner.user.id);
    const scoped = `organizationId=${organizationId}`;
    mockAuthenticatedSession(owner.user);

    await compare(
      `/api/initiative/${initiative.id}`,
      json("GET"),
      400,
      '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"organizationId\\"","received":"undefined","message":"Invalid key: Expected \\"organizationId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"organizationId"}]}],"success":false}',
    );
    await compare(
      `/api/initiative/${initiative.id}?${scoped}`,
      json("PATCH", { name: "" }),
      400,
      '{"data":{"name":""},"error":[{"kind":"validation","type":"min_length","input":"","expected":">=1","received":"0","message":"Invalid length: Expected >=1 but received 0","requirement":1,"path":[{"type":"object","origin":"value","input":{"name":""},"key":"name","value":""}]}],"success":false}',
    );
    await compare(
      `/api/initiative/${initiative.id}/projects?${scoped}`,
      json("PUT", {}),
      400,
      '{"data":{},"error":[{"kind":"schema","type":"object","expected":"\\"projectId\\"","received":"undefined","message":"Invalid key: Expected \\"projectId\\" but received undefined","path":[{"type":"object","origin":"key","input":{},"key":"projectId"}]}],"success":false}',
    );
    await compare(
      `/api/initiative/${initiative.id}/updates?${scoped}`,
      json("POST", { content: "Update", health: "unknown" }),
      400,
      '{"data":{"content":"Update","health":"unknown"},"error":[{"kind":"schema","type":"picklist","input":"unknown","expected":"(\\"on-track\\" | \\"at-risk\\" | \\"off-track\\")","received":"\\"unknown\\"","message":"Invalid type: Expected (\\"on-track\\" | \\"at-risk\\" | \\"off-track\\") but received \\"unknown\\"","path":[{"type":"object","origin":"value","input":{"content":"Update","health":"unknown"},"key":"health","value":"unknown"}]}],"success":false}',
    );
    await compare(
      `/api/initiative/${initiative.id}/resources?${scoped}`,
      json("POST", {
        resourceType: "board",
        resourceId: "board",
        relationship: "adjacent",
      }),
      400,
      '{"data":{"resourceType":"board","resourceId":"board","relationship":"adjacent"},"error":[{"kind":"schema","type":"picklist","input":"adjacent","expected":"(\\"context\\" | \\"supporting\\")","received":"\\"adjacent\\"","message":"Invalid type: Expected (\\"context\\" | \\"supporting\\") but received \\"adjacent\\"","path":[{"type":"object","origin":"value","input":{"resourceType":"board","resourceId":"board","relationship":"adjacent"},"key":"relationship","value":"adjacent"}]}],"success":false}',
    );
    const malformed = { ...json("PATCH", {}), body: "{" };
    expect(
      await compare(
        `/api/initiative/${initiative.id}?${scoped}`,
        malformed,
        400,
      ),
    ).toBe("Malformed JSON in request body");

    const viewerUser = (await createOrganizationMember()).user;
    await db.insert(schema.organizationMemberTable).values({
      organizationId,
      userId: viewerUser.id,
      role: "viewer",
      joinedAt: new Date(),
    });
    mockAuthenticatedSession(viewerUser);

    // PATCH/PUT/POST nested mutation validators sit AFTER permission middleware
    // for nested mutations. A forbidden caller must therefore see 403 even when the
    // body is invalid; only POST / validates before its permission check.
    for (const [method, suffix, body] of [
      ["PATCH", `/${initiative.id}?${scoped}`, { name: "" }],
      ["PUT", `/${initiative.id}/projects?${scoped}`, {}],
      ["POST", `/${initiative.id}/updates?${scoped}`, { health: "bad" }],
      ["POST", `/${initiative.id}/resources?${scoped}`, {}],
    ] as const) {
      expect(
        await compare(`/api/initiative${suffix}`, json(method, body), 403),
      ).toBe("Insufficient permissions");
    }
    const blankSuccessCriteriaBody = {
      ...createInitiativeBody(organizationId, owner.user.id),
      successCriteria: " ",
    };
    await compare(
      "/api/initiative",
      json("POST", blankSuccessCriteriaBody),
      400,
      JSON.stringify({
        data: blankSuccessCriteriaBody,
        error: [
          {
            kind: "validation",
            type: "min_length",
            input: "",
            expected: ">=1",
            received: "0",
            message: "Invalid length: Expected >=1 but received 0",
            requirement: 1,
            path: [
              {
                type: "object",
                origin: "value",
                input: blankSuccessCriteriaBody,
                key: "successCriteria",
                value: " ",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    expect(
      await compare(
        "/api/initiative",
        json("POST", createInitiativeBody(organizationId, owner.user.id)),
        403,
      ),
    ).toBe("Insufficient permissions");
  });

  it("replays initiative domain failure faces without state drift", async () => {
    const owner = await seedOwner();
    const organizationId = owner.organization.id;
    const initiative = await seedInitiative(organizationId, owner.user.id);
    mockAuthenticatedSession(owner.user);
    const scoped = `organizationId=${organizationId}`;

    const other = await seedInitiative(
      organizationId,
      owner.user.id,
      "other-wire-initiative",
    );
    expect(
      await compare(
        `/api/initiative/${initiative.id}?${scoped}`,
        json("PATCH", { slug: other.slug }),
        409,
      ),
    ).toBe("Initiative slug is already in use");
    expect(
      await compare(
        `/api/initiative/missing-initiative?${scoped}`,
        json("GET"),
        404,
      ),
    ).toBe("Initiative not found");
    await compare(
      `/api/initiative/${initiative.id}/projects?${scoped}`,
      json("PUT", { projectId: "missing-project" }),
      404,
      "Project not found",
    );

    await db
      .update(schema.initiativeTable)
      .set({ archivedAt: new Date(), archivedBy: owner.user.id })
      .where(eq(schema.initiativeTable.id, initiative.id));
    expect(
      await compare(
        `/api/initiative/${initiative.id}?${scoped}`,
        json("PATCH", { name: "Archived edit" }),
        409,
      ),
    ).toBe("Restore the initiative before editing it");
  });

  it("returns 401 anonymous and 403 outsider for every observed initiative method/path", async () => {
    const owner = await seedOwner();
    const organizationId = owner.organization.id;
    const initiative = await seedInitiative(organizationId, owner.user.id);
    const outsider = await createOrganizationMember();
    const scoped = `organizationId=${organizationId}`;
    const mutation = `/${initiative.id}?${scoped}`;
    const cases: [string, string, unknown?][] = [
      ["GET", `?${scoped}`],
      ["GET", `/digest?${scoped}`],
      ["GET", `/resolve/${initiative.slug}?${scoped}`],
      ["GET", mutation],
      ["POST", "", createInitiativeBody(organizationId, owner.user.id)],
      ["PATCH", mutation, { name: "Outsider edit" }],
      ["GET", `/${initiative.id}/eligible-projects?${scoped}`],
      ["PUT", `/${initiative.id}/projects?${scoped}`, { projectId: "project" }],
      ["DELETE", `/${initiative.id}/projects/project?${scoped}`],
      [
        "POST",
        `/${initiative.id}/updates?${scoped}`,
        { content: "Update", health: "on-track" },
      ],
      [
        "POST",
        `/${initiative.id}/resources?${scoped}`,
        {
          resourceType: "board",
          resourceId: "board",
          relationship: "context",
        },
      ],
      ["DELETE", `/${initiative.id}/resources/link?${scoped}`],
    ];
    // All 12 observed initiative endpoints.
    expect(cases).toHaveLength(12);
    for (const [method, suffix, body] of cases) {
      mockAnonymousSession();
      await compare(
        `/api/initiative${suffix}`,
        json(method, body),
        401,
        "Unauthorized",
      );
      mockAuthenticatedSession(outsider.user);
      await compare(
        `/api/initiative${suffix}`,
        json(method, body),
        403,
        "You don't have access to this organization",
      );
    }
  });

  it("covers delegation initiate, status, refresh, and disconnect without exposing tokens", async () => {
    await delegationLifecycle(
      async (send, member) => {
        const initiate = await send("GET", "/initiate", undefined, 302);
        expect(initiate).toBeNull();
        const states = await db
          .select()
          .from(schema.githubDelegationStateTable)
          .where(eq(schema.githubDelegationStateTable.userId, member.user.id));
        expect(states).toHaveLength(1);

        await seedGrant(member.user.id);
        expect(await send("GET", "/status")).toMatchObject({
          connected: true,
          githubLogin: "octocat",
          scope: "repo read:user",
          accessTokenExpiresAt: "2030-01-01T00:00:00.000Z",
          refreshTokenExpiresAt: "2030-01-01T00:00:00.000Z",
        });

        fetchMock.mockImplementation(() =>
          Promise.resolve(
            new Response(
              JSON.stringify({
                access_token: "refreshed-access-token",
                refresh_token: "refreshed-refresh-token",
                expires_in: 3600,
                refresh_token_expires_in: 15_552_000,
                scope: "repo read:user",
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          ),
        );
        await send("POST", "/refresh", undefined, 204);
        const [refreshed] = await db
          .select()
          .from(schema.githubUserGrantTable)
          .where(
            and(
              eq(schema.githubUserGrantTable.userId, member.user.id),
              eq(schema.githubUserGrantTable.providerId, "github-delegation"),
            ),
          );
        expect(refreshed?.accessToken).toBe("refreshed-access-token");
        expect(await send("GET", "/status")).toMatchObject({
          connected: true,
          githubLogin: "octocat",
        });

        fetchMock.mockImplementation(() =>
          Promise.resolve(new Response(null, { status: 204 })),
        );
        await send("DELETE", "/disconnect", undefined, 204);
        const remaining = await db
          .select()
          .from(schema.githubUserGrantTable)
          .where(eq(schema.githubUserGrantTable.userId, member.user.id));
        expect(remaining).toEqual([]);
        expect(await send("GET", "/status")).toEqual({
          connected: false,
          githubLogin: null,
          scope: null,
          accessTokenExpiresAt: null,
          refreshTokenExpiresAt: null,
        });
      },
      [
        { status: 302, method: "GET", text: "" },
        {
          status: 200,
          method: "GET",
          text: '{"connected":true,"githubLogin":"octocat","scope":"repo read:user","accessTokenExpiresAt":"V","refreshTokenExpiresAt":"V"}',
        },
        { status: 204, method: "POST", text: "" },
        {
          status: 200,
          method: "GET",
          text: '{"connected":true,"githubLogin":"octocat","scope":"repo read:user","accessTokenExpiresAt":"V","refreshTokenExpiresAt":"V"}',
        },
        { status: 204, method: "DELETE", text: "" },
        {
          status: 200,
          method: "GET",
          text: '{"connected":false,"githubLogin":null,"scope":null,"accessTokenExpiresAt":null,"refreshTokenExpiresAt":null}',
        },
      ],
    );
  });

  it("replays delegation configuration and provider failure faces", async () => {
    const member = await createOrganizationMember({ role: "owner" });
    await seedSession(member.user.id);
    mockAuthenticatedSession(member.user);

    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "");
    expect(
      await compare("/api/github-delegation/initiate", json("GET"), 503),
    ).toBe("GitHub user delegation is not configured");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "oauth-client-id");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "oauth-client-secret");

    await seedGrant(member.user.id, { refreshToken: null });
    expect(
      await compare("/api/github-delegation/refresh", json("POST"), 409),
    ).toBe("This GitHub grant is not refreshable");

    await db
      .update(schema.githubUserGrantTable)
      .set({ refreshToken: "stored-refresh-token" })
      .where(eq(schema.githubUserGrantTable.userId, member.user.id));
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response("{}", { status: 400 })),
    );
    expect(
      await compare("/api/github-delegation/refresh", json("POST"), 502),
    ).toBe("GitHub token refresh failed");

    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 500 })),
    );
    expect(
      await compare("/api/github-delegation/disconnect", json("DELETE"), 502),
    ).toBe("GitHub token revocation failed (500)");
  });

  it("returns 401 anonymous for every authenticated delegation method/path", async () => {
    const cases: [string, string][] = [
      ["GET", "/initiate"],
      ["GET", "/status"],
      ["POST", "/refresh"],
      ["DELETE", "/disconnect"],
    ];
    // All 4 observed authenticated delegation endpoints.
    expect(cases).toHaveLength(4);
    for (const [method, suffix] of cases) {
      mockAnonymousSession();
      await compare(
        `/api/github-delegation${suffix}`,
        json(method),
        401,
        "Unauthorized",
      );
    }
  });

  it("keeps the public callback available before authentication", async () => {
    const response = await effectFace("/api/github-delegation/callback");
    const text = await response.text();
    expect(response.status).toBe(303);
    expect(response.headers.get("x-kaneo-face")).toBeNull();
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.get("location")).toBe(
      "https://client.example.com/?github-delegation=denied",
    );
    expect(text).toBe("");
  });

  it("pins the raw-rejection JSON 500 face on the list and digest boundaries", async () => {
    const member = await seedOwner();
    mockAuthenticatedSession(member.user);
    const q = `?organizationId=${member.organization.id}`;
    const expected = JSON.stringify({
      message: "Internal Server Error",
      error: "wire boundary boom",
    });
    failBoundary.summaries = true;
    failBoundary.digest = true;
    try {
      expect(await compare(`/api/initiative${q}`, json("GET"), 500)).toBe(
        expected,
      );
      expect(
        await compare(`/api/initiative/digest${q}`, json("GET"), 500),
      ).toBe(expected);
    } finally {
      failBoundary.summaries = false;
      failBoundary.digest = false;
    }
  });

  it("binds the initiate redirect state to the stored state hash", async () => {
    const member = await seedOwner();
    await seedSession(member.user.id);
    mockAuthenticatedSession(member.user);
    const response = await effectFace("/api/github-delegation/initiate");
    expect(response.status).toBe(302);
    expect(response.headers.get("x-kaneo-face")).toBe("effect");
    expect(response.headers.get("content-type")).toBeNull();
    const state =
      new URL(response.headers.get("location") ?? "").searchParams.get(
        "state",
      ) ?? "";
    expect(state).not.toBe("");
    const [row] = await db
      .select()
      .from(schema.githubDelegationStateTable)
      .where(eq(schema.githubDelegationStateTable.userId, member.user.id));
    expect(row?.stateHash).toBe(
      createHash("sha256").update(state).digest("hex"),
    );
  });
});
