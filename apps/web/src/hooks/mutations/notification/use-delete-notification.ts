/**
 * Optimistic delete through the synced collection. Dynamic import so no
 * notification surface keeps the sync engine in the eager bundle (SF8
 * review round).
 */
function useDeleteNotification() {
  return {
    mutate: (notificationIds: string[]) => {
      void import("@/tanstack/notifications-collection").then((module) => {
        for (const id of notificationIds) {
          module.notificationsCollection.delete(id);
        }
      });
    },
  };
}

export default useDeleteNotification;
