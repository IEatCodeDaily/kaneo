import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { repoTable } from "../../database/schema";
import { getRepoEffect } from "./get-repo";

type UpdateRepoOptions = {
  name?: string;
  description?: string;
  isActive?: boolean;
  config?: { icon?: string | null };
};

export const updateRepoEffect = Effect.fn("repo.update")(function* (
  id: string,
  organizationId: string,
  updates: UpdateRepoOptions,
) {
  // Throws 404 when the repo is missing or belongs to another organization.
  const existingRepo = yield* getRepoEffect(id, organizationId);

  // PATCH-style merge: only fields present in the payload are written, and
  // `config` is shallow-merged onto whatever the repo already stores.
  const values: Partial<typeof repoTable.$inferInsert> = {};

  if (updates.name !== undefined) {
    values.name = updates.name;
  }
  if (updates.description !== undefined) {
    values.description = updates.description;
  }
  if (updates.isActive !== undefined) {
    values.isActive = updates.isActive;
  }
  if (updates.config !== undefined) {
    values.config = { ...(existingRepo.config ?? {}), ...updates.config };
  }

  if (Object.keys(values).length === 0) {
    return existingRepo;
  }

  const database = yield* Database;
  const [updatedRepo] = yield* database.query((db) =>
    db
      .update(repoTable)
      .set(values)
      .where(eq(repoTable.id, id))
      .returning(),
  );

  return updatedRepo;
});

/** Promise boundary (same signature as before the migration). */
const updateRepo = (
  id: string,
  organizationId: string,
  updates: UpdateRepoOptions,
) => Effect.runPromise(updateRepoEffect(id, organizationId, updates));

export default updateRepo;
