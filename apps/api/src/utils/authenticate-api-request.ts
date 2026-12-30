import { APIError } from "better-auth/api";
import { auth } from "../auth";
import type { Context } from "../context";
import { HTTPException } from "../http-exception";
import { verifyApiKey } from "./verify-api-key";

function isAuthRejection(error: unknown) {
  if (!(error instanceof APIError)) {
    return false;
  }
  const status = typeof error.statusCode === "number" ? error.statusCode : 0;
  return status >= 400 && status < 500;
}

async function getSession(headers: Headers) {
  try {
    return await auth.api.getSession({ headers });
  } catch (error) {
    if (isAuthRejection(error)) {
      return null;
    }
    throw error;
  }
}

async function getSessionFromBearerOnlyHeaders(headers: Headers) {
  const next = new Headers(headers);
  next.delete("cookie");

  return getSession(next);
}

function parseBearerToken(authHeader: string | undefined): {
  token: string | null;
  malformed: boolean;
} {
  if (!authHeader) {
    return { token: null, malformed: false };
  }

  if (!authHeader.match(/^Bearer\b/i)) {
    return { token: null, malformed: false };
  }

  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    return { token: null, malformed: true };
  }

  return {
    token: match[1],
    malformed: false,
  };
}

function apiKeyFromKey(key: {
  id: string;
  userId: string;
  enabled: boolean;
  permissions: Record<string, string[]> | null;
  name: string | null;
  metadata: Record<string, unknown> | null;
}) {
  return {
    id: key.id,
    userId: key.userId,
    enabled: key.enabled,
    permissions: key.permissions,
    name: key.name,
    metadata: key.metadata,
  };
}

export async function authenticateRequest(request: Request) {
  const { token, malformed } = parseBearerToken(
    request.headers.get("Authorization") ?? undefined,
  );
  if (malformed) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const apiKeyHeader = request.headers.get("x-api-key")?.trim();
  if (!token && apiKeyHeader) {
    const apiKeyResult = await verifyApiKey(apiKeyHeader);
    if (!apiKeyResult?.valid || !apiKeyResult.key) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    const key = apiKeyResult.key;
    return {
      userId: key.userId,
      userEmail: "",
      user: null,
      session: null,
      apiKey: apiKeyFromKey(key),
    };
  }

  if (token) {
    const apiKeyResult = await verifyApiKey(token);
    if (apiKeyResult?.valid && apiKeyResult.key) {
      const key = apiKeyResult.key;
      return {
        userId: key.userId,
        userEmail: "",
        user: null,
        session: null,
        apiKey: apiKeyFromKey(key),
      };
    }
    const sessionResult = await getSessionFromBearerOnlyHeaders(
      request.headers,
    );
    if (sessionResult?.user && sessionResult.session) {
      return {
        user: sessionResult.user,
        session: sessionResult.session,
        userId: sessionResult.user.id,
        userEmail: sessionResult.user.email ?? "",
      };
    }
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const sessionResult = await getSession(request.headers);
  if (!sessionResult?.user) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  return {
    user: sessionResult.user,
    session: sessionResult.session,
    userId: sessionResult.user.id,
    userEmail: sessionResult.user.email ?? "",
  };
}

export async function authenticateApiRequest(c: Context): Promise<void> {
  const result = await authenticateRequest(c.req.raw);
  c.set("user", result.user);
  c.set("session", result.session);
  c.set("userId", result.userId);
  c.set("userEmail", result.userEmail);
  if ("apiKey" in result) {
    c.set("apiKey", result.apiKey);
  }
}

export async function resolveAssetBearerOrCookie(request: Request): Promise<{
  userId: string;
  apiKeyId?: string;
}> {
  const { token, malformed } = parseBearerToken(
    request.headers.get("Authorization") ?? undefined,
  );
  if (malformed) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const apiKeyHeader = request.headers.get("x-api-key")?.trim();
  if (!token && apiKeyHeader) {
    const apiKeyResult = await verifyApiKey(apiKeyHeader);
    if (apiKeyResult?.valid && apiKeyResult.key) {
      return {
        userId: apiKeyResult.key.userId,
        apiKeyId: apiKeyResult.key.id,
      };
    }
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  if (token) {
    const apiKeyResult = await verifyApiKey(token);
    if (apiKeyResult?.valid && apiKeyResult.key) {
      return {
        userId: apiKeyResult.key.userId,
        apiKeyId: apiKeyResult.key.id,
      };
    }
    const sessionResult = await getSessionFromBearerOnlyHeaders(
      request.headers,
    );
    if (sessionResult?.user?.id) {
      return { userId: sessionResult.user.id };
    }
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const sessionResult = await getSession(request.headers);
  if (!sessionResult?.user) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  return { userId: sessionResult.user.id };
}
