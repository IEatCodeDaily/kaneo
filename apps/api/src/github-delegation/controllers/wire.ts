import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  githubDelegationStateTable,
  githubUserGrantTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { HTTPException } from "../../http-exception";
import { DelegationUnauthorizedError } from "../errors";
import { revokeGitHubDelegationTokenEffect } from "../index";

/**
 * Wave C3 wire-face cores for github-delegation. The hono face keeps its
 * private route effects zero-diff; these are verbatim copies of the small
 * initiate/status/disconnect programs it runs. The refresh program is already
 * exported from ../index and is consumed directly by the spec.
 */

const PROVIDER_ID = "github-delegation";
const STATE_TTL_MS = 10 * 60 * 1000;
const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";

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

export const initiateGitHubDelegationWireEffect = Effect.fn(
  "githubDelegation.wireInitiate",
)(function* (userId: string | undefined, sessionId: string | undefined) {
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
  if (!isGitHubApp) {
    url.searchParams.set("scope", "repo read:user user:email");
  }
  url.searchParams.set("state", state);
  return url.toString();
});

export const githubDelegationStatusWireEffect = Effect.fn(
  "githubDelegation.wireStatus",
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
  return {
    connected: Boolean(grant),
    githubLogin: grant?.githubLogin ?? null,
    scope: grant?.scope ?? null,
    accessTokenExpiresAt: grant?.accessTokenExpiresAt?.toISOString() ?? null,
    refreshTokenExpiresAt: grant?.refreshTokenExpiresAt?.toISOString() ?? null,
  };
});

export const disconnectGitHubDelegationWireEffect = Effect.fn(
  "githubDelegation.wireDisconnect",
)(function* (userId: string) {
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
