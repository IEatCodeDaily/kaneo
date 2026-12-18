import type { Context as EffectContext } from "effect";
import { FileSystem, Layer, Path } from "effect";
import { Etag, HttpPlatform, HttpRouter } from "effect/http";
import { handleAppError } from "../../on-error";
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
    // re-run it. Effect v4 web handlers convert in-request defects into
    // Responses rather than rejections — a matched-route response WITHOUT
    // the face marker is exactly such a framework-level failure. Policy:
    // unsafe methods stop at the dispatcher with the app's real error face
    // (handleAppError: Sentry + tagged mapping + JSON 500); reads fall
    // through to Hono (no side effects to duplicate).
    let thrown: unknown;
    let response: Response | undefined;
    try {
      response = await labelWireHandler(c.req.raw);
    } catch (error) {
      thrown = error;
    }
    const failed =
      thrown !== undefined ||
      response === undefined ||
      !response.headers.get("x-kaneo-face");
    if (!failed) return response;
    console.error(
      "Effect HttpApi face failed:",
      thrown ?? "unmarked response",
    );
    if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      return next();
    }
    return handleAppError(
      (thrown as Error | undefined) ??
        new Error("Effect HttpApi face failed before a face response"),
      c,
    );
  };
};
