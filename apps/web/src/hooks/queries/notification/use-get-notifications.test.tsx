import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useMarkNotificationAsRead from "@/hooks/mutations/notification/use-mark-notification-as-read";
import type { Notification } from "@/types/notification";
import useGetNotifications from "./use-get-notifications";

/**
 * Real collection wiring (SF7 review round): no collection-module mock. The
 * test drives the REAL electric collection (the same module the app ships)
 * against a mocked shape wire — the wire is the only hermetic seam here,
 * because a live server cannot run inside a web unit test. It pins:
 *  - the live query renders the synced rows newest-first,
 *  - a mark-read applies optimistically and PATCHes the real endpoint,
 *  - the collection invalidates the unread-count query when the stream
 *    delivers a change (the badge's update path, SF6d).
 */

const EPOCH = "1750000000";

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

const wire = vi.hoisted(() => ({ pendingLiveBatches: [] as unknown[][] }));

const shapeHeaders = {
  "electric-handle": "wire-handle",
  "electric-cursor": `${EPOCH}:1`,
  "electric-schema": JSON.stringify({
    id: { type: "text" },
    userId: { type: "text" },
    title: { type: "text" },
    content: { type: "text" },
    type: { type: "text" },
    eventData: { type: "jsonb" },
    isRead: { type: "bool" },
    resourceId: { type: "text" },
    resourceType: { type: "text" },
    createdAt: { type: "timestamptz" },
    updatedAt: { type: "timestamptz" },
  }),
};

function shapeBody(body: unknown, offset: string) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      ...shapeHeaders,
      "electric-offset": offset,
      "electric-cursor": offset,
      "content-type": "application/json",
    },
  });
}

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  if (!url.pathname.endsWith("/api/notification/shape")) {
    if (url.pathname.startsWith("/api/notification/")) {
      // The mutators' endpoints (PATCH read/unread, DELETE): the hono client
      // rides the same global fetch as the shape stream.
      return markReadResponse();
    }
    throw new Error(`unexpected fetch: ${url}`);
  }
  const offset = url.searchParams.get("offset") ?? "-1";
  if (offset === "-1") {
    // The snapshot: the rows arrive as inserts, then the terminal control.
    return shapeBody(
      [
        {
          key: "older",
          value: row("older", false, "2026-08-01T10:00:00.000Z"),
          headers: { operation: "insert" },
        },
        {
          key: "newer",
          value: row("newer", false, "2026-08-02T10:00:00.000Z"),
          headers: { operation: "insert" },
        },
        { headers: { control: "up-to-date" } },
      ],
      `${EPOCH}:2`,
    );
  }
  if (url.searchParams.get("live") === "true") {
    // Mirror the server's long-poll: hold until the test queues a batch.
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const batch = wire.pendingLiveBatches.shift();
      if (batch) {
        return shapeBody(
          [...batch, { headers: { control: "up-to-date" } }],
          `${EPOCH}:3`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return shapeBody([{ headers: { control: "up-to-date" } }], offset);
  }
  return shapeBody([{ headers: { control: "up-to-date" } }], offset);
});

function markReadResponse() {
  return new Response(JSON.stringify({}), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function withQueryClient(invalidateSpy?: ReturnType<typeof vi.fn>) {
  const client = new QueryClient();
  const spy =
    invalidateSpy ??
    vi.spyOn(client, "invalidateQueries").mockImplementation(() =>
      Promise.resolve(),
    );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { wrapper, spy };
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  wire.pendingLiveBatches = [];
  fetchMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("useGetNotifications over the real notifications collection", () => {
  it("renders the synced rows newest-first once the stream settles", async () => {
    const { wrapper } = withQueryClient();
    const { result } = renderHook(() => useGetNotifications(), { wrapper });

    // The lazy hook loads the collection module first: loading until then.
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data.map(({ id }) => id)).toEqual([
      "newer",
      "older",
    ]);
    expect(result.current.isError).toBe(false);
  });

  it("marks a notification read optimistically and PATCHes the read endpoint", async () => {
    const { wrapper } = withQueryClient();
    const { result } = renderHook(() => useGetNotifications(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const { result: markResult } = renderHook(() => useMarkNotificationAsRead(), {
      wrapper,
    });
    act(() => markResult.current.mutate("older"));

    // Optimistic state first...
    await waitFor(() => {
      const older = result.current.data.find(({ id }) => id === "older");
      expect(older?.isRead).toBe(true);
    });
    // ...and the PATCH riding the collection's onUpdate through the hono
    // client (the wire mock sees it).
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([input]) => {
        const url = new URL(String(input));
        return url.pathname === "/api/notification/older/read";
      })).toBe(true);
    });

    // Deliver the update on the stream so the mutator's awaitMatch settles
    // against the server's truth instead of timing out.
    wire.pendingLiveBatches.push([
      {
        key: "older",
        value: row("older", true, "2026-08-01T10:00:00.000Z"),
        headers: { operation: "update" },
      },
    ]);
    await waitFor(() => {
      const older = result.current.data.find(({ id }) => id === "older");
      expect(older?.isRead).toBe(true);
    });
  });

  it("invalidates the unread-count query when the stream delivers a change", async () => {
    const { wrapper, spy } = withQueryClient();
    const { result } = renderHook(() => useGetNotifications(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // A new notification lands on the stream (what another tab's create
    // looks like): the badge's endpoint query must be invalidated so the
    // uncapped count refetches.
    wire.pendingLiveBatches.push([
      {
        key: "fresh",
        value: row("fresh", false, "2026-08-03T10:00:00.000Z"),
        headers: { operation: "insert" },
      },
    ]);

    await waitFor(() => {
      expect(
        spy.mock.calls.some(
          ([filters]) =>
            JSON.stringify(filters?.queryKey) ===
            JSON.stringify(["notifications", "unread-count"]),
        ),
      ).toBe(true);
    });
    // The streamed row is visible in the live query too.
    await waitFor(() =>
      expect(result.current.data.map(({ id }) => id)).toContain("fresh"),
    );
  });
});
