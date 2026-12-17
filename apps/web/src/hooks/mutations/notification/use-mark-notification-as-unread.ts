import { notificationsCollection } from "@/tanstack/notifications-collection";

export default function useMarkNotificationAsUnread() {
  return {
    mutate: (id: string) => {
      void notificationsCollection.update(id, (draft) => {
        draft.isRead = false;
      });
    },
  };
}
