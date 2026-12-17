import { notificationsCollection } from "@/tanstack/notifications-collection";

function useDeleteNotification() {
  return {
    mutate: (notificationIds: string[]) => {
      for (const id of notificationIds) {
        void notificationsCollection.delete(id);
      }
    },
  };
}

export default useDeleteNotification;
