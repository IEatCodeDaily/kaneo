import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock events to prevent side effects from ws/index.ts top-level subscriptions
vi.mock("../../../apps/api/src/events", () => ({
  subscribeToEvent: vi.fn(),
  publishEvent: vi.fn(),
}));

import { deferred } from "../../../apps/api/src/utils/deferred";
import { InMemoryBroadcastAdapter } from "../../../apps/api/src/ws/in-memory-broadcast-adapter";
import {
  addConnection,
  broadcastToBoard,
  initializeWebSocketAdapter,
  removeConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws/index";

function makeFakeWs() {
  return {
    send: vi.fn(),
    close: vi.fn(),
    readyState: 1,
    raw: undefined,
    url: null,
    protocol: null,
  } as never;
}

async function clearPresenceMessages(
  ...sockets: ReturnType<typeof makeFakeWs>[]
) {
  await new Promise((resolve) => setTimeout(resolve, 120));
  for (const socket of sockets) {
    (socket as { send: ReturnType<typeof vi.fn> }).send.mockClear();
  }
}

describe("broadcastToBoard", () => {
  beforeEach(async () => {
    // Ensure no REDIS_URL so InMemoryBroadcastAdapter is used
    delete process.env.REDIS_URL;
    await initializeWebSocketAdapter();
  });

  afterEach(async () => {
    await shutdownWebSocketAdapter();
  });

  it("delivers messages to connected clients after batch timeout", async () => {
    const ws = makeFakeWs();
    const conn = addConnection("board-1", ws, "user-1", "init-1");
    await clearPresenceMessages(ws);

    broadcastToBoard("board-1", {
      type: "TASK_CREATED",
      boardId: "board-1",
      taskId: "t1",
    });

    // Messages are batched with 100ms timeout
    expect(
      (ws as { send: ReturnType<typeof vi.fn> }).send,
    ).not.toHaveBeenCalled();

    // Wait for batch flush
    await vi.waitFor(
      () => {
        expect(
          (ws as { send: ReturnType<typeof vi.fn> }).send,
        ).toHaveBeenCalled();
      },
      { timeout: 300 },
    );

    const sent = JSON.parse(
      (ws as { send: ReturnType<typeof vi.fn> }).send.mock.calls[0][0],
    );
    expect(sent.type).toBe("TASK_CREATED");
    expect(sent.taskId).toBe("t1");

    removeConnection("board-1", conn);
  });

  it("excludes connections matching excludeInitiatorId", async () => {
    const ws1 = makeFakeWs();
    const ws2 = makeFakeWs();
    const conn1 = addConnection("board-1", ws1, "user-1", "init-excluded");
    const conn2 = addConnection("board-1", ws2, "user-2", "init-other");
    await clearPresenceMessages(ws1, ws2);

    broadcastToBoard(
      "board-1",
      { type: "TASK_UPDATED", boardId: "board-1" },
      "init-excluded",
    );

    await vi.waitFor(
      () => {
        expect(
          (ws2 as { send: ReturnType<typeof vi.fn> }).send,
        ).toHaveBeenCalled();
      },
      { timeout: 300 },
    );

    expect(
      (ws1 as { send: ReturnType<typeof vi.fn> }).send,
    ).not.toHaveBeenCalled();

    removeConnection("board-1", conn1);
    removeConnection("board-1", conn2);
  });

  it("deduplicates messages with the same key in a batch window", async () => {
    const ws = makeFakeWs();
    const conn = addConnection("board-1", ws, "user-1", "init-1");
    await clearPresenceMessages(ws);

    // Send two messages with the same type+taskId — should be deduplicated
    broadcastToBoard("board-1", {
      type: "TASK_UPDATED",
      boardId: "board-1",
      taskId: "t1",
    });
    broadcastToBoard("board-1", {
      type: "TASK_UPDATED",
      boardId: "board-1",
      taskId: "t1",
    });

    await vi.waitFor(
      () => {
        expect(
          (ws as { send: ReturnType<typeof vi.fn> }).send,
        ).toHaveBeenCalled();
      },
      { timeout: 300 },
    );

    // Only one message should be delivered (deduplication by message key)
    expect(
      (ws as { send: ReturnType<typeof vi.fn> }).send,
    ).toHaveBeenCalledTimes(1);

    removeConnection("board-1", conn);
  });

  it("does not deliver to connections on a different project", async () => {
    const ws = makeFakeWs();
    const conn = addConnection("board-2", ws, "user-1", "init-1");
    await clearPresenceMessages(ws);

    broadcastToBoard("board-1", {
      type: "TASK_CREATED",
      boardId: "board-1",
    });

    // Wait past the batch timeout
    await new Promise((r) => setTimeout(r, 200));

    expect(
      (ws as { send: ReturnType<typeof vi.fn> }).send,
    ).not.toHaveBeenCalled();

    removeConnection("board-2", conn);
  });

  it("joins a timed batch already publishing and does not enqueue late presence", async () => {
    const entered = deferred<void>();
    const publishing = deferred<void>();
    const stopEntered = deferred<void>();
    const stopping = deferred<void>();
    const ws = makeFakeWs();
    const conn = addConnection("shutdown-board", ws, "user", "window");
    await clearPresenceMessages(ws);
    const publish = vi
      .spyOn(InMemoryBroadcastAdapter.prototype, "publish")
      .mockImplementation(async () => {
        entered.resolve();
        await publishing.promise;
      });
    const stopAdapter = vi
      .spyOn(InMemoryBroadcastAdapter.prototype, "shutdown")
      .mockImplementation(async () => {
        stopEntered.resolve();
        await stopping.promise;
      });
    try {
      broadcastToBoard("shutdown-board", {
        type: "TASK_UPDATED",
        boardId: "shutdown-board",
      });
      await entered.promise;
      const stopped = shutdownWebSocketAdapter();
      try {
        expect(stopAdapter).not.toHaveBeenCalled();
      } finally {
        publishing.resolve();
        await stopEntered.promise;
        removeConnection("shutdown-board", conn);
        await clearPresenceMessages(ws);
        stopping.resolve();
        await stopped;
      }
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      publish.mockRestore();
      stopAdapter.mockRestore();
    }
  });

  it("warns when called before adapter initialization", async () => {
    await shutdownWebSocketAdapter();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    broadcastToBoard("board-1", {
      type: "TASK_CREATED",
      boardId: "board-1",
    });

    expect(warnSpy).toHaveBeenCalledWith(
      "broadcastToBoard called before adapter initialization",
    );
    warnSpy.mockRestore();
  });
});
