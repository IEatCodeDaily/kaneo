import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { projectUpdateTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { ProjectOperationError } from "../errors";
import { appendUpdateEdit } from "../utils/append-update-edit";
import { requireAuthoredUpdateEffect } from "./list-project-updates";
import {
  requireAccessibleProjectEffect,
  requireCurrentOrganizationMemberEffect,
} from "./update-guards";

export type UpdateUpdateBody = {
  content: string;
  health: "on-track" | "at-risk" | "off-track";
};

/**
 * Author-only edit. Appends a PRE-edit snapshot of the previous content to
 * edit_history before writing the new content (same convention as
 * updateComment). Health MAY change in the same call but is NOT tracked in
 * history — the published health is always the row's current value.
 */
export const updateProjectUpdateControllerEffect = Effect.fn(
  "project.updateUpdate",
)(function* (options: {
  organizationId: string;
  projectId: string;
  updateId: string;
  userId: string;
  body: UpdateUpdateBody;
}) {
  yield* requireCurrentOrganizationMemberEffect({
    organizationId: options.organizationId,
    userId: options.userId,
  });
  yield* requireAccessibleProjectEffect({
    organizationId: options.organizationId,
    projectId: options.projectId,
    userId: options.userId,
    edit: true,
  });

  const existing = yield* requireAuthoredUpdateEffect(options);

  const database = yield* Database;
  const [updated] = yield* database.query((db) =>
    db
      .update(projectUpdateTable)
      .set({
        content: options.body.content,
        health: options.body.health,
        ...(existing.content === options.body.content
          ? {}
          : {
              editHistory: appendUpdateEdit(
                existing.editHistory ?? [],
                existing.content,
                options.userId,
              ),
            }),
      })
      .where(eq(projectUpdateTable.id, existing.id))
      .returning(),
  );

  if (!updated) {
    return yield* new ProjectOperationError({
      message: "Failed to update update",
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project-update.updated", {
        organizationId: updated.organizationId,
        projectId: updated.projectId,
        updateId: updated.id,
        health: updated.health,
      }),
    ),
  );

  return updated;
});

/** Promise boundary (same signature as before the migration). */
const updateProjectUpdateController = (options: {
  organizationId: string;
  projectId: string;
  updateId: string;
  userId: string;
  body: UpdateUpdateBody;
}) => Effect.runPromise(updateProjectUpdateControllerEffect(options));

export default updateProjectUpdateController;
