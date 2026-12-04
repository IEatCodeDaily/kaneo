import type { Context } from "hono";
import type { UpgradeWebSocket } from "hono/ws";

// hono/bun reads the Bun global at import time, so it is loaded only on Bun.
// Under vitest (Node) the WebSocket routes still register and answer 426; the
// real upgrade path is proven by tests/bun-runtime, which runs on Bun.
const bun =
  typeof Bun === "undefined"
    ? null
    : (await import("hono/bun")).createBunWebSocket();

// Only createServer() reads this, and that only runs on Bun, so the cast is safe.
export const websocket = bun?.websocket as NonNullable<typeof bun>["websocket"];

export const upgradeWebSocket: UpgradeWebSocket =
  bun?.upgradeWebSocket ??
  ((() => (c: Context) =>
    c.text("WebSocket upgrade needs the Bun runtime", 426)) as never);
