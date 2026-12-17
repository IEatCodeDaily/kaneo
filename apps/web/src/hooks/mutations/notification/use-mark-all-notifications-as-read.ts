import markAllNotificationsAsRead from "@/fetchers/notification/mark-all-notifications-as-read";

/**
 * Bulk action through the existing PATCH /notification/read-all endpoint; the
 * shape stream applies the resulting updates to every tab without a refetch.
 */
function useMarkAllNotificationsAsRead() {
  return {
    mutate: () => {
      void markAllNotificationsAsRead().catch((error) => {
        console.error("Failed to mark all notifications as read", error);
      });
    },
  };
}

export default useMarkAllNotificationsAsRead;
