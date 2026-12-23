import { FileSystem, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import type { Context, Next } from "hono";
import { handleAppError } from "../../on-error";
import { ColumnApiLive } from "./column-group";
import { buildGroupApi, type GroupSpec } from "./group-factory";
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

// Route tables in match precedence order (prefix routes before /:id). A
// parameter is what the Effect router accepts, as in group-factory's regexFor:
// no `;` (it would cut the id there) and at most 100 characters.
const LABEL_ROUTES: readonly (readonly [string, RegExp])[] = [
  ["GET", /^\/api\/label\/task\/([^/;]{1,100})$/],
  ["GET", /^\/api\/label\/organization\/([^/;]{1,100})$/],
  ["POST", /^\/api\/label$/],
  ["GET", /^\/api\/label\/([^/;]{1,100})$/],
  ["PUT", /^\/api\/label\/([^/;]{1,100})\/task$/],
  ["DELETE", /^\/api\/label\/([^/;]{1,100})\/task$/],
  ["PUT", /^\/api\/label\/([^/;]{1,100})$/],
  ["DELETE", /^\/api\/label\/([^/;]{1,100})$/],
];

const COLUMN_ROUTES: readonly (readonly [string, RegExp])[] = [
  ["GET", /^\/api\/column\/([^/;]{1,100})$/],
  ["POST", /^\/api\/column\/([^/;]{1,100})$/],
  ["PUT", /^\/api\/column\/reorder\/([^/;]{1,100})$/],
  ["PUT", /^\/api\/column\/([^/;]{1,100})$/],
  ["DELETE", /^\/api\/column\/([^/;]{1,100})$/],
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

// Effect's router ignores letter case by default, so an id spelled CLEAR-ALL
// would run /clear-all instead of /:id.
const WEB_HANDLER_OPTIONS = {
  disableLogger: true,
  routerConfig: { caseSensitive: true },
} as const;

type WireHandler = (request: Request) => Promise<Response>;

let labelWireHandlerCache: WireHandler | undefined;
let columnWireHandlerCache: WireHandler | undefined;

const buildLabelWireHandler = async (): Promise<WireHandler> => {
  const web = HttpRouter.toWebHandler(
    Layer.provide(LabelApiLive, WebPlatformLive),
    WEB_HANDLER_OPTIONS,
  );
  await web.ready();
  return web.handler as WireHandler;
};

const buildColumnWireHandler = async (): Promise<WireHandler> => {
  const web = HttpRouter.toWebHandler(
    Layer.provide(ColumnApiLive, WebPlatformLive),
    WEB_HANDLER_OPTIONS,
  );
  await web.ready();
  return web.handler as WireHandler;
};

/** The Effect HttpApi face of the label group, as a web handler. */
export const labelWireHandler = async (request: Request): Promise<Response> => {
  labelWireHandlerCache ??= await buildLabelWireHandler();
  return labelWireHandlerCache(request);
};

/** The Effect HttpApi face of the column group, as a web handler. */
export const columnWireHandler = async (
  request: Request,
): Promise<Response> => {
  columnWireHandlerCache ??= await buildColumnWireHandler();
  return columnWireHandlerCache(request);
};

/**
 * Factory-group faces (F2-final): one lazy handler + matcher per declared
 * GroupSpec. The per-group live layer is built once, exactly like the
 * concrete label/column faces above.
 */
const factoryGroups = new Map<
  string,
  {
    matches: (request: Request) => boolean;
    serve: (request: Request) => Promise<Response>;
  }
>();

export const registerFactoryGroup = (
  spec: GroupSpec,
): {
  matches: (request: Request) => boolean;
  serve: (request: Request) => Promise<Response>;
} => {
  const existing = factoryGroups.get(spec.id);
  if (existing) return existing;
  const built = buildGroupApi(spec);
  let handlerCache: WireHandler | undefined;
  const entry = {
    matches: built.matches,
    serve: async (request: Request): Promise<Response> => {
      // Root endpoints bypass the effect router (their registration is
      // unmatchable); the direct dispatch replays the identical chain.
      const direct = built.serveRoot
        ? await built.serveRoot(request)
        : undefined;
      if (direct) {
        return direct;
      }
      handlerCache ??= await (async () => {
        const web = HttpRouter.toWebHandler(
          Layer.provide(
            built.live as Layer.Layer<never, never, never>,
            WebPlatformLive,
          ),
          WEB_HANDLER_OPTIONS,
        );
        await web.ready();
        return web.handler as WireHandler;
      })();
      return handlerCache(request);
    },
  };
  factoryGroups.set(spec.id, entry);
  return entry;
};

/**
 * The browser cancelled the request: Effect answers 499 without the face
 * marker. Nobody is waiting for the answer and nothing failed; a write that
 * already started runs to its end.
 */
export const isCancelled = (request: Request, response: Response): boolean =>
  response.status === 499 && request.signal.aborted;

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
    if (!failed || (response && isCancelled(c.req.raw, response)))
      return response;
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
