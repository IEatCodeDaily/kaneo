import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import db from "../database";
import { boardTable } from "../database/schema";
import { wireJson } from "../effect/http/wire";
import { runRoute } from "../effect/route";
import { handleGitHubWebhook } from "../plugins/github/webhook-handler";
import { githubIntegrationSchema } from "../schemas";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import { validateOrganizationAccess } from "../utils/validate-organization-access";
import { createGithubIntegrationEffect } from "./controllers/create-github-integration";
import { deleteGithubIntegrationEffect } from "./controllers/delete-github-integration";
import { getGithubIntegrationEffect } from "./controllers/get-github-integration";
import { importIssuesEffect } from "./controllers/import-issues";
import { listUserRepositoriesEffect } from "./controllers/list-user-repositories";
import { updateGithubIntegrationEffect } from "./controllers/update-github-integration";
import { verifyGithubInstallationEffect } from "./controllers/verify-github-installation";
import { GitHubIntegrationOperationError } from "./errors";

const githubAppInfoSchema = v.object({
  appName: v.nullable(v.string()),
});

const githubRepositorySchema = v.object({
  id: v.number(),
  name: v.string(),
  full_name: v.string(),
  owner: v.object({
    login: v.string(),
  }),
  private: v.boolean(),
  html_url: v.string(),
});

const verificationResultSchema = v.object({
  installed: v.boolean(),
  message: v.optional(v.string()),
});

const importResultSchema = v.object({
  imported: v.number(),
  skipped: v.number(),
  errors: v.optional(v.array(v.string())),
});

const githubIntegration = new Hono<{
  Variables: {
    userId: string;
    organizationId: string;
    apiKey?: {
      id: string;
      userId: string;
      enabled: boolean;
    };
  };
}>()
  .get(
    "/app-info",
    describeRoute({
      operationId: "getGitHubAppInfo",
      tags: ["GitHub"],
      description: "Get GitHub app configuration information",
      responses: {
        200: {
          description: "GitHub app information",
          content: {
            "application/json": { schema: resolver(githubAppInfoSchema) },
          },
        },
      },
    }),
    async (c) => {
      return c.json({
        appName: process.env.GITHUB_APP_NAME || null,
      });
    },
  )
  .get(
    "/repositories",
    describeRoute({
      operationId: "listGitHubRepositories",
      tags: ["GitHub"],
      description: "List all accessible GitHub repositories",
      responses: {
        200: {
          description: "List of repositories",
          content: {
            "application/json": {
              schema: resolver(v.array(githubRepositorySchema)),
            },
          },
        },
      },
    }),
    async (c) => {
      const repositories = await runRoute(
        listUserRepositoriesEffect(c.get("userId")),
      );
      return c.json(repositories);
    },
  )
  .post(
    "/verify",
    describeRoute({
      operationId: "verifyGitHubInstallation",
      tags: ["GitHub"],
      description: "Verify GitHub app installation for a repository",
      responses: {
        200: {
          description: "Verification result",
          content: {
            "application/json": { schema: resolver(verificationResultSchema) },
          },
        },
      },
    }),
    validator(
      "json",
      v.object({
        repositoryOwner: v.pipe(v.string(), v.minLength(1)),
        repositoryName: v.pipe(v.string(), v.minLength(1)),
      }),
    ),
    async (c) => {
      const { repositoryOwner, repositoryName } = c.req.valid("json");

      const verification = await runRoute(
        verifyGithubInstallationEffect({
          userId: c.get("userId"),
          repositoryOwner,
          repositoryName,
        }),
      );

      return c.json(verification);
    },
  )
  .get(
    "/board/:boardId",
    describeRoute({
      operationId: "getGitHubIntegration",
      tags: ["GitHub"],
      description: "Get GitHub integration for a board",
      responses: {
        200: {
          description: "GitHub integration details",
          content: {
            "application/json": { schema: resolver(githubIntegrationSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    organizationAccess.fromBoard("boardId"),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const integration = await runRoute(getGithubIntegrationEffect(boardId));
      return c.json(integration);
    },
  )
  .post(
    "/board/:boardId",
    describeRoute({
      operationId: "createGitHubIntegration",
      tags: ["GitHub"],
      description: "Create a new GitHub integration for a board",
      responses: {
        200: {
          description: "Integration created successfully",
          content: {
            "application/json": { schema: resolver(githubIntegrationSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    validator(
      "json",
      v.object({
        repositoryOwner: v.pipe(v.string(), v.minLength(1)),
        repositoryName: v.pipe(v.string(), v.minLength(1)),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const { repositoryOwner, repositoryName } = c.req.valid("json");

      const integration = await runRoute(
        createGithubIntegrationEffect({
          boardId,
          repositoryOwner,
          repositoryName,
        }),
      );

      return c.json(integration);
    },
  )
  .patch(
    "/board/:boardId",
    describeRoute({
      operationId: "updateGitHubIntegration",
      tags: ["GitHub"],
      description: "Update GitHub integration settings",
      responses: {
        200: {
          description: "Integration updated successfully",
          content: {
            "application/json": { schema: resolver(githubIntegrationSchema) },
          },
        },
        404: {
          description: "Integration not found",
          content: {
            "application/json": {
              schema: resolver(v.object({ error: v.string() })),
            },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    validator(
      "json",
      v.object({
        isActive: v.optional(v.boolean()),
        commentTaskLinkOnGitHubIssue: v.optional(v.boolean()),
      }),
    ),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const body = c.req.valid("json");

      const result = await runRoute(
        updateGithubIntegrationEffect({ boardId, ...body }),
      );
      if (!result.ok) {
        return c.json({ error: "Integration not found" }, 404);
      }
      return c.json(result.updated, 200);
    },
  )
  .delete(
    "/board/:boardId",
    describeRoute({
      operationId: "deleteGitHubIntegration",
      tags: ["GitHub"],
      description: "Delete GitHub integration for a board",
      responses: {
        200: {
          description: "Integration deleted successfully",
          content: {
            "application/json": { schema: resolver(githubIntegrationSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ boardId: v.string() })),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const result = await runRoute(deleteGithubIntegrationEffect(boardId));
      return c.json(result);
    },
  )
  .post(
    "/import-issues",
    describeRoute({
      operationId: "importGitHubIssues",
      tags: ["GitHub"],
      description: "Import GitHub issues as tasks",
      responses: {
        200: {
          description: "Issues imported successfully",
          content: {
            "application/json": { schema: resolver(importResultSchema) },
          },
        },
      },
    }),
    validator(
      "json",
      v.object({
        boardId: v.string(),
      }),
    ),
    async (c, next) => {
      const userId = c.get("userId");
      if (!userId) {
        throw new HTTPException(401, { message: "Unauthorized" });
      }

      const { boardId } = c.req.valid("json");

      const [board] = await db
        .select({ organizationId: boardTable.organizationId })
        .from(boardTable)
        .where(eq(boardTable.id, boardId))
        .limit(1);

      if (!board) {
        throw new HTTPException(404, { message: "Board not found" });
      }

      const apiKey = c.get("apiKey");
      const apiKeyId = apiKey?.id;

      await validateOrganizationAccess(userId, board.organizationId, apiKeyId);
      c.set("organizationId", board.organizationId);

      return next();
    },
    requireOrganizationPermission({ task: ["create"] }),
    async (c) => {
      const { boardId } = c.req.valid("json");
      const result = await runRoute(importIssuesEffect(boardId));
      return c.json(result);
    },
  );

const webhookEffect = Effect.fn("githubIntegration.webhook")(function* (
  request: Request,
) {
  const arrayBuffer = yield* Effect.tryPromise({
    try: () => request.arrayBuffer(),
    catch: (cause) => new GitHubIntegrationOperationError({ cause }),
  });
  const body = Buffer.from(arrayBuffer).toString("utf8");

  const signature = request.headers.get("x-hub-signature-256");
  if (!signature) {
    return { status: 400 as const, body: { error: "Missing signature" } };
  }

  const eventName = request.headers.get("x-github-event");
  if (!eventName) {
    return { status: 400 as const, body: { error: "Missing event name" } };
  }

  const deliveryId = request.headers.get("x-github-delivery") || "";

  const result = yield* Effect.tryPromise({
    try: () => handleGitHubWebhook(body, signature, eventName, deliveryId),
    catch: (cause) => new GitHubIntegrationOperationError({ cause }),
  });

  if (!result.success) {
    return { status: 400 as const, body: { error: result.error } };
  }

  return { status: 200 as const, body: { status: "success" } };
});

export async function handleGithubWebhookRoute(request: Request) {
  const result = await runRoute(webhookEffect(request));
  return wireJson(result.body, result.status);
}
export default githubIntegration;
