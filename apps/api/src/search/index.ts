import { Effect } from "effect";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { organizationAccess } from "../utils/organization-access-middleware";
import { globalSearchEffect } from "./controllers/global-search";

const searchResultSchema = v.object({
  id: v.string(),
  type: v.picklist([
    "task",
    "board",
    "organization",
    "comment",
    "activity",
    "repository",
    "issue",
    "pull_request",
  ]),
  title: v.string(),
  reference: v.optional(v.string()),
  context: v.optional(v.string()),
  description: v.optional(v.string()),
  content: v.optional(v.string()),
  boardId: v.optional(v.string()),
  boardName: v.optional(v.string()),
  organizationId: v.optional(v.string()),
  organizationName: v.optional(v.string()),
  userId: v.optional(v.string()),
  userName: v.optional(v.string()),
  createdAt: v.date(),
  relevanceScore: v.number(),
  taskNumber: v.optional(v.number()),
  boardSlug: v.optional(v.string()),
  priority: v.optional(v.string()),
  status: v.optional(v.string()),
  repoId: v.optional(v.string()),
  repoOwner: v.optional(v.string()),
  repoName: v.optional(v.string()),
  repoSlug: v.optional(v.string()),
  repoProvider: v.optional(v.string()),
  itemNumber: v.optional(v.number()),
  state: v.optional(v.string()),
  url: v.optional(v.string()),
  labels: v.optional(
    v.array(v.object({ name: v.string(), color: v.string() })),
  ),
  assignee: v.optional(
    v.nullable(
      v.object({
        id: v.string(),
        name: v.string(),
        image: v.nullable(v.string()),
      }),
    ),
  ),
});

const searchResponseSchema = v.object({
  results: v.array(searchResultSchema),
  totalCount: v.number(),
  searchQuery: v.string(),
});

const search = new Hono<{
  Variables: {
    userId: string;
  };
}>().get(
  "/",
  describeRoute({
    operationId: "globalSearch",
    tags: ["Search"],
    description:
      "Search across tasks, boards, organizations, comments, activities, repositories, GitHub issues, and pull requests",
    responses: {
      200: {
        description: "Search results",
        content: {
          "application/json": { schema: resolver(searchResponseSchema) },
        },
      },
    },
  }),
  validator(
    "query",
    v.object({
      q: v.pipe(
        v.string(),
        v.minLength(1, "Query must be at least 1 character"),
      ),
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
    }),
  ),
  organizationAccess.fromQuery(),
  async (c) => {
    const { q, type, organizationId, boardId, limit, userEmail } =
      c.req.valid("query");
    const userId = c.get("userId");

    return runRoute(
      Effect.gen(function* () {
        const results = yield* globalSearchEffect({
          query: q,
          userId,
          userEmail,
          type,
          organizationId,
          boardId,
          limit,
        });
        return c.json(results);
      }),
    );
  },
);

export default search;
