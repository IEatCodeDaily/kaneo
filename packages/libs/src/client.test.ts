import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Both clients mint windowId from Math.random at module load. Pin it before
// importing them so the X-Kaneo-Window-Id header is comparable.
vi.spyOn(Math, "random").mockReturnValue(0.123456789);
const { client: contractClient, windowId } = await import("./client");
const { client: honoClient, windowId: honoWindowId } = await import("./hono");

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

const cases: {
  name: string;
  args: (path: string) => unknown;
}[] = [
  { name: "no args", args: () => undefined },
  { name: "empty args", args: () => ({}) },
  {
    name: "json body, param and query",
    args: (path) => ({
      param: fillParams(path, "abc"),
      query: { limit: "10", offset: "0" },
      json: { name: "a b&c=d?e#f", nested: { list: [1, null, true] } },
    }),
  },
  { name: "empty json", args: () => ({ json: {} }) },
  { name: "falsy json", args: () => ({ json: 0 }) },
  {
    name: "missing json",
    args: (path) => ({ param: fillParams(path, "abc") }),
  },
  { name: "empty query", args: () => ({ query: {} }) },
  {
    name: "undefined query value",
    args: () => ({ query: { skip: undefined, take: "5" } }),
  },
  {
    name: "repeated query keys",
    args: () => ({ query: { tag: ["a", "b c"], status: "open" } }),
  },
  {
    name: "empty parameter",
    args: (path) => ({ param: fillParams(path, "") }),
  },
  {
    name: "reserved characters",
    args: (path) => ({
      param: fillParams(path, "a b&c=d?e#f%20g"),
      query: { q: "a b&c=d?e#f/g" },
    }),
  },
  {
    name: "already-encoded characters",
    args: (path) => ({
      param: fillParams(path, "%2F%20%26"),
      query: { q: "%2F%20%26" },
    }),
  },
];

describe("contract client", () => {
  it("pins windowId for both clients", () => {
    expect(windowId).toBe(honoWindowId);
    expect(windowId).toMatch(/^[a-z0-9]{9}$/);
  });

  for (const { name, args } of cases) {
    it(`matches hc on all ${ENDPOINTS.length} endpoints: ${name}`, async () => {
      for (const endpoint of ENDPOINTS) {
        const keys = keysOf(endpoint);
        const callArgs = args(endpoint[1]);
        const expected = await call(honoClient, keys, callArgs);
        const actual = await call(contractClient, keys, callArgs);
        expect(actual, `${endpoint[0]} ${endpoint[1]}`).toEqual(expected);
      }
    });
  }

  it("returns undefined for symbol and then access", () => {
    const probe = Symbol("probe");
    for (const client of [honoClient, contractClient]) {
      const loose = client as Record<string | symbol, unknown>;
      expect(loose.then).toBeUndefined();
      expect(loose[probe]).toBeUndefined();
      const board = loose.board as Record<string | symbol, unknown>;
      expect(board.then).toBeUndefined();
      expect(board[probe]).toBeUndefined();
    }
  });

  it("reports a failed fetch the same way", async () => {
    respond = () => Promise.reject(new TypeError("fetch failed"));
    expect(await errorOf(honoClient)).toBe(await errorOf(contractClient));
    expect(await errorOf(contractClient)).toContain(
      "Failed to connect to API server",
    );
  });

  it("rethrows any other fetch error unchanged", async () => {
    respond = () => Promise.reject(new Error("network down"));
    expect(await errorOf(contractClient)).toBe("Error: network down");
    expect(await errorOf(honoClient)).toBe("Error: network down");
  });
});

async function errorOf(client: unknown): Promise<string> {
  try {
    await call(client, keysOf(["GET", "/board"]), undefined);
  } catch (error) {
    return error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error);
  }
  throw new Error("expected the request to reject");
}
