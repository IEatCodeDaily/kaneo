import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { organizationAccess } from "../utils/organization-access-middleware";
import {
  MANUAL_RESOURCE_TYPE,
  createManualLinkEffect,
} from "./controllers/create-manual-link";
import { deleteManualLinkEffect } from "./controllers/delete-manual-link";
import { listTaskLinksEffect } from "./controllers/list-task-links";

export { MANUAL_RESOURCE_TYPE };

const externalLinkSchema = v.object({
  id: v.string(),
  taskId: v.string(),
  integrationId: v.nullable(v.string()),
  resourceType: v.string(),
  externalId: v.string(),
  url: v.string(),
  title: v.nullable(v.string()),
  metadata: v.any(),
  createdAt: v.date(),
  updatedAt: v.date(),
});

/**
 * Only http(s) is accepted. A resource is rendered as a user-clickable
 * anchor, so permitting `javascript:` or `data:` would turn the Resources
 * list into a stored-XSS vector.
 */
const httpUrl = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1, "A URL is required"),
  v.maxLength(2048, "URL is too long"),
  v.check((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s) URL"),
);

const externalLink = new Hono<{
  Variables: {
    userId: string;
    organizationId: string;
  };
}>()
  .get(
    "/task/:taskId",
    describeRoute({
      operationId: "getExternalLinksByTask",
      tags: ["External Links"],
      description: "Get all external links for a task",
      responses: {
        200: {
          description: "External links for the task",
          content: {
            "application/json": {
              schema: resolver(v.array(externalLinkSchema)),
            },
          },
        },
      },
    }),
    validator("param", v.object({ taskId: v.string() })),
    organizationAccess.fromTaskId("taskId"),
    async (c) => {
      const { taskId } = c.req.valid("param");
      return c.json(await runRoute(listTaskLinksEffect(taskId)));
    },
  )
  .post(
    "/",
    describeRoute({
      operationId: "createManualResourceLink",
      tags: ["External Links"],
      description: "Attach a plain link to a task as a resource",
      responses: {
        200: {
          description: "The created resource link",
          content: {
            "application/json": {
              schema: resolver(externalLinkSchema),
            },
          },
        },
      },
    }),
    validator(
      "json",
      v.object({
        taskId: v.string(),
        url: httpUrl,
        title: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(512)))),
      }),
    ),
    organizationAccess.fromTaskId("taskId"),
    async (c) => {
      const { taskId, url, title } = c.req.valid("json");
      return c.json(
        await runRoute(createManualLinkEffect({ taskId, url, title })),
      );
    },
  )
  .delete(
    "/:id",
    describeRoute({
      operationId: "deleteManualResourceLink",
      tags: ["External Links"],
      description: "Remove a manually added resource link from a task",
      responses: {
        200: {
          description: "Deletion result",
          content: {
            "application/json": {
              schema: resolver(v.object({ success: v.boolean() })),
            },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    // The gate needs a task id, but only the row knows which task it belongs
    // to, and `organizationAccess` resolves ids from param/query/body only --
    // it cannot see `c.set()` values. So the client passes `taskId` and the
    // SAME middleware as every other task-scoped route runs unchanged; the
    // handler then proves the link really belongs to that task, so a forged
    // `taskId` cannot be used to reach another task's link.
    validator("query", v.object({ taskId: v.string() })),
    organizationAccess.fromTaskId("taskId"),
    async (c) => {
      const { id } = c.req.valid("param");
      const { taskId } = c.req.valid("query");
      return c.json(await runRoute(deleteManualLinkEffect({ id, taskId })));
    },
  );

export default externalLink;
