import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { Effect, Result } from "effect";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";
import { auth } from "../auth";
import db from "../database";
import {
  githubDelegationStateTable,
  githubUserGrantTable,
} from "../database/schema";
import { Database } from "../database/service";
import { getQueryParam } from "../effect/http/wire";
import { runRoute } from "../effect/route";
import {
  DelegationNotRefreshableError,
  DelegationOperationError,
  DelegationUnauthorizedError,
} from "./errors";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_URL = "https://api.github.com";
const PROVIDER_ID = "github-delegation";
const STATE_TTL_MS = 10 * 60 * 1000;
// Refresh this far ahead of expiry so a token can't lapse mid-request.
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;

const delegationStatusSchema = v.object({
  connected: v.boolean(),
  githubLogin: v.nullable(v.string()),
  scope: v.nullable(v.string()),
  accessTokenExpiresAt: v.nullable(v.string()),
  refreshTokenExpiresAt: v.nullable(v.string()),
});

/**
 * Delegation prefers the GitHub App's user-authorization client. Only tokens
 * minted by the App render GitHub's "with <App>" provenance on comments, which
 * is the whole point of delegating: a human author plus visible Kaneo origin.
 * The sign-in OAuth App is a compatibility fallback for installations that have
 * not configured App client credentials; it yields a human author with no
 * provenance line.
 *
 * Sanctioned sync throw (README pattern 4): the 503 HTTPException passes the
 * runRoute bridge byte-identically.
 */
function configuredClient(): {
  clientId: string;
  clientSecret: string;
  isGitHubApp: boolean;
} {
  const appClientId = process.env.GITHUB_APP_CLIENT_ID?.trim();
  const appClientSecret = process.env.GITHUB_APP_CLIENT_SECRET?.trim();
  if (appClientId && appClientSecret) {
    return {
      clientId: appClientId,
      clientSecret: appClientSecret,
      isGitHubApp: true,
    };
  }
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new HTTPException(503, {
      message: "GitHub user delegation is not configured",
    });
  }
  return { clientId, clientSecret, isGitHubApp: false };
}

function callbackUrl(): string {
  // KANEO_API_URL may or may not already include the /api prefix depending on
  // how the deployment terminates routing, so normalise instead of assuming.
  const apiUrl = (process.env.KANEO_API_URL || "http://localhost:1337").replace(
    /\/$/,
    "",
  );
  const base = apiUrl.endsWith("/api") ? apiUrl : `${apiUrl}/api`;
  return `${base}/github-delegation/callback`;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function getExpiry(value: unknown): Date | null {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(Date.now() + value * 1000)
    : null;
}

export const revokeGitHubDelegationTokenEffect = Effect.fn(
  "githubDelegation.revoke",
)(function* (accessToken: string) {
  const { clientId, clientSecret } = configuredClient();
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch(
        `${GITHUB_API_URL}/applications/${encodeURIComponent(clientId)}/token`,
        {
          method: "DELETE",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
            "Content-Type": "application/json",
            "User-Agent": "Kaneo",
            "X-GitHub-Api-Version": "2022-11-28",
          },
          body: JSON.stringify({ access_token: accessToken }),
        },
      ),
    catch: (cause) => new DelegationOperationError({ cause }),
  });
  if (response.status === 204 || response.status === 404) return;
  return yield* new DelegationOperationError({
    message: `GitHub token revocation failed (${response.status})`,
  });
});

/** Promise boundary (same signature as before the migration). */
export async function revokeGitHubDelegationToken(accessToken: string) {
  await Effect.runPromise(revokeGitHubDelegationTokenEffect(accessToken));
}

function clientRedirect(result: "connected" | "denied" | "failed"): Response {
  const clientUrl = process.env.KANEO_CLIENT_URL || "http://localhost:5173";
  const url = new URL(clientUrl);
  url.searchParams.set("github-delegation", result);
  return Response.redirect(url.toString(), 303);
}

async function currentSession(request: Request) {
  const result = await auth.api.getSession({ headers: request.headers });
  if (!result?.user || !result.session) {
    throw new DelegationUnauthorizedError({ message: "Unauthorized" });
  }
  return result;
}

/** Refresh an expiring GitHub OAuth App user token when GitHub issued one. */
export const refreshGitHubDelegationGrantEffect = Effect.fn(
  "githubDelegation.refresh",
)(function* (userId: string) {
  const database = yield* Database;
  const [grant] = yield* database.query((db) =>
    db
      .select()
      .from(githubUserGrantTable)
      .where(
        and(
          eq(githubUserGrantTable.userId, userId),
          eq(githubUserGrantTable.providerId, PROVIDER_ID),
        ),
      )
      .limit(1),
  );
  if (!grant?.refreshToken) {
    return yield* new DelegationNotRefreshableError({
      message: "This GitHub grant is not refreshable",
    });
  }

  const { clientId, clientSecret } = configuredClient();
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch(GITHUB_TOKEN_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: String(grant.refreshToken),
        }),
      }),
    catch: (cause) => new DelegationOperationError({ cause }),
  });
  const tokens = yield* Effect.tryPromise({
    try: () => response.json() as Promise<Record<string, unknown>>,
    catch: (cause) => new DelegationOperationError({ cause }),
  });
  if (!response.ok || typeof tokens.access_token !== "string") {
    return yield* new DelegationOperationError({
      message: "GitHub token refresh failed",
    });
  }
  const [updated] = yield* database.query((db) =>
    db
      .update(githubUserGrantTable)
      .set({
        accessToken: tokens.access_token as string,
        refreshToken:
          typeof tokens.refresh_token === "string"
            ? tokens.refresh_token
            : (grant.refreshToken as string | null),
        accessTokenExpiresAt: getExpiry(tokens.expires_in),
        refreshTokenExpiresAt: getExpiry(tokens.refresh_token_expires_in),
        scope:
          typeof tokens.scope === "string"
            ? tokens.scope
            : (grant.scope as string | null),
        updatedAt: new Date(),
      })
      .where(eq(githubUserGrantTable.id, grant.id))
      .returning(),
  );
  return updated;
});

/** Promise boundary (same signature as before the migration). */
export async function refreshGitHubDelegationGrant(userId: string) {
  return Effect.runPromise(refreshGitHubDelegationGrantEffect(userId));
}

/**
 * Returns a usable delegated access token for the user, refreshing it first
 * when it is expired or about to expire.
 *
 * GitHub App user tokens live only 8 hours. Callers previously read
 * `accessToken` straight from the table, so once that window elapsed every
 * delegated action failed and silently fell back to the bot — exactly the
 * mislabelling delegation exists to prevent.
 *
 * Returns null when there is no grant, or when refresh is impossible (no
 * refresh token, or GitHub rejected it). A null result means "no delegation
 * available", which callers handle as the unauthenticated case.
 */
export const getUsableDelegatedTokenEffect = Effect.fn(
  "githubDelegation.usableToken",
)(function* (userId: string) {
  const database = yield* Database;
  const [grant] = yield* database.query((db) =>
    db
      .select()
      .from(githubUserGrantTable)
      .where(
        and(
          eq(githubUserGrantTable.userId, userId),
          eq(githubUserGrantTable.providerId, PROVIDER_ID),
        ),
      )
      .limit(1),
  );
  if (!grant?.accessToken) return null;

  // Refresh slightly early so a token cannot expire mid-request.
  const expiresAt = grant.accessTokenExpiresAt?.getTime();
  const needsRefresh =
    expiresAt !== undefined && expiresAt - Date.now() <= TOKEN_REFRESH_SKEW_MS;
  if (!needsRefresh) return grant.accessToken;

  if (!grant.refreshToken) return null;
  const refreshed = yield* Effect.result(
    refreshGitHubDelegationGrantEffect(userId),
  );
  if (Result.isFailure(refreshed)) {
    console.error("GitHub delegated token refresh failed", refreshed.failure);
    return null;
  }
  return refreshed.success?.accessToken ?? null;
});

/** Promise boundary (name unchanged; consumed by repo + organization-github). */
export async function getUsableDelegatedToken(
  userId: string,
): Promise<string | null> {
  return Effect.runPromise(getUsableDelegatedTokenEffect(userId));
}

/**
 * One verbatim exchange pass: code→token, identity lookup, grant upsert.
 * Pre-migration this whole block sat in one try whose catch logged and
 * redirected "failed"; the core preserves that via a typed window.
 */
async function exchangeCodeForGrant(
  session: { user: { id: string }; session: { id: string } },
  code: string,
): Promise<"connected"> {
  const { clientId, clientSecret } = configuredClient();
  const tokenResponse = await fetch(GITHUB_TOKEN_URL, {
    method: "POST",
    // URLSearchParams is form-encoded; declaring application/json made
    // GitHub reject the exchange and return an empty body.
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: callbackUrl(),
    }),
  });
  // Read as text first: GitHub returns an empty or form-encoded body on
  // malformed requests, and a bare .json() there throws an opaque
  // SyntaxError that hides the real cause.
  const rawToken = await tokenResponse.text();
  let tokens: Record<string, unknown> = {};
  try {
    tokens = rawToken ? (JSON.parse(rawToken) as Record<string, unknown>) : {};
  } catch {
    throw new Error(
      `GitHub token exchange returned a non-JSON body (${tokenResponse.status}): ${rawToken.slice(0, 200)}`,
    );
  }
  if (!tokenResponse.ok || typeof tokens.access_token !== "string") {
    throw new Error(
      `GitHub token exchange failed (${tokenResponse.status}): ${
        typeof tokens.error_description === "string"
          ? tokens.error_description
          : (tokens.error ?? "no access_token returned")
      }`,
    );
  }

  const identityResponse = await fetch("https://api.github.com/user", {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${tokens.access_token}`,
      "User-Agent": "Kaneo",
    },
  });
  const identity = (await identityResponse.json()) as Record<string, unknown>;
  if (
    !identityResponse.ok ||
    typeof identity.id !== "number" ||
    typeof identity.login !== "string"
  ) {
    throw new Error("GitHub identity lookup failed");
  }

  await db
    .insert(githubUserGrantTable)
    .values({
      userId: session.user.id,
      providerId: PROVIDER_ID,
      githubUserId: String(identity.id),
      githubLogin: identity.login,
      accessToken: tokens.access_token,
      refreshToken:
        typeof tokens.refresh_token === "string" ? tokens.refresh_token : null,
      accessTokenExpiresAt: getExpiry(tokens.expires_in),
      refreshTokenExpiresAt: getExpiry(tokens.refresh_token_expires_in),
      scope: typeof tokens.scope === "string" ? tokens.scope : null,
    })
    .onConflictDoUpdate({
      target: [githubUserGrantTable.userId, githubUserGrantTable.providerId],
      set: {
        githubUserId: String(identity.id),
        githubLogin: identity.login,
        accessToken: tokens.access_token,
        refreshToken:
          typeof tokens.refresh_token === "string"
            ? tokens.refresh_token
            : null,
        accessTokenExpiresAt: getExpiry(tokens.expires_in),
        refreshTokenExpiresAt: getExpiry(tokens.refresh_token_expires_in),
        scope: typeof tokens.scope === "string" ? tokens.scope : null,
        updatedAt: new Date(),
      },
    });
  return "connected";
}

export const handleGitHubDelegationCallbackEffect = Effect.fn(
  "githubDelegation.callback",
)(function* (request: Request) {
  const providerError = getQueryParam(request.url, "error");
  const state = getQueryParam(request.url, "state");
  const code = getQueryParam(request.url, "code");
  if (providerError || !state || !code) return "denied";

  // Pre-migration a session failure redirected "failed" silently.
  const sessionResult = yield* Effect.result(
    Effect.tryPromise({
      try: () => currentSession(request),
      catch: (cause) => new DelegationOperationError({ cause }),
    }),
  );
  if (Result.isFailure(sessionResult)) return "failed";
  const session = sessionResult.success;

  const database = yield* Database;
  const pendingResult = yield* Effect.result(
    database.query((db) =>
      db
        .delete(githubDelegationStateTable)
        .where(
          and(
            eq(githubDelegationStateTable.stateHash, sha256(state)),
            eq(githubDelegationStateTable.userId, session.user.id),
            eq(githubDelegationStateTable.sessionId, session.session.id),
            gt(githubDelegationStateTable.expiresAt, new Date()),
          ),
        )
        .returning(),
    ),
  );
  if (Result.isFailure(pendingResult)) {
    console.error("GitHub delegation callback failed", pendingResult.failure);
    return "failed";
  }
  const [pending] = pendingResult.success;
  if (!pending) return "failed";

  const exchangeResult = yield* Effect.result(
    Effect.tryPromise({
      try: () => exchangeCodeForGrant(session, code),
      catch: (cause) => new DelegationOperationError({ cause }),
    }),
  );
  if (Result.isFailure(exchangeResult)) {
    console.error(
      "GitHub delegation callback failed",
      exchangeResult.failure.cause,
    );
    return "failed";
  }
  return exchangeResult.success;
});

type DelegationCallbackInput =
  | Request
  | {
      req: {
        raw: Request;
        query?: (key: string) => string | null | undefined;
      };
    };

function callbackRequest(input: DelegationCallbackInput): Request {
  if (input instanceof Request) return input;
  const url = new URL(input.req.raw.url);
  for (const key of ["error", "state", "code"]) {
    const value = input.req.query?.(key);
    if (value != null && !url.searchParams.has(key)) {
      url.searchParams.set(key, value);
    }
  }
  return new Request(url, input.req.raw);
}

/** Route boundary (same signature as before the migration). */
export async function handleGitHubDelegationCallback(
  input: DelegationCallbackInput,
) {
  const request = callbackRequest(input);
  const result = await runRoute(handleGitHubDelegationCallbackEffect(request));
  return clientRedirect(result);
}

const initiateEffect = Effect.fn("githubDelegation.initiate")(function* (
  userId: string | undefined,
  sessionId: string | undefined,
) {
  if (!userId || !sessionId)
    return yield* new DelegationUnauthorizedError({
      message: "A browser session is required",
    });
  const { clientId, isGitHubApp } = configuredClient();
  const state = randomBytes(32).toString("base64url");
  const now = new Date();
  const database = yield* Database;
  yield* database.query((db) =>
    db
      .delete(githubDelegationStateTable)
      .where(eq(githubDelegationStateTable.userId, userId)),
  );
  yield* database.query((db) =>
    db.insert(githubDelegationStateTable).values({
      userId,
      sessionId,
      stateHash: sha256(state),
      expiresAt: new Date(now.getTime() + STATE_TTL_MS),
    }),
  );
  const url = new URL(GITHUB_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", callbackUrl());
  // GitHub Apps derive permissions from the installation and ignore `scope`;
  // sending it would imply Kaneo requests classic OAuth scopes it cannot get.
  if (!isGitHubApp) {
    url.searchParams.set("scope", "repo read:user user:email");
  }
  url.searchParams.set("state", state);
  return url.toString();
});

const statusEffect = Effect.fn("githubDelegation.status")(function* (
  userId: string,
) {
  const database = yield* Database;
  const [grant] = yield* database.query((db) =>
    db
      .select()
      .from(githubUserGrantTable)
      .where(
        and(
          eq(githubUserGrantTable.userId, userId),
          eq(githubUserGrantTable.providerId, PROVIDER_ID),
        ),
      )
      .limit(1),
  );
  return {
    connected: Boolean(grant),
    githubLogin: grant?.githubLogin ?? null,
    scope: grant?.scope ?? null,
    accessTokenExpiresAt: grant?.accessTokenExpiresAt?.toISOString() ?? null,
    refreshTokenExpiresAt: grant?.refreshTokenExpiresAt?.toISOString() ?? null,
  };
});

const disconnectEffect = Effect.fn("githubDelegation.disconnect")(function* (
  userId: string,
) {
  const condition = and(
    eq(githubUserGrantTable.userId, userId),
    eq(githubUserGrantTable.providerId, PROVIDER_ID),
  );
  const database = yield* Database;
  const [grant] = yield* database.query((db) =>
    db
      .select({ accessToken: githubUserGrantTable.accessToken })
      .from(githubUserGrantTable)
      .where(condition)
      .limit(1),
  );
  if (grant?.accessToken) {
    yield* revokeGitHubDelegationTokenEffect(grant.accessToken);
  }
  yield* database.query((db) =>
    db.delete(githubUserGrantTable).where(condition),
  );
});

const githubDelegation = new Hono<{
  Variables: { userId: string; session: { id: string } | null };
}>()
  .get(
    "/initiate",
    describeRoute({
      operationId: "initiateGitHubDelegation",
      tags: ["GitHub"],
      description:
        "Begin GitHub user-delegation authorization (repo write and user identity).",
      responses: {
        302: { description: "Redirect to GitHub" },
        503: { description: "GitHub delegation is not configured" },
      },
    }),
    async (c) => {
      const url = await runRoute(
        initiateEffect(c.get("userId"), c.get("session")?.id),
      );
      return c.redirect(url, 302);
    },
  )
  .get(
    "/status",
    describeRoute({
      operationId: "getGitHubDelegationStatus",
      tags: ["GitHub"],
      description:
        "Get GitHub user-delegation connection status without exposing tokens.",
      responses: {
        200: {
          description: "Delegation status",
          content: {
            "application/json": { schema: resolver(delegationStatusSchema) },
          },
        },
      },
    }),
    async (c) => {
      const status = await runRoute(statusEffect(c.get("userId")));
      return c.json(status);
    },
  )
  .post(
    "/refresh",
    describeRoute({
      operationId: "refreshGitHubDelegation",
      tags: ["GitHub"],
      description:
        "Refresh an expiring GitHub user-delegation token when GitHub supplied a refresh token.",
      responses: {
        204: { description: "Delegation refreshed" },
        409: { description: "Grant is not refreshable" },
      },
    }),
    async (c) => {
      await runRoute(refreshGitHubDelegationGrantEffect(c.get("userId")));
      return c.body(null, 204);
    },
  )
  .delete(
    "/disconnect",
    describeRoute({
      operationId: "disconnectGitHubDelegation",
      tags: ["GitHub"],
      description:
        "Disconnect GitHub user delegation and delete stored user tokens.",
      responses: { 204: { description: "Delegation removed" } },
    }),
    async (c) => {
      await runRoute(disconnectEffect(c.get("userId")));
      return c.body(null, 204);
    },
  );

export default githubDelegation;
