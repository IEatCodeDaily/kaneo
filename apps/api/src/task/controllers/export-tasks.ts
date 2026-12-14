import { and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, taskTable, userTable } from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError } from "../errors";

export const exportTasksEffect = Effect.fn("task.exportTasks")(
  function* (boardId: string) {
    const database = yield* Database;

    const board = yield* database.query((db) =>
      db.query.boardTable.findFirst({
        where: eq(boardTable.id, boardId),
      }),
    );

    if (!board) {
      return yield* new BoardNotFoundError({ message: "Board not found" });
    }

    const tasks = yield* database.query((db) =>
      db
        .select({
          id: taskTable.id,
          title: taskTable.title,
          number: taskTable.number,
          description: taskTable.description,
          status: taskTable.status,
          priority: taskTable.priority,
          startDate: taskTable.startDate,
          dueDate: taskTable.dueDate,
          position: taskTable.position,
          createdAt: taskTable.createdAt,
          userId: taskTable.userId,
          assigneeName: userTable.name,
          assigneeId: userTable.id,
        })
        .from(taskTable)
        .leftJoin(userTable, eq(taskTable.userId, userTable.id))
        .where(and(eq(taskTable.boardId, boardId), isNull(taskTable.deletedAt)))
        .orderBy(taskTable.position),
    );

    return {
      board: {
        name: board.name,
        slug: board.slug,
        description: board.description,
        exportedAt: new Date().toISOString(),
      },
      tasks: tasks.map((task) => ({
        title: task.title,
        description: task.description || "",
        status: task.status,
        priority: task.priority || "low",
        dueDate: task.dueDate ? new Date(task.dueDate).toISOString() : null,
        startDate: task.startDate ? new Date(task.startDate).toISOString() : null,
        userId: task.userId || null,
      })),
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const exportTasks = (boardId: string) =>
  Effect.runPromise(exportTasksEffect(boardId));

export default exportTasks;
