import { Effect } from "effect";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import { clearNotificationsEffect } from "../../notification/controllers/clear-notifications";
import { createNotificationEffect } from "../../notification/controllers/create-notification";
import { getNotificationsEffect } from "../../notification/controllers/get-notifications";
import { getUnreadNotificationCountEffect } from "../../notification/controllers/get-unread-notification-count";
import { markAllNotificationsAsReadEffect } from "../../notification/controllers/mark-all-notifications-as-read";
import { markNotificationAsReadEffect } from "../../notification/controllers/mark-notification-as-read";
import {
  deleteNotificationEffect,
  notificationShapeWire,
} from "../../notification/controllers/wire-faces";
import {
  deleteOrganizationRuleEffect,
  getNotificationPreferencesEffect,
  updateNotificationPreferencesEffect,
  upsertOrganizationRuleEffect,
} from "../../notification-preferences/service";
import { listInstallationRepositoriesEffect } from "../../organization-github";
import {
  listAdministeredInstallationsEffect,
  toInstallationResponse,
} from "../../organization-github/controllers/list-administered-installations";
import {
  deleteOrganizationInstallationEffect,
  listOrganizationInstallationsEffect,
} from "../../organization-github/controllers/wire-faces";
import {
  buildOrganizationGithubInstallUrl,
  saveOrganizationInstallationEffect,
} from "../../organization-github/install-callback";
import { getGithubApp } from "../../plugins/github/utils/github-app";
import { runRoute } from "../route";
import { checked } from "./contract-guard";
import type { EndpointSpec, GroupSpec } from "./group-factory";
import { wireValidationFailure } from "./wire";

// C4 (KFL-438). Both inbox groups are user-scoped. Organization rules
// check membership inside the service, after JSON validation.
const personal = { orgAccess: false, orgSources: [] };

// Like C2, validate params before query/body. The installation id is
// transformed with Number, not checked for integer syntax on the Hono face.
const paramsGuard = (schema: v.GenericSchema) =>
  async function validateParams(params: Record<string, string>) {
    const result = await schema["~standard"].validate(params);
    if (result.issues) {
      throw new HTTPException(400, {
        res: wireValidationFailure(params, [...result.issues]),
      });
    }
  };

const notificationId = paramsGuard(v.object({ id: v.string() }));
const ruleOrganization = paramsGuard(v.object({ organizationId: v.string() }));
const installationId = paramsGuard(
  v.object({ installationId: v.pipe(v.string(), v.transform(Number)) }),
);

const createSchema = v.object({
  title: v.optional(v.nullable(v.string())),
  message: v.optional(v.nullable(v.string())),
  type: v.string(),
  eventData: v.optional(v.nullable(v.record(v.string(), v.unknown()))),
  relatedEntityId: v.optional(v.string()),
  relatedEntityType: v.optional(v.string()),
});

export const notificationSpec: GroupSpec = {
  id: "notification",
  prefix: "/api/notification",
  endpoints: [
    checked<"GET", "/notification">()({
      id: "listNotifications",
      method: "GET",
      path: "/",
      ...personal,
      core: ({ userId }) => getNotificationsEffect(userId),
    }),
    checked<"GET", "/notification/unread-count">()({
      id: "getUnreadNotificationCount",
      method: "GET",
      path: "/unread-count",
      ...personal,
      core: ({ userId }) =>
        Effect.map(getUnreadNotificationCountEffect(userId), (count) => ({
          count,
        })),
    }),
    {
      id: "streamNotificationShape",
      method: "GET",
      path: "/shape",
      ...personal,
      probe: ({ context, userId }) => notificationShapeWire(context, userId),
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "createNotification",
      method: "POST",
      path: "/",
      ...personal,
      bodySchema: createSchema,
      core: ({ userId, body }) => {
        const {
          title,
          message,
          type,
          eventData,
          relatedEntityId,
          relatedEntityType,
        } = body as v.InferOutput<typeof createSchema>;
        return createNotificationEffect({
          userId,
          title,
          content: message,
          type,
          eventData,
          resourceId: relatedEntityId,
          resourceType: relatedEntityType,
        });
      },
    },
    checked<"PATCH", "/notification/:id/read">()({
      id: "markNotificationAsRead",
      method: "PATCH",
      path: "/:id/read",
      ...personal,
      preGuards: [notificationId],
      core: ({ params, userId }) =>
        markNotificationAsReadEffect(params.id ?? "", userId),
    }),
    checked<"PATCH", "/notification/:id/unread">()({
      id: "markNotificationAsUnread",
      method: "PATCH",
      path: "/:id/unread",
      ...personal,
      preGuards: [notificationId],
      core: ({ params, userId }) =>
        markNotificationAsReadEffect(params.id ?? "", userId, false),
    }),
    checked<"PATCH", "/notification/read-all">()({
      id: "markAllNotificationsAsRead",
      method: "PATCH",
      path: "/read-all",
      ...personal,
      core: ({ userId }) => markAllNotificationsAsReadEffect(userId),
    }),
    checked<"DELETE", "/notification/clear-all">()({
      id: "clearAllNotifications",
      method: "DELETE",
      path: "/clear-all",
      ...personal,
      core: ({ userId }) => clearNotificationsEffect(userId),
    }),
    {
      id: "deleteNotification",
      method: "DELETE",
      path: "/:id",
      ...personal,
      preGuards: [notificationId],
      core: ({ params, userId }) =>
        deleteNotificationEffect(params.id ?? "", userId),
    },
  ],
};

const preferencesSchema = v.object({
  emailEnabled: v.optional(v.boolean()),
  ntfyEnabled: v.optional(v.boolean()),
  ntfyServerUrl: v.optional(v.nullable(v.string())),
  ntfyTopic: v.optional(v.nullable(v.string())),
  ntfyToken: v.optional(v.nullable(v.string())),
  gotifyEnabled: v.optional(v.boolean()),
  gotifyServerUrl: v.optional(v.nullable(v.string())),
  gotifyToken: v.optional(v.nullable(v.string())),
  webhookEnabled: v.optional(v.boolean()),
  webhookUrl: v.optional(v.nullable(v.string())),
  webhookSecret: v.optional(v.nullable(v.string())),
  taskAssignmentEnabled: v.optional(v.boolean()),
  taskCommentEnabled: v.optional(v.boolean()),
  taskStatusChangeEnabled: v.optional(v.boolean()),
  dueDateReminderEnabled: v.optional(v.boolean()),
  dueDateReminderLeadTimeMinutes: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(43_200)),
  ),
});
const organizationRuleSchema = v.object({
  isActive: v.boolean(),
  emailEnabled: v.boolean(),
  ntfyEnabled: v.boolean(),
  gotifyEnabled: v.boolean(),
  webhookEnabled: v.boolean(),
  boardMode: v.picklist(["all", "selected"] as const),
  selectedBoardIds: v.optional(v.array(v.string())),
});

export const notificationPreferencesSpec: GroupSpec = {
  id: "notification-preferences",
  prefix: "/api/notification-preferences",
  endpoints: [
    {
      id: "getNotificationPreferences",
      method: "GET",
      path: "/",
      ...personal,
      core: ({ userId, context }) =>
        getNotificationPreferencesEffect(
          userId,
          context.get("userEmail") || null,
        ),
    },
    {
      id: "updateNotificationPreferences",
      method: "PUT",
      path: "/",
      ...personal,
      bodySchema: preferencesSchema,
      core: ({ userId, context, body }) =>
        updateNotificationPreferencesEffect(
          userId,
          context.get("userEmail") || null,
          body as v.InferOutput<typeof preferencesSchema>,
        ),
    },
    {
      id: "upsertNotificationPreferenceOrganizationRule",
      method: "PUT",
      path: "/organizations/:organizationId",
      ...personal,
      preGuards: [ruleOrganization],
      bodySchema: organizationRuleSchema,
      core: ({ userId, params, context, body }) =>
        upsertOrganizationRuleEffect(
          userId,
          params.organizationId ?? "",
          context.get("userEmail") || null,
          body as v.InferOutput<typeof organizationRuleSchema>,
        ),
    },
    {
      id: "deleteNotificationPreferenceOrganizationRule",
      method: "DELETE",
      path: "/organizations/:organizationId",
      ...personal,
      preGuards: [ruleOrganization],
      core: ({ userId, params, context }) =>
        deleteOrganizationRuleEffect(
          userId,
          params.organizationId ?? "",
          context.get("userEmail") || null,
        ),
    },
  ],
};

const fromQuery: EndpointSpec["orgSources"] = [
  { type: "query", key: "organizationId" },
];
const organizationQuery = v.object({ organizationId: v.string() });
const manageConnections = { organization: ["manage_connections"] };

// /install-callback is mounted separately before authentication in index.ts.
export const organizationGithubSpec: GroupSpec = {
  id: "organization-github",
  prefix: "/api/organization-github",
  endpoints: [
    {
      id: "getOrganizationGithubInstallUrl",
      method: "GET",
      path: "/install-url",
      querySchema: organizationQuery,
      orgSources: fromQuery,
      permission: manageConnections,
      core: ({ organizationId, userId }) =>
        Effect.succeed({
          url: buildOrganizationGithubInstallUrl(organizationId, userId),
        }),
    },
    {
      id: "listOrganizationInstallations",
      method: "GET",
      path: "/",
      querySchema: organizationQuery,
      orgSources: fromQuery,
      core: ({ organizationId }) =>
        listOrganizationInstallationsEffect(organizationId),
    },
    {
      id: "listAdministeredInstallations",
      method: "GET",
      path: "/available",
      querySchema: organizationQuery,
      orgSources: fromQuery,
      permission: manageConnections,
      // Hono maps the provider result outside runRoute. A projection error
      // must reach app.onError, not become a plain-text runRoute failure.
      probe: async ({ organizationId, userId }) => {
        const installations = await runRoute(
          listAdministeredInstallationsEffect({ organizationId, userId }),
        );
        return installations.map(toInstallationResponse);
      },
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "connectOrganizationInstallation",
      method: "POST",
      path: "/",
      bodySchema: v.object({
        organizationId: v.string(),
        installationId: v.number(),
      }),
      orgSources: [{ type: "body", key: "organizationId" }],
      permission: manageConnections,
      probe: async () => {
        if (!getGithubApp())
          throw new HTTPException(503, {
            message: "GitHub App is not configured",
          });
      },
      core: ({ body, userId }) =>
        saveOrganizationInstallationEffect(
          body.organizationId as string,
          body.installationId as number,
          userId,
        ),
    },
    {
      id: "listInstallationRepositories",
      method: "GET",
      path: "/repositories",
      querySchema: organizationQuery,
      orgSources: fromQuery,
      core: ({ organizationId }) =>
        listInstallationRepositoriesEffect(organizationId),
    },
    {
      id: "deleteOrganizationInstallation",
      method: "DELETE",
      path: "/:installationId",
      preGuards: [installationId],
      querySchema: organizationQuery,
      orgSources: fromQuery,
      permission: manageConnections,
      core: ({ organizationId, params }) =>
        deleteOrganizationInstallationEffect(
          organizationId,
          Number(params.installationId),
        ),
    },
  ],
};
