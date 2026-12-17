/**
 * Optimistic mark-unread through the synced collection. Dynamic import so
 * no notification surface keeps the sync engine in the eager bundle (SF8
 * review round).
 */
export default function useMarkNotificationAsUnread() {
  return {
    mutate: (id: string) => {
      void import("@/tanstack/notifications-collection").then((module) => {
        module.notificationsCollection.update(id, (draft) => {
          draft.isRead = false;
        });
      });
    },
  };
}
