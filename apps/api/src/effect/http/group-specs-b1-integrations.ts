import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import db from "../../database";
import { boardTable } from "../../database/schema";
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
import { importGiteaIssuesEffect } from "../../gitea-integration/controllers/import-gitea-issues";
import { listGiteaRepositoriesEffect } from "../../gitea-integration/controllers/list-gitea-repositories";
import { updateGiteaIntegrationEffect } from "../../gitea-integration/controllers/update-gitea-integration";
import { verifyGiteaAccessEffect } from "../../gitea-integration/controllers/verify-gitea-access";
import { GiteaIntegrationOperationError } from "../../gitea-integration/errors";
import { createGithubIntegrationEffect } from "../../github-integration/controllers/create-github-integration";
import { deleteGithubIntegrationEffect } from "../../github-integration/controllers/delete-github-integration";
import { getGithubIntegrationEffect } from "../../github-integration/controllers/get-github-integration";
import { importIssuesEffect } from "../../github-integration/controllers/import-issues";
import { listUserRepositoriesEffect } from "../../github-integration/controllers/list-user-repositories";
import { updateGithubIntegrationEffect } from "../../github-integration/controllers/update-github-integration";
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
import {
  hasOrganizationPermission,
  requireOrganizationPermission,
} from "../../utils/require-organization-permission";
import { validateOrganizationAccess } from "../../utils/validate-organization-access";
import { checked } from "./contract-guard";
import type { EndpointSpec, GroupSpec } from "./group-factory";
import { wireJson } from "./wire";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave B1 specs (KFL-438): the six integration contract groups.
 * Endpoint arrays keep the hono faces' registration order. Board lookup
 * source arrays are copied verbatim from organizationAccess.fromBoard.
 *
 * Executor-coverage boundaries (scoped OUT, reported as executor gaps):
 * - the webhook-ingest routes mounted before authentication stay on their
 *   public hono mounts by design.
 */

type Sources = WireEndpointConfig["orgSources"];

const noOrg: Sources = [];
const fromBoard = (idKey = "boardId"): Sources => [
  { type: "lookup", resource: "board", idKey },
];

const manageSettings = { organization: ["manage_settings"] };

/**
 * The bespoke inline access middleware both import-issues routes mount
 * between validation and the core, replayed at the probe position: 401
 * without a user, the board from the BODY only (404 "Board not found"),
 * organization access with the API key id, then task:create. The probe runs
 * at exactly the position the inline middleware occupies on the hono chain.
 */
const importIssuesProbe: NonNullable<EndpointSpec["probe"]> = async ({
  context,
  userId,
}) => {
  if (!userId) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  const { boardId } = (await context.req.json()) as { boardId: string };
  const [board] = await db
    .select({ organizationId: boardTable.organizationId })
    .from(boardTable)
    .where(eq(boardTable.id, boardId))
    .limit(1);
  if (!board) {
    throw new HTTPException(404, { message: "Board not found" });
  }
  const apiKey = context.get("apiKey") as { id?: string } | undefined;
  await validateOrganizationAccess(userId, board.organizationId, apiKey?.id);
  context.set("organizationId", board.organizationId);
  await requireOrganizationPermission({ task: ["create"] })(
    context,
    async () => {},
  );
  return boardId;
};

const importIssuesBodySchema = v.object({ boardId: v.string() });

export const githubIntegrationSpec: GroupSpec = {
  id: "github-integration",
  prefix: "/api/github-integration",
  endpoints: [
    checked<"GET", "/github-integration/app-info">()({
      id: "getAppInfo",
      method: "GET",
      path: "/app-info",
      orgAccess: false,
      orgSources: noOrg,
      core: () =>
        Effect.sync(() => ({
          appName: process.env.GITHUB_APP_NAME || null,
        })),
    }),
    checked<"GET", "/github-integration/repositories">()({
      id: "listRepositories",
      method: "GET",
      path: "/repositories",
      orgAccess: false,
      orgSources: noOrg,
      core: ({ userId }) => listUserRepositoriesEffect(userId),
    }),
    checked<"POST", "/github-integration/verify">()({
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
    }),
    checked<"GET", "/github-integration/board/:boardId">()({
      id: "getIntegration",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      core: ({ params }) => getGithubIntegrationEffect(params.boardId ?? ""),
    }),
    checked<"POST", "/github-integration/board/:boardId">()({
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
    }),
    {
      id: "updateIntegration",
      method: "PATCH",
      path: "/board/:boardId",
      bodySchema: v.object({
        isActive: v.optional(v.boolean()),
        commentTaskLinkOnGitHubIssue: v.optional(v.boolean()),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      // failure-as-data: the core reports a missing row as { ok: false } and
      // the route maps it to the 404 JSON response.
      core: ({ params, body }) => {
        const fields = body as {
          isActive?: boolean;
          commentTaskLinkOnGitHubIssue?: boolean;
        };
        return Effect.map(
          updateGithubIntegrationEffect({
            boardId: params.boardId ?? "",
            isActive: fields.isActive,
            commentTaskLinkOnGitHubIssue: fields.commentTaskLinkOnGitHubIssue,
          }),
          (result) =>
            result.ok
              ? wireJson(result.updated, 200)
              : wireJson({ error: "Integration not found" }, 404),
        );
      },
    },
    checked<"DELETE", "/github-integration/board/:boardId">()({
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) => deleteGithubIntegrationEffect(params.boardId ?? ""),
    }),
    checked<"POST", "/github-integration/import-issues">()({
      id: "importIssues",
      method: "POST",
      path: "/import-issues",
      bodySchema: importIssuesBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: importIssuesProbe,
      core: ({ probeResult }) => importIssuesEffect(probeResult as string),
    }),
  ],
};

export const giteaIntegrationSpec: GroupSpec = {
  id: "gitea-integration",
  prefix: "/api/gitea-integration",
  endpoints: [
    checked<"POST", "/gitea-integration/repositories">()({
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
    }),
    checked<"POST", "/gitea-integration/verify">()({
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
    }),
    checked<"GET", "/gitea-integration/board/:boardId">()({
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
    }),
    checked<"POST", "/gitea-integration/board/:boardId">()({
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
    }),
    {
      id: "updateIntegration",
      method: "PATCH",
      path: "/board/:boardId",
      bodySchema: v.object({
        isActive: v.optional(v.boolean()),
        commentTaskLinkOnGiteaIssue: v.optional(v.boolean()),
      }),
      orgSources: fromBoard(),
      permission: manageSettings,
      // failure-as-data: the core reports a missing row as { ok: false } and
      // the route maps it to the 404 JSON response.
      core: ({ params, body }) => {
        const fields = body as {
          isActive?: boolean;
          commentTaskLinkOnGiteaIssue?: boolean;
        };
        return Effect.map(
          updateGiteaIntegrationEffect({
            boardId: params.boardId ?? "",
            isActive: fields.isActive,
            commentTaskLinkOnGiteaIssue: fields.commentTaskLinkOnGiteaIssue,
          }),
          (result) =>
            result.ok
              ? wireJson(result.updated, 200)
              : wireJson({ error: "Integration not found" }, 404),
        );
      },
    },
    checked<"DELETE", "/gitea-integration/board/:boardId">()({
      id: "deleteIntegration",
      method: "DELETE",
      path: "/board/:boardId",
      orgSources: fromBoard(),
      permission: manageSettings,
      core: ({ params }) => deleteGiteaIntegrationEffect(params.boardId ?? ""),
    }),
    checked<"POST", "/gitea-integration/import-issues">()({
      id: "importIssues",
      method: "POST",
      path: "/import-issues",
      bodySchema: importIssuesBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: importIssuesProbe,
      core: ({ probeResult }) => importGiteaIssuesEffect(probeResult as string),
    }),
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
