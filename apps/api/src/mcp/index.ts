import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Effect } from "effect";
import { Hono } from "hono";
import {
  describeRoute,
  type HandlerUniqueProperty,
  resolver,
  uniqueSymbol,
  validator,
} from "hono-openapi";
import type * as v from "valibot";
import { auth } from "../auth";
import {
  validateJsonBody,
  validateParams,
  validateQuery,
  wireJson,
  wireRedirect,
} from "../effect/http/wire";
import { runRoute } from "../effect/route";
import { verifyApiKeyEffect } from "../utils/verify-api-key";
import {
  beginMcpAuthorization,
  decideMcpAuthorizationRequestEffect,
  getMcpAuthorizationRequest,
  registerMcpClient,
} from "./controllers/oauth-consent";
import { exchangeCode } from "./oauth";
import {
  authorizationDecisionResponseSchema,
  authorizationDecisionSchema,
  authorizationQuerySchema,
  authorizationRequestParamSchema,
  authorizationRequestResponseSchema,
  clientRegistrationResponseSchema,
  clientRegistrationSchema,
  oauthErrorSchema,
} from "./schemas";
import { registerMcpTools } from "./tools";

const apiUrl = (process.env.KANEO_API_URL || "http://localhost:1337").replace(
  /\/api\/?$/,
  "",
);

type McpSession = {
  transport: WebStandardStreamableHTTPServerTransport;
  userId: string;
};

export function isMcpSessionOwner(
  session: Pick<McpSession, "userId"> | undefined,
  userId: string,
): boolean {
  return session?.userId === userId;
}

const sessions = new Map<string, McpSession>();

function createMcpServerForUser(token: string, userId?: string): McpServer {
  const server = new McpServer({
    name: "kaneo-mcp",
    version: "1.0.0",
  });
  // userId keys the permission guards; without it the task tools cannot
  // check organization roles (#38).
  registerMcpTools(server, apiUrl, token, userId);
  return server;
}

/**
 * Resolve the caller of an MCP request.
 *
 * Two principal types reach this endpoint and BOTH must work:
 *
 *   - humans, via an OAuth/session bearer token from the consent flow
 *   - agents, via a `kaneo_agent_*` API key
 *
 * Agents used to 401 here. `/api/mcp` is deliberately skipped by the global
 * `authenticateApiRequest` middleware (it runs its own OAuth flow), and this
 * function only ever tried `auth.api.getSession`, which does not resolve API
 * keys. So an agent holding a perfectly valid key could not list or call a
 * single tool — it could not even discover what actions were available to it.
 *
 * Agent keys are accepted from `Authorization: Bearer` AND the `x-api-key`
 * header that the rest of the API documents, so agents authenticate the same
 * way everywhere instead of MCP being a special case.
 *
 * Authorization is unchanged: the returned userId keys the same permission
 * guards as any other caller (#38), so an agent still only gets what its role
 * and key permissions allow.
 */
export const validateBearerTokenEffect = Effect.fn("mcp.validateBearerToken")(
  function* (req: Request) {
    const authHeader = req.headers.get("authorization");
    const bearer = authHeader?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const apiKeyHeader = req.headers.get("x-api-key")?.trim();

    // An API key may arrive as either header; try the key path first because
    // getSession cannot resolve keys and would reject them outright.
    for (const candidate of [bearer, apiKeyHeader]) {
      if (!candidate) continue;
      const result = yield* verifyApiKeyEffect(candidate);
      if (result?.valid && result.key) {
        return { userId: result.key.userId, token: candidate };
      }
    }

    if (!bearer) return null;

    const headers = new Headers();
    headers.set("authorization", `Bearer ${bearer}`);
    const session = yield* Effect.tryPromise({
      try: () => auth.api.getSession({ headers }),
      // A raw auth-SDK rejection keeps its pre-migration face.
      catch: (cause) => cause,
    });

    if (!session?.user?.id) return null;
    return { userId: session.user.id, token: bearer };
  },
);

/** Promise boundary consumed by the /mcp handler below. */
export const validateBearerToken = (req: Request) =>
  Effect.runPromise(validateBearerTokenEffect(req));

/**
 * hono-openapi's route metadata for a validator, without its runtime check.
 * The plain handlers below validate their own input (validateParams,
 * validateQuery, validateJsonBody); Hono's json validator would consume the
 * request body before the handler could read it. /openapi is generated from
 * these entries, so the schema stays attached exactly as before.
 */
const documented = <T extends "json" | "query" | "param">(
  target: T,
  schema: v.GenericSchema,
) => {
  // validator() attaches the metadata at runtime but its declared return type
  // (plain MiddlewareHandler) hides the symbol, so read it through a cast.
  const validated = validator(target, schema) as unknown as {
    [uniqueSymbol]: HandlerUniqueProperty;
  };
  const passthrough = async (_c: unknown, next: () => Promise<void>) => {
    await next();
  };
  return Object.assign(passthrough, {
    [uniqueSymbol]: validated[uniqueSymbol],
  });
};

export async function registerMcpClientHandler(
  request: Request,
): Promise<Response> {
  const input = await validateJsonBody(clientRegistrationSchema, request);
  if (input instanceof Response) return input;
  return wireJson(registerMcpClient(input));
}

export async function beginMcpAuthorizationHandler(
  request: Request,
): Promise<Response> {
  const query = await validateQuery(authorizationQuerySchema, request);
  if (query instanceof Response) return query;
  return wireRedirect(beginMcpAuthorization(query));
}

export async function getMcpAuthorizationRequestHandler(
  params: Record<string, string>,
): Promise<Response> {
  const param = await validateParams(authorizationRequestParamSchema, params);
  if (param instanceof Response) return param;
  return wireJson(getMcpAuthorizationRequest(param.requestId));
}

export async function decideMcpAuthorizationHandler(
  request: Request,
  params: Record<string, string>,
): Promise<Response> {
  const param = await validateParams(authorizationRequestParamSchema, params);
  if (param instanceof Response) return param;
  const decision = await validateJsonBody(authorizationDecisionSchema, request);
  if (decision instanceof Response) return decision;
  return runRoute(
    Effect.gen(function* () {
      const redirect = yield* decideMcpAuthorizationRequestEffect({
        requestId: param.requestId,
        decision,
        headers: request.headers,
        origin: request.headers.get("origin") ?? undefined,
      });
      return wireJson({ redirect });
    }),
  );
}

export async function exchangeMcpTokenHandler(
  request: Request,
): Promise<Response> {
  const contentType = request.headers.get("content-type") || "";
  let params: Record<string, string>;

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const body = await request.text();
    params = Object.fromEntries(new URLSearchParams(body));
  } else {
    params = await request.json();
  }

  const { grant_type, code, client_id, code_verifier, redirect_uri } = params;

  if (grant_type !== "authorization_code") {
    return wireJson({ error: "unsupported_grant_type" }, 400);
  }
  if (!code || !client_id || !code_verifier || !redirect_uri) {
    return wireJson({ error: "invalid_request" }, 400);
  }

  const result = await exchangeCode(
    code,
    client_id,
    code_verifier,
    redirect_uri,
  );
  if (!result) {
    return wireJson({ error: "invalid_grant" }, 400);
  }

  return wireJson({
    access_token: result.accessToken,
    token_type: "bearer",
    expires_in: result.expiresIn,
  });
}

/**
 * The streamable-HTTP MCP endpoint: bearer/key auth (validateBearerToken),
 * then either an existing session (only its owner may use it) or a new
 * transport whose SSE response is passed through untouched.
 */
export async function mcpHandler(request: Request): Promise<Response> {
  const authResult = await validateBearerToken(request);
  if (!authResult) {
    const prmUrl = `${apiUrl}/api/.well-known/oauth-protected-resource/api/mcp`;
    const response = wireJson(
      {
        error: "invalid_token",
        error_description: "Missing or invalid token",
      },
      401,
    );
    response.headers.set(
      "WWW-Authenticate",
      `Bearer resource_metadata="${prmUrl}"`,
    );
    return response;
  }

  const sessionId = request.headers.get("mcp-session-id");

  if (sessionId) {
    const existing = sessions.get(sessionId);
    // A mismatched owner is reported as missing rather than forbidden so the
    // response cannot confirm that someone else's session id is valid.
    if (isMcpSessionOwner(existing, authResult.userId)) {
      // The helper above is directly regression-tested with two principals;
      // only the creator can ever reach this transport invocation.
      if (!existing) throw new Error("Owned MCP session disappeared");
      return existing.transport.handleRequest(request);
    }
    return wireJson({ error: "Session not found" }, 404);
  }

  if (request.method !== "POST") {
    return wireJson({ error: "Method not allowed" }, 405);
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });

  transport.onclose = () => {
    if (transport.sessionId) {
      sessions.delete(transport.sessionId);
    }
  };

  const server = createMcpServerForUser(authResult.token, authResult.userId);
  await server.connect(transport);
  const response = await transport.handleRequest(request);

  if (transport.sessionId) {
    sessions.set(transport.sessionId, {
      transport,
      userId: authResult.userId,
    });
  }

  return response;
}

/** RFC 9728 protected-resource metadata, served at the app root and under /api. */
export function oauthProtectedResourceHandler(baseUrl: string): () => Response {
  return () =>
    wireJson({
      resource: `${baseUrl}/api/mcp`,
      authorization_servers: [`${baseUrl}/api`],
    });
}

/** RFC 8414 authorization-server metadata, served at the app root and under /api. */
export function oauthAuthorizationServerHandler(
  baseUrl: string,
): () => Response {
  return () =>
    wireJson({
      issuer: `${baseUrl}/api`,
      authorization_endpoint: `${baseUrl}/api/mcp/authorize`,
      token_endpoint: `${baseUrl}/api/mcp/token`,
      registration_endpoint: `${baseUrl}/api/mcp/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
}

const mcp = new Hono();

mcp.post(
  "/mcp/register",
  describeRoute({
    operationId: "registerMcpOAuthClient",
    tags: ["MCP"],
    description: "Register a public OAuth client for the MCP endpoint",
    security: [],
    responses: {
      200: {
        description: "Registered OAuth client",
        content: {
          "application/json": {
            schema: resolver(clientRegistrationResponseSchema),
          },
        },
      },
      400: {
        description: "Invalid client metadata",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
    },
  }),
  documented("json", clientRegistrationSchema),
  (c) => registerMcpClientHandler(c.req.raw),
);

mcp.get(
  "/mcp/authorize",
  describeRoute({
    operationId: "authorizeMcpOAuthClient",
    tags: ["MCP"],
    description: "Start an explicit MCP OAuth consent request",
    security: [],
    responses: {
      302: { description: "Redirect to the Stellarc consent page" },
      400: {
        description: "Invalid authorization request",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
    },
  }),
  documented("query", authorizationQuerySchema),
  (c) => beginMcpAuthorizationHandler(c.req.raw),
);

mcp.get(
  "/mcp/authorize/request/:requestId",
  describeRoute({
    operationId: "getMcpAuthorizationRequest",
    tags: ["MCP"],
    description: "Get display details for an MCP OAuth consent request",
    security: [],
    responses: {
      200: {
        description: "Authorization request details",
        content: {
          "application/json": {
            schema: resolver(authorizationRequestResponseSchema),
          },
        },
      },
      400: {
        description: "Invalid OAuth client",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
      404: {
        description: "Unknown or expired authorization request",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
    },
  }),
  documented("param", authorizationRequestParamSchema),
  (c) => getMcpAuthorizationRequestHandler(c.req.param()),
);

mcp.post(
  "/mcp/authorize/request/:requestId",
  describeRoute({
    operationId: "decideMcpAuthorizationRequest",
    tags: ["MCP"],
    description: "Approve or deny an MCP OAuth consent request",
    responses: {
      200: {
        description: "OAuth client redirect",
        content: {
          "application/json": {
            schema: resolver(authorizationDecisionResponseSchema),
          },
        },
      },
      400: {
        description: "Invalid request or OAuth client",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
      401: {
        description: "Authentication required",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
      403: {
        description: "Untrusted request origin",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
      404: {
        description: "Unknown or expired authorization request",
        content: {
          "application/json": { schema: resolver(oauthErrorSchema) },
        },
      },
    },
  }),
  documented("param", authorizationRequestParamSchema),
  documented("json", authorizationDecisionSchema),
  (c) => decideMcpAuthorizationHandler(c.req.raw, c.req.param()),
);

mcp.post("/mcp/token", (c) => exchangeMcpTokenHandler(c.req.raw));

mcp.get(
  "/.well-known/oauth-protected-resource/api/mcp",
  oauthProtectedResourceHandler(apiUrl),
);

mcp.get(
  "/.well-known/oauth-authorization-server/api",
  oauthAuthorizationServerHandler(apiUrl),
);

mcp.all("/mcp", (c) => mcpHandler(c.req.raw));

export default mcp;

export function mcpWellKnownRoutes(baseUrl: string) {
  const wellKnown = new Hono();

  wellKnown.get(
    "/.well-known/oauth-protected-resource/api/mcp",
    oauthProtectedResourceHandler(baseUrl),
  );

  wellKnown.get(
    "/.well-known/oauth-authorization-server/api",
    oauthAuthorizationServerHandler(baseUrl),
  );

  return wellKnown;
}
