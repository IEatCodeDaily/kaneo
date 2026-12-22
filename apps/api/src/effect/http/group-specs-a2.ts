import * as v from "valibot";
import { createManualLinkEffect } from "../../external-link/controllers/create-manual-link";
import { deleteManualLinkEffect } from "../../external-link/controllers/delete-manual-link";
import { listTaskLinksEffect } from "../../external-link/controllers/list-task-links";
import { globalSearchEffect } from "../../search/controllers/global-search";
import { createTaskTemplateEffect } from "../../task-template/controllers/create-task-template";
import { deleteTaskTemplateEffect } from "../../task-template/controllers/delete-task-template";
import { listTaskTemplatesEffect } from "../../task-template/controllers/list-task-templates";
import { updateTaskTemplateEffect } from "../../task-template/controllers/update-task-template";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A2 specs (KFL-438): task-template, external-link, search.
 * Same middleware implementations and the same cores as the Hono faces.
 * The search/external-link query validators replay hono's
 * validator("query", ...) through the executor's querySchema (validated
 * after authn, same failure face).
 */

type Sources = WireEndpointConfig["orgSources"];

const fromParamOrg: Sources = [{ type: "param", key: "organizationId" }];
const fromTaskIdWithQuery: Sources = [
  { type: "lookup", resource: "task", idKey: "taskId" },
  { type: "query", key: "organizationId" },
];
const fromQueryOrg: Sources = [{ type: "query", key: "organizationId" }];

const templateName = v.pipe(v.string(), v.trim(), v.minLength(1));
const offsetSchema = v.nullable(
  v.pipe(
    v.string(),
    v.regex(/^([+-])(\d{1,5})([mhdw])$/i),
    v.check((value: string) => {
      const match = /^([+-])(\d+)([mhdw])$/i.exec(value);
      if (!match) return false;
      const units = { m: 1 / 1440, h: 1 / 24, d: 1, w: 7 } as const;
      const unit = match[3]?.toLowerCase() as keyof typeof units | undefined;
      return Boolean(unit && Number(match[2]) * units[unit] <= 3650);
    }),
  ),
);
const templateData = v.object({
  title: v.string(),
  description: v.nullable(v.string()),
  priority: v.nullable(v.string()),
  startDate: v.nullable(v.string()),
  dueDate: v.nullable(v.string()),
  status: v.optional(v.nullable(v.string())),
  labels: v.optional(v.array(v.string())),
  startDateOffset: v.optional(offsetSchema),
  dueDateOffset: v.optional(offsetSchema),
});
const templateBody = v.object({ name: templateName, data: templateData });

export const taskTemplateSpec: GroupSpec = {
  id: "task-template",
  prefix: "/api/task-template",
  endpoints: [
    {
      id: "listTaskTemplates",
      method: "GET",
      path: "/organization/:organizationId",
      orgSources: fromParamOrg,
      core: ({ params }) =>
        listTaskTemplatesEffect(params.organizationId ?? ""),
    },
    {
      id: "createTaskTemplate",
      method: "POST",
      path: "/organization/:organizationId",
      bodySchema: templateBody,
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ params, body }) =>
        createTaskTemplateEffect(
          params.organizationId ?? "",
          body as Parameters<typeof createTaskTemplateEffect>[1],
        ),
    },
    {
      id: "updateTaskTemplate",
      method: "PUT",
      path: "/organization/:organizationId/:id",
      bodySchema: templateBody,
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ params, body }) =>
        updateTaskTemplateEffect(
          params.organizationId ?? "",
          params.id ?? "",
          body as Parameters<typeof updateTaskTemplateEffect>[2],
        ),
    },
    {
      id: "deleteTaskTemplate",
      method: "DELETE",
      path: "/organization/:organizationId/:id",
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ params }) =>
        deleteTaskTemplateEffect(params.organizationId ?? "", params.id ?? ""),
    },
  ],
};

// The hono face's httpUrl (external-link/index.ts): trim, 1..2048, and
// http(s)-only - javascript:/data: URLs would be a stored-XSS vector in
// the Resources list.
const httpUrl = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1, "A URL is required"),
  v.maxLength(2048, "URL is too long"),
  v.check((value: string) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid http(s) URL"),
);

const externalLinkBody = v.object({
  taskId: v.string(),
  url: httpUrl,
  title: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(512)))),
});

export const externalLinkSpec: GroupSpec = {
  id: "external-link",
  prefix: "/api/external-link",
  endpoints: [
    checked<"GET", "/external-link/task/:taskId">()({
      id: "listTaskLinks",
      method: "GET",
      path: "/task/:taskId",
      orgSources: fromTaskIdWithQuery,
      core: ({ params }) => listTaskLinksEffect(params.taskId ?? ""),
    }),
    checked<"POST", "/external-link">()({
      id: "createManualLink",
      method: "POST",
      path: "/",
      bodySchema: externalLinkBody,
      orgSources: fromTaskIdWithQuery,
      core: ({ body }) =>
        createManualLinkEffect({
          taskId: body.taskId as string,
          url: body.url as string,
          title: body.title as string | null | undefined,
        }),
    }),
    checked<"DELETE", "/external-link/:id">()({
      id: "deleteManualLink",
      method: "DELETE",
      path: "/:id",
      // The hono face requires taskId in the query string (its comment
      // documents why: the DELETE handler is fire-and-forget, so the
      // middleware cannot see c.set() values). The validator face replays
      // through querySchema; the core consumes the VALIDATED query value.
      querySchema: v.object({ taskId: v.string() }),
      orgSources: fromTaskIdWithQuery,
      core: ({ params, query }) =>
        deleteManualLinkEffect({
          id: params.id ?? "",
          taskId: (query.taskId as string) ?? "",
        }),
    }),
  ],
};

const searchQuery = v.object({
  q: v.pipe(v.string(), v.minLength(1, "Query must be at least 1 character")),
  type: v.optional(
    v.picklist([
      "all",
      "tasks",
      "boards",
      "organizations",
      "comments",
      "activities",
      "repositories",
      "issues",
      "pullRequests",
    ]),
    "all",
  ),
  organizationId: v.optional(v.string()),
  boardId: v.optional(v.string()),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.transform(Number),
      v.number(),
      v.integer("Limit must be an integer"),
      v.minValue(1, "Limit must be at least 1"),
      v.maxValue(50, "Limit must not exceed 50"),
    ),
    "20",
  ),
  userEmail: v.optional(v.pipe(v.string(), v.email())),
});

export const searchSpec: GroupSpec = {
  id: "search",
  prefix: "/api/search",
  endpoints: [
    checked<"GET", "/search">()({
      id: "globalSearch",
      method: "GET",
      path: "/",
      querySchema: searchQuery,
      orgSources: fromQueryOrg,
      core: ({ query, userId }) =>
        globalSearchEffect({
          query: query.q as string,
          userId,
          userEmail: query.userEmail as string | undefined,
          type: query.type as Parameters<typeof globalSearchEffect>[0]["type"],
          organizationId: query.organizationId as string | undefined,
          boardId: query.boardId as string | undefined,
          // hono's validator default ("20") bypasses the pipe, so an
          // omitted limit arrives as the STRING "20" and the hono face
          // passes it raw (the core coerces internally). Mirror that.
          limit: query.limit as unknown as number | undefined,
        }),
    }),
  ],
};
