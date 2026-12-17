import { useLiveQuery } from "@tanstack/react-db";
import { useEffect, useState } from "react";
import type { notificationsCollection } from "@/tanstack/notifications-collection";

type NotificationsCollection = typeof notificationsCollection;

/**
 * The collection module loads through a dynamic import the first time a
 * surface actually renders the notification list: the sync engine (the
 * TanStack DB RC stack) stays out of the app-shell chunk, and the badge —
 * which reads the unread-count endpoint — never pulls it in (SF8 review
 * round). Returning undefined from the query keeps the live query disabled
 * until the module has loaded, so `q.from` never sees a missing collection.
 */
function useGetNotifications() {
  const [collection, setCollection] = useState<NotificationsCollection | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    import("@/tanstack/notifications-collection")
      .then((module) => {
        // Wires the unread-count invalidation (the badge's update path) on
        // first use, alongside the sync the live query is about to start.
        const synced = module.ensureNotificationsSync();
        if (active) setCollection(synced);
      })
      .catch((error) => {
        console.error("Failed to load the notifications collection", error);
      });
    return () => {
      active = false;
    };
  }, []);

  const { data, status } = useLiveQuery((q) =>
    collection
      ? q
          .from({ notification: collection })
          .orderBy(({ notification }) => notification.createdAt, "desc")
      : undefined,
  );

  return {
    data: data ?? [],
    // No collection yet (module in flight) counts as loading.
    isLoading: !collection || status === "loading",
    isError: status === "error",
  };
}

export default useGetNotifications;
