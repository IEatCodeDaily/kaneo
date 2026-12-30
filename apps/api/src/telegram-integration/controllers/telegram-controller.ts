import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import * as v from "valibot";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { HTTPException } from "../../http-exception";
import {
  defaultTelegramEvents,
  normalizeTelegramConfig,
  type TelegramConfig,
  telegramConfigSchema,
  telegramEventsSchema,
  validateTelegramConfig,
} from "../../plugins/telegram/config";
import {
  TelegramIntegrationNotFoundError,
  TelegramIntegrationOperationError,
  TelegramIntegrationValidationError,
} from "../errors";

export const telegramIntegrationPatchBodySchema = v.object({
  botToken: v.optional(v.string()),
  chatId: v.optional(v.string()),
  threadId: v.optional(v.nullable(v.number())),
  chatLabel: v.optional(v.nullable(v.string())),
  isActive: v.optional(v.boolean()),
  events: v.optional(telegramEventsSchema),
});

export type TelegramIntegrationPatchBody = v.InferOutput<
  typeof telegramIntegrationPatchBodySchema
>;

export function buildNextTelegramConfigFromPatch(
  body: TelegramIntegrationPatchBody,
  currentConfig: TelegramConfig,
): TelegramConfig {
  const nextBotToken =
    "botToken" in body ? (body.botToken?.trim() ?? "") : currentConfig.botToken;
  const nextChatId =
    "chatId" in body ? (body.chatId?.trim() ?? "") : currentConfig.chatId;
  return {
    botToken: nextBotToken,
    chatId: nextChatId,
    threadId:
      body.threadId === undefined
        ? currentConfig.threadId
        : (body.threadId ?? undefined),
    chatLabel:
      body.chatLabel === undefined
        ? currentConfig.chatLabel
        : (body.chatLabel ?? undefined),
    events: {
      ...defaultTelegramEvents,
      ...(currentConfig.events ?? {}),
      ...(body.events ?? {}),
    },
  };
}

function maskBotToken(value: string): string {
  const [prefix, suffix = ""] = value.split(":", 2);
  if (!suffix) {
    return "Configured";
  }

  const maskedSuffix =
    suffix.length > 8 ? `${suffix.slice(0, 4)}…${suffix.slice(-4)}` : "••••";
  return `${prefix}:${maskedSuffix}`;
}

function sanitizeTelegramConfigForLog(rawConfig: string): string {
  try {
    const parsed = JSON.parse(rawConfig) as Record<string, unknown>;
    for (const key of [
      "botToken",
      "chatId",
      "threadId",
      "chatLabel",
    ] as const) {
      if (key in parsed) {
        parsed[key] = "[REDACTED]";
      }
    }
    return JSON.stringify(parsed);
  } catch {
    return "[UNPARSEABLE]";
  }
}

type TelegramIntegrationRecord = {
  id: string;
  boardId: string;
  config: string;
  isActive: boolean | null;
  createdAt: Date;
  updatedAt: Date;
};

export function parseTelegramIntegrationConfig(
  integration: Pick<TelegramIntegrationRecord, "config" | "id" | "boardId">,
): TelegramConfig {
  try {
    const parsed = v.parse(
      telegramConfigSchema,
      JSON.parse(integration.config),
    );
    return normalizeTelegramConfig(parsed);
  } catch (error) {
    console.error("Failed to parse Telegram integration config", {
      error,
      integrationId: integration.id,
      boardId: integration.boardId,
      sanitizedConfig: sanitizeTelegramConfigForLog(integration.config),
    });
    throw new HTTPException(500, {
      message: "Stored Telegram integration configuration is invalid",
    });
  }
}

export function toResponse(integration: TelegramIntegrationRecord) {
  const config = parseTelegramIntegrationConfig(integration);

  return {
    id: integration.id,
    boardId: integration.boardId,
    chatId: config.chatId,
    threadId: config.threadId ?? null,
    chatLabel: config.chatLabel ?? null,
    botTokenConfigured: Boolean(config.botToken),
    maskedBotToken: config.botToken ? maskBotToken(config.botToken) : "",
    events: {
      ...defaultTelegramEvents,
      ...(config.events ?? {}),
    },
    isActive: integration.isActive,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

export const getTelegramIntegrationEffect = Effect.fn("telegram.get")(
  function* (boardId: string) {
    const database = yield* Database;
    const integration = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "telegram"),
        ),
      }),
    );

    if (!integration) {
      return null;
    }

    return toResponse(integration);
  },
);

export const upsertTelegramIntegrationEffect = Effect.fn("telegram.upsert")(
  function* ({ boardId, config }: { boardId: string; config: TelegramConfig }) {
    const database = yield* Database;
    const priorIntegration = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "telegram"),
        ),
        columns: { id: true },
      }),
    );

    yield* database.query((db) =>
      db
        .insert(integrationTable)
        .values({
          boardId,
          type: "telegram",
          config: JSON.stringify(config),
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [integrationTable.boardId, integrationTable.type],
          set: {
            config: JSON.stringify(config),
            updatedAt: new Date(),
          },
        }),
    );

    const integration = yield* getTelegramIntegrationEffect(boardId);
    if (!integration) {
      return yield* new TelegramIntegrationOperationError({
        message: "Failed to load Telegram integration after save",
      });
    }

    return { integration, updated: Boolean(priorIntegration) };
  },
);

export const patchTelegramIntegrationEffect = Effect.fn("telegram.patch")(
  function* ({
    boardId,
    body,
  }: {
    boardId: string;
    body: TelegramIntegrationPatchBody;
  }) {
    const database = yield* Database;
    const existing = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "telegram"),
        ),
      }),
    );

    if (!existing) {
      return yield* new TelegramIntegrationNotFoundError({
        message: "Telegram integration not found",
      });
    }

    const currentConfig = parseTelegramIntegrationConfig(existing);
    const nextConfig = normalizeTelegramConfig(
      buildNextTelegramConfigFromPatch(body, currentConfig),
    );

    const resolvedIsActive =
      body.isActive !== undefined ? body.isActive : (existing.isActive ?? true);

    if (
      JSON.stringify(currentConfig) === JSON.stringify(nextConfig) &&
      resolvedIsActive === (existing.isActive ?? true)
    ) {
      return { integration: toResponse(existing), changed: false as const };
    }

    const validation = validateTelegramConfig(nextConfig);
    if (!validation.valid) {
      return yield* new TelegramIntegrationValidationError({
        message: validation.errors?.join(", ") ?? "Invalid config",
      });
    }

    yield* database.query((db) =>
      db
        .update(integrationTable)
        .set({
          config: JSON.stringify(nextConfig),
          isActive: resolvedIsActive,
          updatedAt: new Date(),
        })
        .where(eq(integrationTable.id, existing.id)),
    );

    const integration = yield* getTelegramIntegrationEffect(boardId);
    if (!integration) {
      return yield* new TelegramIntegrationOperationError({
        message: "Failed to load Telegram integration after update",
      });
    }

    return { integration, changed: true as const };
  },
);

export const deleteTelegramIntegrationEffect = Effect.fn("telegram.delete")(
  function* (boardId: string) {
    const database = yield* Database;
    const existing = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "telegram"),
        ),
      }),
    );

    if (!existing) {
      return yield* new TelegramIntegrationNotFoundError({
        message: "Telegram integration not found",
      });
    }

    yield* database.query((db) =>
      db.delete(integrationTable).where(eq(integrationTable.id, existing.id)),
    );

    return { success: true as const, deletedId: existing.id };
  },
);

/** Promise boundaries (same signatures as the pre-migration inline handlers). */
const getTelegramIntegration = (boardId: string) =>
  Effect.runPromise(getTelegramIntegrationEffect(boardId));

const upsertTelegramIntegration = (input: {
  boardId: string;
  config: TelegramConfig;
}) => Effect.runPromise(upsertTelegramIntegrationEffect(input));

const patchTelegramIntegration = (input: {
  boardId: string;
  body: TelegramIntegrationPatchBody;
}) => Effect.runPromise(patchTelegramIntegrationEffect(input));

const deleteTelegramIntegration = (boardId: string) =>
  Effect.runPromise(deleteTelegramIntegrationEffect(boardId));

export {
  deleteTelegramIntegration,
  getTelegramIntegration,
  patchTelegramIntegration,
  upsertTelegramIntegration,
};
