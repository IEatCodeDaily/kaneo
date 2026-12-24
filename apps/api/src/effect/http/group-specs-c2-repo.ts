import { Effect } from "effect";
import type { Context, Next } from "../../context";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import {
  addSyncedTaskEffect,
  unsyncTaskFromIssueEffect,
} from "../../repo/controllers/add-synced-task";
import { createGithubRepoEffect } from "../../repo/controllers/create-github-repo";
import { createRepoEffect } from "../../repo/controllers/create-repo";
import { createSyncedIssueForTaskEffect } from "../../repo/controllers/create-synced-issue-for-task";
import { deleteRepoEffect } from "../../repo/controllers/delete-repo";
import { getGitHubRepoContentsEffect } from "../../repo/controllers/get-github-repo-contents";
import { getGitHubRepoTreeEffect } from "../../repo/controllers/get-github-repo-tree";
import { getRepoEffect } from "../../repo/controllers/get-repo";
import { getRepoIssueEffect } from "../../repo/controllers/get-repo-issue";
import { getRepoPullRequestEffect } from "../../repo/controllers/get-repo-pull-request";
import { getRepoPullRequestChecksEffect } from "../../repo/controllers/get-repo-pull-request-checks";
import { getRepoPullRequestCommitsEffect } from "../../repo/controllers/get-repo-pull-request-commits";
import { getRepoPullRequestFilesEffect } from "../../repo/controllers/get-repo-pull-request-files";
import {
  addGitHubSubIssueEffect,
  closeGitHubIssueEffect,
  createGitHubMilestoneEffect,
  listGitHubMilestonesEffect,
  markGitHubIssueDuplicateEffect,
  removeGitHubSubIssueEffect,
  reopenGitHubIssueEffect,
  unmarkGitHubIssueDuplicateEffect,
  updateGitHubMilestoneEffect,
} from "../../repo/controllers/github-issue-management";
import {
  createGitHubPullRequestReviewEffect,
  listGitHubPullRequestReviewsEffect,
  REVIEW_EVENTS,
  type ReviewEvent,
  replyToGitHubReviewCommentEffect,
} from "../../repo/controllers/github-pull-request-reviews";
import { getGitHubRepoMetadataEffect } from "../../repo/controllers/github-repo-metadata";
import {
  listGitHubRepoPackagesEffect,
  listGitHubRepoReleasesEffect,
} from "../../repo/controllers/list-github-repo-resources";
import { listRepoIssuesEffect } from "../../repo/controllers/list-repo-issues";
import { listRepoPullRequestsEffect } from "../../repo/controllers/list-repo-pull-requests";
import { listReposEffect } from "../../repo/controllers/list-repos";
import {
  createGitHubItemCommentEffect,
  mergeGitHubPullRequestEffect,
  updateGitHubItemEffect,
} from "../../repo/controllers/manage-github-repo";
import {
  toRepoResponse,
  toRepoResponses,
} from "../../repo/controllers/repo-response";
import {
  addRepoItemTaskLinkEffect,
  removeRepoItemTaskLinkEffect,
} from "../../repo/controllers/repo-task-links";
import { syncTaskFromIssueEffect } from "../../repo/controllers/sync-task-from-issue";
import { updateRepoEffect } from "../../repo/controllers/update-repo";
import {
  finalizeRepoMediaUploadWire,
  syncRepoWire,
} from "../../repo/controllers/wire-faces";
import { RepoOperationError } from "../../repo/errors";
import { repoOrganizationAccess } from "../../repo/repo-organization-access";
import {
  areReposEnabledEffect,
  requireReposEnabled,
} from "../../repo/require-repos-enabled";
import { listAccessibleResourceIds } from "../../resource-access";
import {
  createRepoMediaUploadUrl,
  validateTaskAssetUploadInput,
} from "../../storage/s3";
import { organizationAccess } from "../../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../../utils/require-organization-permission";
import { checked } from "./contract-guard";
import type { EndpointSpec, GroupSpec } from "./group-factory";
import { wireValidationFailure } from "./wire";

/**
 * F2-final wave C2 (KFL-438): organization-level repos. Endpoint order is
 * repo/index.ts registration order. The hono face's bespoke repo access
 * middleware cannot be expressed by organizationAccess sources (the org id is
 * behind a repo lookup, and the same middleware applies the repos-enabled and
 * repo-resource privilege gates). It is replayed in the probe position with
 * orgAccess disabled, preserving the exact post-validation middleware order.
 *
 * (The two former executor gaps - media-upload/finalize and /sync - are now
 * covered via shared wire cores returning hono-exact Responses; the executor
 * passes Response success values through verbatim.)
 *
 * The remaining 41 routes are declared below. `POST/DELETE task-links` use
 * one :itemType endpoint each; the parity suite exercises both concrete
 * issues and pull-requests spellings.
 */

type Middleware = (context: Context, next: Next) => Promise<unknown>;

const next: Next = () => Promise.resolve();

const chainProbe =
  (...middlewares: readonly Middleware[]): NonNullable<EndpointSpec["probe"]> =>
  async ({ context }) => {
    for (const middleware of middlewares) {
      await middleware(context, next);
    }
  };

const noOrg: EndpointSpec["orgSources"] = [];
const updatePermission = { board: ["update"] };
const createPermission = { board: ["create"] };

const repoAccessProbe = (
  permission?: Record<string, string[]>,
): NonNullable<EndpointSpec["probe"]> => {
  const middlewares: Middleware[] = [repoOrganizationAccess()];
  if (permission) {
    middlewares.push(requireOrganizationPermission(permission));
  }
  return chainProbe(...middlewares);
};

const createRepoProbe = chainProbe(
  organizationAccess.fromBody(),
  requireReposEnabled,
  requireOrganizationPermission(createPermission),
);

/**
 * validator("param", ...) replays. The executor validates query and body but
 * has no param channel; hono runs these validators first, so the preGuard
 * position is exact. A failure is carried as an HTTPException whose response
 * is the standard-validator JSON face byte-for-byte.
 */
const paramsGuard = (schema: v.GenericSchema) =>
  async function validateRepoParams(params: Record<string, string>) {
    const result = await schema["~standard"].validate(params);
    if (result.issues) {
      throw new HTTPException(400, {
        res: wireValidationFailure(params, [...result.issues]),
      });
    }
  };

const idParam = v.object({ id: v.string() });
const transformedNumber = v.pipe(v.string(), v.transform(Number));
const strictNumber = v.pipe(
  v.string(),
  v.transform(Number),
  v.integer(),
  v.minValue(1),
);
const itemNumberParam = v.object({
  id: v.string(),
  number: transformedNumber,
});
const strictItemNumberParam = v.object({
  id: v.string(),
  number: strictNumber,
});
const pullRequestParam = v.object({
  id: v.string(),
  number: strictNumber,
});
const reviewCommentParam = v.object({
  id: v.string(),
  number: strictNumber,
  commentId: strictNumber,
});
const taskLinkParam = v.object({
  id: v.string(),
  itemType: v.picklist(["issues", "pull-requests"] as const),
  number: strictNumber,
});
const taskLinkDeleteParam = v.object({
  id: v.string(),
  itemType: v.picklist(["issues", "pull-requests"] as const),
  number: strictNumber,
  taskId: v.string(),
});
const syncedTaskParam = v.object({
  id: v.string(),
  number: strictNumber,
  taskId: v.string(),
});
const milestoneParam = v.object({
  id: v.string(),
  number: strictNumber,
});
const subIssueParam = v.object({
  id: v.string(),
  number: strictNumber,
  subIssueNumber: strictNumber,
});

const idGuard = paramsGuard(idParam);
const itemNumberGuard = paramsGuard(itemNumberParam);
const strictItemNumberGuard = paramsGuard(strictItemNumberParam);
const pullRequestGuard = paramsGuard(pullRequestParam);
const reviewCommentGuard = paramsGuard(reviewCommentParam);
const taskLinkGuard = paramsGuard(taskLinkParam);
const taskLinkDeleteGuard = paramsGuard(taskLinkDeleteParam);
const syncedTaskGuard = paramsGuard(syncedTaskParam);
const milestoneGuard = paramsGuard(milestoneParam);
const subIssueGuard = paramsGuard(subIssueParam);

const numberParam = (params: Record<string, string>) => Number(params.number);
const itemType = (value: string) =>
  value === "issues" ? ("issue" as const) : ("pullRequest" as const);

const createRepoBodySchema = v.pipe(
  v.object({
    organizationId: v.string(),
    provider: v.picklist(["github", "gitea"] as const),
    owner: v.string(),
    name: v.string(),
    url: v.optional(v.string()),
    externalId: v.optional(v.string()),
    description: v.optional(v.string()),
    defaultBranch: v.optional(v.string()),
    isPrivate: v.optional(v.boolean()),
    config: v.optional(v.record(v.string(), v.unknown())),
    installationId: v.optional(v.number()),
  }),
  v.forward(
    v.check(
      (input) => input.provider !== "gitea" || Boolean(input.url),
      "url is required for Gitea and Forgejo repositories",
    ),
    ["url"],
  ),
  v.forward(
    v.check(
      (input) =>
        input.provider !== "github" || typeof input.installationId === "number",
      "installationId is required for GitHub repositories",
    ),
    ["installationId"],
  ),
);

const updateRepoBodySchema = v.object({
  name: v.optional(v.string()),
  description: v.optional(v.string()),
  isActive: v.optional(v.boolean()),
  config: v.optional(v.object({ icon: v.optional(v.nullable(v.string())) })),
  installationId: v.optional(v.number()),
});

const repoItemUpdateSchema = v.object({
  title: v.optional(v.string()),
  body: v.optional(v.nullable(v.string())),
  state: v.optional(v.picklist(["open", "closed"] as const)),
  labels: v.optional(v.array(v.string())),
  assignees: v.optional(v.array(v.string())),
  milestone: v.optional(v.nullable(v.number())),
});

const mediaUploadBodySchema = v.object({
  filename: v.string(),
  contentType: v.string(),
  size: v.number(),
  surface: v.picklist(["description", "comment"] as const),
});

const commentBodySchema = v.object({
  body: v.pipe(v.string(), v.minLength(1)),
});

const milestoneCreateBodySchema = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  description: v.optional(v.string()),
  dueOn: v.optional(v.string()),
});

const milestoneUpdateBodySchema = v.object({
  title: v.optional(v.string()),
  description: v.optional(v.nullable(v.string())),
  dueOn: v.optional(v.nullable(v.string())),
  state: v.optional(v.picklist(["open", "closed"] as const)),
});

type IssueFilters = Parameters<typeof listRepoIssuesEffect>[2];
type PullRequestFilters = Parameters<typeof listRepoPullRequestsEffect>[2];
type RepoUpdates = Parameters<typeof updateRepoEffect>[2];
type ItemUpdates = Parameters<typeof updateGitHubItemEffect>[0]["updates"];

export const repoSpec: GroupSpec = {
  id: "repo",
  prefix: "/api/repo",
  endpoints: [
    {
      id: "listRepos",
      method: "GET",
      path: "/",
      querySchema: v.object({
        organizationId: v.string(),
        teamId: v.optional(v.string()),
      }),
      orgSources: [{ type: "query", key: "organizationId" }],
      core: ({ organizationId, query, userId }) =>
        Effect.gen(function* () {
          const teamId = query.teamId as string | undefined;
          if (!(yield* areReposEnabledEffect(organizationId))) {
            return [];
          }
          const repos = yield* listReposEffect(organizationId);
          const accessibleIds = new Set(
            yield* Effect.promise(() =>
              Promise.resolve(
                listAccessibleResourceIds({
                  organizationId,
                  resourceType: "repo",
                  userId,
                  resourceIds: repos.map((repo) => repo.id),
                  teamId,
                }),
              ),
            ),
          );
          return toRepoResponses(
            repos.filter((repo) => accessibleIds.has(repo.id)),
          );
        }),
    },
    {
      id: "createRepo",
      method: "POST",
      path: "/",
      bodySchema: createRepoBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: createRepoProbe,
      core: ({ body, organizationId }) =>
        Effect.gen(function* () {
          const provider = body.provider as "github" | "gitea";
          const newRepo =
            provider === "github"
              ? yield* createGithubRepoEffect({
                  organizationId,
                  installationId: body.installationId as number,
                  owner: body.owner as string,
                  name: body.name as string,
                })
              : yield* createRepoEffect({
                  organizationId,
                  provider,
                  owner: body.owner as string,
                  name: body.name as string,
                  url: body.url as string,
                  externalId: body.externalId as string | undefined,
                  description: body.description as string | undefined,
                  defaultBranch: body.defaultBranch as string | undefined,
                  isPrivate: body.isPrivate as boolean | undefined,
                  config: body.config as Record<string, unknown> | undefined,
                });
          return toRepoResponse(newRepo);
        }),
    },
    {
      id: "getRepo",
      method: "GET",
      path: "/:id",
      preGuards: [idGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, organizationId }) =>
        Effect.gen(function* () {
          const repoData = yield* getRepoEffect(
            params.id ?? "",
            organizationId,
          );
          return toRepoResponse(repoData);
        }),
    },
    checked<"PATCH", "/repo/:id">()({
      id: "updateRepo",
      method: "PATCH",
      path: "/:id",
      preGuards: [idGuard],
      bodySchema: updateRepoBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, organizationId }) =>
        Effect.gen(function* () {
          const updatedRepo = yield* updateRepoEffect(
            params.id ?? "",
            organizationId,
            body as RepoUpdates,
          );
          return toRepoResponse(updatedRepo);
        }),
    }),
    {
      id: "deleteRepo",
      method: "DELETE",
      path: "/:id",
      preGuards: [idGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, organizationId }) =>
        Effect.gen(function* () {
          const deletedRepo = yield* deleteRepoEffect(
            params.id ?? "",
            organizationId,
          );
          return toRepoResponse(deletedRepo);
        }),
    },
    {
      id: "getGitHubRepoContents",
      method: "GET",
      path: "/:id/contents",
      preGuards: [idGuard],
      querySchema: v.optional(
        v.object({
          path: v.optional(v.pipe(v.string(), v.maxLength(4096))),
          ref: v.optional(v.pipe(v.string(), v.maxLength(512))),
        }),
      ),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, query }) =>
        getGitHubRepoContentsEffect({
          repoId: params.id ?? "",
          path: (query.path as string | undefined) ?? "",
          ref: query.ref as string | undefined,
        }),
    },
    {
      id: "getGitHubRepoTree",
      method: "GET",
      path: "/:id/tree",
      preGuards: [idGuard],
      querySchema: v.optional(
        v.object({
          ref: v.optional(v.pipe(v.string(), v.maxLength(512))),
        }),
      ),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, query }) =>
        getGitHubRepoTreeEffect({
          repoId: params.id ?? "",
          ref: query.ref as string | undefined,
        }),
    },
    {
      id: "getRepoIssue",
      method: "GET",
      path: "/:id/issues/:number",
      preGuards: [itemNumberGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, organizationId }) =>
        getRepoIssueEffect(
          params.id ?? "",
          numberParam(params),
          organizationId,
        ),
    },
    {
      id: "getRepoPullRequest",
      method: "GET",
      path: "/:id/pull-requests/:number",
      preGuards: [itemNumberGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, organizationId }) =>
        getRepoPullRequestEffect(
          params.id ?? "",
          numberParam(params),
          organizationId,
        ),
    },
    {
      id: "listRepoIssues",
      method: "GET",
      path: "/:id/issues",
      preGuards: [idGuard],
      querySchema: v.optional(
        v.object({
          state: v.optional(v.picklist(["open", "closed", "all"] as const)),
          page: v.optional(v.pipe(v.string(), v.transform(Number))),
          limit: v.optional(v.pipe(v.string(), v.transform(Number))),
        }),
      ),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, query, organizationId }) =>
        listRepoIssuesEffect(
          params.id ?? "",
          organizationId,
          query as IssueFilters,
        ),
    },
    {
      id: "listRepoPullRequests",
      method: "GET",
      path: "/:id/pull-requests",
      preGuards: [idGuard],
      querySchema: v.optional(
        v.object({
          state: v.optional(
            v.picklist(["open", "closed", "merged", "all"] as const),
          ),
          page: v.optional(v.pipe(v.string(), v.transform(Number))),
          limit: v.optional(v.pipe(v.string(), v.transform(Number))),
        }),
      ),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, query, organizationId }) =>
        listRepoPullRequestsEffect(
          params.id ?? "",
          organizationId,
          query as PullRequestFilters,
        ),
    },
    {
      id: "getRepoPullRequestFiles",
      method: "GET",
      path: "/:id/pull-requests/:number/files",
      preGuards: [pullRequestGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) =>
        getRepoPullRequestFilesEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
        }),
    },
    {
      id: "getRepoPullRequestCommits",
      method: "GET",
      path: "/:id/pull-requests/:number/commits",
      preGuards: [pullRequestGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) =>
        getRepoPullRequestCommitsEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
        }),
    },
    {
      id: "getRepoPullRequestChecks",
      method: "GET",
      path: "/:id/pull-requests/:number/checks",
      preGuards: [pullRequestGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) =>
        getRepoPullRequestChecksEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
        }),
    },
    {
      id: "getRepoPullRequestReviews",
      method: "GET",
      path: "/:id/pull-requests/:number/reviews",
      preGuards: [pullRequestGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params, userId }) =>
        listGitHubPullRequestReviewsEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          userId,
        }),
    },
    {
      id: "createRepoPullRequestReview",
      method: "POST",
      path: "/:id/pull-requests/:number/reviews",
      preGuards: [pullRequestGuard],
      bodySchema: v.object({
        event: v.picklist(REVIEW_EVENTS),
        body: v.optional(v.string()),
      }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, userId }) =>
        createGitHubPullRequestReviewEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          event: body.event as ReviewEvent,
          body: body.body as string | undefined,
          userId,
        }),
    },
    {
      id: "replyToRepoPullRequestReviewComment",
      method: "POST",
      path: "/:id/pull-requests/:number/review-comments/:commentId/replies",
      preGuards: [reviewCommentGuard],
      bodySchema: commentBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, userId }) =>
        replyToGitHubReviewCommentEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          commentId: Number(params.commentId),
          body: body.body as string,
          userId,
        }),
    },
    {
      id: "addRepoItemTaskLink",
      method: "POST",
      path: "/:id/:itemType/:number/task-links",
      preGuards: [taskLinkGuard],
      bodySchema: v.object({ taskId: v.string() }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, organizationId }) =>
        addRepoItemTaskLinkEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          taskId: body.taskId as string,
          itemType: itemType(params.itemType ?? ""),
          organizationId,
        }),
    },
    {
      id: "removeRepoItemTaskLink",
      method: "DELETE",
      path: "/:id/:itemType/:number/task-links/:taskId",
      preGuards: [taskLinkDeleteGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, organizationId }) =>
        removeRepoItemTaskLinkEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          taskId: params.taskId ?? "",
          itemType: itemType(params.itemType ?? ""),
          organizationId,
        }),
    },
    {
      id: "createRepoMediaUpload",
      method: "PUT",
      path: "/:id/media-upload",
      preGuards: [idGuard],
      bodySchema: mediaUploadBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, organizationId }) =>
        Effect.gen(function* () {
          const input = body as {
            filename: string;
            contentType: string;
            size: number;
            surface: "description" | "comment";
          };
          return yield* Effect.tryPromise({
            try: async () => {
              validateTaskAssetUploadInput(input.contentType, input.size);
              return createRepoMediaUploadUrl({
                organizationId,
                repoId: params.id ?? "",
                surface: input.surface,
                filename: input.filename,
                contentType: input.contentType,
              });
            },
            catch: (cause) =>
              new RepoOperationError({
                message:
                  cause instanceof Error ? cause.message : "Invalid upload",
              }),
          });
        }),
    },
    {
      id: "finalizeRepoMediaUpload",
      method: "POST",
      path: "/:id/media-upload/finalize",
      preGuards: [idGuard],
      bodySchema: v.object({
        key: v.string(),
        filename: v.string(),
        contentType: v.string(),
        size: v.number(),
        surface: v.picklist(["description", "comment"]),
      }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      // The hono handler chooses the success Response (400/500 bodies vs
      // the 200 asset envelope) in the handler body; the shared wire core
      // returns that Response and the executor passes it through verbatim.
      core: ({ params, body, organizationId, userId }) => {
        const input = body as {
          key: string;
          filename: string;
          contentType: string;
          size: number;
          surface: "description" | "comment";
        };
        return finalizeRepoMediaUploadWire({
          organizationId,
          repoId: params.id ?? "",
          userId,
          key: input.key,
          filename: input.filename,
          contentType: input.contentType,
          size: input.size,
          surface: input.surface,
        });
      },
    },
    {
      id: "createSyncedIssueForTask",
      method: "POST",
      path: "/:id/synced-issues",
      preGuards: [idGuard],
      bodySchema: v.object({ taskId: v.string() }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, organizationId, userId }) =>
        createSyncedIssueForTaskEffect({
          repoId: params.id ?? "",
          taskId: body.taskId as string,
          organizationId,
          userId,
        }),
    },
    {
      id: "addSyncedTask",
      method: "POST",
      path: "/:id/issues/:number/synced-tasks",
      preGuards: [strictItemNumberGuard],
      bodySchema: v.object({
        boardId: v.string(),
        columnId: v.optional(v.string()),
      }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, organizationId }) =>
        addSyncedTaskEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          boardId: body.boardId as string,
          columnId: body.columnId as string | undefined,
          organizationId,
        }),
    },
    {
      id: "retrySyncedTask",
      method: "POST",
      path: "/:id/issues/:number/synced-tasks/:taskId/retry",
      preGuards: [syncedTaskGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, organizationId }) =>
        syncTaskFromIssueEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          taskId: params.taskId ?? "",
          organizationId,
        }),
    },
    {
      id: "unsyncTaskFromIssue",
      method: "DELETE",
      path: "/:id/issues/:number/synced-tasks/:taskId",
      preGuards: [syncedTaskGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, organizationId }) =>
        unsyncTaskFromIssueEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          taskId: params.taskId ?? "",
          organizationId,
        }),
    },
    {
      id: "syncRepo",
      method: "POST",
      path: "/:id/sync",
      preGuards: [idGuard],
      querySchema: v.optional(v.object({ background: v.optional(v.string()) })),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      // ?background=true starts the mirror and answers 202; the plain sync
      // answers 200 with the upsert counts. The shared wire core returns
      // the exact hono Response; the executor passes Responses through.
      core: ({ params, query }) =>
        syncRepoWire({
          repoId: params.id ?? "",
          background:
            (query as { background?: string } | undefined)?.background ===
            "true",
        }),
    },
    {
      id: "listGitHubRepoReleases",
      method: "GET",
      path: "/:id/releases",
      preGuards: [idGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) => listGitHubRepoReleasesEffect(params.id ?? ""),
    },
    {
      id: "listGitHubRepoPackages",
      method: "GET",
      path: "/:id/packages",
      preGuards: [idGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) => listGitHubRepoPackagesEffect(params.id ?? ""),
    },
    {
      id: "getGitHubRepoMetadata",
      method: "GET",
      path: "/:id/github-metadata",
      preGuards: [idGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) => getGitHubRepoMetadataEffect(params.id ?? ""),
    },
    {
      id: "listGitHubMilestones",
      method: "GET",
      path: "/:id/milestones",
      preGuards: [idGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(),
      core: ({ params }) => listGitHubMilestonesEffect(params.id ?? ""),
    },
    {
      id: "createGitHubMilestone",
      method: "POST",
      path: "/:id/milestones",
      preGuards: [idGuard],
      bodySchema: milestoneCreateBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body }) =>
        createGitHubMilestoneEffect(params.id ?? "", {
          title: body.title as string,
          description: body.description as string | undefined,
          dueOn: body.dueOn as string | undefined,
        }),
    },
    {
      id: "updateGitHubMilestone",
      method: "PATCH",
      path: "/:id/milestones/:number",
      preGuards: [milestoneGuard],
      bodySchema: milestoneUpdateBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body }) =>
        updateGitHubMilestoneEffect(
          params.id ?? "",
          numberParam(params),
          body as {
            title?: string;
            description?: string | null;
            dueOn?: string | null;
            state?: "open" | "closed";
          },
        ),
    },
    {
      id: "closeGitHubIssue",
      method: "POST",
      path: "/:id/issues/:number/close",
      preGuards: [strictItemNumberGuard],
      bodySchema: v.object({
        reason: v.picklist(["completed", "not_planned"] as const),
      }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body }) =>
        closeGitHubIssueEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          reason: body.reason as "completed" | "not_planned",
        }),
    },
    {
      id: "reopenRepoIssue",
      method: "POST",
      path: "/:id/issues/:number/reopen",
      preGuards: [strictItemNumberGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, userId }) =>
        reopenGitHubIssueEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          userId,
        }),
    },
    {
      id: "addRepoSubIssue",
      method: "POST",
      path: "/:id/issues/:number/sub-issues",
      preGuards: [strictItemNumberGuard],
      bodySchema: v.object({
        subIssueNumber: v.pipe(v.number(), v.integer(), v.minValue(1)),
      }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body }) =>
        addGitHubSubIssueEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          subIssueNumber: body.subIssueNumber as number,
        }),
    },
    {
      id: "removeRepoSubIssue",
      method: "DELETE",
      path: "/:id/issues/:number/sub-issues/:subIssueNumber",
      preGuards: [subIssueGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params }) =>
        removeGitHubSubIssueEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          subIssueNumber: Number(params.subIssueNumber),
        }),
    },
    {
      id: "markRepoIssueDuplicate",
      method: "POST",
      path: "/:id/issues/:number/duplicate",
      preGuards: [strictItemNumberGuard],
      bodySchema: v.object({
        canonicalNumber: v.pipe(v.number(), v.integer(), v.minValue(1)),
      }),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body }) =>
        markGitHubIssueDuplicateEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          canonicalNumber: body.canonicalNumber as number,
        }),
    },
    {
      id: "unmarkRepoIssueDuplicate",
      method: "DELETE",
      path: "/:id/issues/:number/duplicate",
      preGuards: [strictItemNumberGuard],
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params }) =>
        unmarkGitHubIssueDuplicateEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
        }),
    },
    {
      id: "updateRepoIssue",
      method: "PATCH",
      path: "/:id/issues/:number",
      preGuards: [strictItemNumberGuard],
      bodySchema: repoItemUpdateSchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, userId }) =>
        updateGitHubItemEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          kind: "issue",
          updates: body as ItemUpdates,
          userId,
        }),
    },
    {
      id: "createRepoIssueComment",
      method: "POST",
      path: "/:id/issues/:number/comments",
      preGuards: [strictItemNumberGuard],
      bodySchema: commentBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, userId }) =>
        createGitHubItemCommentEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          body: body.body as string,
          userId,
        }),
    },
    {
      id: "updateRepoPullRequest",
      method: "PATCH",
      path: "/:id/pull-requests/:number",
      preGuards: [strictItemNumberGuard],
      bodySchema: repoItemUpdateSchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, userId }) =>
        updateGitHubItemEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          kind: "pullRequest",
          updates: body as ItemUpdates,
          userId,
        }),
    },
    {
      id: "createRepoPullRequestComment",
      method: "POST",
      path: "/:id/pull-requests/:number/comments",
      preGuards: [strictItemNumberGuard],
      bodySchema: commentBodySchema,
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body, userId }) =>
        createGitHubItemCommentEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          body: body.body as string,
          userId,
        }),
    },
    {
      id: "mergeRepoPullRequest",
      method: "POST",
      path: "/:id/pull-requests/:number/merge",
      preGuards: [strictItemNumberGuard],
      bodySchema: v.optional(
        v.object({
          method: v.optional(
            v.picklist(["merge", "squash", "rebase"] as const),
          ),
        }),
      ),
      orgAccess: false,
      orgSources: noOrg,
      probe: repoAccessProbe(updatePermission),
      core: ({ params, body }) =>
        mergeGitHubPullRequestEffect({
          repoId: params.id ?? "",
          number: numberParam(params),
          method: body.method as "merge" | "squash" | "rebase" | undefined,
        }),
    },
  ],
};
