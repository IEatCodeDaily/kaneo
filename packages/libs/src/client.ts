/// <reference types="vite/types/importMeta.d.ts" />

import type { Api } from "@kaneo/api/contract";
import { resolveApiBaseUrl } from "./api-url";

const apiUrl = resolveApiBaseUrl(import.meta.env.VITE_API_URL);

// Generate once per tab load
export const windowId = Math.random().toString(36).substring(2, 11);

const request = (input: RequestInfo | URL, init?: RequestInit) => {
  return fetch(input, {
    ...init,
    headers: {
      ...init?.headers,
      "Content-Type": "application/json",
      "X-Kaneo-Window-Id": windowId,
    },
    credentials: "include",
  }).catch((error) => {
    if (error instanceof TypeError && error.message.includes("fetch")) {
      throw new Error(
        `Failed to connect to API server at ${apiUrl}. This might be due to CORS configuration issues or the server not running. Please check your environment variables and server status.`,
      );
    }
    throw error;
  });
};

// Request building copied from hono@4.12.31 client/client.js and
// client/utils.js, reduced to the surface the web app uses (no form, cookie,
// header, $url or $ws). Keep it equal to Hono's while the request-shape test
// compares the two clients.
/*
MIT License

Copyright (c) 2021 - present, Yusuke Wada and Hono contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
type Args = {
  param?: Record<string, string>;
  query?: Record<string, string | string[] | undefined>;
  json?: unknown;
};

function buildSearchParams(query: NonNullable<Args["query"]>): URLSearchParams {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) searchParams.append(key, item);
    } else {
      searchParams.set(key, value);
    }
  }
  return searchParams;
}

function replaceUrlParam(url: string, params: Record<string, string>): string {
  let result = url;
  for (const [key, value] of Object.entries(params)) {
    const pattern = new RegExp(`/:${key}(?:{[^/]+})?\\??(?=/|$)`);
    result = result.replace(pattern, value ? `/${value}` : "");
  }
  return result;
}

function removeIndexString(url: string): string {
  if (/^https?:\/\/[^/]+?\/index(?=\?|$)/.test(url)) {
    return url.replace(/\/index(?=\?|$)/, "/");
  }
  return url.replace(/\/index(?=\?|$)/, "");
}

function createClient(path: string[]): unknown {
  return new Proxy(() => {}, {
    get(_target, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      return createClient([...path, key]);
    },
    apply(_target, _this, [args]: [Args?]) {
      const last = path.at(-1);
      if (!last?.startsWith("$")) {
        throw new Error(`Not a client method: ${path.join("/")}`);
      }
      const method = last.slice(1).toUpperCase();
      let url = `${apiUrl.replace(/\/+$/, "")}/${path.slice(0, -1).join("/")}`;
      url = removeIndexString(url);
      url = replaceUrlParam(url, args?.param ?? {});
      if (args?.query) {
        url += `?${buildSearchParams(args.query)}`;
      }
      const body = args?.json ? JSON.stringify(args.json) : undefined;
      const setBody = !(method === "GET" || method === "HEAD");
      return request(url, { body: setBody ? body : undefined, method });
    },
  });
}

export const client = createClient([]) as Api;
