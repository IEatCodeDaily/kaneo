import type { Context as EffectContext } from "effect";
import { FileSystem, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import type { Context, Next } from "hono";
import { handleAppError } from "../../on-error";
import { ColumnApiLive } from "./column-group";
import { LabelApiLive } from "./label-group";

/**
 * Dual-serve mount (F2a/KFL-436, F2b/KFL-437): the Effect HttpApi faces
 * shadow their contract groups INSIDE the Hono chain (mounted in createApp
 * as api-level dispatch middlewares after the app-level CORS and
 * cross-site-cookie guards and before the auth middleware), so every
 * request passes the root security/response middleware exactly once,
 * whichever face serves it. Only the declared routes of each group enter
 * the Effect face — everything else (unknown group shapes, Better Auth,
 * ws, MCP, openapi, unmigrated groups) falls through to the Hono routes
 * untouched; an Effect-face failure falls through as well (reads) or stops
 * at the dispatcher (unsafe methods — a Hono re-run could duplicate a
 * committed mutation).
 *
 * Byte parity between the faces is pinned by the wire-parity integration
 * suites, which drive both faces through the real app chain.
 */

// Route tables in match precedence order (prefix routes before /:id).
const LABEL_ROUTES: readonly (readonly [string, RegExp])[] = [
  ["GET", /^\/api\/label\/task\/([^/]+)$/],
  ["GET", /^\/api\/label\/organization\/([^/]+)$/],
  ["POST", /^\/api\/label$/],
  ["GET", /^\/api\/label\/([^/]+)$/],
  ["PUT", /^\/api\/label\/([^/]+)\/task$/],
  ["DELETE", /^\/api\/label\/([^/]+)\/task$/],
  ["PUT", /^\/api\/label\/([^/]+)$/],
  ["DELETE", /^\/api\/label\/([^/]+)$/],
];

const COLUMN_ROUTES: readonly (readonly [string, RegExp])[] = [
  ["GET", /^\/api\/column\/([^/]+)$/],
  ["POST", /^\/api\/column\/([^/]+)$/],
  ["PUT", /^\/api\/column\/reorder\/([^/]+)$/],
  ["PUT", /^\/api\/column\/([^/]+)$/],
  ["DELETE", /^\/api\/column\/([^/]+)$/],
];

const matchesAny = (routes: readonly (readonly [string, RegExp])[]) => {
  return (request: Request): boolean => {
    const path = new URL(request.url).pathname;
    return routes.some(
      ([method, pattern]) => request.method === method && pattern.test(path),
    );
  };
};

export const matchesLabelRoute = matchesAny(LABEL_ROUTES);
export const matchesColumnRoute = matchesAny(COLUMN_ROUTES);

/**
 * HttpApiBuilder.layer requires the server-side platform services (Etag
 * Generator, FileSystem, HttpPlatform, Path) that a real server layer
 * would provide; the web handler replaces the server, so provide the
 * platform equivalents here. No migrated route touches file responses, so
 * a no-op FileSystem is sufficient.
 */
const WebPlatformLive = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Etag.layerWeak,
  HttpPlatform.layer,
).pipe(Layer.provide(FileSystem.layerNoop({})));

type WireHandler = (
  request: Request,
  context?: EffectContext.Context<never>,
) => Promise<Response>;

const wireHandlers = new Map<unknown, WireHandler>();

const buildWireHandler = async <R>(
  apiLayer: Layer.Layer<never, never, R>,
): Promise<WireHandler> => {
  const web = HttpRouter.toWebHandler(
    Layer.provide(apiLayer, WebPlatformLive),
    { disableLogger: true },
  );
  await web.ready();
  return web.handler;
};

const wireHandlerFor = async <R>(
  apiLayer: Layer.Layer<never, never, R>,
): Promise<WireHandler> => {
  let handler = wireHandlers.get(apiLayer as object);
  if (!handler) {
    handler = await buildWireHandler(apiLayer);
    wireHandlers.set(apiLayer as object, handler);
  }
  return handler;
};

/** The Effect HttpApi face of the label group, as a web handler. */
export const labelWireHandler = async (request: Request): Promise<Response> =>
  (await wireHandlerFor(LabelApiLive))(request);

/** The Effect HttpApi face of the column group, as a web handler. */
export const columnWireHandler = async (request: Request): Promise<Response> =>
  (await wireHandlerFor(ColumnApiLive))(request);

/**
 * Dispatch middleware for one Effect-face group: on a matched route, serve
 * from the Effect face; an ambiguous Effect failure (thrown or a response
 * without the face marker — Effect v4 converts in-request defects into
 * Responses) never falls through for unsafe methods, because the Hono
 * re-run could duplicate a committed mutation. Reads fall through (no side
 * effects to duplicate).
 */
export const createWireDispatchMiddleware =
  (
    matches: (request: Request) => boolean,
    serve: (request: Request) => Promise<Response>,
  ) =>
  async (c: Context, next: Next): Promise<Response | undefined> => {
    if (!matches(c.req.raw)) {
      await next();
      return undefined;
    }
    let thrown: unknown;
    let response: Response | undefined;
    try {
      response = await serve(c.req.raw);
    } catch (error) {
      thrown = error;
    }
    const failed =
      thrown !== undefined ||
      response === undefined ||
      !response.headers.get("x-kaneo-face");
    if (!failed) return response;
    console.error("Effect HttpApi face failed:", thrown ?? "unmarked response");
    if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      await next();
      return undefined;
    }
    return handleAppError(
      (thrown as Error | undefined) ??
        new Error("Effect HttpApi face failed before a face response"),
      c,
    );
  };
