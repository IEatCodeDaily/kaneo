import type { WSContext } from "hono/ws";
import { publishEvent, subscribeToEvent } from "../src/events";
import { startServer } from "../src/index";
import { addConnection, broadcastToBoard } from "../src/ws";
import { InMemoryBroadcastAdapter } from "../src/ws/in-memory-broadcast-adapter";

const signal = process.argv[2] === "SIGINT" ? "SIGINT" : "SIGTERM";
const otherSignal = signal === "SIGTERM" ? "SIGINT" : "SIGTERM";
const boardId = "shutdown-fixture";

// Observe the force-stop call without replacing the actual Bun listener.
Bun.serve = new Proxy(Bun.serve, {
  apply(target, receiver, args) {
    const server: ReturnType<typeof Bun.serve> = Reflect.apply(
      target,
      receiver,
      args,
    );
    const stop = server.stop.bind(server);
    server.stop = (force) => {
      console.log(`fixture:http-stop:${force}`);
      return stop(force);
    };
    return server;
  },
});

// Only the adapter's shutdown fails; publishing stays real.
InMemoryBroadcastAdapter.prototype.shutdown = async () => {
  console.log("fixture:adapter-stop");
  await publishEvent("shutdown-probe", null);
  process.emit(otherSignal, otherSignal);
  throw new Error("fixture:adapter-rejected");
};

await startServer(0);
await subscribeToEvent("shutdown-probe", async () => {
  console.log("fixture:event-listener-still-active");
});
process.prependOnceListener(signal, () => {
  addConnection(
    boardId,
    {
      send(payload: string) {
        if (JSON.parse(payload).type === "TASK_CREATED") {
          console.log("fixture:pending-broadcast-delivered");
        }
      },
    } as WSContext,
    "test-user",
    "test-initiator",
  );
  broadcastToBoard(boardId, { type: "TASK_CREATED", boardId });
});
process.kill(process.pid, signal);
