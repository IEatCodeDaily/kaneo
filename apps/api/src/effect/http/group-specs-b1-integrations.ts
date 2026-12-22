import { Effect } from "effect";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";
import {
  createDiscordIntegrationEffect,
  deleteDiscordIntegrationEffect,
  getDiscordIntegrationEffect,
  updateDiscordIntegrationEffect,
} from "../../discord-integration/controllers/discord-controller";
import { publishEvent } from "../../events";
import {
  deleteGenericWebhookIntegrationEffect,
  getGenericWebhookIntegrationEffect,
  saveGenericWebhookIntegrationEffect,
  updateGenericWebhookIntegrationEffect,
} from "../../generic-webhook-integration/controllers/generic-webhook-controller";
import { createGiteaIntegrationEffect } from "../../gitea-integration/controllers/create-gitea-integration";
import { deleteGiteaIntegrationEffect } from "../../gitea-integration/controllers/delete-gitea-integration";
import { getGiteaIntegrationEffect } from "../../gitea-integration/controllers/get-gitea-integration";
import { listGiteaRepositoriesEffect } from "../../gitea-integration/controllers/list-gitea-repositories";
import { verifyGiteaAccessEffect } from "../../gitea-integration/controllers/verify-gitea-access";
import { GiteaIntegrationOperationError } from "../../gitea-integration/errors";
import { createGithubIntegrationEffect } from "../../github-integration/controllers/create-github-integration";
import { deleteGithubIntegrationEffect } from "../../github-integration/controllers/delete-github-integration";
import { getGithubIntegrationEffect } from "../../github-integration/controllers/get-github-integration";
import { listUserRepositoriesEffect } from "../../github-integration/controllers/list-user-repositories";
import { verifyGithubInstallationEffect } from "../../github-integration/controllers/verify-github-installation";
import { normalizeDiscordConfig } from "../../plugins/discord/config";
import { normalizeGenericWebhookConfig } from "../../plugins/generic-webhook/config";
import { normalizeSlackConfig } from "../../plugins/slack/config";
import {
  normalizeTelegramConfig,
  telegramEventsSchema,
  validateTelegramConfig,
} from "../../plugins/telegram/config";
import {
  deleteSlackIntegrationEffect,
  getSlackIntegrationEffect,
  saveSlackIntegrationEffect,
  updateSlackIntegrationEffect,
} from "../../slack-integration/controllers/slack-controller";
import {
  deleteTelegramIntegrationEffect,
  getTelegramIntegrationEffect,
  patchTelegramIntegrationEffect,
  type TelegramIntegrationPatchBody,
  telegramIntegrationPatchBodySchema,
  upsertTelegramIntegrationEffect,
} from "../../telegram-integration/controllers/telegram-controller";
import { hasOrganizationPermission } from "../../utils/require-organization-permission";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave B1 specs (KFL-438): the six integration contract groups.
 * Endpoint arrays keep the hono faces' registration order. Board lookup
 * source arrays are copied verbatim from organizationAccess.fromBoard.
 *
 * Executor-coverage boundaries (scoped OUT, reported as executor gaps):
 * - github PATCH /board/:boardId and gitea PATCH /board/:boardId map a
 *   failure-as-data core result to a result-dependent 404 JSON response; the
 *   factory can only emit 200 success bodies or fixed literal responses.
 * - github/gitea POST /import-issues interpose a bespoke inline access
 *   middleware (404 "Board not found", validateOrganizationAccess, then
 *   task:create permission) between validation and the core; the executor
 *   has no arbitrary pre-core middleware capability.
 * - the webhook-ingest routes mounted before authentication stay on their
 *   public hono mounts by design.
 */

type Sources = WireEndpointConfig["orgSources"];

const noOrg: Sources = [];
const fromBoard = (idKey = "boardId"): Sources => [
  { type: "lookup", resource: "board", idKey },
];

const manageSettings = { organization: ["manage_settings"] };

export const githubIntegrationSpec: GroupSpec = {
  id: "github-integration",
  prefix: "/api/github-integration",
  endpoints: [
    {
      id: "getAppInfo",
      method: "GET",
      path: "/app-info",
      orgAccess: false,
      orgSources: noOrg,
      core: () =>
        Effect.sync(() => ({
          appName: process.env.GITHUB_APP_NAME || null,
        })),
    },
    {
      id: "listRepositories",
      method: "GET",
      path: "/repositories",
      orgAccess: false,
      orgSources: noOrg,
      core: ({ userId }) => listUserRepositoriesEffect(userId),
    },
    {
      id: "verifyInstallation",
      method: "POST",
      path: "/verify",
      bodySchema: v.object({
        repositoryOwner: v.pipe(v.string(), v.minLength(1)),
        repositoryName: v.pipe(v.string(), v.minLength(1)),
      }),
      orgAccess: false,
      orgSources: noOrg,
      core: ({ body, userId }) =>
        verifyGithubInstallationEffect({
          userId,
          repositoryOwner: body.repositoryOwner as string,
          repositoryName: body.repositoryName as string,
        }),
    },
    {
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      core: ({ params }) => getGithubIntegrationEffect(params.boardId ?? ""),
    },
    {
      id: "createIntegration",
      method: "POST",
      path: "/board/:boardId",
      bodySchema: v.object({
        repositoryOwner: v.pipe(v.string(), v.minLength(1)),
        repositoryName: v.pipe(v.string(), v.minLength(1)),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        createGithubIntegrationEffect({
          boardId: params.boardId ?? "",
          repositoryOwner: body.repositoryOwner as string,
          repositoryName: body.repositoryName as string,
        }),
    },
    {
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) => deleteGithubIntegrationEffect(params.boardId ?? ""),
    },
  ],
};

export const giteaIntegrationSpec: GroupSpec = {
  id: "gitea-integration",
  prefix: "/api/gitea-integration",
  endpoints: [
    {
      id: "listRepositories",
      method: "POST",
      path: "/repositories",
      bodySchema: v.object({
        baseUrl: v.pipe(v.string(), v.url()),
        accessToken: v.pipe(v.string(), v.minLength(1)),
      }),
      orgAccess: false,
      orgSources: noOrg,
      core: ({ body }) =>
        listGiteaRepositoriesEffect({
          baseUrl: body.baseUrl as string,
          accessToken: body.accessToken as string,
        }),
    },
    {
      id: "verifyAccess",
      method: "POST",
      path: "/verify",
      bodySchema: v.object({
        baseUrl: v.pipe(v.string(), v.url()),
        accessToken: v.pipe(v.string(), v.minLength(1)),
        repositoryOwner: v.pipe(v.string(), v.minLength(1)),
        repositoryName: v.pipe(v.string(), v.minLength(1)),
      }),
      orgAccess: false,
      orgSources: noOrg,
      core: ({ body }) =>
        verifyGiteaAccessEffect({
          baseUrl: body.baseUrl as string,
          accessToken: body.accessToken as string,
          repositoryOwner: body.repositoryOwner as string,
          repositoryName: body.repositoryName as string,
        }),
    },
    {
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      // The hono face awaits this capability probe in the HANDLER BODY
      // (outside runRoute) - a rejected lookup reaches app.onError as a
      // JSON 500 there, so the replay runs it through the probe hook
      // (handleAppError position) instead of inside the Effect bridge.
      probe: ({ context }) =>
        hasOrganizationPermission(context, {
          organization: ["manage_settings"],
        }),
      core: ({ params, probeResult }) =>
        getGiteaIntegrationEffect(params.boardId ?? "", probeResult as boolean),
    },
    {
      id: "createIntegration",
      method: "POST",
      path: "/board/:boardId",
      bodySchema: v.object({
        baseUrl: v.pipe(v.string(), v.url()),
        accessToken: v.optional(v.string()),
        repositoryOwner: v.pipe(v.string(), v.minLength(1)),
        repositoryName: v.pipe(v.string(), v.minLength(1)),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        Effect.gen(function* () {
          const boardId = params.boardId ?? "";
          yield* createGiteaIntegrationEffect({
            boardId,
            baseUrl: body.baseUrl as string,
            accessToken: body.accessToken as string | undefined,
            repositoryOwner: body.repositoryOwner as string,
            repositoryName: body.repositoryName as string,
          });
          const loaded = yield* getGiteaIntegrationEffect(boardId, true);
          if (!loaded) {
            return yield* new GiteaIntegrationOperationError({
              message: "Failed to load integration",
            });
          }
          return loaded;
        }),
    },
    {
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) => deleteGiteaIntegrationEffect(params.boardId ?? ""),
    },
  ],
};

type IntegrationEventName =
  | "integration.created"
  | "integration.updated"
  | "integration.deleted";

// The telegram face's safePublishIntegrationEvent, verbatim: fire-and-forget
// with a console.error swallow so event failures never fail the route.
function publishTelegramIntegrationEvent(
  eventName: IntegrationEventName,
  data: {
    boardId: string;
    userId: string;
    integrationType: "telegram";
    integrationId: string;
    apiKeyId?: string;
  },
) {
  void publishEvent(eventName, data).catch((error) => {
    console.error(`Failed to publish ${eventName}:`, error);
  });
}

export const telegramIntegrationSpec: GroupSpec = {
  id: "telegram-integration",
  prefix: "/api/telegram-integration",
  endpoints: [
    {
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      core: ({ params }) => getTelegramIntegrationEffect(params.boardId ?? ""),
    },
    {
      id: "createIntegration",
      method: "POST",
      path: "/board/:boardId",
      bodySchema: v.object({
        botToken: v.pipe(v.string(), v.minLength(1)),
        chatId: v.pipe(v.string(), v.minLength(1)),
        threadId: v.optional(v.number()),
        chatLabel: v.optional(v.string()),
        events: v.optional(telegramEventsSchema),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body, userId, context }) =>
        Effect.gen(function* () {
          const boardId = params.boardId ?? "";
          // Face-level conversion + inline validation gate, replayed verbatim.
          const config = normalizeTelegramConfig({
            botToken: body.botToken as string,
            chatId: body.chatId as string,
            threadId: body.threadId as number | undefined,
            chatLabel: body.chatLabel as string | undefined,
            events: body.events as
              | Parameters<typeof normalizeTelegramConfig>[0]["events"]
              | undefined,
          });
          const validation = validateTelegramConfig(config);
          if (!validation.valid) {
            throw new HTTPException(400, {
              message: validation.errors?.join(", ") ?? "Invalid config",
            });
          }
          const { integration, updated } =
            yield* upsertTelegramIntegrationEffect({ boardId, config });
          const apiKeyId = (
            context.get("apiKey") as { id?: string } | undefined
          )?.id;
          publishTelegramIntegrationEvent(
            updated ? "integration.updated" : "integration.created",
            {
              boardId,
              userId,
              integrationType: "telegram",
              integrationId: integration.id,
              ...(apiKeyId ? { apiKeyId } : {}),
            },
          );
          return integration;
        }),
    },
    {
      id: "updateIntegration",
      method: "PATCH",
      path: "/board/:boardId",
      bodySchema: telegramIntegrationPatchBodySchema,
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body, userId, context }) =>
        Effect.gen(function* () {
          const boardId = params.boardId ?? "";
          const { integration, changed } =
            yield* patchTelegramIntegrationEffect({
              boardId,
              body: body as TelegramIntegrationPatchBody,
            });
          if (changed) {
            const apiKeyId = (
              context.get("apiKey") as { id?: string } | undefined
            )?.id;
            publishTelegramIntegrationEvent("integration.updated", {
              boardId,
              userId,
              integrationType: "telegram",
              integrationId: integration.id,
              ...(apiKeyId ? { apiKeyId } : {}),
            });
          }
          return integration;
        }),
    },
    {
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, userId, context }) =>
        Effect.gen(function* () {
          const boardId = params.boardId ?? "";
          const { deletedId } = yield* deleteTelegramIntegrationEffect(boardId);
          const apiKeyId = (
            context.get("apiKey") as { id?: string } | undefined
          )?.id;
          publishTelegramIntegrationEvent("integration.deleted", {
            boardId,
            userId,
            integrationType: "telegram",
            integrationId: deletedId,
            ...(apiKeyId ? { apiKeyId } : {}),
          });
          return { success: true };
        }),
    },
  ],
};

const slackEventsSchema = v.object({
  taskCreated: v.optional(v.boolean()),
  taskStatusChanged: v.optional(v.boolean()),
  taskPriorityChanged: v.optional(v.boolean()),
  taskTitleChanged: v.optional(v.boolean()),
  taskDescriptionChanged: v.optional(v.boolean()),
  taskCommentCreated: v.optional(v.boolean()),
});

export const slackIntegrationSpec: GroupSpec = {
  id: "slack-integration",
  prefix: "/api/slack-integration",
  endpoints: [
    {
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      core: ({ params }) => getSlackIntegrationEffect(params.boardId ?? ""),
    },
    {
      id: "createIntegration",
      method: "POST",
      path: "/board/:boardId",
      bodySchema: v.object({
        webhookUrl: v.pipe(v.string(), v.minLength(1)),
        channelName: v.optional(v.string()),
        events: v.optional(slackEventsSchema),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        // Face-level config normalization, replayed verbatim.
        saveSlackIntegrationEffect({
          boardId: params.boardId ?? "",
          config: normalizeSlackConfig({
            webhookUrl: body.webhookUrl as string,
            channelName: body.channelName as string | undefined,
            events: body.events as
              | Parameters<typeof normalizeSlackConfig>[0]["events"]
              | undefined,
          }),
        }),
    },
    {
      id: "updateIntegration",
      method: "PATCH",
      path: "/board/:boardId",
      bodySchema: v.object({
        webhookUrl: v.optional(v.string()),
        channelName: v.optional(v.nullable(v.string())),
        isActive: v.optional(v.boolean()),
        events: v.optional(slackEventsSchema),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        updateSlackIntegrationEffect({
          boardId: params.boardId ?? "",
          body: body as Parameters<
            typeof updateSlackIntegrationEffect
          >[0]["body"],
        }),
    },
    {
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) => deleteSlackIntegrationEffect(params.boardId ?? ""),
    },
  ],
};

const discordEventsSchema = v.object({
  taskCreated: v.optional(v.boolean()),
  taskStatusChanged: v.optional(v.boolean()),
  taskPriorityChanged: v.optional(v.boolean()),
  taskTitleChanged: v.optional(v.boolean()),
  taskDescriptionChanged: v.optional(v.boolean()),
  taskCommentCreated: v.optional(v.boolean()),
});

export const discordIntegrationSpec: GroupSpec = {
  id: "discord-integration",
  prefix: "/api/discord-integration",
  endpoints: [
    {
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      core: ({ params }) => getDiscordIntegrationEffect(params.boardId ?? ""),
    },
    {
      id: "createIntegration",
      method: "POST",
      path: "/board/:boardId",
      bodySchema: v.object({
        webhookUrl: v.pipe(v.string(), v.minLength(1)),
        channelName: v.optional(v.string()),
        events: v.optional(discordEventsSchema),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        // Face-level config normalization, replayed verbatim.
        createDiscordIntegrationEffect({
          boardId: params.boardId ?? "",
          config: normalizeDiscordConfig({
            webhookUrl: body.webhookUrl as string,
            channelName: body.channelName as string | undefined,
            events: body.events as
              | Parameters<typeof normalizeDiscordConfig>[0]["events"]
              | undefined,
          }),
        }),
    },
    {
      id: "updateIntegration",
      method: "PATCH",
      path: "/board/:boardId",
      bodySchema: v.object({
        webhookUrl: v.optional(v.string()),
        channelName: v.optional(v.nullable(v.string())),
        isActive: v.optional(v.boolean()),
        events: v.optional(discordEventsSchema),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        updateDiscordIntegrationEffect({
          boardId: params.boardId ?? "",
          body: body as Parameters<
            typeof updateDiscordIntegrationEffect
          >[0]["body"],
        }),
    },
    {
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) =>
        deleteDiscordIntegrationEffect(params.boardId ?? ""),
    },
  ],
};

const genericWebhookEventsSchema = v.object({
  taskCreated: v.optional(v.boolean()),
  taskStatusChanged: v.optional(v.boolean()),
  taskPriorityChanged: v.optional(v.boolean()),
  taskTitleChanged: v.optional(v.boolean()),
  taskDescriptionChanged: v.optional(v.boolean()),
  taskCommentCreated: v.optional(v.boolean()),
  taskDeleted: v.optional(v.boolean()),
  taskMoved: v.optional(v.boolean()),
  taskDueDateChanged: v.optional(v.boolean()),
  taskAssigneeChanged: v.optional(v.boolean()),
  taskUnassigned: v.optional(v.boolean()),
  dueDateReminder: v.optional(v.boolean()),
});

const dueDateReminderLeadTimeSchema = v.optional(
  v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(43_200)),
);

export const genericWebhookIntegrationSpec: GroupSpec = {
  id: "generic-webhook-integration",
  prefix: "/api/generic-webhook-integration",
  endpoints: [
    {
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      core: ({ params }) =>
        getGenericWebhookIntegrationEffect(params.boardId ?? ""),
    },
    {
      id: "createIntegration",
      method: "POST",
      path: "/board/:boardId",
      bodySchema: v.object({
        webhookUrl: v.pipe(v.string(), v.minLength(1)),
        secret: v.optional(v.string()),
        events: v.optional(genericWebhookEventsSchema),
        dueDateReminderLeadTimeMinutes: dueDateReminderLeadTimeSchema,
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        // Face-level config normalization, replayed verbatim.
        saveGenericWebhookIntegrationEffect({
          boardId: params.boardId ?? "",
          config: normalizeGenericWebhookConfig({
            webhookUrl: body.webhookUrl as string,
            secret: body.secret as string | undefined,
            events: body.events as
              | Parameters<typeof normalizeGenericWebhookConfig>[0]["events"]
              | undefined,
            dueDateReminderLeadTimeMinutes:
              body.dueDateReminderLeadTimeMinutes as number | undefined,
          }),
        }),
    },
    {
      id: "updateIntegration",
      method: "PATCH",
      path: "/board/:boardId",
      bodySchema: v.object({
        webhookUrl: v.optional(v.string()),
        secret: v.optional(v.nullable(v.string())),
        isActive: v.optional(v.boolean()),
        events: v.optional(genericWebhookEventsSchema),
        dueDateReminderLeadTimeMinutes: dueDateReminderLeadTimeSchema,
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params, body }) =>
        updateGenericWebhookIntegrationEffect({
          boardId: params.boardId ?? "",
          body: body as Parameters<
            typeof updateGenericWebhookIntegrationEffect
          >[0]["body"],
        }),
    },
    {
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) =>
        deleteGenericWebhookIntegrationEffect(params.boardId ?? ""),
    },
  ],
};
