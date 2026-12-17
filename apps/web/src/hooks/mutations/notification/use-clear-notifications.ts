import clearNotifications from "@/fetchers/notification/clear-notifications";

/**
 * Bulk action through the existing DELETE /notification/clear-all endpoint;
 * the shape stream delivers the removals to every tab without a refetch.
 */
function useClearNotifications() {
  return {
    mutate: () => {
      void clearNotifications().catch((error) => {
        console.error("Failed to clear notifications", error);
      });
    },
  };
}

export default useClearNotifications;
