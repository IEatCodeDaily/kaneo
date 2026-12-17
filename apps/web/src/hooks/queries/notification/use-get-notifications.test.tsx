import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import useMarkNotificationAsRead from "@/hooks/mutations/notification/use-mark-notification-as-read";
import type { Notification } from "@/types/notification";
import useGetNotifications from "./use-get-notifications";

/**
 * The notifications hooks now read from the TanStack DB collection: live
 * queries render the collection state (newest first) and a mark-read applies
 * optimistically while PATCH /notification/:id/read still fires.
 */

const endpointMocks = vi.hoisted(() => ({ markRead: vi.fn() }));

vi.mock("@/fetchers/notification/mark-notification-as-read", () => ({
  default: endpointMocks.markRead,
}));

const mockState = vi.hoisted(() => ({ collection: null as unknown }));

vi.mock("@/tanstack/notifications-collection", async () => {
  const { createCollection, localOnlyCollectionOptions } = await import(
    "@tanstack/react-db"
  );
  const { default: markNotificationAsRead } = await import(
    "@/fetchers/notification/mark-notification-as-read"
  );
  const collection = createCollection(
    localOnlyCollectionOptions<Notification>({
      id: "notifications-live-test",
      getKey: (notification) => notification.id,
      initialData: [
        row("older", false, "2026-08-01T10:00:00.000Z"),
        row("newer", false, "2026-08-02T10:00:00.000Z"),
      ],
      onUpdate: async ({ transaction }) => {
        await markNotificationAsRead(transaction.mutations[0].original.id);
      },
    }),
  );
  mockState.collection = collection;
  return { notificationsCollection: collection };
});

function row(
  id: string,
  isRead = false,
  createdAt = "2026-08-01T10:00:00.000Z",
): Notification {
  return {
    id,
    userId: "user-1",
    title: null,
    content: null,
    type: "info",
    eventData: null,
    isRead,
    createdAt,
    updatedAt: createdAt,
  } as Notification;
}

function collectionRow(id: string) {
  return (
    mockState.collection as { state: Map<string, Notification> }
  ).state.get(id) as Notification;
}

describe("notification live queries and optimistic mutators", () => {
  beforeEach(() => {
    endpointMocks.markRead.mockReset();
    endpointMocks.markRead.mockResolvedValue({});
  });

  it("renders the collection newest-first through the live query", () => {
    const { result } = renderHook(() => useGetNotifications());
    expect(result.current.data.map(({ id }) => id)).toEqual(["newer", "older"]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
  });

  it("marks a notification read optimistically and calls the read endpoint", async () => {
    const { result } = renderHook(() => useMarkNotificationAsRead());
    act(() => result.current.mutate("older"));
    await waitFor(() => expect(collectionRow("older")?.isRead).toBe(true));
    expect(endpointMocks.markRead).toHaveBeenCalledWith("older");
  });
});
