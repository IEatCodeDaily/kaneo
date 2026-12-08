import { createServer } from "node:http";
import { Effect, Metric } from "effect";
import { expect, it, vi } from "vitest";
import { startMapleMetrics } from "./maple-metrics";
import { deferred } from "./utils/deferred";

it("exports request counts to Maple without request data", async () => {
  const received = deferred<{
    path: string;
    body: string;
    authenticated: boolean;
  }>();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    received.resolve({
      path: req.url ?? "",
      body,
      authenticated: req.headers.authorization === "Bearer fixture-key",
    });
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("missing listener");
  const metrics = startMapleMetrics({
    MAPLE_METRICS_URL: `http://127.0.0.1:${address.port}/v1/metrics`,
    MAPLE_METRICS_KEY: "fixture-key",
  });
  vi.stubEnv("OTEL_RESOURCE_ATTRIBUTES", "host.name=ambient-canary");
  try {
    expect(metrics).toBeDefined();
    Effect.runSync(Metric.update(Metric.counter("unrelated.canary"), 1));
    metrics?.record(200);
    await metrics?.stop();
    const packet = await Promise.race([
      received.promise,
      new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new Error("No OTLP export received")),
          1500,
        ).unref();
      }),
    ]);
    expect(packet.path).toBe("/v1/metrics");
    expect(packet.authenticated).toBe(true);
    expect(JSON.parse(packet.body)).toMatchObject({
      resourceMetrics: [
        {
          resource: {
            attributes: expect.arrayContaining([
              { key: "service.name", value: { stringValue: "kaneo-api" } },
            ]),
          },
          scopeMetrics: [
            {
              metrics: [
                {
                  name: "kaneo.api.requests",
                  sum: {
                    dataPoints: [
                      {
                        asDouble: 1,
                        attributes: [
                          {
                            key: "status_class",
                            value: { stringValue: "2xx" },
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(packet.body).not.toContain("fixture-key");
    expect(packet.body).not.toContain("ambient-canary");
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("does not start without explicit destination and credentials", () => {
  expect(
    startMapleMetrics({
      MAPLE_METRICS_URL: "https://metrics.example/v1/metrics",
    }),
  ).toBeUndefined();
  expect(
    startMapleMetrics({ MAPLE_METRICS_KEY: "fixture-key" }),
  ).toBeUndefined();
});

it("says so, without values, when a partial or refused setting keeps metrics off", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const off = (override: NodeJS.ProcessEnv) =>
    startMapleMetrics({ ...accessFixture, ...override });
  try {
    // Nothing set: off by default, so there is nothing to report.
    expect(startMapleMetrics({})).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();

    expect(off({ MAPLE_METRICS_URL: undefined })).toBeUndefined();
    expect(
      off({ MAPLE_METRICS_ACCESS_CLIENT_SECRET: undefined }),
    ).toBeUndefined();
    expect(
      off({ MAPLE_METRICS_URL: "https://other.example/v1/metrics" }),
    ).toBeUndefined();
    expect(
      off({
        MAPLE_METRICS_URL: "http://metrics.example/v1/metrics",
        MAPLE_METRICS_ACCESS_CLIENT_ID: undefined,
        MAPLE_METRICS_ACCESS_CLIENT_SECRET: undefined,
      }),
    ).toBeUndefined();

    const reported = warn.mock.calls.map(([message]) => message);
    expect(reported).toEqual([
      "[Maple] API request metrics are off: MAPLE_METRICS_URL, MAPLE_METRICS_KEY and the Access pair are missing, partial or not allowed for that URL",
      "[Maple] API request metrics are off: MAPLE_METRICS_URL, MAPLE_METRICS_KEY and the Access pair are missing, partial or not allowed for that URL",
      "[Maple] API request metrics are off: MAPLE_METRICS_URL, MAPLE_METRICS_KEY and the Access pair are missing, partial or not allowed for that URL",
      "[Maple] API request metrics are off: MAPLE_METRICS_URL, MAPLE_METRICS_KEY and the Access pair are missing, partial or not allowed for that URL",
    ]);
    expect(reported.join(" ")).not.toMatch(/example|fixture/);
  } finally {
    warn.mockRestore();
  }
});

it("releases an unfinished collector response before the next export", async () => {
  const first = deferred<void>();
  const released = deferred<void>();
  const second = deferred<void>();
  let requests = 0;
  const server = createServer((request, response) => {
    request.resume();
    if (++requests === 1) {
      response.on("close", () => released.resolve());
      response.writeHead(200, { "Content-Type": "application/json" });
      response.write("{");
      first.resolve();
    } else {
      response.end("{}");
      second.resolve();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const metrics = startMapleMetrics({
    MAPLE_METRICS_URL: `http://127.0.0.1:${port}/v1/metrics`,
    MAPLE_METRICS_KEY: "fixture-key",
  });
  const within = async (promise: Promise<void>, ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    metrics?.record(200);
    expect(await within(first.promise, 14_000), "first export arrived").toBe(
      true,
    );
    expect(
      await within(released.promise, 3_000),
      "collector body released",
    ).toBe(true);
    metrics?.record(201);
    await metrics?.stop();
    expect(await within(second.promise, 1_500), "later export arrived").toBe(
      true,
    );
  } finally {
    server.closeAllConnections();
    await metrics?.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 24_000);

const protectedMetricsUrl = "https://maple-ingest.entelechia.cloud/v1/metrics";
const accessFixture = {
  MAPLE_METRICS_URL: protectedMetricsUrl,
  MAPLE_METRICS_KEY: "fixture-key",
  MAPLE_METRICS_ACCESS_CLIENT_ID: "fixture-id",
  MAPLE_METRICS_ACCESS_CLIENT_SECRET: "fixture-secret",
};

it("sends separate Maple and Access credentials to the protected metrics route", async () => {
  // The Bun-aware `typeof fetch` also requires a `preconnect` property.
  const outbound = vi.fn<
    (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  >(async () => new Response("{}"));
  vi.stubGlobal("fetch", outbound);
  try {
    const metrics = startMapleMetrics(accessFixture);
    metrics?.record(200);
    await metrics?.stop();
    expect(outbound).toHaveBeenCalledTimes(1);
    const [target, init] = outbound.mock.calls[0] ?? [];
    expect(String(target)).toBe(protectedMetricsUrl);
    expect(init?.redirect).toBe("error");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer fixture-key");
    expect(headers.get("CF-Access-Client-Id")).toBe("fixture-id");
    expect(headers.get("CF-Access-Client-Secret")).toBe("fixture-secret");
    expect(String(init?.body)).not.toContain("fixture-secret");
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  { MAPLE_METRICS_ACCESS_CLIENT_ID: undefined },
  { MAPLE_METRICS_ACCESS_CLIENT_SECRET: " " },
  { MAPLE_METRICS_URL: "https://other.example/v1/metrics" },
  { MAPLE_METRICS_URL: "https://maple-ingest.entelechia.cloud:444/v1/metrics" },
  { MAPLE_METRICS_URL: "http://127.0.0.1:8888/v1/metrics" },
])("refuses missing or misdirected Access credentials: %j", (override) => {
  expect(startMapleMetrics({ ...accessFixture, ...override })).toBeUndefined();
});

it.each([
  "not a URL",
  "http://metrics.example/v1/metrics",
  "https://user:pass@metrics.example/v1/metrics",
  "https://metrics.example/v1/metrics?key=value",
  "https://metrics.example/v1/metrics#fragment",
  "https://metrics.example/v1/metrics?",
  "https://metrics.example/v1/metrics#",
  "https://maple-ingest.entelechia.cloud/v1/metrics?",
  "https://maple-ingest.entelechia.cloud/v1/metrics#",
  "https://metrics.example/v1/events",
])("rejects unsafe metrics URL %s", (url) => {
  expect(
    startMapleMetrics({
      MAPLE_METRICS_URL: url,
      MAPLE_METRICS_KEY: "fixture-key",
    }),
  ).toBeUndefined();
});

it("does not forward the metrics key to a redirect target", async () => {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(request.url ?? "");
    request.resume();
    if (request.url === "/v1/metrics") {
      response.writeHead(307, { Location: "/unexpected" });
    }
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("missing listener");
    const metrics = startMapleMetrics({
      MAPLE_METRICS_URL: `http://127.0.0.1:${address.port}/v1/metrics`,
      MAPLE_METRICS_KEY: "fixture-key",
    });
    metrics?.record(200);
    await metrics?.stop();
    expect(seen).toContain("/v1/metrics");
    expect(seen).not.toContain("/unexpected");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
