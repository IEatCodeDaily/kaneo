import { FileSystem, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import { ColumnApiLive } from "./column-group";
import { buildGroupApi, type GroupSpec } from "./group-factory";
import { LabelApiLive } from "./label-group";

/**
 * The Effect HttpApi faces (F2a/KFL-436, F2b/KFL-437, C1b): plain web
 * handlers that app-fetch.ts dispatches to. Since D1 the Hono chain they
 * were shadowed inside is gone; these handlers are the only face.
 *
 * Byte parity of what they answer is pinned by the wire-parity integration
 * suites, which drive them through the real app chain.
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
