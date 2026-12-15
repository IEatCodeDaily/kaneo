import { Effect } from "effect";
import { publishEvent } from "../../events";
import { renameProjectSlugEffect } from "../../identity/rename-identity";
import { findProjectById } from "../project-projection";

export const renameProjectSlugControllerEffect = Effect.fn(
  "project.renameSlug",
)(function* (
  projectId: string,
  organizationId: string,
  slug: string,
  userId: string,
) {
  // Typed twin: the rename core's tagged errors (400/404/409) flow through
  // the runRoute bridge with their static statuses instead of dying as
  // defects under Effect.promise.
  yield* renameProjectSlugEffect(projectId, organizationId, slug);
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", { organizationId, projectId }),
    ),
  );
  return yield* Effect.promise(() =>
    findProjectById(organizationId, projectId, userId),
  );
});

/** Promise boundary (same signature as before the migration). */
const renameProjectSlugController = (
  projectId: string,
  organizationId: string,
  slug: string,
  userId: string,
) =>
  Effect.runPromise(
    renameProjectSlugControllerEffect(projectId, organizationId, slug, userId),
  );

export default renameProjectSlugController;
