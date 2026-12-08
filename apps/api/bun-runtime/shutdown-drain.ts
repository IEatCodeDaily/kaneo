import { startServer } from "../src/index";
import { InMemoryBroadcastAdapter } from "../src/ws/in-memory-broadcast-adapter";

let port = 0;
Bun.serve = new Proxy(Bun.serve, {
  apply(target, receiver, args) {
    const server: ReturnType<typeof Bun.serve> = Reflect.apply(
      target,
      receiver,
      args,
    );
    if (server.port === undefined) throw new Error("no TCP port");
    port = server.port;
    const stop = server.stop.bind(server);
    server.stop = (force) => {
      process.send?.(`http-stop:${force}`);
      return stop(force);
    };
    return server;
  },
});

const originalLog = console.log;
console.log = (...args) => {
  originalLog(...args);
  if (args[0] === "🛑 Shutting down gracefully...") {
    process.send?.("shutdown-started");
  }
};

const finishAdapter = Promise.withResolvers<void>();
process.on("message", (message) => {
  if (message === "finish-adapter") finishAdapter.resolve();
});
const stopAdapter = InMemoryBroadcastAdapter.prototype.shutdown;
InMemoryBroadcastAdapter.prototype.shutdown = async function () {
  process.send?.("adapter-stop");
  await finishAdapter.promise;
  await stopAdapter.call(this);
};

await startServer(0);
process.send?.(port);
