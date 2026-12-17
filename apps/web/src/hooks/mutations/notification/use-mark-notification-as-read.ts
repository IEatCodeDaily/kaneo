import { notificationsCollection } from "@/tanstack/notifications-collection";

function useMarkNotificationAsRead() {
  return {
    mutate: (id: string) => {
      void notificationsCollection.update(id, (draft) => {
        draft.isRead = true;
      });
    },
  };
}

export default useMarkNotificationAsRead;
