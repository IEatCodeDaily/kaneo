import useGetNotifications from "./use-get-notifications";

/**
 * Derived from the synced collection with the server's unread semantics
 * (every unread row except standing task_flag_raised alerts). The count is
 * scoped to the synced window — the shape endpoint's initial snapshot.
 */
function useGetUnreadNotificationCount() {
  const { data: notifications } = useGetNotifications();
  const count = notifications.filter(
    (notification) =>
      !notification.isRead && notification.type !== "task_flag_raised",
  ).length;

  return { data: { count } };
}

export default useGetUnreadNotificationCount;
