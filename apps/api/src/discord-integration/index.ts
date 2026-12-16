import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { normalizeDiscordConfig } from "../plugins/discord/config";
import { discordIntegrationSchema } from "../schemas";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import {
  createDiscordIntegrationEffect,
  deleteDiscordIntegrationEffect,
  getDiscordIntegrationEffect,
  updateDiscordIntegrationEffect,
} from "./controllers/discord-controller";

const discordIntegration = new Hono<{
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

const discordEventsSchema = v.object({
  taskCreated: v.optional(v.boolean()),
  taskStatusChanged: v.optional(v.boolean()),
  taskPriorityChanged: v.optional(v.boolean()),
  taskTitleChanged: v.optional(v.boolean()),
  taskDescriptionChanged: v.optional(v.boolean()),
  taskCommentCreated: v.optional(v.boolean()),
});

const nullableDiscordIntegrationSchema = v.nullable(discordIntegrationSchema);

discordIntegration
  .get(
    "/board/:boardId",
    describeRoute({
      operationId: "getDiscordIntegration",
      tags: ["Discord"],
      description: "Get Discord integration for a board",
      responses: {
        200: {
          description: "Discord integration details",
          content: {
            "application/json": {
              schema: resolver(nullableDiscordIntegrationSchema),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    organizationAccess.fromBoard("boardId"),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const integration = await runRoute(getDiscordIntegrationEffect(boardId));
      return c.json(integration);
    },
  )
  .post(
    "/board/:boardId",
    describeRoute({
      operationId: "createDiscordIntegration",
      tags: ["Discord"],
      description: "Create or replace a Discord integration for a board",
      responses: {
        200: {
          description: "Discord integration created successfully",
          content: {
            "application/json": {
              schema: resolver(discordIntegrationSchema),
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
        channelName: v.optional(v.string()),
        events: v.optional(discordEventsSchema),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const config = normalizeDiscordConfig({
        webhookUrl: body.webhookUrl,
        channelName: body.channelName,
        events: body.events,
      });

      const integration = await runRoute(
        createDiscordIntegrationEffect({ boardId, config }),
      );
      return c.json(integration);
    },
  )
  .patch(
    "/board/:boardId",
    describeRoute({
      operationId: "updateDiscordIntegration",
      tags: ["Discord"],
      description: "Update Discord integration settings",
      responses: {
        200: {
          description: "Discord integration updated successfully",
          content: {
            "application/json": { schema: resolver(discordIntegrationSchema) },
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
        events: v.optional(discordEventsSchema),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const integration = await runRoute(
        updateDiscordIntegrationEffect({ boardId, body }),
      );
      return c.json(integration);
    },
  )
  .delete(
    "/board/:boardId",
    describeRoute({
      operationId: "deleteDiscordIntegration",
      tags: ["Discord"],
      description: "Delete Discord integration for a board",
      responses: {
        200: {
          description: "Discord integration deleted successfully",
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
      return c.json(await runRoute(deleteDiscordIntegrationEffect(boardId)));
    },
  );

export default discordIntegration;
