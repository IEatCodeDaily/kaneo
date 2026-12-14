import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { externalLinkTable } from "../../database/schema";

export const listTaskLinksEffect = Effect.fn("externalLink.listByTask")(
  function* (taskId: string) {
    const database = yield* Database;

    const links = yield* database.query((db) =>
      db.query.externalLinkTable.findMany({
        where: eq(externalLinkTable.taskId, taskId),
        with: {
          // Never widen this: integration.config holds plaintext provider
          // secrets and this route is reachable by any workspace member.
          integration: { columns: { id: true, type: true } },
        },
      }),
    );

    return links.map((link) => ({
      ...link,
      metadata: link.metadata ? JSON.parse(link.metadata) : null,
    }));
  },
);

/** Promise boundary (same signature as before the migration). */
const listTaskLinks = (taskId: string) =>
  Effect.runPromise(listTaskLinksEffect(taskId));

export { listTaskLinks };
