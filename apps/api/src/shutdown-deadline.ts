import { deferred } from "./utils/deferred";

// Bound the wait only. The shutdown caller owns any forced teardown.
export async function withShutdownDeadline<T>(
  operation: () => Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  const { promise, reject } = deferred<never>();
  const timer = setTimeout(() => reject(new Error(message)), ms);
  try {
    return await Promise.race([operation(), promise]);
  } finally {
    clearTimeout(timer);
  }
}
