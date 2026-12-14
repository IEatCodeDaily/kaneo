import { Effect } from "effect";
import { repoTable } from "../../database/schema";
import { Database } from "../../database/service";
import { uniqueResourceSlug } from "../../utils/slug";
import { RepoConflictError, RepoOperationError } from "../errors";

type CreateRepoOptions = {
  organizationId: string;
  provider: "github" | "gitea";
  owner: string;
  name: string;
  url: string;
  externalId?: string;
  description?: string;
  defaultBranch?: string;
  isPrivate?: boolean;
  config?: Record<string, unknown>;
};

/**
 * Postgres unique_violation. The insert races the dialog's own duplicate
 * check, so the constraint is the source of truth.
 */
const UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const cause = (error as { cause?: unknown }).cause;
  const code =
    (error as { code?: string }).code ??
    (cause && typeof cause === "object"
      ? (cause as { code?: string }).code
      : undefined);
  return code === UNIQUE_VIOLATION;
}

export const createRepoEffect = Effect.fn("repo.create")(function* (
  options: CreateRepoOptions,
) {
  const database = yield* Database;
  const outcome = yield* database.query(async (db) => {
    const slug = await uniqueResourceSlug(
      db,
      repoTable,
      options.organizationId,
      options.name,
    );
    try {
      const [row] = await db
        .insert(repoTable)
        .values({
          organizationId: options.organizationId,
          provider: options.provider,
          owner: options.owner,
          name: options.name,
          slug,
          url: options.url,
          externalId: options.externalId,
          description: options.description,
          defaultBranch: options.defaultBranch,
          isPrivate: options.isPrivate ?? false,
          config: options.config,
        })
        .returning();
      return { conflict: false as const, row };
    } catch (error) {
      // repo_org_provider_owner_name_unique: the repo is already connected
      // to this organization (the constraint is the source of truth).
      if (isUniqueViolation(error))
        return { conflict: true as const, row: null };
      throw error;
    }
  });

  if (outcome.conflict) {
    return yield* new RepoConflictError({
      message: `${options.owner}/${options.name} is already connected to this organization`,
    });
  }
  const createdRepo = outcome.row;
  if (!createdRepo) {
    return yield* new RepoOperationError({
      message: "Failed to create repo",
    });
  }
  return createdRepo;
});

/** Promise boundary (same signature as before the migration). */
const createRepo = (options: CreateRepoOptions) =>
  Effect.runPromise(createRepoEffect(options));

export default createRepo;
