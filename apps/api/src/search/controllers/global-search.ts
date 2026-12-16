import { parseSearchQuery, rankSearchItems } from "@kaneo/search";
import { and, desc, eq, ilike, inArray, isNull, ne, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  activityTable,
  boardTable,
  labelTable,
  organizationMemberTable,
  organizationTable,
  repoIssueTable,
  repoPullRequestTable,
  repoTable,
  taskTable,
  userTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { requireResourcePrivilege } from "../../resource-access";
import { rankedSearch, textMatch } from "./search-sql";

type SearchParams = {
  query: string;
  userEmail?: string;
  userId?: string;
  type?:
    | "all"
    | "tasks"
    | "boards"
    | "organizations"
    | "comments"
    | "activities"
    | "repositories"
    | "issues"
    | "pullRequests";
  organizationId?: string;
  boardId?: string;
  limit?: number;
};

type SearchResult = {
  id: string;
  type:
    | "task"
    | "board"
    | "organization"
    | "comment"
    | "activity"
    | "repository"
    | "issue"
    | "pull_request";
  title: string;
  reference?: string;
  context?: string;
  description?: string;
  content?: string;
  boardId?: string;
  boardName?: string;
  organizationId?: string;
  organizationName?: string;
  userId?: string;
  userName?: string;
  createdAt: Date;
  relevanceScore: number;
  taskNumber?: number;
  boardSlug?: string;
  priority?: string;
  status?: string;
  repoId?: string;
  repoOwner?: string;
  repoName?: string;
  repoSlug?: string;
  repoProvider?: string;
  itemNumber?: number;
  state?: string;
  url?: string;
};

function toDisplayCase(value: string) {
  return value
    .replace(/[-_]/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function contextLabel(...parts: Array<string | null | undefined>) {
  const label = parts.filter(Boolean).join(" · ");
  return label || undefined;
}

function ticketReference(
  boardSlug: string | undefined,
  taskNumber: number | undefined,
) {
  return boardSlug && taskNumber
    ? `${boardSlug.toUpperCase()}-${taskNumber}`
    : undefined;
}

function repositoryReference(
  owner: string | undefined,
  name: string | undefined,
) {
  return owner && name ? `${owner}/${name}` : undefined;
}

function resultKeywords(result: SearchResult) {
  return [
    result.boardSlug,
    result.repoSlug,
    result.repoOwner,
    result.repoName,
  ].filter((value): value is string => Boolean(value));
}

function getActivitySearchContent(
  type: string,
  content: string | null,
  eventData: unknown,
) {
  if (content) return content;
  if (!eventData || typeof eventData !== "object" || Array.isArray(eventData)) {
    return undefined;
  }

  const data = eventData as Record<string, unknown>;

  switch (type) {
    case "status_changed":
      return `changed status from ${toDisplayCase(String(data.oldStatus ?? ""))} to ${toDisplayCase(String(data.newStatus ?? ""))}`;
    case "priority_changed":
      return `changed priority from ${toDisplayCase(String(data.oldPriority ?? ""))} to ${toDisplayCase(String(data.newPriority ?? ""))}`;
    case "unassigned":
      return "unassigned the ticket";
    case "assignee_changed":
      return data.isSelfAssigned
        ? "assigned the ticket to themselves"
        : `assigned the ticket to ${String(data.newAssignee ?? "someone")}`;
    case "due_date_changed":
      if (!data.newDueDate) {
        return "cleared the due date";
      }
      if (!data.oldDueDate) {
        return `set due date to ${String(data.newDueDate)}`;
      }
      return `changed due date from ${String(data.oldDueDate)} to ${String(data.newDueDate)}`;
    case "title_changed":
      return `changed title from "${String(data.oldTitle ?? "")}" to "${String(data.newTitle ?? "")}"`;
    case "task":
      return "created the ticket";
    default:
      return undefined;
  }
}

export const globalSearchEffect = Effect.fn("search.global")(function* (
  params: SearchParams,
) {
  const {
    query,
    userId,
    userEmail,
    type = "all",
    organizationId,
    boardId,
    limit = 20,
  } = params;

  const database = yield* Database;

  let resolvedUserId = userId;
  if (!resolvedUserId && userEmail) {
    const user = yield* database.query((db) =>
      db
        .select({ id: userTable.id })
        .from(userTable)
        .where(eq(userTable.email, userEmail))
        .limit(1),
    );

    if (user.length > 0 && user[0]) {
      resolvedUserId = user[0].id;
    }
  }

  if (!resolvedUserId) {
    return { results: [], totalCount: 0, searchQuery: query };
  }

  const userOrganizations = yield* database.query((db) =>
    db
      .select({ organizationId: organizationMemberTable.organizationId })
      .from(organizationMemberTable)
      .where(eq(organizationMemberTable.userId, resolvedUserId as string)),
  );

  const accessibleOrganizationIds = userOrganizations
    .map((w) => w.organizationId)
    .filter(Boolean);

  if (accessibleOrganizationIds.length === 0) {
    return { results: [], totalCount: 0, searchQuery: query };
  }

  const results: SearchResult[] = [];
  const parsed = parseSearchQuery(query);
  if (!parsed.enabled)
    return { results: [], totalCount: 0, searchQuery: query };
  const candidateLimit = Math.min(limit * 3, 50);
  const { filters } = parsed;

  const organizationFilter = organizationId
    ? and(
        eq(boardTable.organizationId, organizationId),
        inArray(boardTable.organizationId, accessibleOrganizationIds),
      )
    : inArray(boardTable.organizationId, accessibleOrganizationIds);

  const repoOrganizationFilter = organizationId
    ? and(
        eq(repoTable.organizationId, organizationId),
        inArray(repoTable.organizationId, accessibleOrganizationIds),
      )
    : inArray(repoTable.organizationId, accessibleOrganizationIds);

  const searchedNumber = parsed.key?.number;
  const taskFilters = and(
    ...(filters.board ?? []).map((slug) =>
      ilike(boardTable.slug, slug.replace(/[\\%_]/g, "\\$&")),
    ),
    ...(filters.status ?? []).map(
      (status) =>
        sql`exists (select 1 from "column" c where c.board_id = ${taskTable.boardId} and c.slug = ${taskTable.status} and (lower(c.slug) = ${status} or lower(c.name) = ${status}))`,
    ),
    ...(filters.is ?? []).map(
      (state) =>
        sql`exists (select 1 from "column" c where c.board_id = ${taskTable.boardId} and c.slug = ${taskTable.status} and ${state === "done" ? sql`c.status_type = 'completed'` : sql`c.is_final = ${state === "closed"}`})`,
    ),
    ...(filters.assignee ?? []).map((name) =>
      name === "me"
        ? eq(taskTable.userId, resolvedUserId)
        : sql`exists (select 1 from "user" u where u.id = ${taskTable.userId} and lower(u.name) = ${name})`,
    ),
    ...(filters.priority ?? []).map((priority) =>
      eq(taskTable.priority, priority),
    ),
    ...(filters.label ?? []).map(
      (name) =>
        sql`exists (select 1 from ${labelTable} where ${labelTable.taskId} = ${taskTable.id} and lower(${labelTable.name}) = ${name})`,
    ),
  );
  const taskOnly = !!(
    filters.status ||
    filters.assignee ||
    filters.priority ||
    filters.label
  );
  const allows = (kind: string) => !filters.type || filters.type.includes(kind);
  const commentTypeRequested = filters.type?.includes("comment") ?? false;
  const activityTypeRequested = filters.type?.includes("activity") ?? false;
  const boardScope = filters.board || boardId;
  const comments = (term: string) =>
    sql`exists (select 1 from ${activityTable} where ${activityTable.taskId} = ${taskTable.id} and ${activityTable.type} = 'comment' and ${textMatch(sql`coalesce(${activityTable.content}, '')`, term)})`;
  const taskExact =
    searchedNumber === undefined
      ? undefined
      : and(
          eq(taskTable.number, searchedNumber),
          parsed.key?.slug
            ? ilike(boardTable.slug, parsed.key.slug)
            : undefined,
        );
  const taskSearch = rankedSearch(
    sql`${taskTable.title}`,
    sql`${taskTable.description}`,
    parsed,
    taskExact,
    comments,
  );

  if ((type === "all" || type === "tasks") && allows("ticket")) {
    const taskRelevanceScore = taskSearch.score;
    const tasks = yield* database.query((db) =>
      db
        .select({
          id: taskTable.id,
          title: taskTable.title,
          description: taskTable.description,
          boardId: taskTable.boardId,
          boardName: boardTable.name,
          boardSlug: boardTable.slug,
          organizationId: boardTable.organizationId,
          organizationName: organizationTable.name,
          userId: taskTable.userId,
          userName: userTable.name,
          createdAt: taskTable.createdAt,
          taskNumber: taskTable.number,
          priority: taskTable.priority,
          status: taskTable.status,
          relevanceScore: taskRelevanceScore.as("relevanceScore"),
          content: sql<string>`(select ${activityTable.content} from ${activityTable} where ${activityTable.taskId} = ${taskTable.id} and ${activityTable.type} = 'comment' and ${
            parsed.terms.length
              ? sql`(${sql.join(
                  parsed.terms.map((term) =>
                    textMatch(
                      sql`coalesce(${activityTable.content}, '')`,
                      term,
                    ),
                  ),
                  sql` or `,
                )})`
              : sql`false`
          } order by ${activityTable.createdAt} desc limit 1)`,
        })
        .from(taskTable)
        .leftJoin(boardTable, eq(taskTable.boardId, boardTable.id))
        .leftJoin(
          organizationTable,
          eq(boardTable.organizationId, organizationTable.id),
        )
        .leftJoin(userTable, eq(taskTable.userId, userTable.id))
        .where(
          and(
            organizationFilter,
            boardId ? eq(taskTable.boardId, boardId) : undefined,
            isNull(taskTable.deletedAt),
            taskFilters,
            taskSearch.match,
          ),
        )
        .orderBy(desc(taskRelevanceScore), desc(taskTable.createdAt))
        .limit(candidateLimit),
    );

    for (const task of tasks) {
      results.push({
        id: task.id,
        type: "task",
        title: task.title,
        reference: ticketReference(
          task.boardSlug || undefined,
          task.taskNumber || undefined,
        ),
        context: contextLabel(task.boardName, task.organizationName),
        description: task.description || undefined,
        content: task.content || undefined,
        boardId: task.boardId,
        boardName: task.boardName || undefined,
        boardSlug: task.boardSlug || undefined,
        organizationId: task.organizationId || undefined,
        organizationName: task.organizationName || undefined,
        userId: task.userId || undefined,
        userName: task.userName || undefined,
        createdAt: task.createdAt,
        relevanceScore: task.relevanceScore,
        taskNumber: task.taskNumber || undefined,
        priority: task.priority || undefined,
        status: task.status,
      });
    }
  }

  if (
    (type === "all" || type === "boards") &&
    allows("board") &&
    !taskOnly &&
    !filters.is
  ) {
    const boardSearch = rankedSearch(
      sql`${boardTable.name}`,
      sql`coalesce(${boardTable.slug}, '') || ' ' || coalesce(${boardTable.description}, '')`,
      parsed,
    );
    const boardRelevanceScore = boardSearch.score;

    const boards = yield* database.query((db) =>
      db
        .select({
          id: boardTable.id,
          name: boardTable.name,
          description: boardTable.description,
          slug: boardTable.slug,
          organizationId: boardTable.organizationId,
          organizationName: organizationTable.name,
          createdAt: boardTable.createdAt,
          relevanceScore: boardRelevanceScore.as("relevanceScore"),
        })
        .from(boardTable)
        .leftJoin(
          organizationTable,
          eq(boardTable.organizationId, organizationTable.id),
        )
        .where(
          and(
            organizationFilter,
            boardSearch.match,
            boardId ? eq(boardTable.id, boardId) : undefined,
            ...(filters.board ?? []).map((slug) =>
              eq(sql`lower(${boardTable.slug})`, slug),
            ),
          ),
        )
        .orderBy(desc(boardRelevanceScore), desc(boardTable.createdAt))
        .limit(candidateLimit),
    );

    for (const board of boards) {
      results.push({
        id: board.id,
        type: "board",
        title: board.name,
        reference: board.slug?.toUpperCase(),
        context: contextLabel(board.organizationName),
        description: board.description || undefined,
        boardId: board.id,
        boardSlug: board.slug || undefined,
        organizationId: board.organizationId,
        organizationName: board.organizationName || undefined,
        createdAt: board.createdAt,
        relevanceScore: board.relevanceScore,
      });
    }
  }

  if (
    (type === "all" || type === "organizations") &&
    !taskOnly &&
    !filters.is &&
    !boardScope &&
    !filters.type
  ) {
    const organizationSearch = rankedSearch(
      sql`${organizationTable.name}`,
      sql`coalesce(${organizationTable.slug}, '') || ' ' || coalesce(${organizationTable.description}, '')`,
      parsed,
    );
    const organizationRelevanceScore = organizationSearch.score;

    const organizations = yield* database.query((db) =>
      db
        .select({
          id: organizationTable.id,
          name: organizationTable.name,
          slug: organizationTable.slug,
          description: organizationTable.description,
          createdAt: organizationTable.createdAt,
          relevanceScore: organizationRelevanceScore.as("relevanceScore"),
        })
        .from(organizationTable)
        .where(
          and(
            inArray(organizationTable.id, accessibleOrganizationIds),
            organizationId
              ? eq(organizationTable.id, organizationId)
              : undefined,
            organizationSearch.match,
          ),
        )
        .orderBy(
          desc(organizationRelevanceScore),
          desc(organizationTable.createdAt),
        )
        .limit(candidateLimit),
    );

    for (const organization of organizations) {
      results.push({
        id: organization.id,
        type: "organization",
        title: organization.name,
        reference: organization.slug,
        description: organization.description || undefined,
        organizationId: organization.id,
        organizationName: organization.name,
        createdAt: organization.createdAt,
        relevanceScore: organization.relevanceScore,
      });
    }
  }

  if (
    (type === "all" || type === "comments" || type === "activities") &&
    (allows("comment") || allows("activity"))
  ) {
    const searchableActivityText = sql<string>`COALESCE(${activityTable.content}, CAST(${activityTable.eventData} AS text), '')`;
    const activitySearch = rankedSearch(
      sql`${taskTable.title}`,
      sql`${searchableActivityText}`,
      parsed,
    );
    const activityRelevanceScore = activitySearch.score;

    const activities = yield* database.query((db) =>
      db
        .select({
          id: activityTable.id,
          type: activityTable.type,
          content: activityTable.content,
          eventData: activityTable.eventData,
          taskId: activityTable.taskId,
          taskTitle: taskTable.title,
          taskNumber: taskTable.number,
          boardId: boardTable.id,
          boardName: boardTable.name,
          boardSlug: boardTable.slug,
          organizationId: boardTable.organizationId,
          organizationName: organizationTable.name,
          userId: activityTable.userId,
          userName: userTable.name,
          createdAt: activityTable.createdAt,
          relevanceScore: activityRelevanceScore.as("relevanceScore"),
        })
        .from(activityTable)
        .leftJoin(taskTable, eq(activityTable.taskId, taskTable.id))
        .leftJoin(boardTable, eq(taskTable.boardId, boardTable.id))
        .leftJoin(
          organizationTable,
          eq(boardTable.organizationId, organizationTable.id),
        )
        .leftJoin(userTable, eq(activityTable.userId, userTable.id))
        .where(
          and(
            organizationFilter,
            boardId ? eq(taskTable.boardId, boardId) : undefined,
            activitySearch.match,
            taskFilters,
            isNull(taskTable.deletedAt),
            type === "comments" ||
              (commentTypeRequested && !activityTypeRequested)
              ? eq(activityTable.type, "comment")
              : activityTypeRequested && !commentTypeRequested
                ? ne(activityTable.type, "comment")
                : undefined,
          ),
        )
        .orderBy(desc(activityRelevanceScore), desc(activityTable.createdAt))
        .limit(candidateLimit),
    );

    for (const activity of activities) {
      const isComment = activity.type === "comment";
      const activityContent = getActivitySearchContent(
        activity.type,
        activity.content,
        activity.eventData,
      );
      results.push({
        id: activity.id,
        type: isComment ? "comment" : "activity",
        title: isComment
          ? `Comment on ${activity.taskTitle || "task"}`
          : `${activity.type} on ${activity.taskTitle || "task"}`,
        reference: ticketReference(
          activity.boardSlug || undefined,
          activity.taskNumber || undefined,
        ),
        context: contextLabel(activity.boardName, activity.organizationName),
        content: activityContent,
        boardId: activity.boardId || undefined,
        boardName: activity.boardName || undefined,
        boardSlug: activity.boardSlug || undefined,
        organizationId: activity.organizationId || undefined,
        organizationName: activity.organizationName || undefined,
        userId: activity.userId || undefined,
        userName: activity.userName || undefined,
        createdAt: activity.createdAt,
        relevanceScore: activity.relevanceScore,
        taskNumber: activity.taskNumber || undefined,
      });
    }
  }

  if (
    (type === "all" || type === "repositories") &&
    allows("repo") &&
    !taskOnly &&
    !filters.is &&
    !boardScope
  ) {
    const repoSearch = rankedSearch(
      sql`${repoTable.owner} || '/' || ${repoTable.name}`,
      sql`coalesce(${repoTable.slug}, '') || ' ' || coalesce(${repoTable.owner}, '') || ' ' || coalesce(${repoTable.description}, '')`,
      parsed,
    );
    const repoRelevanceScore = repoSearch.score;

    const repos = yield* database.query((db) =>
      db
        .select({
          id: repoTable.id,
          owner: repoTable.owner,
          name: repoTable.name,
          slug: repoTable.slug,
          provider: repoTable.provider,
          description: repoTable.description,
          url: repoTable.url,
          organizationId: repoTable.organizationId,
          organizationName: organizationTable.name,
          createdAt: repoTable.createdAt,
          relevanceScore: repoRelevanceScore.as("relevanceScore"),
        })
        .from(repoTable)
        .leftJoin(
          organizationTable,
          eq(repoTable.organizationId, organizationTable.id),
        )
        .where(and(repoOrganizationFilter, repoSearch.match))
        .orderBy(desc(repoRelevanceScore), desc(repoTable.createdAt))
        .limit(candidateLimit),
    );

    for (const repo of repos) {
      results.push({
        id: repo.id,
        type: "repository",
        title: `${repo.owner}/${repo.name}`,
        reference: repositoryReference(repo.owner, repo.name),
        context: contextLabel(repo.organizationName),
        description: repo.description || undefined,
        organizationId: repo.organizationId,
        organizationName: repo.organizationName || undefined,
        createdAt: repo.createdAt,
        relevanceScore: repo.relevanceScore,
        repoId: repo.id,
        repoOwner: repo.owner,
        repoName: repo.name,
        repoSlug: repo.slug,
        repoProvider: repo.provider,
        url: repo.url,
      });
    }
  }

  if (
    (type === "all" || type === "issues") &&
    allows("issue") &&
    !taskOnly &&
    !boardScope
  ) {
    const issueSearch = rankedSearch(
      sql`${repoIssueTable.title}`,
      sql`${repoIssueTable.body}`,
      parsed,
      searchedNumber === undefined || parsed.key?.slug
        ? undefined
        : eq(repoIssueTable.number, searchedNumber),
    );
    const issueRelevanceScore = issueSearch.score;

    const issues = yield* database.query((db) =>
      db
        .select({
          id: repoIssueTable.id,
          number: repoIssueTable.number,
          title: repoIssueTable.title,
          body: repoIssueTable.body,
          state: repoIssueTable.state,
          url: repoIssueTable.url,
          authorLogin: repoIssueTable.authorLogin,
          createdAt: repoIssueTable.createdAt,
          repoId: repoTable.id,
          repoOwner: repoTable.owner,
          repoName: repoTable.name,
          repoProvider: repoTable.provider,
          organizationId: repoTable.organizationId,
          organizationName: organizationTable.name,
          relevanceScore: issueRelevanceScore.as("relevanceScore"),
        })
        .from(repoIssueTable)
        .innerJoin(repoTable, eq(repoIssueTable.repoId, repoTable.id))
        .leftJoin(
          organizationTable,
          eq(repoTable.organizationId, organizationTable.id),
        )
        .where(
          and(
            repoOrganizationFilter,
            issueSearch.match,
            ...(filters.is ?? []).map((state) =>
              eq(repoIssueTable.state, state === "open" ? "open" : "closed"),
            ),
          ),
        )
        .orderBy(desc(issueRelevanceScore), desc(repoIssueTable.createdAt))
        .limit(candidateLimit),
    );

    for (const issue of issues) {
      results.push({
        id: issue.id,
        type: "issue",
        title: `#${issue.number} ${issue.title}`,
        reference: `#${issue.number}`,
        context: repositoryReference(issue.repoOwner, issue.repoName),
        description: issue.body || undefined,
        organizationId: issue.organizationId,
        organizationName: issue.organizationName || undefined,
        userName: issue.authorLogin || undefined,
        createdAt: issue.createdAt,
        relevanceScore: issue.relevanceScore,
        repoId: issue.repoId,
        repoOwner: issue.repoOwner,
        repoName: issue.repoName,
        repoProvider: issue.repoProvider,
        itemNumber: issue.number,
        state: issue.state,
        url: issue.url,
      });
    }
  }

  if (
    (type === "all" || type === "pullRequests") &&
    allows("pr") &&
    !taskOnly &&
    !boardScope
  ) {
    const pullRequestSearch = rankedSearch(
      sql`${repoPullRequestTable.title}`,
      sql`${repoPullRequestTable.body}`,
      parsed,
      searchedNumber === undefined || parsed.key?.slug
        ? undefined
        : eq(repoPullRequestTable.number, searchedNumber),
    );
    const pullRequestRelevanceScore = pullRequestSearch.score;

    const pullRequests = yield* database.query((db) =>
      db
        .select({
          id: repoPullRequestTable.id,
          number: repoPullRequestTable.number,
          title: repoPullRequestTable.title,
          body: repoPullRequestTable.body,
          state: repoPullRequestTable.state,
          url: repoPullRequestTable.url,
          authorLogin: repoPullRequestTable.authorLogin,
          createdAt: repoPullRequestTable.createdAt,
          repoId: repoTable.id,
          repoOwner: repoTable.owner,
          repoName: repoTable.name,
          repoProvider: repoTable.provider,
          organizationId: repoTable.organizationId,
          organizationName: organizationTable.name,
          relevanceScore: pullRequestRelevanceScore.as("relevanceScore"),
        })
        .from(repoPullRequestTable)
        .innerJoin(repoTable, eq(repoPullRequestTable.repoId, repoTable.id))
        .leftJoin(
          organizationTable,
          eq(repoTable.organizationId, organizationTable.id),
        )
        .where(
          and(
            repoOrganizationFilter,
            pullRequestSearch.match,
            ...(filters.is ?? []).map((state) =>
              eq(
                repoPullRequestTable.state,
                state === "open" ? "open" : "closed",
              ),
            ),
          ),
        )
        .orderBy(
          desc(pullRequestRelevanceScore),
          desc(repoPullRequestTable.createdAt),
        )
        .limit(candidateLimit),
    );

    for (const pullRequest of pullRequests) {
      results.push({
        id: pullRequest.id,
        type: "pull_request",
        title: `#${pullRequest.number} ${pullRequest.title}`,
        reference: `#${pullRequest.number}`,
        context: repositoryReference(
          pullRequest.repoOwner,
          pullRequest.repoName,
        ),
        description: pullRequest.body || undefined,
        organizationId: pullRequest.organizationId,
        organizationName: pullRequest.organizationName || undefined,
        userName: pullRequest.authorLogin || undefined,
        createdAt: pullRequest.createdAt,
        relevanceScore: pullRequest.relevanceScore,
        repoId: pullRequest.repoId,
        repoOwner: pullRequest.repoOwner,
        repoName: pullRequest.repoName,
        repoProvider: pullRequest.repoProvider,
        itemNumber: pullRequest.number,
        state: pullRequest.state,
        url: pullRequest.url,
      });
    }
  }

  // One privilege check per distinct resource (the pre-migration memoized
  // Promise map), fanned out concurrently like the original Promise.all.
  const privilegeCheckInputs = new Map<
    string,
    {
      organizationId: string;
      resourceType: "board" | "repo";
      resourceId: string;
    }
  >();
  const visibilityKeys = results.map((result) => {
    const resourceType = result.boardId
      ? ("board" as const)
      : result.repoId
        ? ("repo" as const)
        : null;
    const resourceId = result.boardId ?? result.repoId;
    if (!resourceType || !resourceId || !result.organizationId) {
      return null;
    }
    const key = `${resourceType}:${resourceId}`;
    if (!privilegeCheckInputs.has(key)) {
      privilegeCheckInputs.set(key, {
        organizationId: result.organizationId,
        resourceType,
        resourceId,
      });
    }
    return key;
  });

  const visibilityByKey = yield* Effect.all(
    [...privilegeCheckInputs.entries()].map(([key, input]) =>
      Effect.map(
        Effect.tryPromise({
          try: () =>
            requireResourcePrivilege({
              ...input,
              userId: resolvedUserId as string,
              required: "view",
            }),
          catch: (cause) => cause,
        }),
        (allowed) => [key, allowed] as const,
      ),
    ),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((pairs) => new Map(pairs)));

  const filteredResults = results.filter((_, index) => {
    const key = visibilityKeys[index];
    return !key || visibilityByKey.get(key) === true;
  });

  const rankedResults = rankSearchItems(
    filteredResults.map((result) => ({
      ...result,
      keywords: resultKeywords(result),
    })),
    parsed,
  );
  const finalResults = rankedResults
    .slice(0, limit)
    .map(({ keywords: _keywords, ...result }) => result);

  return {
    results: finalResults,
    totalCount: filteredResults.length,
    searchQuery: query,
  };
});

/** Promise boundary for unmigrated callers (same signature as before). */
const globalSearch = (params: SearchParams) =>
  Effect.runPromise(globalSearchEffect(params));

export default globalSearch;
