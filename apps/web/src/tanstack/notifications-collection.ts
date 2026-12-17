import { client, windowId } from "@kaneo/libs";
import {
  electricCollectionOptions,
  isChangeMessage,
} from "@tanstack/electric-db-collection";
import { createCollection } from "@tanstack/react-db";
import { getApiUrl } from "@/fetchers/get-api-url";
import deleteNotification from "@/fetchers/notification/delete-notification";
import markNotificationAsRead from "@/fetchers/notification/mark-notification-as-read";
import queryClient from "@/query-client";
import type { Notification } from "@/types/notification";

/**
 * The RC collection generics need the row to satisfy Row<unknown>; the hono
 * response type has no implicit index signature, so the intersection carries
 * it while keeping every Notification field.
 */
type SyncableNotification = Notification & Record<string, unknown>;

// Same auth wiring as the hono client: session cookies ride every shape
// request; the window id goes through shapeOptions.headers. (Bun's lib types
// give `typeof fetch` a preconnect member the DOM lambda lacks.)
const authedFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, { ...init, credentials: "include" })) as typeof fetch;

const SYNC_TIMEOUT_MS = 5000;

/**
 * TanStack DB collection over GET /api/notification/shape (the
 * Electric-compatible endpoint). Eager sync loads the user's notifications
 * once and then follows the shape stream, so a mark-read in one tab reaches
 * every other tab without a refetch. Per-row writes go optimistically through
 * the existing PATCH endpoints and hold their optimistic state until the
 * stream reflects the change (awaitMatch).
 *
 * ponytail: session changes that swap users without a full page load would
 * keep the previous user's rows; kaneo navigates auth changes with full page
 * loads today. A collection reset on session identity change is the upgrade.
 */
export const notificationsCollection = createCollection(
  electricCollectionOptions<SyncableNotification>({
    id: "notifications",
    shapeOptions: {
      url: getApiUrl("notification/shape"),
      params: { table: "notification" },
      headers: { "X-Kaneo-Window-Id": windowId },
      fetchClient: authedFetch,
    },
    getKey: (notification) => notification.id,
    onUpdate: async ({ transaction, collection }) => {
      const { original, changes } = transaction.mutations[0];
      if (changes.isRead === false) {
        const response = await client.notification[":id"].unread.$patch({
          param: { id: original.id },
        });
        if (!response.ok) {
          throw new Error(await response.text());
        }
        await response.json();
      } else {
        await markNotificationAsRead(original.id);
      }
      // Hold the optimistic state until the shape stream delivers the change
      // (or time out and keep it — eventual consistency wins over a visible
      // revert; the mark is already on the server either way).
      await collection.utils
        .awaitMatch(
          (message) =>
            isChangeMessage(message) &&
            message.headers.operation === "update" &&
            message.value.id === original.id,
          SYNC_TIMEOUT_MS,
        )
        .catch(() => false);
    },
    onDelete: async ({ transaction, collection }) => {
      const { original } = transaction.mutations[0];
      await deleteNotification(original.id);
      await collection.utils
        .awaitMatch(
          (message) =>
            isChangeMessage(message) &&
            message.headers.operation === "delete" &&
            message.value.id === original.id,
          SYNC_TIMEOUT_MS,
        )
        .catch(() => false);
    },
  }),
);

// The badge reads the uncapped unread-count endpoint; this collection is the
// change source, so every stream change (snapshot inserts, cross-tab updates,
// deletes) invalidates that query once per delivery batch. Debounced to a
// microtask so a bulk mark-all lands as one refetch, not one per row.
let invalidationWired = false;
let unreadCountInvalidationQueued = false;

/**
 * Wires the unread-count invalidation and returns the collection. Called by
 * the hook after the dynamic import — NOT at module scope, because a
 * subscription starts the sync: importing this module from the mutator hooks
 * must not open a shape request on its own.
 */
export function ensureNotificationsSync(): typeof notificationsCollection {
  if (!invalidationWired) {
    invalidationWired = true;
    notificationsCollection.subscribeChanges(() => {
      if (unreadCountInvalidationQueued) return;
      unreadCountInvalidationQueued = true;
      queueMicrotask(() => {
        unreadCountInvalidationQueued = false;
        void queryClient.invalidateQueries({
          queryKey: ["notifications", "unread-count"],
        });
      });
    });
  }
  return notificationsCollection;
}
