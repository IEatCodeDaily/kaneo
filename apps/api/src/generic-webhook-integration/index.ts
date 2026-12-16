import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import {
  type GenericWebhookConfig,
  normalizeGenericWebhookConfig,
} from "../plugins/generic-webhook/config";
import { genericWebhookIntegrationSchema } from "../schemas";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import {
  deleteGenericWebhookIntegrationEffect,
  getGenericWebhookIntegrationEffect,
  saveGenericWebhookIntegrationEffect,
  updateGenericWebhookIntegrationEffect,
} from "./controllers/generic-webhook-controller";

const genericWebhookIntegration = new Hono<{
  Variables: {
    userId: string;
    organizationId: string;
    apiKey?: {
      id: string;
      userId: string;
      enabled: boolean;
    };
  };
}>();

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

const nullableGenericWebhookIntegrationSchema = v.nullable(
  genericWebhookIntegrationSchema,
);

genericWebhookIntegration
  .get(
    "/board/:boardId",
    describeRoute({
      operationId: "getGenericWebhookIntegration",
      tags: ["Generic Webhook"],
      description: "Get generic outgoing webhook integration for a board",
      responses: {
        200: {
          description: "Generic webhook integration details",
          content: {
            "application/json": {
              schema: resolver(nullableGenericWebhookIntegrationSchema),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    organizationAccess.fromBoard("boardId"),
    async (c) => {
      const { boardId } = c.req.valid("param");
      return c.json(
        await runRoute(getGenericWebhookIntegrationEffect(boardId)),
      );
    },
  )
  .post(
    "/board/:boardId",
    describeRoute({
      operationId: "createGenericWebhookIntegration",
      tags: ["Generic Webhook"],
      description: "Create or replace a generic outgoing webhook integration",
      responses: {
        200: {
          description: "Generic webhook integration created successfully",
          content: {
            "application/json": {
              schema: resolver(genericWebhookIntegrationSchema),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    validator(
      "json",
      v.object({
        webhookUrl: v.pipe(v.string(), v.minLength(1)),
        secret: v.optional(v.string()),
        events: v.optional(genericWebhookEventsSchema),
        dueDateReminderLeadTimeMinutes: v.optional(
          v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(43_200)),
        ),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const config = normalizeGenericWebhookConfig({
        webhookUrl: body.webhookUrl,
        secret: body.secret,
        events: body.events,
        dueDateReminderLeadTimeMinutes: body.dueDateReminderLeadTimeMinutes,
      });

      const integration = await runRoute(
        saveGenericWebhookIntegrationEffect({
          boardId,
          config: config as GenericWebhookConfig,
        }),
      );
      return c.json(integration);
    },
  )
  .patch(
    "/board/:boardId",
    describeRoute({
      operationId: "updateGenericWebhookIntegration",
      tags: ["Generic Webhook"],
      description: "Update generic outgoing webhook settings",
      responses: {
        200: {
          description: "Generic webhook integration updated successfully",
          content: {
            "application/json": {
              schema: resolver(genericWebhookIntegrationSchema),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    validator(
      "json",
      v.object({
        webhookUrl: v.optional(v.string()),
        secret: v.optional(v.nullable(v.string())),
        isActive: v.optional(v.boolean()),
        events: v.optional(genericWebhookEventsSchema),
        dueDateReminderLeadTimeMinutes: v.optional(
          v.pipe(v.number(), v.integer(), v.minValue(5), v.maxValue(43_200)),
        ),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const integration = await runRoute(
        updateGenericWebhookIntegrationEffect({ boardId, body }),
      );
      return c.json(integration);
    },
  )
  .delete(
    "/board/:boardId",
    describeRoute({
      operationId: "deleteGenericWebhookIntegration",
      tags: ["Generic Webhook"],
      description: "Delete generic outgoing webhook integration for a board",
      responses: {
        200: {
          description: "Generic webhook integration deleted successfully",
          content: {
            "application/json": {
              schema: resolver(v.object({ success: v.boolean() })),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      return c.json(
        await runRoute(deleteGenericWebhookIntegrationEffect(boardId)),
      );
    },
  );

export default genericWebhookIntegration;
