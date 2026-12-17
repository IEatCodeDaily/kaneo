import { renderHook, waitFor } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import useGetNotifications from "@/hooks/queries/notification/use-get-notifications";
import queryClient from "@/query-client";
import type { Notification } from "@/types/notification";

/**
 * SF6d (review round): the badge reads the UNCAPPED unread-count endpoint,
 * and the synced collection is the change source — so a change delivered on
 * the shape stream (another tab's create, a cross-tab mark-read) must
 * invalidate the ["notifications", "unread-count"] query so the badge
 * refetches the true count without polling.
 *
 * This file runs alone on purpose: the collection is a module singleton, and
 * its sync state must be fresh for the long-poll to be live when the change
 * is queued (vitest isolates module registries per file).
 */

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
  "electric-cursor": "1750000000:1",
  "electric-schema": JSON.stringify({ id: { type: "text" } }),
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
    return new Response("{}", { status: 200 });
  }
  const offset = url.searchParams.get("offset") ?? "-1";
  if (offset === "-1") {
    return shapeBody(
      [
        {
          key: "older",
          value: row("older"),
          headers: { operation: "insert" },
        },
        { headers: { control: "up-to-date" } },
      ],
      "1750000000:2",
    );
  }
  if (url.searchParams.get("live") === "true") {
    // Mirror the server's long-poll: hold until the test queues a batch.
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const batch = wire.pendingLiveBatches.shift();
      if (batch) {
        return shapeBody(
          [...batch, { headers: { control: "up-to-date" } }],
          "1750000000:3",
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return shapeBody([{ headers: { control: "up-to-date" } }], offset);
  }
  return shapeBody([{ headers: { control: "up-to-date" } }], offset);
});

beforeAll(() => {
  // File-lifetime stub: the electric client long-polls across awaits, and a
  // mid-test unstub would let a waking poll escape to the network.
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  wire.pendingLiveBatches = [];
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("notifications collection unread-count invalidation", () => {
  it("invalidates the unread-count query when the stream delivers a change", async () => {
    // The collection invalidates the APP's query client (the badge's hook
    // reads through it), so spy on the singleton the production wiring uses.
    const invalidateSpy = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useGetNotifications());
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

    await waitFor(
      () => {
        expect(
          invalidateSpy.mock.calls.some(
            ([filters]) =>
              JSON.stringify(filters?.queryKey) ===
              JSON.stringify(["notifications", "unread-count"]),
          ),
        ).toBe(true);
      },
      { timeout: 8000 },
    );
    // The streamed row is visible in the live query too.
    await waitFor(() =>
      expect(result.current.data.map(({ id }) => id)).toContain("fresh"),
    );
  });
});
