/**
 * Wire-face response constructors for the Effect HttpApi faces (F2a/KFL-436).
 * Each is a byte-level replica of the Hono face's construction, so the two
 * faces answer identically on every response class:
 *
 * - `wireJson` mirrors hono's `Context#json` (`JSON.stringify` +
 *   `content-type: application/json`), including the empty-body face when
 *   `JSON.stringify` returns `undefined`.
 * - `wireValidationFailure` mirrors @hono/standard-validator's failure body
 *   (`{ data, error, success: false }`, 400). Issues pass through verbatim:
 *   the validator only sanitizes the "header" target (RESTRICTED_DATA_FIELDS).
 * - `JSON_BODY_CONTENT_TYPE` is hono/validator's json content-type gate,
 *   verbatim (a non-json or missing content-type skips body parsing).
 * - Error faces go through `handleAppError` (the app's real onError), which
 *   passes HTTPException responses through verbatim (`getResponse()`), maps
 *   tagged `static status` errors, captures to Sentry, and renders the JSON
 *   `{ message, error }` 500 for anything else — identical to the Hono face.
 *
 * The label wire-parity integration suite pins both faces' equality on
 * every response class, so any drift between this file and the Hono face
 * fails CI.
 */

export const JSON_BODY_CONTENT_TYPE =
  /^application\/([a-z-.]+\+)?json(;\s*[a-zA-Z0-9-]+=([^;]+))*$/i;

export const wireJson = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

export const wireValidationFailure = (
  data: unknown,
  issues: readonly unknown[],
): Response => wireJson({ data, error: issues, success: false }, 400);
