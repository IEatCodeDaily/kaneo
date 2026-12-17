import { useLiveQuery } from "@tanstack/react-db";
import { notificationsCollection } from "@/tanstack/notifications-collection";

function useGetNotifications() {
  const { data, status } = useLiveQuery((q) =>
    q
      .from({ notification: notificationsCollection })
      .orderBy(({ notification }) => notification.createdAt, "desc"),
  );

  return {
    data: data ?? [],
    isLoading: status === "loading",
    isError: status === "error",
  };
}

export default useGetNotifications;
