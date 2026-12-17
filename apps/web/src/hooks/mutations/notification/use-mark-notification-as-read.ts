/**
 * Optimistic mark-read through the synced collection. The collection module
 * loads via dynamic import — no notification surface (route, dropdown) may
 * keep the sync engine in the eager bundle (SF8 review round); by the time a
 * list surface is mounted, the module is cached and this resolves in
 * microtasks.
 */
function useMarkNotificationAsRead() {
  return {
    mutate: (id: string) => {
      void import("@/tanstack/notifications-collection").then((module) => {
        module.notificationsCollection.update(id, (draft) => {
          draft.isRead = true;
        });
      });
    },
  };
}

export default useMarkNotificationAsRead;
