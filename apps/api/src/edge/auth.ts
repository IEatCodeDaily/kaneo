import * as v from "valibot";
import { auth } from "../auth";
import { validateQuery, wireRedirect } from "../effect/http/wire";

export const authDeviceQuerySchema = v.object({
  user_code: v.optional(v.string()),
  ui: v.optional(v.picklist(["1"])),
});

export async function getSessionHandler(request: Request) {
  return auth.handler(request);
}

export async function authDeviceHandler(request: Request) {
  const query = await validateQuery(authDeviceQuerySchema, request);
  if (query instanceof Response) return query;
  const { user_code: userCode, ui } = query;
  const secFetchDest = request.headers.get("Sec-Fetch-Dest");
  const forceUiRedirect = ui === "1";
  // Top-level browser tab / address bar (not `fetch()` / XHR from the SPA).
  // Optional `ui=1` forces redirect when Sec-Fetch-* headers are missing (e.g. some clients).
  if (forceUiRedirect || secFetchDest === "document") {
    const clientUrl = (
      process.env.KANEO_CLIENT_URL || "http://localhost:5173"
    ).replace(/\/$/, "");
    const deviceUrl = new URL(`${clientUrl}/device`);
    if (userCode) {
      deviceUrl.searchParams.set("user_code", userCode);
    }
    return wireRedirect(deviceUrl.toString(), 302);
  }
  return auth.handler(request);
}

export async function authWildcardHandler(request: Request) {
  const authHeader = request.headers.get("Authorization");
  const apiKeyHeader = request.headers.get("x-api-key");
  const bearerMatch = authHeader?.match(/^Bearer\s+(\S+)$/i);

  if (bearerMatch && !apiKeyHeader) {
    const session = await auth.api.getSession({
      headers: request.headers,
    });

    // Preserve Better Auth bearer session tokens on auth routes.
    if (session?.session && session.user) {
      return auth.handler(request);
    }

    const headers = new Headers(request.headers);

    // Better Auth API key plugin validates from x-api-key by default.
    headers.set("x-api-key", bearerMatch[1] ?? "");

    return auth.handler(
      new Request(request, {
        headers,
      }),
    );
  }

  return auth.handler(request);
}
