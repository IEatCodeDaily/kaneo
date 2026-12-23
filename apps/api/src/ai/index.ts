import { and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { type Context, Hono } from "hono";
import { validator } from "hono-openapi";
import * as v from "valibot";
import { BoardNotFoundError } from "../board/errors";
import { panelSchema } from "../data-table";
import { listTableFieldRows } from "../data-table/controllers";
import {
  boardTable,
  dataTableTable,
  labelTable,
  organizationMemberTable,
  organizationTable,
  taskTable,
  userTable,
} from "../database/schema";
import { Database } from "../database/service";
import { runRoute } from "../effect/route";
import { createLabelEffect } from "../label/controllers/create-label";
import { createTaskEffect } from "../task/controllers/create-task";
import { updateTaskAssigneeEffect } from "../task/controllers/update-task-assignee";
import { TaskNotFoundError } from "../task/errors";
import { organizationAccess } from "../utils/organization-access-middleware";
import { hasOrganizationPermission } from "../utils/require-organization-permission";
import {
  AiForbiddenError,
  AiNotFoundError,
  AiProviderError,
  AiUnavailableError,
  AiValidationError,
} from "./errors";
import { decryptAiSecretEffect, encryptAiSecretEffect } from "./secrets";

const commandSchema = v.object({
  message: v.string(),
  actions: v.optional(
    v.array(
      v.variant("type", [
        v.object({
          type: v.literal("assign_task"),
          taskId: v.string(),
          assigneeId: v.nullable(v.string()),
        }),
        v.object({
          type: v.literal("add_label"),
          taskId: v.string(),
          labelName: v.string(),
          color: v.optional(v.string()),
        }),
        v.object({
          type: v.literal("create_task"),
          boardId: v.string(),
          title: v.string(),
          description: v.optional(v.string(), ""),
          status: v.optional(v.string(), "to-do"),
          priority: v.optional(v.string(), "no-priority"),
          assigneeId: v.optional(v.nullable(v.string())),
        }),
      ]),
    ),
    [],
  ),
});

type Variables = {
  userId: string;
  organizationId: string;
  apiKey?: { id: string };
};

type ProviderConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
};

type SettingsUpdateInput = {
  enabled?: boolean;
  defaultTokenLimit?: number;
  defaultCharacterLimit?: number;
  providerBaseUrl?: string | null;
  providerModel?: string | null;
  providerApiKey?: string | null;
};

/**
 * Organization configuration wins over the instance-wide env fallback so a
 * self-hosted deployment can keep working without per-org setup.
 */
export const resolveProviderConfigEffect = Effect.fn(
  "ai.resolveProviderConfig",
)(function* (organizationId: string) {
  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select({
        baseUrl: organizationTable.aiProviderBaseUrl,
        model: organizationTable.aiProviderModel,
        apiKey: organizationTable.aiProviderApiKey,
      })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1),
  );

  const storedKey = row?.apiKey
    ? yield* decryptAiSecretEffect(row.apiKey)
    : null;
  const apiKey =
    storedKey || process.env.AI_API_KEY || process.env.AIPROXY_API_KEY;
  if (!apiKey) return null;

  return {
    apiKey,
    baseUrl: (
      row?.baseUrl ||
      process.env.AI_API_URL ||
      "https://aiproxy.entelechia.cloud/v1"
    ).replace(/\/$/, ""),
    model: row?.model || process.env.AI_MODEL || "gpt-4o-mini",
  };
});

export const settingsEffect = Effect.fn("ai.settings")(function* (
  organizationId: string,
  userId: string,
) {
  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select({
        enabled: organizationTable.aiEnabled,
        defaultTokenLimit: organizationTable.aiDefaultTokenLimit,
        defaultCharacterLimit: organizationTable.aiDefaultCharacterLimit,
        providerBaseUrl: organizationTable.aiProviderBaseUrl,
        providerModel: organizationTable.aiProviderModel,
        providerApiKey: organizationTable.aiProviderApiKey,
        memberTokenLimit: organizationMemberTable.aiTokenLimit,
        memberCharacterLimit: organizationMemberTable.aiCharacterLimit,
      })
      .from(organizationTable)
      .innerJoin(
        organizationMemberTable,
        and(
          eq(organizationMemberTable.organizationId, organizationTable.id),
          eq(organizationMemberTable.userId, userId),
        ),
      )
      .where(eq(organizationTable.id, organizationId))
      .limit(1),
  );
  if (!row) {
    return yield* new AiNotFoundError({ message: "Organization not found" });
  }
  const { providerApiKey, ...rest } = row;
  return {
    ...rest,
    effectiveTokenLimit: row.memberTokenLimit ?? row.defaultTokenLimit,
    effectiveCharacterLimit:
      row.memberCharacterLimit ?? row.defaultCharacterLimit,
    // Never expose the stored key; only whether one is usable.
    providerApiKeySet: Boolean(providerApiKey),
    configured: Boolean(
      providerApiKey || process.env.AI_API_KEY || process.env.AIPROXY_API_KEY,
    ),
  };
});

export const buildContextEffect = Effect.fn("ai.buildContext")(function* (
  organizationId: string,
  taskId?: string,
) {
  const database = yield* Database;
  const boards = yield* database.query((db) =>
    db
      .select({ id: boardTable.id, name: boardTable.name })
      .from(boardTable)
      .where(eq(boardTable.organizationId, organizationId)),
  );
  const members = yield* database.query((db) =>
    db
      .select({ id: userTable.id, name: userTable.name })
      .from(organizationMemberTable)
      .innerJoin(userTable, eq(organizationMemberTable.userId, userTable.id))
      .where(eq(organizationMemberTable.organizationId, organizationId)),
  );
  const labels = yield* database.query((db) =>
    db
      .select({ name: labelTable.name, color: labelTable.color })
      .from(labelTable)
      .where(
        and(
          eq(labelTable.organizationId, organizationId),
          isNull(labelTable.taskId),
        ),
      ),
  );
  const tasks = yield* database.query((db) =>
    db
      .select({
        id: taskTable.id,
        number: taskTable.number,
        title: taskTable.title,
        status: taskTable.status,
        assigneeId: taskTable.userId,
        boardId: taskTable.boardId,
      })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(
        taskId
          ? and(
              eq(boardTable.organizationId, organizationId),
              eq(taskTable.id, taskId),
            )
          : eq(boardTable.organizationId, organizationId),
      )
      .limit(taskId ? 1 : 100),
  );
  return { boards, members, labels, tasks };
});

export const chatJsonEffect = Effect.fn("ai.chatJson")(function* (
  provider: ProviderConfig,
  tokenLimit: number,
  messages: Array<{ role: "system" | "user"; content: string }>,
) {
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: provider.model,
          temperature: 0,
          max_tokens: tokenLimit,
          response_format: { type: "json_object" },
          messages,
        }),
      }),
    // A raw transport failure keeps the pre-migration 500 face (the bridge
    // maps the underlying error's message); !ok below is the typed 502.
    catch: (cause) => cause,
  });
  if (!response.ok) {
    return yield* new AiProviderError({
      message: "AI provider request failed",
    });
  }
  const responseText = yield* Effect.tryPromise({
    try: () => response.text(),
    catch: () => new AiProviderError({ message: "AI provider request failed" }),
  });
  return yield* Effect.try({
    try: () => extractReplyContent(responseText),
    catch: (cause) =>
      new AiProviderError({
        message:
          cause instanceof Error && cause.message
            ? cause.message
            : "AI returned invalid JSON",
      }),
  });
});

/**
 * Pure reply parser: turns a provider HTTP response body into the parsed
 * message content, keeping the double-JSON probe verbatim. A sync pure parser
 * (README pattern 4): Effect cores consume it through Effect.try above.
 */
function extractReplyContent(responseText: string): unknown {
  let payload: { choices?: Array<{ message?: { content?: string } }> };
  try {
    payload = JSON.parse(responseText);
  } catch {
    // Some compatible proxies append a second JSON diagnostics object. Parse
    // the first complete object rather than failing an otherwise valid reply.
    let depth = 0;
    let end = -1;
    let quoted = false;
    let escaped = false;
    for (let index = 0; index < responseText.length; index += 1) {
      const char = responseText[index];
      if (escaped) escaped = false;
      else if (char === "\\" && quoted) escaped = true;
      else if (char === '"') quoted = !quoted;
      else if (!quoted && char === "{") depth += 1;
      else if (!quoted && char === "}" && --depth === 0) {
        end = index + 1;
        break;
      }
    }
    if (end < 0) throw new Error("AI provider returned invalid JSON");
    payload = JSON.parse(responseText.slice(0, end));
  }
  const raw = payload.choices?.[0]?.message?.content;
  if (!raw) throw new Error("AI returned no response");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("AI returned invalid JSON");
  }
}

export const callProviderEffect = Effect.fn("ai.callProvider")(function* (
  message: string,
  context: unknown,
  tokenLimit: number,
  provider: ProviderConfig,
) {
  const parsed = yield* chatJsonEffect(provider, tokenLimit, [
    {
      role: "system",
      content:
        "You are Stellarc's organization assistant. Return JSON only: {message:string,actions:array}. Allowed actions: assign_task(taskId,assigneeId|null), add_label(taskId,labelName,color), create_task(boardId,title,description,status,priority,assigneeId|null). Use only IDs/names in CONTEXT. Never invent IDs. Only propose actions explicitly requested by the user.",
    },
    { role: "system", content: `CONTEXT=${JSON.stringify(context)}` },
    { role: "user", content: message },
  ]);
  return yield* Effect.try({
    try: () => v.parse(commandSchema, parsed),
    catch: () =>
      new AiProviderError({ message: "AI returned invalid commands" }),
  });
});

// ── Dashboard generation ───────────────────────────────────────────────────
// The chat2plot pattern (github.com/nyanp/chat2plot): the LLM emits a
// declarative chart spec in JSON — never code, never HTML — which is schema
// validated, semantically checked against the table's real fields, and then
// rendered by the engine that already exists (kaneo's dashboard panels).
// Same port shape as W&B OpenUI minus everything HTML: prompt → constrained
// JSON → validate → store.

const dashboardSpecSchema = v.object({
  name: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(200))),
  panels: v.pipe(v.array(panelSchema), v.minLength(1), v.maxLength(100)),
});

const DASHBOARD_SYSTEM_PROMPT = `You are Stellarc's dashboard generator. Return JSON only: {"name": string, "panels": array}.
Each panel: {"id": unique short string, "title": short human label, "type": "stat"|"bar"|"line"|"area"|"pie"|"table", "span": 6|8|9|12|15|16|24, "query": {"tableId": the CONTEXT TABLE_ID, "metric": {"agg": "count"|"sum"|"avg"|"min"|"max", "fieldId": required for sum/avg/min/max, omit for count}, "groupBy": optional {"fieldId": string, "bucket": "day"|"week"|"month" only for date/datetime fields}, "filters": optional [{"fieldId": string, "op": "eq"|"neq"|"in"|"lt"|"lte"|"gt"|"gte"|"isEmpty", "value": any}], "limit": optional number}}.
Rules: use ONLY field ids listed in CONTEXT FIELDS — never invent ids. Use sum/avg/min/max only on number, percent or currency fields. Group bar/line/area charts with groupBy; use pie for select-like fields; stats for single KPIs. Add filters only when the request implies them. Prefer 3-6 panels: a stat row, one or two grouped charts, span 6 for stats and 12 or more for charts.`;

export const generateDashboardSpecEffect = Effect.fn(
  "ai.generateDashboardSpec",
)(function* (
  organizationId: string,
  tableId: string,
  description: string,
  tokenLimit: number,
  provider: ProviderConfig,
) {
  const database = yield* Database;
  const [table] = yield* database.query((db) =>
    db
      .select({ id: dataTableTable.id, name: dataTableTable.name })
      .from(dataTableTable)
      .where(
        and(
          eq(dataTableTable.id, tableId),
          eq(dataTableTable.organizationId, organizationId),
          isNull(dataTableTable.deletedAt),
        ),
      )
      .limit(1),
  );
  if (!table) {
    return yield* new AiNotFoundError({ message: "Data table not found" });
  }
  const fields = yield* Effect.promise(() =>
    Promise.resolve(listTableFieldRows(tableId)),
  );

  const context = {
    TABLE_ID: tableId,
    TABLE_NAME: table.name,
    FIELDS: fields.map((field) => {
      const choices = (
        field.options as {
          choices?: Array<{ id: string; label: string }>;
        } | null
      )?.choices;
      return {
        id: field.id,
        name: field.name,
        type: field.type,
        ...(Array.isArray(choices)
          ? {
              choices: choices.map(({ id, label }) => ({
                id,
                label,
              })),
            }
          : {}),
      };
    }),
  };

  const parsed = yield* chatJsonEffect(provider, tokenLimit, [
    { role: "system", content: DASHBOARD_SYSTEM_PROMPT },
    { role: "system", content: `CONTEXT=${JSON.stringify(context)}` },
    { role: "user", content: description },
  ]);

  const spec = yield* Effect.try({
    try: () => v.parse(dashboardSpecSchema, parsed),
    catch: () => new AiProviderError({ message: "AI returned invalid panels" }),
  });
  // Semantic validation on top of the schema: pin every query to the
  // requested table and reject hallucinated field references — the REST
  // panel validator checks table ids only, so a wrong fieldId would land
  // in stored panels and silently render empty charts.
  const fieldIds = new Set(fields.map((field) => field.id));
  for (const panel of spec.panels) {
    panel.query.tableId = tableId;
    const references = [
      panel.query.metric.fieldId,
      panel.query.groupBy?.fieldId,
      ...(panel.query.filters ?? []).map((filter) => filter.fieldId),
    ];
    if (references.some((id) => id !== undefined && !fieldIds.has(id))) {
      return yield* new AiProviderError({
        message: "AI returned invalid panels",
      });
    }
  }
  return spec;
});

/** The permission gate consumed as data — never `if (yield* ...)`. */
function permissionAllowed(
  c: Context<{ Variables: Variables }>,
  permissions: Parameters<typeof hasOrganizationPermission>[1],
) {
  return Effect.promise(() =>
    Promise.resolve(hasOrganizationPermission(c, permissions)),
  );
}

export const updateOrgSettingsEffect = Effect.fn("ai.updateOrgSettings")(
  function* (
    c: Context<{ Variables: Variables }>,
    organizationId: string,
    userId: string,
    input: SettingsUpdateInput,
  ) {
    const allowed = yield* permissionAllowed(c, {
      organization: ["manage_settings"],
    });
    if (!allowed) {
      return yield* new AiForbiddenError({ message: "Forbidden" });
    }
    const database = yield* Database;
    const trimmedKey = input.providerApiKey?.trim();
    const patch: Partial<typeof organizationTable.$inferInsert> = {
      aiEnabled: input.enabled,
      aiDefaultTokenLimit: input.defaultTokenLimit,
      aiDefaultCharacterLimit: input.defaultCharacterLimit,
      ...(input.providerBaseUrl !== undefined && {
        aiProviderBaseUrl: input.providerBaseUrl?.trim() || null,
      }),
      ...(input.providerModel !== undefined && {
        aiProviderModel: input.providerModel?.trim() || null,
      }),
    };
    if (input.providerApiKey !== undefined) {
      patch.aiProviderApiKey = trimmedKey
        ? yield* encryptAiSecretEffect(trimmedKey)
        : null;
    }
    yield* database.query((db) =>
      db
        .update(organizationTable)
        .set(patch)
        .where(eq(organizationTable.id, organizationId)),
    );
    // Re-read through settings() so the response never carries the secret.
    return yield* settingsEffect(organizationId, userId);
  },
);

export const updateMemberLimitsEffect = Effect.fn("ai.updateMemberLimits")(
  function* (
    c: Context<{ Variables: Variables }>,
    organizationId: string,
    memberId: string,
    input: { tokenLimit: number | null; characterLimit: number | null },
  ) {
    const allowed = yield* permissionAllowed(c, {
      organization: ["manage_members"],
    });
    if (!allowed) {
      return yield* new AiForbiddenError({ message: "Forbidden" });
    }
    const database = yield* Database;
    const [updated] = yield* database.query((db) =>
      db
        .update(organizationMemberTable)
        .set({
          aiTokenLimit: input.tokenLimit,
          aiCharacterLimit: input.characterLimit,
        })
        .where(
          and(
            eq(organizationMemberTable.organizationId, organizationId),
            eq(organizationMemberTable.id, memberId),
          ),
        )
        .returning(),
    );
    if (!updated) {
      return yield* new AiNotFoundError({ message: "Member not found" });
    }
    return updated;
  },
);

export const executeChatEffect = Effect.fn("ai.executeChat")(function* (
  c: Context<{ Variables: Variables }>,
  organizationId: string,
  userId: string,
  message: string,
  taskId: string | undefined,
) {
  const database = yield* Database;
  const limits = yield* settingsEffect(organizationId, userId);
  if (!limits.enabled) {
    return yield* new AiUnavailableError({ message: "AI is disabled" });
  }
  if (message.length > limits.effectiveCharacterLimit) {
    return yield* new AiValidationError({
      message: "Message exceeds your character limit",
    });
  }
  const logFailure = (error: unknown) =>
    Effect.sync(() => console.error("[ai-chat] failed", error));
  const result = yield* Effect.gen(function* () {
    const provider = yield* resolveProviderConfigEffect(organizationId);
    if (!provider) {
      return yield* new AiUnavailableError({
        message: "AI is not configured",
      });
    }
    const context = yield* buildContextEffect(organizationId, taskId);
    return yield* callProviderEffect(
      message,
      context,
      limits.effectiveTokenLimit,
      provider,
    );
  }).pipe(Effect.tapError(logFailure));
  const executed: Array<Record<string, unknown>> = [];
  for (const action of result.actions) {
    if (action.type === "create_task") {
      const canCreate = yield* permissionAllowed(c, { task: ["create"] });
      if (!canCreate) {
        return yield* new AiForbiddenError({ message: "Forbidden" });
      }
      const board = yield* database.query((db) =>
        db.query.boardTable.findFirst({
          where: and(
            eq(boardTable.id, action.boardId),
            eq(boardTable.organizationId, organizationId),
          ),
        }),
      );
      if (!board) {
        return yield* new BoardNotFoundError({ message: "Board not found" });
      }
      if (action.assigneeId) {
        const assigneeId = action.assigneeId;
        const canAssign = yield* permissionAllowed(c, { task: ["assign"] });
        if (!canAssign) {
          return yield* new AiForbiddenError({ message: "Forbidden" });
        }
        const member = yield* database.query((db) =>
          db.query.organizationMemberTable.findFirst({
            where: and(
              eq(organizationMemberTable.organizationId, organizationId),
              eq(organizationMemberTable.userId, assigneeId),
            ),
          }),
        );
        if (!member) {
          return yield* new AiNotFoundError({ message: "Assignee not found" });
        }
      }
      const created = yield* createTaskEffect({
        boardId: action.boardId,
        currentUserId: userId,
        userId: action.assigneeId ?? undefined,
        title: action.title,
        description: action.description,
        status: action.status,
        priority: action.priority,
      });
      executed.push({
        ...action,
        taskId: created.id,
        number: created.number,
      });
      continue;
    }
    const [task] = yield* database.query((db) =>
      db
        .select({ organizationId: boardTable.organizationId })
        .from(taskTable)
        .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
        .where(eq(taskTable.id, action.taskId))
        .limit(1),
    );
    if (!task || task.organizationId !== organizationId) {
      return yield* new TaskNotFoundError({ message: "Task not found" });
    }
    if (action.type === "assign_task") {
      const canAssign = yield* permissionAllowed(c, { task: ["assign"] });
      if (!canAssign) {
        return yield* new AiForbiddenError({ message: "Forbidden" });
      }
      if (action.assigneeId) {
        const assigneeId = action.assigneeId;
        const member = yield* database.query((db) =>
          db.query.organizationMemberTable.findFirst({
            where: and(
              eq(organizationMemberTable.organizationId, organizationId),
              eq(organizationMemberTable.userId, assigneeId),
            ),
          }),
        );
        if (!member) {
          return yield* new AiNotFoundError({ message: "Assignee not found" });
        }
      }
      yield* updateTaskAssigneeEffect({
        id: action.taskId,
        userId: action.assigneeId ?? null,
        teamId: null,
        currentUserId: userId,
        organizationId,
      });
      executed.push(action);
    } else {
      const canUpdate = yield* permissionAllowed(c, { task: ["update"] });
      if (!canUpdate) {
        return yield* new AiForbiddenError({ message: "Forbidden" });
      }
      const template = yield* database.query((db) =>
        db.query.labelTable.findFirst({
          where: and(
            eq(labelTable.organizationId, organizationId),
            eq(labelTable.name, action.labelName),
            isNull(labelTable.taskId),
          ),
        }),
      );
      const color = template?.color ?? action.color ?? "#6b7280";
      if (!template) {
        const canCreateLabel = yield* permissionAllowed(c, {
          label: ["create"],
        });
        if (!canCreateLabel) {
          return yield* new AiForbiddenError({
            message: "Cannot create labels",
          });
        }
        yield* createLabelEffect(
          action.labelName,
          color,
          undefined,
          organizationId,
          userId,
        );
      }
      yield* createLabelEffect(
        action.labelName,
        color,
        action.taskId,
        organizationId,
        userId,
      );
      executed.push({ ...action, color });
    }
  }
  return {
    message: result.message,
    actions: executed,
    limits: {
      tokenLimit: limits.effectiveTokenLimit,
      characterLimit: limits.effectiveCharacterLimit,
    },
  };
});

export const generateDashboardEffect = Effect.fn("ai.generateDashboard")(
  function* (
    organizationId: string,
    userId: string,
    tableId: string,
    description: string,
  ) {
    const limits = yield* settingsEffect(organizationId, userId);
    if (!limits.enabled) {
      return yield* new AiUnavailableError({ message: "AI is disabled" });
    }
    const provider = yield* resolveProviderConfigEffect(organizationId);
    if (!provider) {
      return yield* new AiUnavailableError({ message: "AI is not configured" });
    }
    const spec = yield* generateDashboardSpecEffect(
      organizationId,
      tableId,
      description,
      limits.effectiveTokenLimit,
      provider,
    );
    return { name: spec.name ?? null, panels: spec.panels };
  },
);

const ai = new Hono<{ Variables: Variables }>()
  .get(
    "/organization/:organizationId/settings",
    validator("param", v.object({ organizationId: v.string() })),
    organizationAccess.fromParam("organizationId"),
    async (c) =>
      runRoute(
        Effect.gen(function* () {
          const result = yield* settingsEffect(
            c.req.valid("param").organizationId,
            c.get("userId"),
          );
          return c.json(result);
        }),
      ),
  )
  .patch(
    "/organization/:organizationId/settings",
    validator("param", v.object({ organizationId: v.string() })),
    validator(
      "json",
      v.object({
        enabled: v.optional(v.boolean()),
        defaultTokenLimit: v.optional(
          v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32768)),
        ),
        defaultCharacterLimit: v.optional(
          v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100000)),
        ),
        providerBaseUrl: v.optional(v.nullable(v.string())),
        providerModel: v.optional(v.nullable(v.string())),
        // null clears the stored key and falls back to instance env config.
        providerApiKey: v.optional(v.nullable(v.string())),
      }),
    ),
    organizationAccess.fromParam("organizationId"),
    async (c) =>
      runRoute(
        Effect.gen(function* () {
          const result = yield* updateOrgSettingsEffect(
            c,
            c.req.valid("param").organizationId,
            c.get("userId"),
            c.req.valid("json"),
          );
          return c.json(result);
        }),
      ),
  )
  .patch(
    "/organization/:organizationId/members/:memberId/limits",
    validator(
      "param",
      v.object({ organizationId: v.string(), memberId: v.string() }),
    ),
    validator(
      "json",
      v.object({
        tokenLimit: v.nullable(
          v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32768)),
        ),
        characterLimit: v.nullable(
          v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100000)),
        ),
      }),
    ),
    organizationAccess.fromParam("organizationId"),
    async (c) =>
      runRoute(
        Effect.gen(function* () {
          const result = yield* updateMemberLimitsEffect(
            c,
            c.req.valid("param").organizationId,
            c.req.valid("param").memberId,
            c.req.valid("json"),
          );
          return c.json(result);
        }),
      ),
  )
  .post(
    "/organization/:organizationId/chat",
    validator("param", v.object({ organizationId: v.string() })),
    validator(
      "json",
      v.object({
        message: v.pipe(v.string(), v.trim(), v.minLength(1)),
        taskId: v.optional(v.string()),
      }),
    ),
    organizationAccess.fromParam("organizationId"),
    async (c) => {
      const { message, taskId } = c.req.valid("json");
      return runRoute(
        Effect.gen(function* () {
          const result = yield* executeChatEffect(
            c,
            c.req.valid("param").organizationId,
            c.get("userId"),
            message,
            taskId,
          );
          return c.json(result);
        }),
      );
    },
  )
  .post(
    "/organization/:organizationId/generate-dashboard",
    validator("param", v.object({ organizationId: v.string() })),
    validator(
      "json",
      v.object({
        tableId: v.pipe(v.string(), v.minLength(1)),
        description: v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1),
          v.maxLength(4000),
        ),
      }),
    ),
    organizationAccess.fromParam("organizationId"),
    async (c) => {
      const { tableId, description } = c.req.valid("json");
      return runRoute(
        Effect.gen(function* () {
          const result = yield* generateDashboardEffect(
            c.req.valid("param").organizationId,
            c.get("userId"),
            tableId,
            description,
          );
          return c.json(result);
        }),
      );
    },
  );

export default ai;
