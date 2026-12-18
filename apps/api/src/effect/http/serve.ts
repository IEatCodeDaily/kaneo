import { type Context, FileSystem, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import { LabelApiLive } from "./label-group";

/**
 * Dual-serve mount (F2a/KFL-436): the Effect HttpApi face shadows the
 * label contract group inside the existing Bun.serve fetch chain. The
 * matcher dispatches ONLY the declared label routes to the Effect face —
 * every other request (including unknown /api/label/* shapes, Better Auth,
 * ws, MCP, openapi, unmigrated groups) falls through to the Hono app
 * untouched, so no 404-face can diverge. A failure inside the Effect face
 * falls back to Hono as well: the shadow can never take the API down.
 *
 * Byte parity between the faces is pinned by
 * tests/api-integration/label-wire-parity.test.ts.
 */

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

const matchesLabelRoute = (request: Request): boolean => {
  const path = new URL(request.url).pathname;
  return LABEL_ROUTES.some(
    ([method, pattern]) => request.method === method && pattern.test(path),
  );
};

export type ServeFallback = (
  request: Request,
  server?: unknown,
) => Response | Promise<Response>;

/**
 * HttpApiBuilder.layer requires the server-side platform services (Etag
 * Generator, FileSystem, HttpPlatform, Path) that a real server layer
 * would provide; the web handler replaces the server, so provide the
 * platform equivalents here. No label route touches file responses, so a
 * no-op FileSystem is sufficient.
 */
const WebPlatformLive = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Etag.layerWeak,
  HttpPlatform.layer,
).pipe(Layer.provide(FileSystem.layerNoop({})));

type WireHandler = (
  request: Request,
  context?: Context.Context<never>,
) => Promise<Response>;

let wireHandler: WireHandler | undefined;

const buildWireHandler = async (): Promise<WireHandler> => {
  const web = HttpRouter.toWebHandler(
    Layer.provide(LabelApiLive, WebPlatformLive),
    { disableLogger: true },
  );
  await web.ready();
  return web.handler;
};

/** The Effect HttpApi face of the label group, as a web handler. */
export const labelWireHandler = async (request: Request): Promise<Response> => {
  let handler = wireHandler;
  if (!handler) {
    handler = await buildWireHandler();
    wireHandler = handler;
  }
  return handler(request);
};

export const createDualServeHandler = (fallback: ServeFallback) => {
  return async (request: Request, server?: unknown): Promise<Response> => {
    if (!matchesLabelRoute(request)) return fallback(request, server);
    try {
      return await labelWireHandler(request);
    } catch (error) {
      console.error("Effect HttpApi face failed; falling back to Hono:", error);
      return fallback(request, server);
    }
  };
};
