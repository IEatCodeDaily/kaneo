import type * as v from "valibot";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";

/**
 * F2-final shared wire-parity harness (KFL-438): drives BOTH faces through
 * the real app chain for a declared case table. Every parity suite in the
 * bulk waves is data; the mechanics live here once.
 */

export const honoFace = (path: string, init?: RequestInit) =>
  createApp({ effectWireFaces: false }).app.request(path, init);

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

mport type * as v from "valibot";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";

/**
 * F2-final shared wire-parity harness (KFL-438): drives BOTH faces through
 * the real app chain for a declared case table. Every parity suite in the
 * bulk waves is data; the mechanics live here once.
 */

export const honoFace = (path: string, init?: RequestInit) =>
  createApp({ effectWireFaces: false }).app.request(path, init);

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

export type WireCase = {
  /** Case name (assertion message). */
  readonly name: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path template; {tokens} are filled from the fixture context. */
  readonly path: string;
  /** Valibot schema for the JSON body (typed fixture payload). */
  readonly bodySchema?: v.GenericSchema | undefined;
  /** JSON body (already fixture-populated) or a raw string for malformed. */
  readonly body?: unknown;
  /** Response fields to normalize before byte comparison. */
  readonly volatile?: readonly string[];
  /** Expected hono-face status (guards against silent contract drift). */
  readonly expectStatus?: number;
  /** When the response body is not JSON-parseable parity material, compare
   * text verbatim (no normalization). */
  readonly rawText?: boolean;
};

export type CaseFixture<Context> = () => Promise<
  Context & { session: "auth" | "anon" }
>;

export type ParityCase<Context> = WireCase & {
  /** Builds fixtures fresh for THIS case; returns the path-fill context
   * (e.g. { boardId }) and sets the session mock. */
  readonly fixture: CaseFixture<Context>;
};

export function runWireParitySuite<Context>(
  title: string,
  cases: readonly ParityCase<Context>[],
  getPath: (template: string, context: Context) => string,
) {
  describe(title, () => {
    for (const parityCase of cases) {
      it(`${parityCase.method} ${parityCase.path}: ${parityCase.name}`, async () => {
        const context = await parityCase.fixture();
        if (context.session === "anon") {
          mockAnonymousSession();
        } else {
          mockAuthenticatedSession(
            (
              context as {
                user?: Parameters<typeof mockAuthenticatedSession>[0];
              }
            ).user,
          );
        }
        const path = getPath(parityCase.path, context);
        const init: RequestInit = { method: parityCase.method };
        if (parityCase.body !== undefined) {
          init.headers = { "content-type": "application/json" };
          init.body =
            typeof parityCase.body === "string"
              ? parityCase.body
              : JSON.stringify(parityCase.body);
        }
        const hono = await honoFace(path, init);
        const effect = await effectFace(path, init);
        const [honoBody, effectBody] = await Promise.all([
          hono.text(),
          effect.text(),
        ]);
        expect(effect.status, `${parityCase.name}: status parity`).toBe(
          hono.status,
        );
        // The Effect face must have served it (no Hono-vs-Hono).
        expect(effect.headers.get("x-kaneo-face")).toBe("effect");
        if (parityCase.expectStatus !== undefined) {
          expect(hono.status).toBe(parityCase.expectStatus);
        }
        const volatile = parityCase.volatile ?? [];
        expect(
          parityCase.rawText ? effectBody : normalizeBody(volatile)(effectBody),
          `${parityCase.name}: body parity`,
        ).toBe(
          parityCase.rawText ? honoBody : normalizeBody(volatile)(honoBody),
        );
        expect(sortedHeaders(effect), `${parityCase.name}: header parity`).toBe(
          sortedHeaders(hono),
        );
      });
    }
  });
}
