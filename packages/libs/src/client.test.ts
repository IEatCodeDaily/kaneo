import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Both clients mint windowId from Math.random at module load. Pin it before
// importing them so the X-Kaneo-Window-Id header is comparable.
vi.spyOn(Math, "random").mockReturnValue(0.123456789);
const { client: contractClient, windowId } = await import("./client");
const { client: honoClient, windowId: honoWindowId } = await import("./hono");

// Endpoint census (hono-exit-census.py --endpoints): verb and path for every
// route the web client can call. Keep in step with the census; the snapshot
// script asserts the same count.
const ENDPOINTS: [verb: string, path: string][] = [
  ["DELETE", "/activity/comment"],
  ["DELETE", "/board/:id"],
  ["DELETE", "/column/:id"],
  ["DELETE", "/external-link/:id"],
  ["DELETE", "/gitea-integration/board/:boardId"],
  ["DELETE", "/github-integration/board/:boardId"],
  ["DELETE", "/initiative/:id/projects/:projectId"],
  ["DELETE", "/label/:id"],
  ["DELETE", "/milestone/board/:boardId/:id"],
  ["DELETE", "/notification/clear-all"],
  ["DELETE", "/organization/:organizationId/avatar"],
  ["DELETE", "/project/:id/milestones/:milestoneId"],
  ["DELETE", "/project/:id/resources/:linkId"],
  ["DELETE", "/project/:id/tickets/:taskId"],
  ["DELETE", "/project/:id/updates/:updateId"],
  ["DELETE", "/task-relation/:id"],
  ["DELETE", "/task/:id"],
  ["DELETE", "/task/trash/:id"],
  ["DELETE", "/team/:teamId/avatar"],
  ["DELETE", "/user/avatar"],
  ["DELETE", "/workflow-rule/:id"],
  ["GET", "/activity/:taskId"],
  ["GET", "/board"],
  ["GET", "/board/:id"],
  ["GET", "/column/:boardId"],
  ["GET", "/config"],
  ["GET", "/external-link/task/:taskId"],
  ["GET", "/flag/mine"],
  ["GET", "/flag/task/:taskId"],
  ["GET", "/flag/type/board/:boardId"],
  ["GET", "/gitea-integration/board/:boardId"],
  ["GET", "/github-integration/app-info"],
  ["GET", "/github-integration/board/:boardId"],
  ["GET", "/github-integration/repositories"],
  ["GET", "/initiative"],
  ["GET", "/initiative/:id"],
  ["GET", "/initiative/:id/eligible-projects"],
  ["GET", "/initiative/digest"],
  ["GET", "/initiative/resolve/:slug"],
  ["GET", "/invitation/pending"],
  ["GET", "/invitation/public/:id"],
  ["GET", "/label/organization/:organizationId"],
  ["GET", "/label/task/:taskId"],
  ["GET", "/milestone/board/:boardId"],
  ["GET", "/milestone/board/:boardId/:id"],
  ["GET", "/notification"],
  ["GET", "/notification/unread-count"],
  ["GET", "/oauth/id-token"],
  ["GET", "/project"],
  ["GET", "/project/:id"],
  ["GET", "/project/:id/milestones"],
  ["GET", "/project/:id/resources"],
  ["GET", "/project/:id/tickets"],
  ["GET", "/project/:id/updates"],
  ["GET", "/project/resolve"],
  ["GET", "/project/sidebar"],
  ["GET", "/public-board/:id"],
  ["GET", "/search"],
  ["GET", "/task-relation/:taskId"],
  ["GET", "/task-relation/board/:boardId"],
  ["GET", "/task/:id"],
  ["GET", "/task/export/:boardId"],
  ["GET", "/task/following/:id"],
  ["GET", "/task/my-tasks"],
  ["GET", "/task/tasks/:boardId"],
  ["GET", "/task/trash/organization/:organizationId"],
  ["GET", "/time-entry/task/:taskId"],
  ["GET", "/workflow-rule/:boardId"],
  ["PATCH", "/gitea-integration/board/:boardId"],
  ["PATCH", "/github-integration/board/:boardId"],
  ["PATCH", "/initiative/:id"],
  ["PATCH", "/notification/:id/read"],
  ["PATCH", "/notification/:id/unread"],
  ["PATCH", "/notification/read-all"],
  ["PATCH", "/repo/:id"],
  ["PATCH", "/task/bulk"],
  ["PATCH", "/task/reorder/:boardId"],
  ["POST", "/activity/comment"],
  ["POST", "/board"],
  ["POST", "/column/:boardId"],
  ["POST", "/external-link"],
  ["POST", "/flag/:id/resolve"],
  ["POST", "/flag/task/:taskId"],
  ["POST", "/gitea-integration/board/:boardId"],
  ["POST", "/gitea-integration/import-issues"],
  ["POST", "/gitea-integration/repositories"],
  ["POST", "/gitea-integration/verify"],
  ["POST", "/github-integration/board/:boardId"],
  ["POST", "/github-integration/import-issues"],
  ["POST", "/github-integration/verify"],
  ["POST", "/initiative"],
  ["POST", "/initiative/:id/resources"],
  ["POST", "/initiative/:id/updates"],
  ["POST", "/label"],
  ["POST", "/project"],
  ["POST", "/project/:id/milestones"],
  ["POST", "/project/:id/resources"],
  ["POST", "/project/:id/tickets"],
  ["POST", "/project/:id/updates"],
  ["POST", "/task-relation"],
  ["POST", "/task/:boardId"],
  ["POST", "/task/image-upload/:id/finalize"],
  ["POST", "/task/import/:boardId"],
  ["POST", "/task/trash/:id/restore"],
  ["POST", "/time-entry"],
  ["PUT", "/activity/comment"],
  ["PUT", "/board/:id"],
  ["PUT", "/board/:id/archive"],
  ["PUT", "/column/:id"],
  ["PUT", "/column/reorder/:boardId"],
  ["PUT", "/initiative/:id/projects"],
  ["PUT", "/label/:id"],
  ["PUT", "/milestone/board/:boardId/:id"],
  ["PUT", "/milestone/board/:boardId/task/:taskId"],
  ["PUT", "/organization/:organizationId/avatar"],
  ["PUT", "/project/:id"],
  ["PUT", "/project/:id/archive"],
  ["PUT", "/project/:id/milestones/:milestoneId"],
  ["PUT", "/project/:id/milestones/:milestoneId/complete"],
  ["PUT", "/project/:id/milestones/:milestoneId/reopen"],
  ["PUT", "/project/:id/resources/:linkId"],
  ["PUT", "/project/:id/slug"],
  ["PUT", "/project/:id/tickets/:taskId"],
  ["PUT", "/project/:id/unarchive"],
  ["PUT", "/project/:id/updates/:updateId"],
  ["PUT", "/task/:id"],
  ["PUT", "/task/archived/:id"],
  ["PUT", "/task/assignee/:id"],
  ["PUT", "/task/description/:id"],
  ["PUT", "/task/due-date/:id"],
  ["PUT", "/task/following/:id"],
  ["PUT", "/task/image-upload/:id"],
  ["PUT", "/task/move/:id"],
  ["PUT", "/task/priority/:id"],
  ["PUT", "/task/status/:id"],
  ["PUT", "/task/title/:id"],
  ["PUT", "/team/:teamId/avatar"],
  ["PUT", "/time-entry/:id"],
  ["PUT", "/user/avatar"],
  ["PUT", "/workflow-rule/:boardId"],
];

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
