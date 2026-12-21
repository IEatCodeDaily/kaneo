import { Effect, Layer, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
} from "effect/http-api";
import type * as v from "valibot";
import { wireJson } from "./wire";
import { serveWireRequest, type WireEndpointConfig } from "./wire-executor";

/**
 * Declarative factory for contract-group Effect faces (F2-final/KFL-438).
 *
 * A group is a data spec: endpoints (method + path pattern + optional
 * valibot body schema + org sources + permission + core). The factory
 * derives the Effect HttpApi table, the handleRaw handlers (through the
 * shared wire executor), the request matcher used by the dispatch
 * middleware, and the web handler. The hand-written label/column groups
 * predate the factory and stay as they are; every group added in
 * F2-final is declared through this file.
 *
 * ponytail: the accumulator loops are typed `any` at the boundaries -
 * effect's HttpApiGroup/.add() builds a strictly-typed table per endpoint
 * and cannot accumulate heterogenous endpoints dynamically. The table
 * shape is still pinned by the parity suites.
 */

export type EndpointSpec = {
  /** Endpoint id inside the group (stable, unique). */
  readonly id: string;
  /** HTTP method. */
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path under the group prefix, effect-router style: ":id" segments.
   * Literal segments must come before ":param" segments exactly as the
   * Hono face registers them (match order is preserved). */
  readonly path: string;
  /** Valibot schema for the JSON body, when the endpoint reads one. */
  readonly bodySchema?: v.GenericSchema | undefined;
  /** Valibot schema for the query string (hono validator("query", ...)). */
  readonly querySchema?: v.GenericSchema | undefined;
  /** organizationAccess sources, same shape as the Hono face's call. */
  readonly orgSources: WireEndpointConfig["orgSources"];
  /** requireOrganizationPermission resource map, when the Hono face has one. */
  readonly permission?: Record<string, string[]>;
  /** Feature guards replaying the hono face's group-level `.use()`
   * middleware: run after authn, BEFORE validation (the hono chain's
   * exact position). See WireEndpointConfig.preGuards. */
  readonly preGuards?: Array<(params: Record<string, string>) => Promise<void>>;
  /** Async probe in the handler-body position (after org access +
   * permission, before runRoute) — see WireEndpointConfig.probe. The
   * resolved value reaches the core as `probeResult`. */
  readonly probe?: WireEndpointConfig["probe"];
  readonly emptyResponse?: WireEndpointConfig["emptyResponse"];
  /** false = the Hono face mounts no organization middleware here. */
  readonly orgAccess?: boolean | undefined;
  /** The SAME Effect core the Hono face consumes. */
  readonly core: WireEndpointConfig["core"];
  /** A literal response (the Hono handler body is a constant, e.g. the
   * milestones "create in a Project" 410). The middleware chain still
   * runs; non-200 middleware faces (401/403/validation) pass through. */
  readonly inline?: {
    readonly status: number;
    readonly body: unknown;
  };
  /** The promoted task-relation endpoints replay the inline faces: the
   * lookup id comes from the body only, the access check is 2-arg, and the
   * #366 privilege check does not run. */
  readonly orgInline?: boolean;
};

export type GroupSpec = {
  /** Group id (HttpApiGroup tag). */
  readonly id: string;
  /** URL prefix, e.g. "/api/milestone". */
  readonly prefix: string;
  readonly endpoints: readonly EndpointSpec[];
};

type RawRequest = {
  readonly params?: Record<string, string>;
  readonly request: { readonly source: object };
};

const effectSchemaFor = (path: string): Schema.Schema<Record<string, string>> =>
  Schema.Struct(
    Object.fromEntries(
      path
        .split("/")
        .filter((segment) => segment.startsWith(":"))
        .map((segment) => [segment.slice(1), Schema.String]),
    ),
  );

/** "/milestone/:id" -> /^\/api\/milestone\/([^/;]{1,100})$/ with group prefix. */
const regexFor = (prefix: string, path: string): RegExp => {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const segments = path
    .split("/")
    .filter(Boolean)
    .map((segment) =>
      segment.startsWith(":")
        ? "([^/;]{1,100})"
        : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    );
  return new RegExp(
    `^${escapedPrefix}${segments.length ? `/${segments.join("/")}` : ""}$`,
  );
};

const serveEndpointRaw =
  (spec: EndpointSpec) =>
  async (
    request: Request,
    routeParams: Record<string, string> = {},
  ): Promise<Response> => {
    // Root endpoints ("/") register with the trailing slash on the effect
    // router; normalize the incoming slash-less request so both spellings
    // serve.
    const wire: Request =
      spec.path === "/" && !new URL(request.url).pathname.endsWith("/")
        ? (() => {
            const url = new URL(request.url);
            return new Request(`${url.origin}${url.pathname}/${url.search}`, {
              method: request.method,
              headers: request.headers,
              body: request.body,
              duplex: "half",
            } as RequestInit);
          })()
        : request;
    const inline = spec.inline;
    let response: Response;
    if (inline) {
      // The middleware chain (authn, org access, permission, validation)
      // must still run and its faces must pass through: only when the
      // executor reached the core (200 envelope) does the literal body
      // with the real status replace it.
      const upstream = await serveWireRequest(wire, {
        orgInline: spec.orgInline === true,
        params: routeParams,
        bodySchema: spec.bodySchema,
        querySchema: spec.querySchema,
        orgSources: spec.orgSources,
        orgAccess: spec.orgAccess,
        permission: spec.permission,
        preGuards: spec.preGuards,
        probe: spec.probe,
        emptyResponse: spec.emptyResponse,
        core: () => Effect.succeed(null),
      });
      if (upstream.status === 200) {
        response = wireJson(inline.body, inline.status);
      } else {
        response = upstream;
      }
    } else {
      response = await serveWireRequest(wire, {
        orgInline: spec.orgInline === true,
        params: routeParams,
        bodySchema: spec.bodySchema,
        querySchema: spec.querySchema,
        orgSources: spec.orgSources,
        orgAccess: spec.orgAccess,
        permission: spec.permission,
        preGuards: spec.preGuards,
        probe: spec.probe,
        emptyResponse: spec.emptyResponse,
        core: spec.core,
      });
    }
    // Mount visibility: which face served a response.
    response.headers.set("x-kaneo-face", "effect");
    return response;
  };

export const buildGroupApi = (spec: GroupSpec) => {
  // biome-ignore lint/suspicious/noExplicitAny: HttpApiGroup accumulates a distinct table type per endpoint; dynamic loops cannot preserve that (wire shapes are pinned by the parity suites)
  let group: any = HttpApiGroup.make(spec.id);
  const handlerEntries: Array<
    [
      string,
      (raw: RawRequest) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
    ]
  > = [];
  const makeEndpoint = (
    method: EndpointSpec["method"],
    id: string,
    path: string,
    options: {
      params: Schema.Schema<Record<string, string>>;
      success: Schema.Schema<void>;
    },
    // biome-ignore lint/suspicious/noExplicitAny: constructed endpoint type is table-internal (see the accumulator note)
  ): any => {
    switch (method) {
      case "GET":
        return HttpApiEndpoint.get(id, path as never, options);
      case "POST":
        return HttpApiEndpoint.post(id, path as never, options);
      case "PUT":
        return HttpApiEndpoint.put(id, path as never, options);
      case "PATCH":
        return HttpApiEndpoint.patch(id, path as never, options);
      default:
        return HttpApiEndpoint.delete(id, path as never, options);
    }
  };
  for (const endpoint of spec.endpoints) {
    const options = {
      params: effectSchemaFor(endpoint.path),
      success: Schema.Void,
    };
    group = group.add(
      makeEndpoint(endpoint.method, endpoint.id, endpoint.path, options),
    );
    handlerEntries.push([
      endpoint.id,
      (raw: RawRequest): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
        Effect.promise(async () =>
          HttpServerResponse.raw(
            await serveEndpointRaw(endpoint)(
              raw.request.source as Request,
              raw.params ?? {},
            ),
          ),
        ),
    ]);
  }
  // Root endpoints ("/") do not survive the effect router's registration
  // (prefix + "/" is unmatchable); they are served DIRECTLY by the group
  // entry instead - the same serveEndpoint, so the middleware chain and
  // wire faces are identical. ponytail: direct dispatch for root endpoints
  // only; fold into the router if effect supports root paths later.
  const rootEndpoints = new Map<
    string,
    (
      request: Request,
      routeParams?: Record<string, string>,
    ) => Promise<Response>
  >();
  const rootMatchers: Array<{ method: string; pattern: RegExp }> = [];
  for (const endpoint of spec.endpoints) {
    if (endpoint.path !== "/") {
      continue;
    }
    rootEndpoints.set(endpoint.method, serveEndpointRaw(endpoint));
    rootMatchers.push({
      method: endpoint.method,
      pattern: regexFor(spec.prefix, endpoint.path),
    });
  }
  // biome-ignore lint/suspicious/noExplicitAny: see the group accumulator note above
  const api: any = HttpApi.make(`kaneo-${spec.id}`).add(
    group.prefix(spec.prefix),
  );
  // biome-ignore lint/suspicious/noExplicitAny: see the group accumulator note above; HttpApiBuilder.group's handler-chain type is equally table-internal
  const handlers: any = HttpApiBuilder.group(api, spec.id, (handlers: any) => {
    let chain = handlers;
    for (const [id, serve] of handlerEntries) {
      chain = chain.handleRaw(id, serve);
    }
    return chain;
  });
  const live = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers));
  const matchers = spec.endpoints.map((endpoint) => ({
    method: endpoint.method,
    pattern: regexFor(spec.prefix, endpoint.path),
  }));
  const matches = (request: Request): boolean => {
    const path = new URL(request.url).pathname;
    return matchers.some(
      ({ method, pattern }) => request.method === method && pattern.test(path),
    );
  };
  // Direct dispatch for root endpoints; returns undefined when the request
  // is not one of them (the router handles everything else).
  const serveRoot = async (request: Request): Promise<Response | undefined> => {
    const path = new URL(request.url).pathname;
    for (const { method, pattern } of rootMatchers) {
      if (request.method === method && pattern.test(path)) {
        const serve = rootEndpoints.get(method);
        if (serve) {
          return await serve(request);
        }
      }
    }
    return undefined;
  };
  return { api, live, matches, serveRoot };
};
