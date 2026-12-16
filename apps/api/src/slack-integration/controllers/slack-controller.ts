import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  defaultSlackEvents,
  normalizeSlackConfig,
  type SlackConfig,
  validateSlackConfig,
} from "../../plugins/slack/config";
import {
  SlackIntegrationNotFoundError,
  SlackIntegrationValidationError,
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
  const config = normalizeSlackConfig(
    JSON.parse(integration.config) as SlackConfig,
  );

  return {
    id: integration.id,
    boardId: integration.boardId,
    channelName: config.channelName ?? null,
    webhookConfigured: Boolean(config.webhookUrl),
    maskedWebhookUrl: maskWebhookUrl(config.webhookUrl),
    events: {
      ...defaultSlackEvents,
      ...(config.events ?? {}),
    },
    isActive: integration.isActive,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

export const getSlackIntegrationEffect = Effect.fn("slack.get")(function* (
  boardId: string,
) {
  const database = yield* Database;
  const integration = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "slack"),
      ),
    }),
  );

  if (!integration) {
    return null;
  }

  return toResponse(integration);
});

export const saveSlackIntegrationEffect = Effect.fn("slack.save")(function* ({
  boardId,
  config,
}: {
  boardId: string;
  config: SlackConfig;
}) {
  const validation = yield* Effect.promise(() =>
    Promise.resolve(validateSlackConfig(config)),
  );
  if (!validation.valid) {
    return yield* new SlackIntegrationValidationError({
      message: validation.errors?.join(", ") ?? "Invalid config",
    });
  }

  const database = yield* Database;
  const existing = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "slack"),
      ),
    }),
  );

  if (existing) {
    yield* database.query((db) =>
      db
        .update(integrationTable)
        .set({
          config: JSON.stringify(config),
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(integrationTable.id, existing.id)),
    );
  } else {
    yield* database.query((db) =>
      db.insert(integrationTable).values({
        boardId,
        type: "slack",
        config: JSON.stringify(config),
        isActive: true,
      }),
    );
  }

  return yield* getSlackIntegrationEffect(boardId);
});

export const updateSlackIntegrationEffect = Effect.fn("slack.update")(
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
          eq(integrationTable.type, "slack"),
        ),
      }),
    );

    if (!existing) {
      return yield* new SlackIntegrationNotFoundError({
        message: "Slack integration not found",
      });
    }

    const currentConfig = normalizeSlackConfig(
      JSON.parse(existing.config) as SlackConfig,
    );
    const nextConfig = normalizeSlackConfig({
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
      Promise.resolve(validateSlackConfig(nextConfig)),
    );
    if (!validation.valid) {
      return yield* new SlackIntegrationValidationError({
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

    return yield* getSlackIntegrationEffect(boardId);
  },
);

export const deleteSlackIntegrationEffect = Effect.fn("slack.delete")(
  function* (boardId: string) {
    const database = yield* Database;
    const existing = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "slack"),
        ),
      }),
    );

    if (!existing) {
      return yield* new SlackIntegrationNotFoundError({
        message: "Slack integration not found",
      });
    }

    yield* database.query((db) =>
      db.delete(integrationTable).where(eq(integrationTable.id, existing.id)),
    );

    return { success: true };
  },
);

/** Promise boundaries (same signatures as the pre-migration inline handlers). */
const getSlackIntegration = (boardId: string) =>
  Effect.runPromise(getSlackIntegrationEffect(boardId));

const saveSlackIntegration = (input: {
  boardId: string;
  config: SlackConfig;
}) => Effect.runPromise(saveSlackIntegrationEffect(input));

const updateSlackIntegration = (input: {
  boardId: string;
  body: {
    webhookUrl?: string;
    channelName?: string | null;
    isActive?: boolean;
    events?: Record<string, boolean> | undefined;
  };
}) => Effect.runPromise(updateSlackIntegrationEffect(input));

const deleteSlackIntegration = (boardId: string) =>
  Effect.runPromise(deleteSlackIntegrationEffect(boardId));

export {
  deleteSlackIntegration,
  getSlackIntegration,
  saveSlackIntegration,
  updateSlackIntegration,
};
