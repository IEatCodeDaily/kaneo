import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import type { Context } from "../../context";
import { notificationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { wireJson } from "../../effect/http/wire";
import { appendShapeDelete } from "../shape-log";
import getNotificationShape from "./get-shape";

// The inline notification/index.ts faces are kept intact for dual serving.
const NOTIFICATION_SHAPE_SCHEMA = JSON.stringify({
  id: { type: "text" },
  userId: { type: "text" },
  title: { type: "text" },
  content: { type: "text" },
  type: { type: "text" },
  eventData: { type: "jsonb" },
  isRead: { type: "bool" },
  resourceId: { type: "text" },
  resourceType: { type: "text" },
  createdAt: { type: "timestamptz" },
  updatedAt: { type: "timestamptz" },
});

// This long-poll is outside runRoute on Hono. Keep it in the probe so
// rejected reads still reach app.onError, and pass the Response through.
export async function notificationShapeWire(c: Context, userId: string) {
  // Fail closed on multi-instance deployments (REDIS_URL): the shape log
  // is in-process, so two instances would serve divergent change
  // streams. Refuse rather than let clients sync against one instance's
  // truth.
  if (process.env.REDIS_URL) {
    return wireJson(
      {
        error:
          "The notification shape log is in-process and cannot sync across instances. Run the API without REDIS_URL (single instance) for shape sync, or back the log with a shared store.",
      },
      501,
    );
  }
  const result = await getNotificationShape({
    userId,
    offset: c.req.query("offset") ?? "-1",
    // The Electric client sends the handle as a query param on resume
    // requests (searchParams.set("handle", ...)); the header is the
    // defensive fallback for other consumers.
    handle: c.req.query("handle") ?? c.req.header("electric-handle"),
    live: c.req.query("live") === "true",
    isAborted: () => c.req.raw.signal.aborted,
  });
  const response = wireJson(result.messages, result.status);
  // The 409 also carries the handle: the client reads the CURRENT handle
  // off the must-refetch and resumes against this process instead of
  // looping on its stale one.
  response.headers.set("electric-handle", result.handle);
  if (result.status === 200) {
    response.headers.set("electric-offset", result.offset);
    // The Electric client requires electric-cursor on every live=true 200
    // (MissingHeadersError otherwise) and echoes it back on later polls.
    // The offset is an opaque cursor for this purpose.
    response.headers.set("electric-cursor", result.offset);
  }
  response.headers.set("electric-schema", NOTIFICATION_SHAPE_SCHEMA);
  return response;
}

export const deleteNotificationEffect = Effect.fn("notification.delete")(
  function* (id: string, userId: string) {
    const database = yield* Database;
    // Delete and capture the ids in ONE statement, so the shape log
    // never misses rows deleted in a concurrent window.
    const deleted = yield* database.query((db) =>
      db
        .delete(notificationTable)
        .where(
          and(
            eq(notificationTable.id, id),
            eq(notificationTable.userId, userId),
            ne(notificationTable.type, "task_flag_raised"),
          ),
        )
        .returning({ id: notificationTable.id }),
    );
    for (const row of deleted) {
      appendShapeDelete({ userId, id: row.id });
    }
    return { success: true };
  },
);
