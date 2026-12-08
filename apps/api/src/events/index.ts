import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { trackTaskCreated } from "../maple";

const EVENTS = new EventEmitter();
EVENTS.setMaxListeners(100);
const pendingHandlers = new Set<Promise<void>>();
export const eventContext = new AsyncLocalStorage<{ initiatorId: string }>();

export type EventPayload<T = unknown> = {
  type: string;
  data: T;
  timestamp: string;
};

export async function drainEventHandlers(): Promise<void> {
  // A subscriber may publish another event (e.g. notification.created).
  while (pendingHandlers.size > 0) {
    await Promise.allSettled(pendingHandlers);
  }
}

export function shutdownEventBus(): void {
  EVENTS.removeAllListeners();
}

function track(promise: Promise<void>) {
  pendingHandlers.add(promise);
  const settled = () => pendingHandlers.delete(promise);
  void promise.then(settled, settled);
}

export async function publishEvent(
  eventType: string,
  data: unknown,
): Promise<void> {
  let enhancedData = null;
  if (typeof data === "object" && data !== null) {
    const store = eventContext.getStore();
    enhancedData = { ...data, initiatorId: store?.initiatorId };
  }

  const payload: EventPayload = {
    type: eventType,
    data: enhancedData || data,
    timestamp: new Date().toISOString(),
  };

  try {
    EVENTS.emit(eventType, payload);
    if (eventType === "task.created") track(trackTaskCreated());
  } catch (error) {
    console.error("Failed to publish event:", error);
    throw error;
  }
}

export async function subscribeToEvent<T>(
  eventType: string,
  handler: (data: T) => Promise<void>,
): Promise<void> {
  try {
    const invoke = async (payload: EventPayload<T>) => {
      try {
        await handler(payload.data);
      } catch (error) {
        console.error(`Error processing event ${eventType}:`, error);
      }
    };
    EVENTS.on(eventType, (payload: EventPayload<T>) => track(invoke(payload)));
  } catch (error) {
    console.error("Failed to subscribe to event:", error);
    throw error;
  }
}
