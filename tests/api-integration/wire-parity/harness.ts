import { createApp } from "../../../apps/api/src/index";
/**
 * F2-final shared wire-parity helpers (KFL-438). Since D1 there is only the
 * Effect face: the Hono half this harness used to build is deleted.
 */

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
