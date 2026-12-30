import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { projectSlugAliasTable, projectTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { HTTPException } from "../../http-exception";
import { normalizeProjectSlug } from "../../identity/identity";
import { VALID_PRIORITIES } from "../../task/validate-task-fields";
import {
  ProjectConflictError,
  ProjectOperationError,
  ProjectValidationError,
} from "../errors";
import { findProjectByIdEffect } from "../project-projection";
import { validateProjectLeadsEffect } from "../validate-project-leads";

export const PROJECT_STATUSES = [
  "planned",
  "started",
  "completed",
  "canceled",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

const PROJECT_SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export function assertValidProjectStatus(
  status: string,
): asserts status is ProjectStatus {
  if (!(PROJECT_STATUSES as readonly string[]).includes(status)) {
    throw new HTTPException(400, {
      message: `Invalid status "${status}". Valid values: ${PROJECT_STATUSES.join(", ")}`,
    });
  }
}

export function assertValidProjectPriority(priority: string | null): void {
  if (priority === null || priority === undefined) return;
  if (!(VALID_PRIORITIES as readonly string[]).includes(priority)) {
    throw new HTTPException(400, {
      message: `Invalid priority "${priority}". Valid values: ${VALID_PRIORITIES.join(", ")}`,
    });
  }
}

/**
 * Effect twins over the sync asserts (typed faces for the cores below). The
 * sync fns above are the throwing boundaries; the twins map their
 * HTTPException onto the module's 400 `ProjectValidationError` with the exact
 * same message so cores can `yield*` without turning 400s into defects.
 */
const assertEffect = (
  run: () => void,
): Effect.Effect<void, ProjectValidationError> =>
  Effect.try({
    try: run,
    catch: (error) =>
      new ProjectValidationError({ message: (error as Error).message }),
  });

export const assertValidProjectStatusEffect = (status: string) =>
  assertEffect(() => assertValidProjectStatus(status));

export const assertValidProjectPriorityEffect = (priority: string | null) =>
  assertEffect(() => assertValidProjectPriority(priority));

export type CreateProjectInput = {
  organizationId: string;
  name: string;
  summary: string;
  leadUserId: string;
  leadTeamId?: string | null;
  createdBy: string;
  slug?: string;
  status?: string;
  priority?: string | null;
  icon?: string | null;
  color?: string | null;
  description?: string | null;
  successCriteria?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
};

const createProjectEffect = Effect.fn("project.create")(function* (
  input: CreateProjectInput,
) {
  const status = input.status ?? "planned";
  yield* assertValidProjectStatusEffect(status);
  yield* assertValidProjectPriorityEffect(input.priority ?? null);

  yield* validateProjectLeadsEffect({
    organizationId: input.organizationId,
    leadUserId: input.leadUserId,
    leadTeamId: input.leadTeamId,
  });

  const requestedSlug = normalizeProjectSlug(input.slug || slugify(input.name));
  if (
    requestedSlug.length < 2 ||
    requestedSlug.length > 63 ||
    !PROJECT_SLUG.test(requestedSlug)
  ) {
    return yield* new ProjectValidationError({
      message: "Invalid project slug",
    });
  }

  const database = yield* Database;
  // Slug-reservation checks and the insert share one transaction. The typed
  // 409 rides out as a `{ slug: false }` flag so it never throws through the
  // tx callback.
  const outcome = yield* database.query((db) =>
    db.transaction(
      async (
        tx,
      ): Promise<{ slug: false } | { slug: true; id: string | null }> => {
        const [existingCanonical] = await tx
          .select({ id: projectTable.id })
          .from(projectTable)
          .where(
            and(
              eq(projectTable.organizationId, input.organizationId),
              sql`lower(${projectTable.slug}) = ${requestedSlug}`,
            ),
          )
          .limit(1);
        if (existingCanonical) {
          return { slug: false };
        }

        const [existingAlias] = await tx
          .select({ id: projectSlugAliasTable.id })
          .from(projectSlugAliasTable)
          .where(
            and(
              eq(projectSlugAliasTable.organizationId, input.organizationId),
              sql`lower(${projectSlugAliasTable.slug}) = ${requestedSlug}`,
            ),
          )
          .limit(1);
        if (existingAlias) {
          return { slug: false };
        }

        const [created] = await tx
          .insert(projectTable)
          .values({
            organizationId: input.organizationId,
            name: input.name,
            summary: input.summary,
            slug: requestedSlug,
            status,
            priority: input.priority ?? null,
            leadUserId: input.leadUserId,
            leadTeamId: input.leadTeamId ?? null,
            icon: input.icon ?? null,
            color: input.color ?? null,
            description: input.description ?? null,
            successCriteria: input.successCriteria ?? null,
            startDate: input.startDate ?? null,
            targetDate: input.targetDate ?? null,
            createdBy: input.createdBy,
          } as typeof projectTable.$inferInsert)
          .returning({ id: projectTable.id });

        if (!created) {
          return { slug: true, id: null };
        }
        return { slug: true, id: created.id };
      },
    ),
  );

  if (!outcome.slug) {
    return yield* new ProjectConflictError({
      message: "Project slug is already reserved",
    });
  }
  if (!outcome.id) {
    return yield* new ProjectOperationError({
      message: "Failed to create project",
    });
  }
  return outcome.id;
});

export const createProjectControllerEffect = Effect.fn(
  "project.createController",
)(function* (input: CreateProjectInput) {
  const id = yield* createProjectEffect(input);
  const project = yield* findProjectByIdEffect(
    input.organizationId,
    id,
    input.createdBy,
  );
  if (!project) {
    return yield* new ProjectOperationError({
      message: "Failed to load created project",
    });
  }
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.created", {
        organizationId: input.organizationId,
        projectId: id,
      }),
    ),
  );
  return project;
});

/** Promise boundary (same signature as before the migration). */
export default async function createProjectController(
  input: CreateProjectInput,
) {
  return Effect.runPromise(createProjectControllerEffect(input));
}
