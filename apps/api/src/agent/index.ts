import { createHash, randomBytes } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { schema } from "../database";
import { Database } from "../database/service";
import { runRoute } from "../effect/route";
import { MAX_AVATAR_BYTES } from "../user/avatar";
import deleteAvatar from "../user/controllers/delete-avatar";
import saveAvatar from "../user/controllers/save-avatar";
import {
  AgentForbiddenError,
  AgentNotFoundError,
  AgentValidationError,
} from "./errors";

/*
 * Agents are first-class members: a human user and an agent user are treated
 * identically, and access is decided by the member's ROLE via
 * `resource-access.ts` — not by what kind of principal is asking.
 *
 * This used to be a hardcoded allowlist that capped agents at
 * board/task read+create+update, label read and organization read. That
 * silently denied an agent things its own role permits (deleting a task,
 * managing labels, anything team-scoped) even when it was an organization
 * owner. The vocabulary below is therefore descriptive, not restrictive: it
 * lists the resources and actions that exist so a typo is still rejected, and
 * every action a role can perform is available to an agent holding that role.
 */
export const RESOURCE_ACTIONS = ["read", "create", "update", "delete"] as const;
export const KNOWN_RESOURCES = [
  "board",
  "task",
  "label",
  "organization",
  "team",
  "milestone",
  "comment",
] as const;

type AgentMetadata = {
  type: "agent";
  organizationId: string;
  createdBy: string;
  agentUserId: string;
};

function metadata(row: { metadata: string | null }): AgentMetadata | null {
  try {
    const value = JSON.parse(row.metadata ?? "null") as Partial<AgentMetadata>;
    return value.type === "agent" && typeof value.organizationId === "string"
      ? (value as AgentMetadata)
      : null;
  } catch {
    return null;
  }
}

function requireAdminEffect(userId: string, organizationId: string) {
  return Effect.gen(function* () {
    const database = yield* Database;
    const [member] = yield* database.query((db) =>
      db
        .select({ role: schema.organizationMemberTable.role })
        .from(schema.organizationMemberTable)
        .where(
          and(
            eq(schema.organizationMemberTable.userId, userId),
            eq(schema.organizationMemberTable.organizationId, organizationId),
          ),
        )
        .limit(1),
    );
    if (!member || !["owner", "admin"].includes(member.role)) {
      return yield* new AgentForbiddenError({
        message: "Organization admin access required",
      });
    }
  });
}

export function validatePermissions(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HTTPException(400, {
      message: "Explicit permissions are required",
    });
  }
  const result: Record<string, string[]> = {};
  for (const [resource, actions] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (
      !(KNOWN_RESOURCES as readonly string[]).includes(resource) ||
      !Array.isArray(actions) ||
      actions.length === 0 ||
      actions.some(
        (action) =>
          typeof action !== "string" ||
          !(RESOURCE_ACTIONS as readonly string[]).includes(action),
      )
    ) {
      throw new HTTPException(400, {
        message: `Invalid agent permission: ${resource}`,
      });
    }
    result[resource] = [...new Set(actions as string[])];
  }
  if (Object.keys(result).length === 0)
    throw new HTTPException(400, {
      message: "At least one permission is required",
    });
  return result;
}

/*
 * The agent (a user with role "agent" + an organization membership) and its
 * token (an `apikey` row) are separate: the agent keeps its identity, role and
 * history while its token is reissued or revoked. Tokens never expire; an
 * admin rotates or revokes them explicitly.
 */
function agentKeyValues(
  agentUserId: string,
  organizationId: string,
  createdBy: string,
  name: string,
  permissions: Record<string, string[]>,
) {
  const secret = `kaneo_agent_${randomBytes(32).toString("base64url")}`;
  const now = new Date();
  return {
    secret,
    values: {
      id: createId(),
      name,
      start: secret.slice(0, 16),
      referenceId: agentUserId,
      key: createHash("sha256").update(secret).digest("base64url"),
      enabled: true,
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
      permissions: JSON.stringify(permissions),
      metadata: JSON.stringify({
        type: "agent",
        organizationId,
        createdBy,
        agentUserId,
      } satisfies AgentMetadata),
    },
  };
}

/** The agent user and the one organization it belongs to, or 404. */
function findAgentEffect(agentUserId: string) {
  return Effect.gen(function* () {
    const database = yield* Database;
    const [row] = yield* database.query((db) =>
      db
        .select({
          id: schema.userTable.id,
          name: schema.userTable.name,
          organizationId: schema.organizationMemberTable.organizationId,
        })
        .from(schema.userTable)
        .innerJoin(
          schema.organizationMemberTable,
          eq(schema.organizationMemberTable.userId, schema.userTable.id),
        )
        .where(
          and(
            eq(schema.userTable.id, agentUserId),
            eq(schema.userTable.role, "agent"),
          ),
        )
        .limit(1),
    );
    if (!row) {
      return yield* new AgentNotFoundError({ message: "Agent not found" });
    }
    return row;
  });
}

export const listAgentsEffect = Effect.fn("agent.list")(function* (
  organizationId: string,
  userId: string,
) {
  if (!organizationId) {
    return yield* new AgentValidationError({
      message: "organizationId is required",
    });
  }
  yield* requireAdminEffect(userId, organizationId);
  const database = yield* Database;
  const agents = yield* database.query((db) =>
    db
      .select({
        id: schema.userTable.id,
        name: schema.userTable.name,
        createdAt: schema.userTable.createdAt,
        image: schema.userTable.image,
      })
      .from(schema.userTable)
      .innerJoin(
        schema.organizationMemberTable,
        eq(schema.organizationMemberTable.userId, schema.userTable.id),
      )
      .where(
        and(
          eq(schema.userTable.role, "agent"),
          eq(schema.organizationMemberTable.organizationId, organizationId),
        ),
      )
      .orderBy(desc(schema.userTable.createdAt)),
  );
  const keys = agents.length
    ? yield* database.query((db) =>
        db
          .select()
          .from(schema.apikeyTable)
          .where(
            inArray(
              schema.apikeyTable.referenceId,
              agents.map((a) => a.id),
            ),
          )
          .orderBy(desc(schema.apikeyTable.createdAt)),
      )
    : [];
  return agents.map((a) => {
    const key = keys.find(
      (k) => k.referenceId === a.id && metadata(k) && k.enabled,
    );
    return {
      id: a.id,
      name: a.name,
      createdAt: a.createdAt,
      image: a.image,
      type: "agent" as const,
      token: key
        ? {
            id: key.id,
            start: key.start,
            createdAt: key.createdAt,
          }
        : null,
    };
  });
});

export const createAgentEffect = Effect.fn("agent.create")(function* ({
  userId,
  organizationId,
  name,
  permissions,
}: {
  userId: string;
  organizationId: string;
  name: string;
  permissions: unknown;
}) {
  if (!organizationId || name.length < 3) {
    return yield* new AgentValidationError({
      message: "Name (3+ characters) and organizationId are required",
    });
  }
  yield* requireAdminEffect(userId, organizationId);
  const validated = validatePermissions(permissions);
  const database = yield* Database;
  const agentUserId = createId();
  const { secret, values } = agentKeyValues(
    agentUserId,
    organizationId,
    userId,
    name,
    validated,
  );
  yield* database.query((db) =>
    db.transaction(async (tx) => {
      await tx.insert(schema.userTable).values({
        id: agentUserId,
        name,
        email: `agent-${agentUserId}@agents.invalid`,
        emailVerified: false,
        role: "agent",
      });
      await tx.insert(schema.organizationMemberTable).values({
        id: createId(),
        organizationId,
        userId: agentUserId,
        role: "member",
        joinedAt: values.createdAt,
      });
      await tx.insert(schema.apikeyTable).values(values);
    }),
  );
  return {
    id: agentUserId,
    name,
    key: secret,
    start: values.start,
    type: "agent",
  };
});

/** Issue a new token; any previous token for this agent stops working. */
export const rotateAgentTokenEffect = Effect.fn("agent.rotateToken")(function* (
  agentId: string,
  userId: string,
) {
  const database = yield* Database;
  const found = yield* findAgentEffect(agentId);
  yield* requireAdminEffect(userId, found.organizationId);
  const { secret, values } = agentKeyValues(
    found.id,
    found.organizationId,
    userId,
    found.name,
    // Kept for API-key record compatibility; agent access follows its role.
    { board: ["read"] },
  );
  yield* database.query((db) =>
    db.transaction(async (tx) => {
      await tx
        .delete(schema.apikeyTable)
        .where(eq(schema.apikeyTable.referenceId, found.id));
      await tx.insert(schema.apikeyTable).values(values);
    }),
  );
  return { id: found.id, key: secret, start: values.start };
});

/** Remove the agent entirely: its tokens, then the user (membership cascades). */
export const deleteAgentEffect = Effect.fn("agent.delete")(function* (
  agentId: string,
  userId: string,
) {
  const database = yield* Database;
  const found = yield* findAgentEffect(agentId);
  yield* requireAdminEffect(userId, found.organizationId);
  // Deleted explicitly: older databases lack the apikey -> user cascade.
  yield* database.query((db) =>
    db.transaction(async (tx) => {
      await tx
        .delete(schema.apikeyTable)
        .where(eq(schema.apikeyTable.referenceId, found.id));
      await tx
        .delete(schema.userTable)
        .where(eq(schema.userTable.id, found.id));
    }),
  );
  return { success: true };
});

/**
 * Store the agent's avatar (base64 PNG/JPEG/WebP, up to 512KB). The agent is a
 * non-interactive user, so an organization admin sets its picture on its
 * behalf; `user.image` is updated in the same request so every principal view
 * (assignee pickers, comments, member lists) picks it up.
 */
export const saveAgentAvatarEffect = Effect.fn("agent.saveAvatar")(function* ({
  agentId,
  userId,
  contentType,
  data,
}: {
  agentId: string;
  userId: string;
  contentType: string;
  data: string;
}) {
  const database = yield* Database;
  const found = yield* findAgentEffect(agentId);
  yield* requireAdminEffect(userId, found.organizationId);
  if (!contentType || !data) {
    return yield* new AgentValidationError({
      message: "contentType and data are required",
    });
  }
  if (data.length > Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 8) {
    return yield* new AgentValidationError({
      message: `Avatar must be at most ${Math.floor(MAX_AVATAR_BYTES / 1024)}KB`,
    });
  }
  // saveAvatar/deleteAvatar stay Promise boundaries (user module, E3); a
  // failure here or in the image update surfaces as the pre-migration 400.
  const avatar = yield* Effect.gen(function* () {
    const saved = yield* Effect.tryPromise({
      try: () => saveAvatar({ userId: found.id, contentType, data }),
      catch: (cause) =>
        new AgentValidationError({ message: invalidAvatarMessage(cause) }),
    });
    yield* database.query((db) =>
      db
        .update(schema.userTable)
        .set({ image: saved.url })
        .where(eq(schema.userTable.id, found.id)),
    );
    return saved;
  }).pipe(
    Effect.catch(
      (cause) =>
        new AgentValidationError({ message: invalidAvatarMessage(cause) }),
    ),
  );
  return avatar;
});

export const deleteAgentAvatarEffect = Effect.fn("agent.deleteAvatar")(
  function* ({ agentId, userId }: { agentId: string; userId: string }) {
    const database = yield* Database;
    const found = yield* findAgentEffect(agentId);
    yield* requireAdminEffect(userId, found.organizationId);
    yield* Effect.promise(() => Promise.resolve(deleteAvatar(found.id)));
    yield* database.query((db) =>
      db
        .update(schema.userTable)
        .set({ image: null })
        .where(eq(schema.userTable.id, found.id)),
    );
    return { success: true };
  },
);

function invalidAvatarMessage(cause: unknown): string {
  return cause instanceof Error && cause.message
    ? cause.message
    : "Invalid avatar upload";
}

const agent = new Hono<{ Variables: { userId: string } }>();

agent.get("/", async (c) => {
  const organizationId = c.req.query("organizationId") ?? "";
  return runRoute(
    Effect.gen(function* () {
      const agents = yield* listAgentsEffect(organizationId, c.get("userId"));
      return c.json(agents);
    }),
  );
});

agent.post("/", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return runRoute(
    Effect.gen(function* () {
      const created = yield* createAgentEffect({
        userId: c.get("userId"),
        organizationId:
          typeof body.organizationId === "string" ? body.organizationId : "",
        name: typeof body.name === "string" ? body.name.trim() : "",
        permissions: body.permissions,
      });
      return c.json(created, 201);
    }),
  );
});

/** Issue a new token; any previous token for this agent stops working. */
agent.post("/:id/token", async (c) =>
  runRoute(
    Effect.gen(function* () {
      const result = yield* rotateAgentTokenEffect(
        c.req.param("id"),
        c.get("userId"),
      );
      return c.json(result, 201);
    }),
  ),
);

/** Remove the agent entirely: its tokens, then the user (membership cascades). */
agent.delete("/:id", async (c) =>
  runRoute(
    Effect.gen(function* () {
      const result = yield* deleteAgentEffect(
        c.req.param("id"),
        c.get("userId"),
      );
      return c.json(result);
    }),
  ),
);

/**
 * Store the agent's avatar (base64 PNG/JPEG/WebP, up to 512KB). The agent is a
 * non-interactive user, so an organization admin sets its picture on its
 * behalf; `user.image` is updated in the same request so every principal view
 * (assignee pickers, comments, member lists) picks it up.
 */
agent.put("/:id/avatar", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  return runRoute(
    Effect.gen(function* () {
      const avatar = yield* saveAgentAvatarEffect({
        agentId: c.req.param("id"),
        userId: c.get("userId"),
        contentType:
          typeof body.contentType === "string" ? body.contentType : "",
        data: typeof body.data === "string" ? body.data : "",
      });
      return c.json(avatar);
    }),
  );
});

agent.delete("/:id/avatar", async (c) =>
  runRoute(
    Effect.gen(function* () {
      const result = yield* deleteAgentAvatarEffect({
        agentId: c.req.param("id"),
        userId: c.get("userId"),
      });
      return c.json(result);
    }),
  ),
);

export default agent;
