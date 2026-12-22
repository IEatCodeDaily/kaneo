import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { wireJson } from "../../effect/http/wire";
import { TaskNotFoundError } from "../errors";

export const getPublicTicketEmbedEffect = Effect.fn(
  "task.getPublicTicketEmbed",
)(function* (taskId: string) {
  const database = yield* Database;
  const task = yield* database.query((db) =>
    db.query.taskTable.findFirst({
      where: eq(taskTable.id, taskId),
      with: {
        board: {
          with: {
            organization: true,
          },
        },
      },
    }),
  );

  // This endpoint is deliberately unauthenticated. Treat a private-board ticket
  // exactly like a missing ticket so its existence is not disclosed.
  if (task?.board.isPublic !== true) {
    return yield* new TaskNotFoundError({ message: "Ticket not found" });
  }

  return {
    ticketKey: `${task.board.slug.toUpperCase()}-${task.number}`,
    title: task.title,
    organizationName: task.board.organization.name,
  };
});

/** Promise boundary (same signature as before the migration). */
const getPublicTicketEmbed = (taskId: string) =>
  Effect.runPromise(getPublicTicketEmbedEffect(taskId));

export async function getPublicTicketEmbedHandler(
  params: Record<string, string>,
) {
  return wireJson(await getPublicTicketEmbed(params.id ?? ""));
}

export default getPublicTicketEmbed;
