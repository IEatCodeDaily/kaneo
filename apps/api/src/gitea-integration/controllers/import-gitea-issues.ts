import { and, eq, inArray, max, notInArray } from "drizzle-orm";
import { Effect, Result } from "effect";
import { getBoardAssignee } from "../../board/assignee";
import db from "../../database";
import {
  activityTable,
  boardTable,
  integrationTable,
  labelTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import type { GiteaConfig } from "../../plugins/gitea/config";
import { extractTaskNumberGitea } from "../../plugins/gitea/utils/branch-matcher";
import {
  createGiteaClient,
  type GiteaIssue,
  type GiteaLabel,
  type GiteaPullRequest,
} from "../../plugins/gitea/utils/gitea-api";
import {
  createExternalLink,
  findExternalLink,
} from "../../plugins/github/services/link-manager";
import { findTaskByNumber } from "../../plugins/github/services/task-service";
import {
  extractIssuePriority,
  extractIssueStatus,
} from "../../plugins/github/utils/extract-priority";
import { formatTaskDescriptionFromIssue } from "../../plugins/github/utils/format";
import {
  BoardNotFoundError,
  GiteaIntegrationNotFoundError,
  GiteaIntegrationOperationError,
  GiteaIntegrationValidationError,
} from "../errors";

type ImportResult = {
  imported: number;
  updated: number;
  skipped: number;
  errors?: string[];
};

type LabelLike = { name?: string };

function toPriorityLabels(labels: GiteaLabel[]): LabelLike[] {
  return labels.map((label) => ({ name: label.name }));
}

export const importGiteaIssuesEffect = Effect.fn("giteaIntegration.import")(
  function* (boardId: string) {
    const database = yield* Database;
    const board = yield* database.query((db) =>
      db.query.boardTable.findFirst({
        where: eq(boardTable.id, boardId),
      }),
    );

    if (!board) {
      return yield* new BoardNotFoundError({ message: "Board not found" });
    }

    const integration = yield* database.query((db) =>
      db.query.integrationTable.findFirst({
        where: and(
          eq(integrationTable.boardId, boardId),
          eq(integrationTable.type, "gitea"),
        ),
      }),
    );

    if (!integration) {
      return yield* new GiteaIntegrationNotFoundError({
        message: "Gitea integration not found",
      });
    }

    if (!integration.isActive) {
      return yield* new GiteaIntegrationValidationError({
        message: "Gitea integration is not active",
      });
    }

    const configResult = yield* Effect.result(
      Effect.try({
        try: () => JSON.parse(integration.config) as GiteaConfig,
        catch: (cause) =>
          new GiteaIntegrationValidationError({
            message: `Invalid Gitea integration config: ${
              cause instanceof Error ? cause.message : String(cause)
            }`,
            cause,
          }),
      }),
    );
    if (Result.isFailure(configResult)) {
      console.warn("Invalid Gitea integration config JSON", {
        integrationId: integration.id,
        error: configResult.failure.cause,
      });
      return yield* configResult.failure;
    }
    const config = configResult.success;

    if (!config.accessToken || !config.baseUrl) {
      return yield* new GiteaIntegrationValidationError({
        message: "Gitea access token or base URL not configured",
      });
    }

    const client = createGiteaClient(config);

    // One import pass: guards are typed above; the loop bodies stay verbatim
    // plain-async (per-row failures are collected, not raised) inside a
    // single typed window — repo-sync-flight shape.
    return yield* Effect.tryPromise({
      try: () =>
        runImport({
          config,
          client,
          integrationId: integration.id,
          boardId,
          organizationId: board.organizationId,
          boardSlug: board.slug,
        }),
      catch: (cause) => new GiteaIntegrationOperationError({ cause }),
    });
  },
);

/** Promise boundary (same signature as before the migration). */
export const importGiteaIssues = (boardId: string): Promise<ImportResult> =>
  Effect.runPromise(importGiteaIssuesEffect(boardId));

async function runImport({
  config,
  client,
  integrationId,
  boardId,
  organizationId,
  boardSlug,
}: {
  config: GiteaConfig;
  client: ReturnType<typeof createGiteaClient>;
  integrationId: string;
  boardId: string;
  organizationId: string;
  boardSlug: string;
}): Promise<ImportResult> {
  const errors: string[] = [];
  let imported = 0;
  let updated = 0;
  let skipped = 0;

  const allIssues: GiteaIssue[] = [];
  let page = 1;

  while (true) {
    const issues = await client.listIssues(
      config.repositoryOwner,
      config.repositoryName,
      page,
      "open",
    );

    if (issues.length === 0) break;

    const issuesOnly = issues.filter((issue) => !issue.pull_request);
    allIssues.push(...issuesOnly);

    if (issues.length < 100) break;
    page++;
  }

  for (const issue of allIssues) {
    try {
      const result = await importSingleIssue(
        issue,
        integrationId,
        boardId,
        organizationId,
        config,
        client,
      );

      if (result === "imported") {
        imported++;
      } else if (result === "updated") {
        updated++;
      } else {
        skipped++;
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      errors.push(`Issue #${issue.number}: ${errorMessage}`);
    }
  }

  const allPRs: GiteaPullRequest[] = [];
  page = 1;

  while (true) {
    const pulls = await client.listPulls(
      config.repositoryOwner,
      config.repositoryName,
      page,
    );

    if (pulls.length === 0) break;

    allPRs.push(...pulls);

    if (pulls.length < 100) break;
    page++;
  }

  for (const pr of allPRs) {
    try {
      if (!pr.head?.ref) {
        continue;
      }
      await linkPullRequestToTask(
        {
          ...pr,
          head: { ref: pr.head.ref },
        },
        integrationId,
        boardId,
        boardSlug,
        config,
      );
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      errors.push(`PR #${pr.number}: ${errorMessage}`);
    }
  }

  return {
    imported,
    updated,
    skipped,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

async function importSingleIssue(
  issue: GiteaIssue,
  integrationId: string,
  boardId: string,
  organizationId: string,
  config: GiteaConfig,
  client: ReturnType<typeof createGiteaClient>,
): Promise<"imported" | "updated" | "skipped"> {
  const existingLink = await findExternalLink(
    integrationId,
    "issue",
    issue.number.toString(),
  );

  const labels = issue.labels ?? [];
  const adaptedLabels = toPriorityLabels(labels);
  const priority = extractIssuePriority(adaptedLabels);
  const status = extractIssueStatus(adaptedLabels);

  if (existingLink) {
    const updateData: Record<string, unknown> = {
      title: issue.title,
      description: formatTaskDescriptionFromIssue(issue.body),
    };

    if (priority) updateData.priority = priority;
    if (status) updateData.status = status;

    await db
      .update(taskTable)
      .set(updateData)
      .where(eq(taskTable.id, existingLink.taskId));

    await importLabelsForTask(labels, existingLink.taskId, organizationId);

    await importCommentsForTask(
      issue.number,
      existingLink.taskId,
      config,
      client,
    );

    return "updated";
  }

  const assignee = await getBoardAssignee(boardId);
  const createdTask = await db.transaction(async (tx) => {
    const [lockedBoard] = await tx
      .select()
      .from(boardTable)
      .where(eq(boardTable.id, boardId))
      .for("update");

    if (!lockedBoard) {
      throw new Error("Board not found");
    }

    const [result] = await tx
      .select({ maxNumber: max(taskTable.number) })
      .from(taskTable)
      .where(eq(taskTable.boardId, boardId));

    const nextNumber = (result?.maxNumber ?? 0) + 1;

    const taskValues: typeof taskTable.$inferInsert = {
      boardId,
      ...assignee,
      title: issue.title,
      description: formatTaskDescriptionFromIssue(issue.body),
      status: status || "to-do",
      priority: priority || null,
      number: nextNumber,
    };

    const [created] = await tx.insert(taskTable).values(taskValues).returning();

    if (!created) {
      throw new Error("Failed to create task");
    }

    return created;
  });

  await createExternalLink({
    taskId: createdTask.id,
    integrationId,
    resourceType: "issue",
    externalId: issue.number.toString(),
    url: issue.html_url,
    title: issue.title,
    metadata: {
      state: issue.state,
      createdFrom: "gitea-import",
      author: issue.user?.login ?? issue.user?.username,
    },
  });

  await importLabelsForTask(labels, createdTask.id, organizationId);

  await importCommentsForTask(issue.number, createdTask.id, config, client);

  await publishEvent("task.created", {
    ...createdTask,
    taskId: createdTask.id,
    userId: createdTask.userId ?? "",
    type: "task",
    content: null,
    source: "gitea-import",
    importedToDefault: true,
    integrationId,
    externalId: issue.number.toString(),
  });

  return "imported";
}

async function importLabelsForTask(
  issueLabels: GiteaIssue["labels"],
  taskId: string,
  organizationId: string,
): Promise<void> {
  const nonSystemLabels = (issueLabels ?? [])
    .map((label) => {
      if (typeof label === "string") {
        return { name: label, color: "#6B7280" };
      }
      return {
        name: label.name,
        color: label.color
          ? `#${String(label.color).replace(/^#/, "")}`
          : "#6B7280",
      };
    })
    .filter(
      (label) =>
        label.name &&
        !label.name.startsWith("priority:") &&
        !label.name.startsWith("status:"),
    ) as Array<{ name: string; color: string }>;

  const expectedNames = nonSystemLabels.map((label) => label.name);

  if (expectedNames.length > 0) {
    await db
      .delete(labelTable)
      .where(
        and(
          eq(labelTable.taskId, taskId),
          notInArray(labelTable.name, expectedNames),
        ),
      );
  } else {
    await db.delete(labelTable).where(eq(labelTable.taskId, taskId));
  }

  const existingLabelsOnTask = await db.query.labelTable.findMany({
    where:
      expectedNames.length > 0
        ? and(
            eq(labelTable.taskId, taskId),
            inArray(labelTable.name, expectedNames),
          )
        : eq(labelTable.taskId, taskId),
  });

  for (const labelData of nonSystemLabels) {
    const existingLabelOnTask = existingLabelsOnTask.find(
      (label) => label.name === labelData.name,
    );

    if (existingLabelOnTask) {
      continue;
    }

    const existingOrganizationLabel = await db.query.labelTable.findFirst({
      where: and(
        eq(labelTable.organizationId, organizationId),
        eq(labelTable.name, labelData.name),
      ),
    });

    const colorToUse = existingOrganizationLabel?.color || labelData.color;

    await db
      .insert(labelTable)
      .values({
        name: labelData.name,
        color: colorToUse,
        taskId,
        organizationId,
      })
      .onConflictDoNothing({
        target: [labelTable.taskId, labelTable.name],
      });
  }
}

async function importCommentsForTask(
  issueNumber: number,
  taskId: string,
  config: GiteaConfig,
  client: ReturnType<typeof createGiteaClient>,
): Promise<void> {
  const allComments: Array<{
    id: number;
    body: string;
    html_url: string;
    user?: { login?: string; username?: string; avatar_url?: string } | null;
  }> = [];
  let page = 1;

  while (true) {
    const comments = await client.listIssueComments(
      config.repositoryOwner,
      config.repositoryName,
      issueNumber,
      page,
      100,
    );

    if (comments.length === 0) break;

    allComments.push(...comments);

    if (comments.length < 100) break;
    page++;
  }

  for (const comment of allComments) {
    const username = comment.user?.login ?? comment.user?.username ?? "";
    if (username.endsWith("[bot]")) {
      continue;
    }

    await db
      .insert(activityTable)
      .values({
        taskId,
        type: "comment",
        content: comment.body,
        externalUserName: username || "Unknown",
        externalUserAvatar: comment.user?.avatar_url ?? null,
        externalSource: "gitea",
        externalUrl: comment.html_url,
        eventData: {
          externalCommentId: comment.id,
        },
      })
      .onConflictDoNothing({
        target: [
          activityTable.taskId,
          activityTable.externalSource,
          activityTable.externalUrl,
        ],
      });
  }
}

async function linkPullRequestToTask(
  pr: {
    number: number;
    title: string;
    body: string | null;
    html_url: string;
    state: string;
    head: { ref: string };
    user?: { login?: string; username?: string; avatar_url?: string } | null;
  },
  integrationId: string,
  boardId: string,
  boardSlug: string,
  config: GiteaConfig,
): Promise<void> {
  const taskNumber = extractTaskNumberGitea(
    pr.head.ref,
    pr.title,
    pr.body ?? undefined,
    config,
    boardSlug,
  );

  if (!taskNumber) {
    return;
  }

  const task = await findTaskByNumber(boardId, taskNumber);

  if (!task) {
    return;
  }

  const existingLink = await findExternalLink(
    integrationId,
    "pull_request",
    pr.number.toString(),
  );

  if (existingLink) {
    return;
  }

  await createExternalLink({
    taskId: task.id,
    integrationId,
    resourceType: "pull_request",
    externalId: pr.number.toString(),
    url: pr.html_url,
    title: pr.title,
    metadata: {
      state: pr.state,
      branch: pr.head.ref,
      author: pr.user?.login ?? pr.user?.username,
    },
  });
}
