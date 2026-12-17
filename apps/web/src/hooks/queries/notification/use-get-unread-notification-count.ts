import { useQuery } from "@tanstack/react-query";
import getUnreadNotificationCount from "@/fetchers/notification/get-unread-notification-count";

/**
 * The badge reads the UNCAPPED /api/notification/unread-count endpoint: the
 * server's complete unread number, not one derived from the shape snapshot's
 * 50-row window (SF6 review round). The synced collection invalidates this
 * query key when the stream delivers a change, so the badge still updates
 * without polling.
 */
function useGetUnreadNotificationCount() {
  return useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: getUnreadNotificationCount,
  });
}

export default useGetUnreadNotificationCount;
