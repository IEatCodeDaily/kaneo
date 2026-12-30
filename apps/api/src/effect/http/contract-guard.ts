import type { Effect } from "effect";
import type * as v from "valibot";
import type {
  Api,
  ClientResponse,
  InferRequestType,
  InvalidJSONValue,
  JSONPrimitive,
  JSONValue,
  SuccessStatusCode,
} from "../../contract";
import type { EndpointSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * Compile-time guard tying an Effect endpoint spec to its web contract leaf
 * (`apps/api/src/contract.ts`). Returns the spec object unchanged; it adds no
 * runtime behaviour. Every wrapper line names its contract endpoint as
 * `checked<"GET", "/board/:id">()` (method + contract path without `/api`).
 *
 * It fails the API typecheck when:
 * - the contract has no such method + path;
 * - the spec's `method` or `path` differs from the contract endpoint's;
 * - the core's success value (as JSON) does not fit the contract's 2xx body,
 *   or lacks a key the contract body has (optional keys included);
 * - the contract's `json`, `query` or path parameters do not fit the spec's
 *   schemas / path, or the schema no longer knows a key the contract may send
 *   (valibot would drop it silently);
 * - the core's success type is `never`, `any` or `unknown`.
 *
 * `"late-body"` skips only the json body check: the body is validated in the
 * endpoint's probe (`lateJson`), not by `bodySchema`.
 *
 * A drifted spec returns `{ contractDrift: [...] }` instead of its spec type,
 * so the enclosing `endpoints` array (or `serve` call) fails to typecheck at
 * the wrapper line. The spec type is inferred from a plain constraint, not
 * from a conditional over the inferred type: TypeScript skips inference for
 * context-sensitive arguments (the unannotated `({ params }) => ...` cores)
 * whenever the parameter type mentions a conditional in the inferred type.
 */

// Adapted from Hono 4.12.31 utils/types.d.ts (JSONParsed), MIT notice kept as
// required. Hono maps bigint to never, which disappears from a union such as
// `bigint | null`; here it becomes a type that fits no contract field.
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
type NotJson = { readonly notJson: "bigint" };
type InvalidToNull<T> = T extends InvalidJSONValue ? null : T;
type IsInvalid<T> = T extends InvalidJSONValue ? true : false;
type OmitSymbolKeys<T> = {
  [K in keyof T as K extends symbol ? never : K]: T[K];
};
type JSONParsed<T> = T extends { toJSON(): infer J }
  ? (() => J) extends () => JSONPrimitive
    ? J
    : (() => J) extends () => { toJSON(): unknown }
      ? // biome-ignore lint/complexity/noBannedTypes: mirrors Hono's JSONParsed (MIT notice above)
        {}
      : JSONParsed<J>
  : T extends JSONPrimitive
    ? T
    : T extends InvalidJSONValue
      ? never
      : T extends ReadonlyArray<unknown>
        ? {
            [K in keyof T]: JSONParsed<InvalidToNull<T[K]>>;
          } extends infer A
          ? A extends ReadonlyArray<unknown>
            ? A
            : JSONParsed<InvalidToNull<T[number]>>[]
          : never
        : T extends Set<unknown> | Map<unknown, unknown> | Record<string, never>
          ? // biome-ignore lint/complexity/noBannedTypes: mirrors Hono's JSONParsed (MIT notice above)
            {}
          : T extends object
            ? {
                [K in keyof OmitSymbolKeys<T> as IsInvalid<T[K]> extends true
                  ? never
                  : K]: boolean extends IsInvalid<T[K]>
                  ? JSONParsed<T[K]> | undefined
                  : JSONParsed<T[K]>;
              }
            : T extends unknown
              ? T extends bigint
                ? NotJson
                : JSONValue
              : never;

// --- contract leaf lookup: method + path -> Api[...] ---

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type MethodKey = {
  GET: "$get";
  POST: "$post";
  PUT: "$put";
  PATCH: "$patch";
  DELETE: "$delete";
};
type SplitPath<S extends string> = S extends `${infer Head}/${infer Tail}`
  ? [Head, ...SplitPath<Tail>]
  : [S];
type Walk<T, Segs extends readonly string[]> = Segs extends readonly [
  infer Head extends string,
  ...infer Rest extends readonly string[],
]
  ? Head extends keyof T
    ? Walk<T[Head], Rest>
    : never
  : T;
type StripFirst<P extends string> = P extends `/${infer Rest}` ? Rest : never;
type RelativePath<P extends string> =
  StripFirst<P> extends `${string}/${infer Rest}` ? `/${Rest}` : "/";
type Leaf<M extends Method, P extends string> =
  Walk<Api, SplitPath<StripFirst<P>>> extends infer Node
    ? [Node] extends [never]
      ? never
      : MethodKey[M] extends keyof Node
        ? Node[MethodKey[M]]
        : never
    : never;

// --- contract side ---

type RequestOf<F> = InferRequestType<F>;
type SuccessBody<F> =
  Awaited<ReturnType<Extract<F, (...args: never[]) => unknown>>> extends infer R
    ? R extends ClientResponse<infer Body, infer Status, infer _Format>
      ? [Extract<Status, SuccessStatusCode>] extends [never]
        ? never
        : Body
      : never
    : never;

type JsonOf<F> =
  RequestOf<F> extends infer R
    ? "json" extends keyof R
      ? R["json"]
      : undefined
    : never;
type QueryOf<F> =
  RequestOf<F> extends infer R
    ? "query" extends keyof R
      ? R["query"]
      : undefined
    : never;
type ParamOf<F> =
  RequestOf<F> extends infer R
    ? "param" extends keyof R
      ? R["param"]
      : // biome-ignore lint/complexity/noBannedTypes: an endpoint without path params takes `{}`
        {}
    : never;

type ParamNames<Segs extends readonly string[]> = Segs extends readonly [
  infer Head extends string,
  ...infer Rest extends readonly string[],
]
  ? Head extends `:${infer Name}`
    ? [Name, ...ParamNames<Rest>]
    : ParamNames<Rest>
  : [];
type PathParams<P extends string> = {
  [K in ParamNames<SplitPath<StripFirst<P>>>[number]]: string;
};

// --- checks; each returns null when it holds, a labelled payload otherwise ---

/**
 * Every key of the expected body must exist in the actual body (optional
 * keys included). Plain assignability misses a removed optional key, so the
 * keys are walked separately; index signatures are left to assignability.
 * `any` is assignable to everything, so it only fits where the contract has
 * `any` or `unknown` too.
 * Depth is capped: recursive JSON types (jsonb columns) never terminate, and
 * a body nested deeper than the cap still has its top-level keys checked.
 */
type KeysFit<
  Expected,
  Actual,
  D extends readonly unknown[] = [],
> = unknown extends Expected
  ? true
  : 0 extends 1 & Actual
    ? { expected: Expected; got: "any" }
    : D["length"] extends 6
      ? true
      : [Expected] extends [never]
        ? true
        : Expected extends unknown
          ? KeysFitMember<Expected, Actual, [...D, 0]>
          : never;

/** One expected member fits when at least one actual member carries its keys. */
type KeysFitMember<Expected, Actual, D extends readonly unknown[]> = (
  Actual extends unknown
    ? KeysFitOne<Expected, Actual, D>
    : never
) extends infer R
  ? [R] extends [never]
    ? { expected: Expected; got: Actual }
    : true extends R
      ? true
      : R
  : true;

type KeysFitOne<Expected, Actual, D extends readonly unknown[]> =
  Expected extends ReadonlyArray<unknown>
    ? Actual extends ReadonlyArray<infer ActualEl>
      ? KeysFit<Expected[number], ActualEl, D>
      : { expected: Expected; got: Actual }
    : Expected extends object
      ? Actual extends object
        ? string extends keyof Expected
          ? true
          : [Exclude<keyof Expected, keyof Actual>] extends [never]
            ? {
                [K in keyof Expected]-?: KeysFit<
                  Expected[K],
                  K extends keyof Actual ? Actual[K] : never,
                  D
                >;
              }[keyof Expected] extends infer R
              ? [Exclude<R, true>] extends [never]
                ? true
                : Exclude<R, true>
              : true
            : { missingKeys: Exclude<keyof Expected, keyof Actual> }
        : { expected: Expected; got: Actual }
      : true;

export type BodyDrift<A, Expected> = [A] extends [never]
  ? { body: "core returns never" }
  : unknown extends A
    ? { body: "core returns any or unknown" }
    : [JSONParsed<A>] extends [never]
      ? { body: "core result is not JSON-serialisable" }
      : [JSONParsed<A>] extends [Expected]
        ? KeysFit<Expected, JSONParsed<A>> extends true
          ? null
          : { body: KeysFit<Expected, JSONParsed<A>> }
        : { body: { expected: Expected; got: JSONParsed<A> } };

/** What every spec carries: its method and its group-relative path. */
type RouteShape = { readonly method: string; readonly path: string };

type RouteDrift<
  S,
  M extends Method,
  P extends string,
  Raw extends boolean,
> = Raw extends true
  ? null
  : S extends { readonly method: M; readonly path: RelativePath<P> }
    ? null
    : {
        route: {
          expected: [M, RelativePath<P>];
          spec: [
            S extends RouteShape ? S["method"] : never,
            S extends RouteShape ? S["path"] : never,
          ];
        };
      };

type JsonDrift<F, B> = "json" extends keyof RequestOf<F>
  ? B extends v.GenericSchema
    ? [JsonOf<F>] extends [v.InferInput<B>]
      ? KeysFit<JsonOf<F>, v.InferInput<B>> extends true
        ? null
        : { json: KeysFit<JsonOf<F>, v.InferInput<B>> }
      : { json: { contract: JsonOf<F>; schemaInput: v.InferInput<B> } }
    : { json: { contract: JsonOf<F>; schemaInput: "missing bodySchema" } }
  : B extends v.GenericSchema
    ? // biome-ignore lint/complexity/noBannedTypes: empty input probe: `{}` is the widest JSON body, not a general object
      [{}] extends [v.InferInput<B>]
      ? null
      : { json: { contract: "no body"; schemaInput: v.InferInput<B> } }
    : null;

type QueryDrift<F, Q> = "query" extends keyof RequestOf<F>
  ? Q extends v.GenericSchema
    ? [NonNullable<QueryOf<F>>] extends [v.InferInput<Q>]
      ? KeysFit<NonNullable<QueryOf<F>>, v.InferInput<Q>> extends true
        ? undefined extends QueryOf<F>
          ? // biome-ignore lint/complexity/noBannedTypes: empty input probe: `{}` is the widest JSON body, not a general object
            [{}] extends [v.InferInput<Q>]
            ? null
            : { query: { contract: QueryOf<F>; schemaInput: v.InferInput<Q> } }
          : null
        : { query: KeysFit<NonNullable<QueryOf<F>>, v.InferInput<Q>> }
      : { query: { contract: QueryOf<F>; schemaInput: v.InferInput<Q> } }
    : { query: { contract: QueryOf<F>; schemaInput: "missing querySchema" } }
  : Q extends v.GenericSchema
    ? // biome-ignore lint/complexity/noBannedTypes: empty input probe: `{}` is the widest JSON body, not a general object
      [{}] extends [v.InferInput<Q>]
      ? null
      : { query: { contract: "no query"; schemaInput: v.InferInput<Q> } }
    : null;

type ParamDrift<F, P extends string> = [ParamOf<F>] extends [PathParams<P>]
  ? [PathParams<P>] extends [ParamOf<F>]
    ? null
    : { param: { contract: ParamOf<F>; path: PathParams<P> } }
  : { param: { contract: ParamOf<F>; path: PathParams<P> } };

// --- wrapper ---

/**
 * The success type of the spec's core. Read from the inferred spec type:
 * inference from a context-sensitive arrow (the unannotated destructured
 * `({ params }) => ...` every spec uses) is skipped, so the type is taken
 * from the finished object instead of inferred alongside the call.
 */
type CoreSuccess<S> = S extends { core: (i: never) => infer R }
  ? R extends Effect.Effect<infer A, infer _E, infer _R>
    ? A
    : never
  : never;

type SchemaAt<S, K extends PropertyKey> = K extends keyof S
  ? NonNullable<S[K]> extends v.GenericSchema
    ? NonNullable<S[K]>
    : undefined
  : undefined;

type Problems<
  S,
  M extends Method,
  P extends string,
  Mode,
  Raw extends boolean,
> =
  | RouteDrift<S, M, P, Raw>
  | BodyDrift<CoreSuccess<S>, SuccessBody<Leaf<M, P>>>
  | (Mode extends "late-body"
      ? null
      : JsonDrift<Leaf<M, P>, SchemaAt<S, "bodySchema">>)
  | QueryDrift<Leaf<M, P>, SchemaAt<S, "querySchema">>
  | (Raw extends true ? null : ParamDrift<Leaf<M, P>, RelativePath<P>>);

type Drift<S, M extends Method, P extends string, Mode, Raw extends boolean> = [
  Leaf<M, P>,
] extends [never]
  ? { contractDrift: ["no contract endpoint", M, P] }
  : Exclude<Problems<S, M, P, Mode, Raw>, null> extends infer D
    ? [D] extends [never]
      ? never
      : { contractDrift: [M, P, D] }
    : never;

/**
 * A clean spec comes back as the plain spec type; a drifted spec returns the drift payload
 * instead, which fails that array's element type at the wrapper call.
 */
type Result<
  S,
  M extends Method,
  P extends string,
  Mode,
  Raw extends boolean,
  R,
> =
  Drift<S, M, P, Mode, Raw> extends infer D
    ? [D] extends [never]
      ? R
      : { readonly contractDrift: D }
    : R;

export const checked =
  <
    M extends Method,
    P extends string,
    Mode extends "late-body" | undefined = undefined,
  >() =>
  <const S extends EndpointSpec>(
    spec: S,
  ): Result<S, M, P, Mode, false, EndpointSpec> =>
    spec as unknown as Result<S, M, P, Mode, false, EndpointSpec>;

export const checkedRaw =
  <
    M extends Method,
    P extends string,
    Mode extends "late-body" | undefined = undefined,
  >() =>
  <const S extends Omit<WireEndpointConfig, "params">>(
    spec: S,
  ): Result<S, M, P, Mode, true, Omit<WireEndpointConfig, "params">> =>
    spec as unknown as Result<
      S,
      M,
      P,
      Mode,
      true,
      Omit<WireEndpointConfig, "params">
    >;

/**
 * The body check of `checked` for a plain edge handler (D1): the awaited,
 * JSON-serialised form of what the handler returns must fit the contract
 * leaf's 2xx body, exactly as a spec core's success value must. A drift
 * returns the drift payload instead of the handler, failing the call site.
 */
export const checkedHandler =
  <M extends Method, P extends string>() =>
  <A, Args extends unknown[]>(
    handler: (...args: Args) => A,
  ): BodyDrift<Awaited<A>, SuccessBody<Leaf<M, P>>> extends infer D
    ? Exclude<D, null> extends infer E
      ? [E] extends [never]
        ? typeof handler
        : { readonly contractDrift: E }
      : never
    : never =>
    handler as never;
