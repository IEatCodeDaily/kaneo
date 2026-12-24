/**
 * The request context the API's shared middleware and the wire faces operate
 * on. Historically Hono's Context; since D2 (KFL-438) a local structural type
 * covering exactly the surface the code uses: get/set plus
 * req.{raw,method,header,query,param,json}. The wire executor's shim
 * (effect/http/wire-executor.ts) is the canonical implementation.
 */
export type Context = {
  // biome-ignore lint/suspicious/noExplicitAny: mirrors the plain `Context`
  // of hono (its default Env), which typed every get as `any`; tightening it
  // here would change dozens of middleware signatures at once.
  get: (key: string) => any;
  set: (key: string, value: unknown) => void;
  req: {
    raw: Request;
    method: string;
    header: (name: string) => string | undefined;
    query: (key: string) => string | undefined;
    param: (key: string) => string | undefined;
    json: () => Promise<unknown>;
  };
};

/** The middleware continuation; the wire executor's replay resolves it. */
export type Next = () => Promise<void>;
