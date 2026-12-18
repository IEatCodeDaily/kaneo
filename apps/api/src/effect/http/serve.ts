import type { Context as EffectContext } from "effect";
import { FileSystem, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import type { Context, Next } from "hono";
import { LabelApiLive } from "./label-group";

/**
 * Dual-serve mount (F2a/KFL-436): the Effect HttpApi face shadows the
 * label contract group INSIDE the Hono chain (mounted in createApp as an
 * api-level middleware after the app-level CORS and cross-site-cookie
 * guards and before the auth middleware), so every request passes the root
 * security/response middleware exactly once, whichever face serves it.
 * Only the 8 declared label routes enter the Effect face — everything
 * else (unknown /api/label/* shapes, Better Auth, ws, MCP, openapi,
 * unmigrated groups) falls through to the Hono routes untouched; an
 * Effect-face failure falls through as well.
 *
 * Byte parity between the faces is pinned by
 * tests/api-integration/label-wire-parity.test.ts, which drives both faces
 * through the real app chain.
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

export const matchesLabelRoute = (request: Request): boolean => {
  const path = new URL(request.url).pathname;
  return LABEL_ROUTES.some(
    ([method, pattern]) => request.method === method && pattern.test(path),
  );
};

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
  context?: EffectContext.Context<never>,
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

export const createLabelDispatchMiddleware = () => {
  return async (c: Context, next: Next): Promise<Response | void> => {
    if (!matchesLabelRoute(c.req.raw)) return next();
    // An Effect failure after dispatch entry is ambiguous: the core may
    // already have committed a mutation, so falling through to Hono would
    // re-run it. Unsafe methods stop here with the handleAppError 500 JSON
    // face; safe methods (reads) fall through.
    try {
      const response = await labelWireHandler(c.req.raw);
      return response;
    } catch (error) {
      console.error("Effect HttpApi face failed:", error);
      if (!["GET", "HEAD", "OPTIONS"].includes(c.req.raw.method)) {
        return new Response(
          JSON.stringify({
            message: "Internal Server Error",
            error: error instanceof Error ? error.message : String(error),
          }),
          {
            status: 500,
            headers: { "content-type": "application/json" },
          },
        );
      }
      return next();
    }
  };
};
