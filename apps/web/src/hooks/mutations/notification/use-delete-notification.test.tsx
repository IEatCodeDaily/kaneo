import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "@/types/notification";
import useDeleteNotification from "./use-delete-notification";

/**
 * The delete mutator now drives the TanStack DB collection: the row leaves the
 * collection optimistically, DELETE /notification/:id still fires, and a
 * rejected delete rolls the row back into the collection.
 */

const endpointMocks = vi.hoisted(() => ({
  delete: vi.fn(),
  markRead: vi.fn(),
}));

vi.mock("@/fetchers/notification/delete-notification", () => ({
  default: endpointMocks.delete,
}));
vi.mock("@/fetchers/notification/mark-notification-as-read", () => ({
  default: endpointMocks.markRead,
}));

const mockState = vi.hoisted(() => ({ collection: null as unknown }));

vi.mock("@/tanstack/notifications-collection", async () => {
  const { createCollection, localOnlyCollectionOptions } = await import(
    "@tanstack/react-db"
  );
  const { default: deleteNotification } = await import(
    "@/fetchers/notification/delete-notification"
  );
  const { default: markNotificationAsRead } = await import(
    "@/fetchers/notification/mark-notification-as-read"
  );
  const collection = createCollection(
    localOnlyCollectionOptions<Notification>({
      id: "notifications-delete-test",
      getKey: (notification) => notification.id,
      initialData: [row("one"), row("two")],
      onUpdate: async ({ transaction }) => {
        await markNotificationAsRead(transaction.mutations[0].original.id);
      },
      onDelete: async ({ transaction }) => {
        await deleteNotification(transaction.mutations[0].original.id);
      },
    }),
  );
  mockState.collection = collection;
  return { notificationsCollection: collection };
});

function row(id: string): Notification {
  return {
    id,
    userId: "user-1",
    title: null,
    content: null,
    type: "info",
    eventData: null,
    isRead: false,
    createdAt: "2026-08-01T10:00:00.000Z",
    updatedAt: "2026-08-01T10:00:00.000Z",
  } as Notification;
}

function collectionKeys() {
  return [
    ...(mockState.collection as { state: Map<string, unknown> }).state.keys(),
  ];
}

describe("useDeleteNotification (collection-backed)", () => {
  beforeEach(() => {
    endpointMocks.delete.mockReset();
    endpointMocks.markRead.mockReset();
  });

  it("removes the row optimistically and still calls DELETE /notification/:id", async () => {
    endpointMocks.delete.mockResolvedValue(undefined);
    const { result } = renderHook(() => useDeleteNotification());
    act(() => result.current.mutate(["one"]));
    await waitFor(() => expect(collectionKeys()).toEqual(["two"]));
    expect(endpointMocks.delete).toHaveBeenCalledWith("one");
  });

  it("rolls the row back into the collection when the delete fails", async () => {
    endpointMocks.delete.mockRejectedValue(new Error("nope"));
    const { result } = renderHook(() => useDeleteNotification());
    act(() => result.current.mutate(["two"]));
    await waitFor(() => expect(endpointMocks.delete).toHaveBeenCalled());
    await waitFor(() => expect(collectionKeys()).toContain("two"));
  });
});
