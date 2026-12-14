import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { externalLinkTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  ExternalLinkNotFoundError,
  ExternalLinkValidationError,
} from "../errors";
import { MANUAL_RESOURCE_TYPE } from "./create-manual-link";

export const deleteManualLinkEffect = Effect.fn("externalLink.deleteManual")(
  function* ({ id, taskId }: { id: string; taskId: string }) {
    const database = yield* Database;

    const link = yield* database.query((db) =>
      db.query.externalLinkTable.findFirst({
        where: eq(externalLinkTable.id, id),
      }),
    );

    if (!link || link.taskId !== taskId) {
      return yield* new ExternalLinkNotFoundError({
        message: "Resource link not found",
      });
    }

    // Integration-owned rows are maintained by the sync, not by hand:
    // deleting one here would silently desync the task from its upstream
    // issue and the row would simply reappear on the next webhook.
    if (link.resourceType !== MANUAL_RESOURCE_TYPE) {
      return yield* new ExternalLinkValidationError({
        message: "Only manually added resource links can be removed",
      });
    }

    yield* database.query((db) =>
      db
        .delete(externalLinkTable)
        .where(
          and(
            eq(externalLinkTable.id, id),
            eq(externalLinkTable.resourceType, MANUAL_RESOURCE_TYPE),
          ),
        ),
    );

    return { success: true };
  },
);

/** Promise boundary (same signature as before the migration). */
const deleteManualLink = (input: { id: string; taskId: string }) =>
  Effect.runPromise(deleteManualLinkEffect(input));

export { deleteManualLink };
