import { createApp } from "../../../apps/api/src/index";
import { createLegacyHonoApp } from "../../../apps/api/src/legacy-hono-app";

/**
 * F2-final shared wire-parity helpers (KFL-438): every bulk-wave suite
 * drives BOTH faces through the real app chain using these. The data-driven
 * case-table runner joins here in wave A2, when a suite actually uses it.
 */

export const honoFace = (path: string, init?: RequestInit) =>
  createLegacyHonoApp({ effectWireFaces: false }).app.request(path, init);

export const effectFace = (path: string, init?: RequestInit) =>
  createApp().app.request(path, init);

export const sortedHeaders = (response: Response): string =>
  [...response.headers.entries()]
    .filter(([key]) => key !== "x-kaneo-face")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");

export const normalizeBody =
  (fields: readonly string[]) =>
  (body: string): string => {
    let out = body;
    for (const field of fields) {
      out = out.replace(
        new RegExp(`"${field}":[^,\\}]*`, "g"),
        `"${field}":"V"`,
      );
    }
    return out;
  };
