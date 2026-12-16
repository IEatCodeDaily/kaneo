import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { integrationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  defaultGenericWebhookEvents,
  type GenericWebhookConfig,
  normalizeGenericWebhookConfig,
  validateGenericWebhookConfig,
} from "../../plugins/generic-webhook/config";
import {
  GenericWebhookNotFoundError,
  GenericWebhookValidationError,
} from "../errors";

function maskValue(value: string | undefined): string | null {
  if (!value) return null;
  return value.length > 8 ? `${value.slice(0, 4)}…${value.slice(-4)}` : "••••";
}

function toResponse(integration: {
  id: string;
  boardId: string;
  config: string;
  isActive: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  const config = normalizeGenericWebhookConfig(
    JSON.parse(integration.config) as GenericWebhookConfig,
  );

  return {
    id: integration.id,
    boardId: integration.boardId,
    webhookConfigured: Boolean(config.webhookUrl),
    maskedWebhookUrl: maskValue(config.webhookUrl),
    secretConfigured: Boolean(config.secret),
    maskedSecret: maskValue(config.secret),
    events: {
      ...defaultGenericWebhookEvents,
      ...(config.events ?? {}),
    },
    dueDateReminderLeadTimeMinutes:
      config.dueDateReminderLeadTimeMinutes ?? 1440,
    isActive: integration.isActive,
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}

export const getGenericWebhookIntegrationEffect = Effect.fn(
  "genericWebhook.get",
)(function* (boardId: string) {
  const database = yield* Database;
  const integration = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "generic-webhook"),
      ),
    }),
  );

  if (!integration) {
    return null;
  }

  return toResponse(integration);
});

export const saveGenericWebhookIntegrationEffect = Effect.fn(
  "genericWebhook.save",
)(function* ({
  boardId,
  config,
}: {
  boardId: string;
  config: GenericWebhookConfig;
}) {
  const validation = yield* Effect.promise(() =>
    Promise.resolve(validateGenericWebhookConfig(config)),
  );
  if (!validation.valid) {
    return yield* new GenericWebhookValidationError({
      message: validation.errors?.join(", ") ?? "Invalid config",
    });
  }

  const database = yield* Database;
  const existing = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "generic-webhook"),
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
        type: "generic-webhook",
        config: JSON.stringify(config),
        isActive: true,
      }),
    );
  }

  return yield* getGenericWebhookIntegrationEffect(boardId);
});

export const updateGenericWebhookIntegrationEffect = Effect.fn(
  "genericWebhook.update",
)(function* ({
  boardId,
  body,
}: {
  boardId: string;
  body: {
    webhookUrl?: string;
    secret?: string | null;
    isActive?: boolean;
    events?: Record<string, boolean> | undefined;
    dueDateReminderLeadTimeMinutes?: number;
  };
}) {
  const database = yield* Database;
  const existing = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "generic-webhook"),
      ),
    }),
  );

  if (!existing) {
    return yield* new GenericWebhookNotFoundError({
      message: "Generic webhook integration not found",
    });
  }

  const currentConfig = normalizeGenericWebhookConfig(
    JSON.parse(existing.config) as GenericWebhookConfig,
  );
  const nextConfig = normalizeGenericWebhookConfig({
    webhookUrl: body.webhookUrl?.trim() || currentConfig.webhookUrl,
    secret:
      body.secret === undefined
        ? currentConfig.secret
        : (body.secret ?? undefined),
    events: {
      ...(currentConfig.events ?? {}),
      ...(body.events ?? {}),
    },
    dueDateReminderLeadTimeMinutes:
      body.dueDateReminderLeadTimeMinutes ??
      currentConfig.dueDateReminderLeadTimeMinutes,
  });

  const validation = yield* Effect.promise(() =>
    Promise.resolve(validateGenericWebhookConfig(nextConfig)),
  );
  if (!validation.valid) {
    return yield* new GenericWebhookValidationError({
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

  return yield* getGenericWebhookIntegrationEffect(boardId);
});

export const deleteGenericWebhookIntegrationEffect = Effect.fn(
  "genericWebhook.delete",
)(function* (boardId: string) {
  const database = yield* Database;
  const existing = yield* database.query((db) =>
    db.query.integrationTable.findFirst({
      where: and(
        eq(integrationTable.boardId, boardId),
        eq(integrationTable.type, "generic-webhook"),
      ),
    }),
  );

  if (!existing) {
    return yield* new GenericWebhookNotFoundError({
      message: "Generic webhook integration not found",
    });
  }

  yield* database.query((db) =>
    db.delete(integrationTable).where(eq(integrationTable.id, existing.id)),
  );

  return { success: true };
});

// Re-exported for the route's response mapping (pure, pre-migration shape).
export { toResponse };

/** Promise boundaries (same signatures as the pre-migration inline handlers). */
const getGenericWebhookIntegration = (boardId: string) =>
  Effect.runPromise(getGenericWebhookIntegrationEffect(boardId));

const saveGenericWebhookIntegration = (input: {
  boardId: string;
  config: GenericWebhookConfig;
}) => Effect.runPromise(saveGenericWebhookIntegrationEffect(input));

const updateGenericWebhookIntegration = (input: {
  boardId: string;
  body: {
    webhookUrl?: string;
    secret?: string | null;
    isActive?: boolean;
    events?: Record<string, boolean> | undefined;
    dueDateReminderLeadTimeMinutes?: number;
  };
}) => Effect.runPromise(updateGenericWebhookIntegrationEffect(input));

const deleteGenericWebhookIntegration = (boardId: string) =>
  Effect.runPromise(deleteGenericWebhookIntegrationEffect(boardId));

export {
  deleteGenericWebhookIntegration,
  getGenericWebhookIntegration,
  saveGenericWebhookIntegration,
  updateGenericWebhookIntegration,
};
