import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const endpointMocks = vi.hoisted(() => ({ unreadCount: vi.fn() }));

vi.mock("@/fetchers/notification/get-unread-notification-count", () => ({
  default: endpointMocks.unreadCount,
}));

import useGetUnreadNotificationCount from "./use-get-unread-notification-count";

/**
 * The badge reads the UNCAPPED /api/notification/unread-count endpoint
 * (SF6 review round): the count is the server's complete number, not one
 * derived from the shape snapshot's 50-row window. The fetcher rides
 * react-query under the ["notifications", "unread-count"] key, which is the
 * key the synced collection invalidates when the stream delivers a change.
 */

function wrapper(): { wrapper: ({ children }: { children: ReactNode }) => ReactNode; client: QueryClient } {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
}

afterEach(() => {
  endpointMocks.unreadCount.mockReset();
  vi.clearAllMocks();
});

describe("useGetUnreadNotificationCount (endpoint-backed)", () => {
  it("returns the endpoint's count, past the synced window's size", async () => {
    endpointMocks.unreadCount.mockResolvedValue({ count: 73 });
    const { wrapper } = wrapper();
    const { result } = renderHook(() => useGetUnreadNotificationCount(), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current.data?.count).toBe(73),
    );
    expect(endpointMocks.unreadCount).toHaveBeenCalledTimes(1);
  });

  it("exposes loading while the endpoint has not answered", () => {
    endpointMocks.unreadCount.mockReturnValue(new Promise(() => {}));
    const { wrapper } = wrapper();
    const { result } = renderHook(() => useGetUnreadNotificationCount(), {
      wrapper,
    });

    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
  });
});
