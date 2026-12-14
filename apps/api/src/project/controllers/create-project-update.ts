import { Effect } from "effect";
import { Database } from "../../database/service";
import { projectUpdateTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { ProjectOperationError } from "../errors";
import {
  requireAccessibleProjectEffect,
  requireCurrentOrganizationMemberEffect,
} from "./update-guards";

export type CreateUpdateBody = {
  content: string;
  health: "on-track" | "at-risk" | "off-track";
};

export const createProjectUpdateControllerEffect = Effect.fn(
  "project.createUpdate",
)(function* (options: {
  organizationId: string;
  projectId: string;
  userId: string;
  body: CreateUpdateBody;
}) {
  yield* requireCurrentOrganizationMemberEffect({
    organizationId: options.organizationId,
    userId: options.userId,
  });
  // edit privilege gates posting; view is NOT enough.
  yield* requireAccessibleProjectEffect({
    organizationId: options.organizationId,
    projectId: options.projectId,
    userId: options.userId,
    edit: true,
  });

  const database = yield* Database;
  const [created] = yield* database.query((db) =>
    db
      .insert(projectUpdateTable)
      .values({
        organizationId: options.organizationId,
        projectId: options.projectId,
        authorId: options.userId,
        content: options.body.content,
        health: options.body.health,
      })
      .returning(),
  );

  if (!created) {
    return yield* new ProjectOperationError({
      message: "Failed to create update",
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project-update.created", {
        organizationId: created.organizationId,
        projectId: created.projectId,
        updateId: created.id,
        health: created.health,
      }),
    ),
  );

  return created;
});

/** Promise boundary (same signature as before the migration). */
const createProjectUpdateController = (options: {
  organizationId: string;
  projectId: string;
  userId: string;
  body: CreateUpdateBody;
}) => Effect.runPromise(createProjectUpdateControllerEffect(options));

export default createProjectUpdateController;
