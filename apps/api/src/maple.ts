export function mapleIngestUrl(value: string | undefined, path: string) {
  const url = value && URL.parse(value);
  if (
    !url ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== path ||
    // An empty "?" or "#" leaves search/hash empty but stays in href.
    url.href !== url.origin + url.pathname
  )
    return;
  return url.href;
}

async function readEventReceipt(body: ReadableStream<Uint8Array> | null) {
  if (!body) throw new Error("Missing Maple event receipt");
  const bytes = new Uint8Array(4_096);
  const reader = body.getReader();
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.byteLength > bytes.length - length) {
        throw new Error("Maple event receipt too large");
      }
      bytes.set(chunk.value, length);
      length += chunk.value.byteLength;
    }
    const receipt: { accepted?: number } | null = JSON.parse(
      new TextDecoder().decode(bytes.subarray(0, length)),
    );
    return receipt?.accepted;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

let inFlight = 0;
let reportedOff = false;

export async function trackTaskCreated() {
  const url = mapleIngestUrl(process.env.MAPLE_EVENTS_URL, "/v1/events");
  const key = process.env.MAPLE_EVENTS_KEY?.trim();
  if (!url || !key) {
    // Fail closed, and say so once without printing a value (a mistyped URL
    // can carry credentials).
    if (!reportedOff && (process.env.MAPLE_EVENTS_URL || key)) {
      reportedOff = true;
      console.warn(
        "[Maple] Product events are off: MAPLE_EVENTS_URL and MAPLE_EVENTS_KEY are missing, partial or the URL is not an HTTPS /v1/events address",
      );
    }
    return;
  }
  // ponytail: best-effort events, drop on saturation; add a bounded durable queue if delivery becomes a requirement.
  if (inFlight >= 32) return;
  inFlight++;
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(2_000),
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/x-ndjson",
      },
      body: '{"name":"task_created","service_name":"kaneo-api"}\n',
    });
    if (!response.ok) {
      await response.body?.cancel();
      console.warn("[Maple] Product event rejected", response.status);
      return;
    }
    if ((await readEventReceipt(response.body)) !== 1)
      console.warn("[Maple] Product event was not accepted");
  } catch {
    console.warn("[Maple] Could not send product event");
  } finally {
    inFlight--;
  }
}
