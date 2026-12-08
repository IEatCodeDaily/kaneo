import { afterEach, describe, expect, it, vi } from "vitest";
import {
  drainEventHandlers,
  eventContext,
  publishEvent,
  shutdownEventBus,
  subscribeToEvent,
} from "../../../apps/api/src/events/index";
import { deferred } from "../../../apps/api/src/utils/deferred";

describe("publishEvent / subscribeToEvent", () => {
  afterEach(() => {
    shutdownEventBus();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("exports only the fixed task-created event, without task or user data", async () => {
    vi.stubEnv("MAPLE_EVENTS_URL", "https://ingest.example.test/v1/events");
    vi.stubEnv("MAPLE_EVENTS_KEY", "fixture-key");
    const send = vi.fn(async () => Response.json({ accepted: 1 }));
    vi.stubGlobal("fetch", send);

    await publishEvent("task.updated", {});
    await publishEvent("task.created", {
      title: "private title",
      userId: "private user",
      organizationId: "private organization",
    });

    expect(send).toHaveBeenCalledExactlyOnceWith(
      "https://ingest.example.test/v1/events",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        // The key travels in the Authorization header only: never in the URL or body.
        headers: {
          authorization: "Bearer fixture-key",
          "content-type": "application/x-ndjson",
        },
        body: '{"name":"task_created","service_name":"kaneo-api"}\n',
      }),
    );
  });

  it("warns once, without values, when only half of the events pair is set", async () => {
    vi.stubEnv(
      "MAPLE_EVENTS_URL",
      "https://user:secret@ingest.example.test/v1/events",
    );
    const send = vi.fn(async () => Response.json({ accepted: 1 }));
    vi.stubGlobal("fetch", send);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await publishEvent("task.created", {});
      await publishEvent("task.created", {});
      expect(send).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toBe(
        "[Maple] Product events are off: MAPLE_EVENTS_URL and MAPLE_EVENTS_KEY are missing, partial or the URL is not an HTTPS /v1/events address",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("warns without exposing the response when Maple accepts no event", async () => {
    vi.stubEnv("MAPLE_EVENTS_URL", "https://ingest.example.test/v1/events");
    vi.stubEnv("MAPLE_EVENTS_KEY", "fixture-key");
    vi.stubGlobal("fetch", async () =>
      Response.json({ accepted: 0, detail: "private detail" }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await publishEvent("task.created", {});
      await vi.waitFor(() => {
        expect(warn).toHaveBeenCalledExactlyOnceWith(
          "[Maple] Product event was not accepted",
        );
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("rejects an oversized Maple receipt even when it reports one accepted event", async () => {
    vi.stubEnv("MAPLE_EVENTS_URL", "https://ingest.example.test/v1/events");
    vi.stubEnv("MAPLE_EVENTS_KEY", "fixture-key");
    const encoder = new TextEncoder();
    const cancel = vi.fn();
    const end = deferred<void>();
    const receipt = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(" ".repeat(4_096)));
        controller.enqueue(encoder.encode('{"accepted":1}'));
        await end.promise;
        if (!cancel.mock.calls.length) controller.close();
      },
      cancel,
    });
    vi.stubGlobal("fetch", async () => new Response(receipt));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await publishEvent("task.created", {});
      await vi.waitFor(() => {
        expect(cancel).toHaveBeenCalledOnce();
        expect(warn).toHaveBeenCalledExactlyOnceWith(
          "[Maple] Could not send product event",
        );
      });
    } finally {
      end.resolve();
      warn.mockRestore();
    }
  });

  it("does not hold the shutdown drain on a stalled Maple events collector", async () => {
    vi.stubEnv("MAPLE_EVENTS_URL", "https://ingest.example.test/v1/events");
    vi.stubEnv("MAPLE_EVENTS_KEY", "fixture-key");
    const stalled = deferred<Response>();
    vi.stubGlobal("fetch", () => stalled.promise);
    try {
      await publishEvent("task.created", {});
      // Best-effort telemetry must not be part of the core work drain.
      await expect(
        Promise.race([
          drainEventHandlers().then(() => "drained"),
          new Promise((resolve) => setTimeout(() => resolve("held"), 200)),
        ]),
      ).resolves.toBe("drained");
    } finally {
      stalled.resolve(Response.json({ accepted: 1 }));
    }
  });

  it("delivers event data to a subscriber", async () => {
    const received: unknown[] = [];

    await subscribeToEvent("test.event", async (data) => {
      received.push(data);
    });

    await publishEvent("test.event", { foo: "bar" });

    // EventEmitter is synchronous so handler runs inline
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ foo: "bar" });
  });

  it("attaches initiatorId from eventContext store", async () => {
    const received: Array<{ initiatorId?: string }> = [];

    await subscribeToEvent<{ initiatorId?: string }>(
      "test.initiator",
      async (data) => {
        received.push(data);
      },
    );

    await eventContext.run({ initiatorId: "user-abc" }, async () => {
      await publishEvent("test.initiator", { taskId: "t1" });
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      taskId: "t1",
      initiatorId: "user-abc",
    });
  });

  it("sets initiatorId to undefined when no eventContext store exists", async () => {
    const received: Array<{ initiatorId?: string }> = [];

    await subscribeToEvent<{ initiatorId?: string }>(
      "test.no-context",
      async (data) => {
        received.push(data);
      },
    );

    await publishEvent("test.no-context", { taskId: "t2" });

    expect(received).toHaveLength(1);
    expect(received[0]?.initiatorId).toBeUndefined();
  });

  it("does not deliver events to unrelated subscribers", async () => {
    const received: unknown[] = [];

    await subscribeToEvent("other.event", async (data) => {
      received.push(data);
    });

    await publishEvent("test.unrelated", { value: 1 });

    expect(received).toHaveLength(0);
  });

  it("handles non-object data without attaching initiatorId", async () => {
    const received: unknown[] = [];

    await subscribeToEvent("test.primitive", async (data) => {
      received.push(data);
    });

    await publishEvent("test.primitive", "just a string");

    expect(received).toHaveLength(1);
    expect(received[0]).toBe("just a string");
  });

  it("shutdownEventBus removes all listeners", async () => {
    const received: unknown[] = [];

    await subscribeToEvent("test.shutdown", async (data) => {
      received.push(data);
    });

    shutdownEventBus();
    await publishEvent("test.shutdown", { after: true });

    expect(received).toHaveLength(0);
  });
});
