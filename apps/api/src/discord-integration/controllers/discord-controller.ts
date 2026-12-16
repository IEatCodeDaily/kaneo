import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  type DiscordConfig,
  defaultDiscordEvents,
  normalizeDiscordConfig,
  validateDiscordConfig,
} from "../../plugins/discord/config";
import {
  DiscordIntegrationNotFoundError,
  DiscordIntegrationValidationError,
} from "../errors";

function maskWebhookUrl(value: string): string {
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1] ?? "";
    const maskedLast =
      last.length > 8 ? `${last.slice(0, 4)}…${last.slice(-4)}` : "••••";
    return `${url.origin}/${parts.slice(0, -1).join("/")}/${maskedLast}`;
  } catch {
    return "Configured";
  }
}

function toResponse(integration: {
  id: string;
  boardId: string;
  config: string;
  isActive: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  const config = normalizeDiscordConfig(
    JSON.parse(integration.config) as DiscordConfig,
  );

  return {
    id: integration.id,
    boardId: integration.boardId,
    channelName: config.channelName ?? null,
    webhookConfigured: Boolean(config.webhookUrl),
    maskedWebhookUrl: config.webhookUrl
      ? maskWebhookUrl(config.webhookUrl)
      : "",
    events: {
      ...defaultDiscordEvents,
      ...(config.events ?? {}),
    },
    isActive: integration.isActive,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

export const getDiscordIntegrationEffect = Effect.fn("discord.get")(function* (
  boardId: string,
) {
  const database = yield* Database;
  const integration = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "discord"),
      ),
    }),
  );

  if (!integration) {
    return null;
  }

  return toResponse(integration);
});

export const createDiscordIntegrationEffect = Effect.fn("discord.create")(
  function* ({ boardId, config }: { boardId: string; config: DiscordConfig }) {
    const validation = yield* Effect.promise(() =>
      Promise.resolve(validateDiscordConfig(config)),
    );
    if (!validation.valid) {
      return yield* new DiscordIntegrationValidationError({
        message: validation.errors?.join(", ") ?? "Invalid config",
      });
    }

    const database = yield* Database;
    yield* database.query((db) =>
      db
        .insert(integrationTable)
        .values({
          boardId,
          type: "discord",
          config: JSON.stringify(config),
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [integrationTable.boardId, integrationTable.type],
          set: {
            config: JSON.stringify(config),
            isActive: true,
            updatedAt: new Date(),
          },
        }),
    );

    return yield* getDiscordIntegrationEffect(boardId);
  },
);

export const updateDiscordIntegrationEffect = Effect.fn("discord.update")(
  function* ({
    boardId,
    body,
  }: {
    boardId: string;
    body: {
      webhookUrl?: string;
      channelName?: string | null;
      isActive?: boolean;
      events?: Record<string, boolean> | undefined;
    };
  }) {
    const database = yield* Database;
    const existing = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "discord"),
        ),
      }),
    );

    if (!existing) {
      return yield* new DiscordIntegrationNotFoundError({
        message: "Discord integration not found",
      });
    }

    const currentConfig = normalizeDiscordConfig(
      JSON.parse(existing.config) as DiscordConfig,
    );
    const nextConfig = normalizeDiscordConfig({
      webhookUrl: body.webhookUrl?.trim() || currentConfig.webhookUrl,
      channelName:
        body.channelName === undefined
          ? currentConfig.channelName
          : (body.channelName ?? undefined),
      events: {
        ...(currentConfig.events ?? {}),
        ...(body.events ?? {}),
      },
    });

    const validation = yield* Effect.promise(() =>
      Promise.resolve(validateDiscordConfig(nextConfig)),
    );
    if (!validation.valid) {
      return yield* new DiscordIntegrationValidationError({
        message: validation.errors?.join(", ") ?? "Invalid config",
      });
    }

    yield* database.query((db) =>
      db
        .update(integrationTable)
        .set({
          config: JSON.stringify(nextConfig),
          isActive:
            body.isActive !== undefined
              ? body.isActive
              : (existing.isActive ?? true),
          updatedAt: new Date(),
        })
        .where(eq(integrationTable.id, existing.id)),
    );

    return yield* getDiscordIntegrationEffect(boardId);
  },
);

export const deleteDiscordIntegrationEffect = Effect.fn("discord.delete")(
  function* (boardId: string) {
    const database = yield* Database;
    const existing = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "discord"),
        ),
      }),
    );

    if (!existing) {
      return yield* new DiscordIntegrationNotFoundError({
        message: "Discord integration not found",
      });
    }

    yield* database.query((db) =>
      db.delete(integrationTable).where(eq(integrationTable.id, existing.id)),
    );

    return { success: true };
  },
);

/** Promise boundaries (same signatures as the pre-migration inline handlers). */
const getDiscordIntegration = (boardId: string) =>
  Effect.runPromise(getDiscordIntegrationEffect(boardId));

const createDiscordIntegration = (input: {
  boardId: string;
  config: DiscordConfig;
}) => Effect.runPromise(createDiscordIntegrationEffect(input));

const updateDiscordIntegration = (input: {
  boardId: string;
  body: {
    webhookUrl?: string;
    channelName?: string | null;
    isActive?: boolean;
    events?: Record<string, boolean> | undefined;
  };
}) => Effect.runPromise(updateDiscordIntegrationEffect(input));

const deleteDiscordIntegration = (boardId: string) =>
  Effect.runPromise(deleteDiscordIntegrationEffect(boardId));

export {
  createDiscordIntegration,
  deleteDiscordIntegration,
  getDiscordIntegration,
  updateDiscordIntegration,
};
