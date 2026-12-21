import type { Effect } from "effect";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type * as v from "valibot";
import { eventContext } from "../../events";
import { handleAppError } from "../../on-error";
import { authenticateApiRequest } from "../../utils/authenticate-api-request";
import { organizationAccessMiddleware } from "../../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../../utils/require-organization-permission";
import { runRoute } from "../route";
import {
  JSON_BODY_CONTENT_TYPE,
  wireJson,
  wireValidationFailure,
} from "./wire";

/**
 * Dual-serve wire executor for one contract-group endpoint (F2a/KFL-436, F2b/KFL-437).
 *
 * Replays the Hono face's middleware chain against a structural Context
 * shim so BOTH faces run the SAME auth/access/permission implementations:
 * authenticateApiRequest -> route validation -> organizationAccess ->
 * requireOrganizationPermission -> runRoute(core). Every failure face is
 * rendered by the same constructors as the Hono face (see wire.ts), and
 * the wire-parity integration suites pin the byte equality.
 *
 * The shim only implements the Context surface those four functions use
 * (get/set + req.header/query/param/json); the cast at the call boundary
 * keeps the real implementations untouched.
 */

type HonoContextShim = {
  readonly vars: Map<string, unknown>;
  readonly context: Context;
};

type WireContext = ReturnType<typeof makeWireContext>["context"];

const makeWireContext = (
  request: Request,
  params: Record<string, string>,
  readBody: () => Promise<unknown>,
): HonoContextShim => {
  const vars = new Map<string, unknown>();
  const context = {
    get: (key: string) => vars.get(key),
    set: (key: string, value: unknown) => {
      vars.set(key, value);
    },
    req: {
      raw: request,
      method: request.method,
      header: (name: string) => request.headers.get(name) ?? undefined,
      query: (key: string) =>
        new URL(request.url).searchParams.get(key) ?? undefined,
      param: (key: string) => params[key],
      json: () => readBody(),
    },
    // app.onError(handleAppError) renders unhandled errors through c.json;
    // wireJson is the byte-parity replica of hono's Context#json.
    json: (object: unknown, status?: number) => wireJson(object, status ?? 200),
  };
  return { vars, context: context as unknown as Context };
};

const next = () => Promise.resolve();

export type WireEndpointConfig = {
  params: Record<string, string>;
  /** Valibot schema for the JSON body; the executor validates with the
   * hono standard-validator and replays its failure face. */
  bodySchema?: v.GenericSchema | undefined;
  /** Valibot schema for the query string (hono validator("query", ...));
   * validated after authn, before the body, producing the same failure
   * face. The validated value reaches the core as `query`. */
  querySchema?: v.GenericSchema | undefined;
  orgSources: Parameters<typeof organizationAccessMiddleware>[0]["sources"];
  /** inlineFaces replay for the promoted task-relation endpoints. */
  orgInline?: boolean | undefined;
  /** false = the Hono face mounts no organization middleware here (e.g.
   * user-scoped avatar routes); the executor then skips it too. */
  orgAccess?: boolean | undefined;
  permission?: Record<string, string[]>;
  /** Feature guards replaying the hono face's group-level `.use()`
   * middleware (e.g. assertTablesEnabled keyed off the organizationId
   * param): run after authn, BEFORE validation, in array order — the
   * hono chain's exact position. Thrown HTTPExceptions render through
   * handleAppError (404 feature-disabled faces survive). */
  preGuards?: Array<(params: Record<string, string>) => Promise<void>>;
  /** Replay the hono face's bare empty success (new Response(null,
   * {status: 204})) instead of JSON-rendering the core result. */
  emptyResponse?: true;
  /** Async probe run in the HANDLER-BODY position: after authn, org
   * access, permission, and validation, but BEFORE runRoute. Rejections
   * reach handleAppError directly (JSON 500 like the hono face's
   * app.onError), never as runRoute defects (plain-text 500). The result
   * reaches the core as `probeResult`. */
  probe?: (inputs: {
    params: Record<string, string>;
    userId: string;
    organizationId: string;
    context: Context;
    request: Request;
  }) => Promise<unknown>;
  core: (inputs: {
    params: Record<string, string>;
    body: Record<string, unknown>;
    userId: string;
    organizationId: string;
    /** The validated query object (querySchema), {} when absent. */
    query: Record<string, unknown>;
    /** The raw request - for cores that read query strings. */
    request: Request;
    /** The raw hono-context shim (user/userEmail set by authn). */
    context: WireContext;
    /** The probe hook's resolved value (undefined without a probe). */
    probeResult: unknown;
  }) => Effect.Effect<unknown, unknown, never>;
};

/** hono/validator's malformed-json face, verbatim. */
const malformedJsonException = () =>
  new HTTPException(400, {
    message: "Malformed JSON in request body",
  });

/**
 * hono's query parser (utils/url.js tryDecode/_decodeURI/_getQueryParam),
 * verbatim - the executor's query replay must parse EXACTLY like the hono
 * Context so validation-failure data bytes, duplicate-key arrays,
 * empty-name skipping, and prototype-key behavior match byte-for-byte.
 */
const tryDecode = (str: string, decoder: (input: string) => string): string => {
  try {
    return decoder(str);
  } catch {
    return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
      try {
        return decoder(match);
      } catch {
        return match;
      }
    });
  }
};

const decodeQueryValue = (raw: string): string => {
  let value = raw;
  if (!/[%+]/.test(value)) {
    return value;
  }
  if (value.indexOf("+") !== -1) {
    value = value.replace(/\+/g, " ");
  }
  return value.indexOf("%") !== -1
    ? tryDecode(value, decodeURIComponent)
    : value;
};

const getQueryParams = (url: string): Record<string, string[]> => {
  const results: Record<string, string[]> = {};
  const encoded = /[%+]/.test(url);
  let keyIndex = url.indexOf("?", 8);
  while (keyIndex !== -1) {
    const nextKeyIndex = url.indexOf("&", keyIndex + 1);
    let valueIndex = url.indexOf("=", keyIndex);
    if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) {
      valueIndex = -1;
    }
    let name = url.slice(
      keyIndex + 1,
      valueIndex === -1
        ? nextKeyIndex === -1
          ? undefined
          : nextKeyIndex
        : valueIndex,
    );
    if (encoded) {
      name = decodeQueryValue(name);
    }
    keyIndex = nextKeyIndex;
    if (name === "") {
      continue;
    }
    let value: string;
    if (valueIndex === -1) {
      value = "";
    } else {
      value = url.slice(
        valueIndex + 1,
        nextKeyIndex === -1 ? undefined : nextKeyIndex,
      );
      if (encoded) {
        value = decodeQueryValue(value);
      }
    }
    if (!(results[name] && Array.isArray(results[name]))) {
      results[name] = [];
    }
    results[name]?.push(value);
  }
  return results;
};

export async function serveWireRequest(
  request: Request,
  config: WireEndpointConfig,
): Promise<Response> {
  // hono/validator reads the json body once, gated on content-type; the
  // validator and the organizationAccess body source share the read. The
  // read is LAZY and memoized: nothing touches the body before
  // authenticateApiRequest passes (the hono chain authenticates first),
  // and a malformed body can never leave an unhandled promise behind.
  let bodyValue: unknown = {};
  let queryValue: Record<string, unknown> = {};
  let bodyRead: Promise<unknown> | undefined;
  const readBody = () => {
    bodyRead ??= request.json();
    return bodyRead;
  };

  const { vars, context } = makeWireContext(request, config.params, readBody);

  try {
    await authenticateApiRequest(context);
  } catch (error) {
    // the hono chain's auth middleware rethrows non-HTTPExceptions as this
    // exact HTTPException; app.onError(handleAppError) renders both.
    if (!(error instanceof HTTPException)) {
      console.error("API authentication failed:", error);
      return handleAppError(
        new HTTPException(500, { message: "Internal Server Error" }),
        context,
      );
    }
    return handleAppError(error, context);
  }

  const userId = (vars.get("userId") as string) ?? "";
  const apiKey = vars.get("apiKey") as
    | { id: string; metadata?: { type?: string } }
    | undefined;
  const windowId = request.headers.get("X-Kaneo-Window-Id");
  const initiatorId =
    apiKey?.metadata?.type === "agent"
      ? `agent:${apiKey.id}`
      : windowId
        ? `${userId}:${windowId}`
        : userId;

  return eventContext.run({ initiatorId }, async () => {
    for (const guard of config.preGuards ?? []) {
      try {
        await guard(config.params);
      } catch (error) {
        return handleAppError(error, context);
      }
    }
    if (config.querySchema) {
      // validator("query", ...) face: the search params as a plain record,
      // validated after authn (the hono chain authenticates first, then the
      // route's query validator runs). The input comes from the hono query
      // parser port above: duplicate keys collapse into arrays and single
      // keys stay scalars, matching validator.js exactly.
      // hono's validator("query") input construction, verbatim (hono
      // validator.js): duplicate keys collapse into ARRAYS, so a schema
      // expecting a string rejects them with 400 exactly like the hono
      // face. (Single keys stay strings; the earlier last-wins flatten
      // diverged from hono and split authorization from the validated id.)
      const queryRecord: Record<string, unknown> = Object.fromEntries(
        Object.entries(getQueryParams(request.url)).map(([key, values]) =>
          values.length === 1 ? [key, values[0]] : [key, values],
        ),
      );
      const queryResult =
        await config.querySchema["~standard"].validate(queryRecord);
      if (queryResult.issues) {
        return wireValidationFailure(queryRecord, [...queryResult.issues]);
      }
      queryValue = queryResult.value as Record<string, unknown>;
    }
    if (config.bodySchema) {
      // validator("json", ...) face: parse failures are the malformed-json
      // 400 before schema validation even runs.
      const contentType = request.headers.get("content-type");
      let raw: unknown = {};
      if (contentType && JSON_BODY_CONTENT_TYPE.test(contentType)) {
        try {
          raw = await readBody();
        } catch {
          // hono/validator converts parse failures to this exact
          // HTTPException before onError sees them; handleAppError is the
          // onError face (passthrough + Sentry for >= 500).
          return handleAppError(malformedJsonException(), context);
        }
      }
      const result = await config.bodySchema["~standard"].validate(raw);
      if (result.issues) {
        return wireValidationFailure(raw, [...result.issues]);
      }
      bodyValue = result.value;
    }

    if (config.orgAccess !== false) {
      try {
        await organizationAccessMiddleware({
          sources: config.orgSources,
          inlineFaces: config.orgInline === true,
        })(context, next);
      } catch (error) {
        return handleAppError(error, context);
      }
    }

    if (config.permission) {
      try {
        await requireOrganizationPermission(config.permission)(context, next);
      } catch (error) {
        return handleAppError(error, context);
      }
    }

    let probeResult: unknown;
    if (config.probe) {
      try {
        probeResult = await config.probe({
          params: config.params,
          userId,
          organizationId: (vars.get("organizationId") as string) ?? "",
          context,
          request,
        });
      } catch (error) {
        return handleAppError(error, context);
      }
    }
    try {
      const result = await runRoute(
        config.core({
          params: config.params,
          body: (bodyValue as Record<string, unknown>) ?? {},
          query: queryValue,
          userId,
          organizationId: (vars.get("organizationId") as string) ?? "",
          request,
          context,
          probeResult,
        }),
      );
      // A hono handler's Effect may return a fully-formed Response on its
      // SUCCESS channel (c.json(...) with a result-dependent status, e.g.
      // the repo sync 202 and media-finalize 400 branches). Hono passes it
      // through verbatim; the executor must too.
      if (result instanceof Response) {
        return result;
      }
      return config.emptyResponse
        ? new Response(null, { status: 204 })
        : wireJson(result);
    } catch (error) {
      return handleAppError(error, context);
    }
  });
}
