import { startServer } from "../src/index";
import { broadcastToBoard } from "../src/ws";
import { RedisBroadcastAdapter } from "../src/ws/redis-broadcast-adapter";

const signal = process.argv[2] === "SIGINT" ? "SIGINT" : "SIGTERM";
const alreadyPublishing = process.argv[3] === "in-flight";
const failedBeforeSignal = process.argv[3] === "before-signal";
const failureStarted = Promise.withResolvers<void>();
const rejectFailure = Promise.withResolvers<void>();
const siblingSettled = Promise.withResolvers<void>();
const boardId = "shutdown-publish-fixture";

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

// Select the real Redis adapter at boot without contacting a Redis server.
process.env.REDIS_URL = "redis://127.0.0.1:1";
RedisBroadcastAdapter.prototype.subscribe = async () => {};
RedisBroadcastAdapter.prototype.shutdown = async () => {
  console.log("fixture:adapter-stop");
};
RedisBroadcastAdapter.prototype.publish = async ({ message }) => {
  if (message.taskId === "bad") {
    console.log("fixture:bad-started");
    failureStarted.resolve();
    if (alreadyPublishing) await rejectFailure.promise;
    throw new Error("fixture:publish-rejected");
  }
  rejectFailure.resolve();
  await Bun.sleep(40);
  console.log("fixture:sibling-settled");
  siblingSettled.resolve();
};

await startServer(0);
const publish = (taskId: string) =>
  broadcastToBoard(boardId, { type: "TASK_CREATED", boardId, taskId });
if (failedBeforeSignal) {
  publish("bad");
  publish("good");
  await siblingSettled.promise;
} else {
  if (alreadyPublishing) {
    publish("bad");
    await failureStarted.promise;
  }
  process.prependOnceListener(signal, () => {
    if (!alreadyPublishing) publish("bad");
    publish("good");
  });
}
process.kill(process.pid, signal);
