import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// The client mints windowId from Math.random at module load. Pin it before
// importing so the X-Kaneo-Window-Id header is comparable.
vi.spyOn(Math, "random").mockReturnValue(0.123456789);
const { client, windowId } = await import("./client");

// The endpoints the web app calls, from the list the contract is generated from.
const ENDPOINTS = readFileSync(
  new URL("../../../apps/api/src/contract.endpoints.txt", import.meta.url),
  "utf8",
)
  .trim()
  .split("\n")
  .map((line) => line.split(" ") as [verb: string, path: string]);

type Captured = {
  url: string;
  method: string | undefined;
  headers: unknown;
  body: unknown;
  credentials: RequestCredentials | undefined;
};
type LooseFn = (args?: unknown) => Promise<unknown>;
type LooseClient = { [key: string]: LooseClient | LooseFn };

let captured: Captured[] = [];
let respond: () => Promise<Response> = async () =>
  new Response("{}", { headers: { "Content-Type": "application/json" } });

const fetchStub = (input: RequestInfo | URL, init?: RequestInit) => {
  captured.push({
    url: String(input),
    method: init?.method,
    headers: init?.headers,
    body: init?.body,
    credentials: init?.credentials,
  });
  return respond();
};

vi.stubGlobal("fetch", fetchStub);

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  respond = async () =>
    new Response("{}", { headers: { "Content-Type": "application/json" } });
});

function keysOf([verb, path]: [string, string]): string[] {
  return [...path.slice(1).split("/"), `$${verb.toLowerCase()}`];
}

function fillParams(path: string, value: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const segment of path.split("/")) {
    if (segment.startsWith(":")) params[segment.slice(1)] = value;
  }
  return params;
}

const apiUrl = "http://localhost:1337/api";

// Runs one client call and returns what it handed to fetch.
async function call(
  client: unknown,
  keys: string[],
  args: unknown,
): Promise<Captured> {
  captured = [];
  let node: LooseClient | LooseFn = client as LooseClient;
  for (const key of keys) {
    node = (node as LooseClient)[key] as LooseClient | LooseFn;
  }
  await (node as LooseFn)(args);
  expect(captured).toHaveLength(1);
  return captured[0] as Captured;
}

// The request building was copied from hono's client (MIT notice in
// client.ts); these pins hold it to the behaviours the web relies on now that
// the hono reference client is gone (D2).

describe("contract client", () => {
  it("mints a tab-stable windowId", () => {
    expect(windowId).toMatch(/^[a-z0-9]{9}$/);
  });

  it("builds one well-formed request per contract endpoint", async () => {
    for (const endpoint of ENDPOINTS) {
      const [verb, path] = endpoint;
      const got = await call(client, keysOf(endpoint), {
        param: fillParams(path, "abc"),
      });
      expect(got.method, `${verb} ${path}`).toBe(verb);
      expect(got.url, `${verb} ${path}`).toBe(
        `${apiUrl}${path.replace(/:[^/]+/g, "abc")}`,
      );
      expect(got.credentials).toBe("include");
      const headers = got.headers as Record<string, string>;
      expect(headers["X-Kaneo-Window-Id"], `${verb} ${path}`).toBe(windowId);
      expect(headers["Content-Type"]).toBe("application/json");
    }
  });

  it("serializes only a truthy json body, never on GET or HEAD", async () => {
    const put = await call(client, ["board", ":id", "$put"], {
      param: { id: "b1" },
      json: { name: "a b&c=d?e#f", nested: { list: [1, null, true] } },
    });
    expect(put.body).toBe(
      JSON.stringify({
        name: "a b&c=d?e#f",
        nested: { list: [1, null, true] },
      }),
    );

    // falsy json (0, "", null, false) is not serialized; {} is truthy and
    // serializes to "{}" — hono's behaviour, kept.
    for (const json of [0, "", null, false]) {
      const got = await call(client, ["board", ":id", "$put"], {
        param: { id: "b1" },
        json,
      });
      expect(got.body).toBeUndefined();
    }
    const emptyObject = await call(client, ["board", ":id", "$put"], {
      param: { id: "b1" },
      json: {},
    });
    expect(emptyObject.body).toBe("{}");

    const get = await call(client, ["board", "$get"], {
      query: { organizationId: "o1" },
      json: { name: "x" },
    });
    expect(get.body).toBeUndefined();
  });

  it("appends ? for an empty query and skips undefined values", async () => {
    const empty = await call(client, ["board", "$get"], { query: {} });
    expect(empty.url).toBe(`${apiUrl}/board?`);

    const sparse = await call(client, ["board", "$get"], {
      query: { skip: undefined, take: "5" },
    });
    expect(sparse.url).toBe(`${apiUrl}/board?take=5`);
  });

  it("repeats query keys and encodes values as URLSearchParams does", async () => {
    const got = await call(client, ["board", "$get"], {
      query: { tag: ["a", "b c"], q: "a b&c=d?e#f/g", status: "open" },
    });
    expect(got.url).toBe(
      `${apiUrl}/board?tag=a&tag=b+c&q=a+b%26c%3Dd%3Fe%23f%2Fg&status=open`,
    );
  });

  it("removes a segment for an empty parameter and inserts values unencoded", async () => {
    const got = await call(client, ["board", ":id", "$get"], {
      param: { id: "" },
    });
    expect(got.url).toBe(`${apiUrl}/board`);

    const raw = await call(client, ["board", ":id", "$get"], {
      param: { id: "a b&c=d?e#f%20g" },
    });
    expect(raw.url).toBe(`${apiUrl}/board/a b&c=d?e#f%20g`);
  });

  it("returns undefined for symbol and then access", () => {
    const probe = Symbol("probe");
    const loose = client as unknown as Record<string | symbol, unknown>;
    expect(loose.then).toBeUndefined();
    expect(loose[probe]).toBeUndefined();
    const board = loose.board as Record<string | symbol, unknown>;
    expect(board.then).toBeUndefined();
    expect(board[probe]).toBeUndefined();
  });

  it("reports a failed fetch as a connection error", async () => {
    respond = () => Promise.reject(new TypeError("fetch failed"));
    await expect(
      call(client, keysOf(["GET", "/board"]), undefined),
    ).rejects.toThrow(/Failed to connect to API server/);
  });

  it("rethrows any other fetch error unchanged", async () => {
    respond = () => Promise.reject(new Error("network down"));
    await expect(
      call(client, keysOf(["GET", "/board"]), undefined),
    ).rejects.toThrow("network down");
  });
});
