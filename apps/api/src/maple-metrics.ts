import {
  ConfigProvider,
  Context,
  Effect,
  Layer,
  ManagedRuntime,
  Metric,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpMetrics, OtlpSerialization } from "effect/observability";
import { mapleIngestUrl } from "./maple";

function boundMetricsFetch(transport: typeof fetch) {
  // Keep platform-specific fetch properties (Bun's preconnect) intact.
  return new Proxy(transport, {
    async apply(target, _, [input, init]: Parameters<typeof fetch>) {
      const deadline = AbortSignal.timeout(2_000);
      const response = await target(input, {
        ...init,
        signal: init?.signal
          ? AbortSignal.any([init.signal, deadline])
          : deadline,
      });
      // The exporter only uses status and headers. Don't buffer a collector body.
      void response.body?.cancel().catch(() => {});
      return new Response(null, {
        status: response.status,
        headers: response.headers,
      });
    },
  });
}

export function startMapleMetrics(env: NodeJS.ProcessEnv = process.env) {
  const exporter = mapleMetricsExporter(env);
  // Fail closed, and say so without printing a value (a mistyped URL can
  // carry credentials).
  if (
    !exporter &&
    (env.MAPLE_METRICS_URL ||
      env.MAPLE_METRICS_KEY ||
      env.MAPLE_METRICS_ACCESS_CLIENT_ID ||
      env.MAPLE_METRICS_ACCESS_CLIENT_SECRET)
  ) {
    console.warn(
      "[Maple] API request metrics are off: MAPLE_METRICS_URL, MAPLE_METRICS_KEY and the Access pair are missing, partial or not allowed for that URL",
    );
  }
  return exporter;
}

function mapleMetricsExporter(env: NodeJS.ProcessEnv) {
  const key = env.MAPLE_METRICS_KEY?.trim();
  const url = mapleIngestUrl(env.MAPLE_METRICS_URL, "/v1/metrics");
  if (!key || !url) return;

  const accessId = env.MAPLE_METRICS_ACCESS_CLIENT_ID?.trim();
  const accessSecret = env.MAPLE_METRICS_ACCESS_CLIENT_SECRET?.trim();
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (url === "https://maple-ingest.entelechia.cloud/v1/metrics") {
    if (!accessId || !accessSecret) return;
    headers["cf-access-client-id"] = accessId;
    headers["cf-access-client-secret"] = accessSecret;
  } else if (accessId || accessSecret) {
    return;
  }
  const registry = Context.make(Metric.MetricRegistry, new Map());
  const runtime = ManagedRuntime.make(
    OtlpMetrics.layer({
      url,
      headers,
      resource: { serviceName: "kaneo-api" },
      shutdownTimeout: "1 second",
    }).pipe(
      Layer.provide([
        FetchHttpClient.layer.pipe(
          Layer.provide([
            Layer.succeed(FetchHttpClient.RequestInit, { redirect: "error" }),
            Layer.succeed(FetchHttpClient.Fetch, boundMetricsFetch(fetch)),
          ]),
        ),
        OtlpSerialization.layerJson,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
        Layer.succeedContext(registry),
      ]),
    ),
  );
  const requests = Metric.counter("kaneo.api.requests", { incremental: true });
  let failed = false;
  return {
    record(status: number) {
      if (failed) return;
      try {
        const metric = Metric.withAttributes(requests, {
          status_class: `${Math.floor(status / 100)}xx`,
        });
        runtime.runSync(
          Metric.update(metric, 1).pipe(Effect.provide(registry)),
        );
      } catch {
        failed = true;
        console.warn("[Maple] Could not start API metrics exporter");
      }
    },
    async stop() {
      try {
        await runtime.dispose();
      } catch {
        console.warn("[Maple] Could not stop API metrics exporter");
      }
    },
  };
}
