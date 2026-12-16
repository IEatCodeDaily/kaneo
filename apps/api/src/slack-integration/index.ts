import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { normalizeSlackConfig } from "../plugins/slack/config";
import { slackIntegrationSchema } from "../schemas";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import {
  deleteSlackIntegrationEffect,
  getSlackIntegrationEffect,
  saveSlackIntegrationEffect,
  updateSlackIntegrationEffect,
} from "./controllers/slack-controller";

const slackIntegration = new Hono<{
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

const nullableSlackIntegrationSchema = v.nullable(slackIntegrationSchema);

slackIntegration
  .get(
    "/board/:boardId",
    describeRoute({
      operationId: "getSlackIntegration",
      tags: ["Slack"],
      description: "Get Slack integration for a board",
      responses: {
        200: {
          description: "Slack integration details",
          content: {
            "application/json": {
              schema: resolver(nullableSlackIntegrationSchema),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    organizationAccess.fromBoard("boardId"),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const integration = await runRoute(getSlackIntegrationEffect(boardId));
      return c.json(integration);
    },
  )
  .post(
    "/board/:boardId",
    describeRoute({
      operationId: "createSlackIntegration",
      tags: ["Slack"],
      description: "Create or replace a Slack integration for a board",
      responses: {
        200: {
          description: "Slack integration created successfully",
          content: {
            "application/json": { schema: resolver(slackIntegrationSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    validator(
      "json",
      v.object({
        webhookUrl: v.pipe(v.string(), v.minLength(1)),
        channelName: v.optional(v.string()),
        events: v.optional(
          v.object({
            taskCreated: v.optional(v.boolean()),
            taskStatusChanged: v.optional(v.boolean()),
            taskPriorityChanged: v.optional(v.boolean()),
            taskTitleChanged: v.optional(v.boolean()),
            taskDescriptionChanged: v.optional(v.boolean()),
            taskCommentCreated: v.optional(v.boolean()),
          }),
        ),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const config = normalizeSlackConfig({
        webhookUrl: body.webhookUrl,
        channelName: body.channelName,
        events: body.events,
      });

      const integration = await runRoute(
        saveSlackIntegrationEffect({ boardId, config }),
      );
      return c.json(integration);
    },
  )
  .patch(
    "/board/:boardId",
    describeRoute({
      operationId: "updateSlackIntegration",
      tags: ["Slack"],
      description: "Update Slack integration settings",
      responses: {
        200: {
          description: "Slack integration updated successfully",
          content: {
            "application/json": { schema: resolver(slackIntegrationSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    validator(
      "json",
      v.object({
        webhookUrl: v.optional(v.string()),
        channelName: v.optional(v.nullable(v.string())),
        isActive: v.optional(v.boolean()),
        events: v.optional(
          v.object({
            taskCreated: v.optional(v.boolean()),
            taskStatusChanged: v.optional(v.boolean()),
            taskPriorityChanged: v.optional(v.boolean()),
            taskTitleChanged: v.optional(v.boolean()),
            taskDescriptionChanged: v.optional(v.boolean()),
            taskCommentCreated: v.optional(v.boolean()),
          }),
        ),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const integration = await runRoute(
        updateSlackIntegrationEffect({ boardId, body }),
      );
      return c.json(integration);
    },
  )
  .delete(
    "/board/:boardId",
    describeRoute({
      operationId: "deleteSlackIntegration",
      tags: ["Slack"],
      description: "Delete Slack integration for a board",
      responses: {
        200: {
          description: "Slack integration deleted successfully",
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
      return c.json(await runRoute(deleteSlackIntegrationEffect(boardId)));
    },
  );

export default slackIntegration;
