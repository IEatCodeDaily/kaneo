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

import type * as v from "valibot";

export const JSON_BODY_CONTENT_TYPE =
  /^application\/([a-z-.]+\+)?json(;\s*[a-zA-Z0-9-]+=([^;]+))*$/i;

export const wireJson = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

export const wireText = (text: string, status = 200): Response =>
  new Response(text, {
    status,
    headers: { "content-type": "text/plain; charset=UTF-8" },
  });

export const wireHtml = (html: string, status = 200): Response =>
  new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=UTF-8" },
  });

export const wireNotFound = (): Response => wireText("404 Not Found", 404);

export const wireRedirect = (location: string, status = 302): Response => {
  const locationString = String(location);
  const hasNonLatin1 = locationString
    .split("")
    .some((char) => char.charCodeAt(0) > 0xff);
  return new Response(null, {
    status,
    headers: {
      Location: hasNonLatin1 ? encodeURI(locationString) : locationString,
    },
  });
};

export const wireValidationFailure = (
  data: unknown,
  issues: readonly unknown[],
): Response => wireJson({ data, error: issues, success: false }, 400);

/**
 * hono's query parser (utils/url.js tryDecode/_decodeURI/_getQueryParam),
 * verbatim - replay must parse EXACTLY like the hono Context so
 * validation-failure data bytes, duplicate-key arrays, empty-name skipping,
 * and prototype-key behavior match byte-for-byte.
 */
export const tryDecode = (
  str: string,
  decoder: (input: string) => string,
): string => {
  try {
    return decoder(str);
  } catch {
    return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
      try {
        return decoder(match);
      } catch {
        return match;
      }
    });
  }
};

const decodeQueryValue = (raw: string): string => {
  let value = raw;
  if (!/[%+]/.test(value)) {
    return value;
  }
  if (value.indexOf("+") !== -1) {
    value = value.replace(/\+/g, " ");
  }
  return value.indexOf("%") !== -1
    ? tryDecode(value, decodeURIComponent)
    : value;
};

export const getQueryParams = (url: string): Record<string, string[]> => {
  const results: Record<string, string[]> = {};
  const encoded = /[%+]/.test(url);
  let keyIndex = url.indexOf("?", 8);
  while (keyIndex !== -1) {
    const nextKeyIndex = url.indexOf("&", keyIndex + 1);
    let valueIndex = url.indexOf("=", keyIndex);
    if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) {
      valueIndex = -1;
    }
    let name = url.slice(
      keyIndex + 1,
      valueIndex === -1
        ? nextKeyIndex === -1
          ? undefined
          : nextKeyIndex
        : valueIndex,
    );
    if (encoded) {
      name = decodeQueryValue(name);
    }
    keyIndex = nextKeyIndex;
    if (name === "") {
      continue;
    }
    let value: string;
    if (valueIndex === -1) {
      value = "";
    } else {
      value = url.slice(
        valueIndex + 1,
        nextKeyIndex === -1 ? undefined : nextKeyIndex,
      );
      if (encoded) {
        value = decodeQueryValue(value);
      }
    }
    if (!(results[name] && Array.isArray(results[name]))) {
      results[name] = [];
    }
    results[name]?.push(value);
  }
  return results;
};

/** hono's getQueryParam (utils/url.js `_getQueryParam(url, key)`), verbatim. */
export const getQueryParam = (url: string, key: string): string | undefined => {
  if (!key) return undefined;
  if (!/[%+]/.test(key)) {
    let keyIndex = url.indexOf("?", 8);
    if (keyIndex === -1) return undefined;
    if (!url.startsWith(key, keyIndex + 1)) {
      keyIndex = url.indexOf(`&${key}`, keyIndex + 1);
    }
    while (keyIndex !== -1) {
      const trailingKeyCode = url.charCodeAt(keyIndex + key.length + 1);
      if (trailingKeyCode === 61) {
        const valueIndex = keyIndex + key.length + 2;
        const endIndex = url.indexOf("&", valueIndex);
        return decodeQueryValue(
          url.slice(valueIndex, endIndex === -1 ? undefined : endIndex),
        );
      }
      if (trailingKeyCode === 38 || Number.isNaN(trailingKeyCode)) {
        return "";
      }
      keyIndex = url.indexOf(`&${key}`, keyIndex + 1);
    }
    if (!/[%+]/.test(url)) return undefined;
  }
  const encoded = /[%+]/.test(url);
  const results: Record<string, string> = {};
  let keyIndex = url.indexOf("?", 8);
  while (keyIndex !== -1) {
    const nextKeyIndex = url.indexOf("&", keyIndex + 1);
    let valueIndex = url.indexOf("=", keyIndex);
    if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) {
      valueIndex = -1;
    }
    let name = url.slice(
      keyIndex + 1,
      valueIndex === -1
        ? nextKeyIndex === -1
          ? undefined
          : nextKeyIndex
        : valueIndex,
    );
    if (encoded) {
      name = decodeQueryValue(name);
    }
    keyIndex = nextKeyIndex;
    if (name === "") {
      continue;
    }
    let value: string;
    if (valueIndex === -1) {
      value = "";
    } else {
      value = url.slice(
        valueIndex + 1,
        nextKeyIndex === -1 ? undefined : nextKeyIndex,
      );
      if (encoded) {
        value = decodeQueryValue(value);
      }
    }
    results[name] ??= value;
  }
  return results[key];
};

/**
 * hono validator("query", ...) replay: duplicate keys collapse into arrays
 * and a failure renders the same 400 body as the Hono face.
 */
export async function validateQuery<S extends v.GenericSchema>(
  schema: S,
  request: Request,
): Promise<v.InferOutput<S> | Response> {
  const queryRecord: Record<string, unknown> = Object.fromEntries(
    Object.entries(getQueryParams(request.url)).map(([key, values]) =>
      values.length === 1 ? [key, values[0]] : [key, values],
    ),
  );
  const result = await schema["~standard"].validate(queryRecord);
  if (result.issues) {
    return wireValidationFailure(queryRecord, [...result.issues]);
  }
  return result.value as v.InferOutput<S>;
}

/** hono validator("param", ...) replay for the edge routes. */
export async function validateParams<S extends v.GenericSchema>(
  schema: S,
  params: Record<string, string>,
): Promise<v.InferOutput<S> | Response> {
  const result = await schema["~standard"].validate(params);
  if (result.issues) {
    return wireValidationFailure(params, [...result.issues]);
  }
  return result.value as v.InferOutput<S>;
}

/**
 * hono validator("json", ...) replay, shared by the edge routes and the
 * executor: a missing or non-json content-type leaves the value `{}`
 * (hono/validator's default — the body is never read), a malformed body is
 * hono/validator's exact 400 face (the bare text body of
 * `HTTPException(400, { message: "Malformed JSON in request body" })`
 * rendered by app.onError, no content-type), and a schema failure renders
 * the standard-validator 400 body. The body read is injectable so the
 * executor can share it with its organization-access body source instead of
 * consuming the stream twice.
 */
export async function validateJsonBody<S extends v.GenericSchema>(
  schema: S,
  request: Request,
  readJson: () => Promise<unknown> = () => request.json(),
): Promise<v.InferOutput<S> | Response> {
  let raw: unknown = {};
  const contentType = request.headers.get("content-type");
  if (contentType && JSON_BODY_CONTENT_TYPE.test(contentType)) {
    try {
      raw = await readJson();
    } catch {
      return new Response("Malformed JSON in request body", { status: 400 });
    }
  }
  const result = await schema["~standard"].validate(raw);
  if (result.issues) {
    return wireValidationFailure(raw, [...result.issues]);
  }
  return result.value as v.InferOutput<S>;
}
