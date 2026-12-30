import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const guards = vi.hoisted(() => ({
  assertBoardPermission: vi.fn(),
  assertMcpPermission: vi.fn(),
  assertTablePermission: vi.fn(),
  assertTaskPermission: vi.fn(),
}));
vi.mock("../../../apps/api/src/mcp/permissions", () => guards);

import { registerMcpTools } from "../../../apps/api/src/mcp/tools";

const mockFetch = vi.fn();
const reply = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
  });

async function connect(userId?: string) {
  const server = new McpServer({ name: "test", version: "1" });
  registerMcpTools(server, "http://api.local", "token-1", userId);
  const client = new Client({ name: "test-client", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as Array<{ text: string }>;
    return { isError: result.isError === true, text: content?.text ?? "" };
  };
}

const sent = (index = mockFetch.mock.calls.length - 1) => {
  const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
  return {
    path: url.replace("http://api.local", ""),
    method: init.method ?? "GET",
    body: init.body ? JSON.parse(String(init.body)) : undefined,
    headers: new Headers(init.headers),
  };
};

const task = {
  title: "Old title",
  description: null,
  status: "to-do",
  priority: "low",
  boardId: "b1",
  position: "3",
  userId: "u1",
  startDate: null,
  dueDate: "2026-01-02T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockImplementation(async () => reply({ ok: true }));
  vi.stubGlobal("fetch", mockFetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("MCP board and task tools", () => {
  it.each([
    ["list_boards", { organizationId: "o1" }, "/api/board?organizationId=o1"],
    [
      "list_boards",
      { organizationId: "o1", includeArchived: true },
      "/api/board?organizationId=o1&includeArchived=true",
    ],
    ["list_tasks", { boardId: "b/1" }, "/api/task/tasks/b%2F1"],
    [
      "list_tasks",
      { boardId: "b1", status: "to-do", limit: 5 },
      "/api/task/tasks/b1?status=to-do&limit=5",
    ],
    [
      "search",
      { q: "x", organizationId: "o1" },
      "/api/search?q=x&organizationId=o1",
    ],
    [
      "search",
      { q: "x", organizationId: "o1", type: "tasks", boardId: "b1", limit: 2 },
      "/api/search?q=x&organizationId=o1&type=tasks&boardId=b1&limit=2",
    ],
    ["list_repo_issues", { repoId: "r1" }, "/api/repo/r1/issues"],
    [
      "list_repo_issues",
      { repoId: "r1", state: "open" },
      "/api/repo/r1/issues?state=open",
    ],
    ["list_repo_pull_requests", { repoId: "r1" }, "/api/repo/r1/pull-requests"],
    [
      "list_repo_pull_requests",
      { repoId: "r1", state: "merged" },
      "/api/repo/r1/pull-requests?state=merged",
    ],
  ])("%s %j reads %s", async (name, args, path) => {
    const call = await connect();
    expect((await call(name, args)).isError).toBe(false);
    expect(sent()).toMatchObject({ path, method: "GET" });
    expect(sent().headers.get("authorization")).toBe("Bearer token-1");
  });

  it("sends optional task fields only when given", async () => {
    const call = await connect();
    const required = {
      boardId: "b1",
      title: "T",
      description: "",
      priority: "low",
      status: "to-do",
    };
    await call("create_task", required);
    expect(sent().body).toEqual({
      title: "T",
      description: "",
      priority: "low",
      status: "to-do",
    });
    const optional = {
      startDate: "2026-01-01T00:00:00Z",
      dueDate: "2026-01-02T00:00:00Z",
      userId: "u1",
    };
    await call("create_task", { ...required, ...optional });
    expect(sent().body).toMatchObject(optional);

    await call("move_task", { taskId: "t1", destinationBoardId: "b2" });
    expect(sent().body).toEqual({ destinationBoardId: "b2" });
    await call("move_task", {
      taskId: "t1",
      destinationBoardId: "b2",
      destinationStatus: "done",
    });
    expect(sent().body).toEqual({
      destinationBoardId: "b2",
      destinationStatus: "done",
    });

    const label = { name: "bug", color: "#FF6600", organizationId: "o1" };
    await call("create_label", label);
    expect(sent().body).toEqual(label);
    await call("create_label", { ...label, taskId: "t1" });
    expect(sent().body).toEqual({ ...label, taskId: "t1" });
  });

  it("unassigns when no user is given", async () => {
    const call = await connect();
    await call("assign_task", { taskId: "t1" });
    expect(sent().body).toEqual({ userId: null, teamId: null });
    await call("assign_task", { taskId: "t1", userId: "u2" });
    expect(sent().body).toEqual({ userId: "u2", teamId: null });
  });

  it("checks assignment separately from create and update", async () => {
    const call = await connect("actor");
    mockFetch.mockImplementation(async () => reply(task));
    await call("update_task", { taskId: "t1", title: "New" });
    expect(guards.assertTaskPermission.mock.calls).toEqual([
      ["actor", "t1", { task: ["update"] }],
    ]);
    await call("update_task", { taskId: "t1", userId: "u2" });
    expect(guards.assertTaskPermission).toHaveBeenLastCalledWith(
      "actor",
      "t1",
      { task: ["assign"] },
    );
    await call("create_task", {
      boardId: "b1",
      title: "T",
      description: "",
      priority: "low",
      status: "to-do",
      userId: "u2",
    });
    expect(guards.assertBoardPermission.mock.calls).toEqual([
      ["actor", "b1", { task: ["create"] }],
      ["actor", "b1", { task: ["assign"] }],
    ]);
  });

  it("sends nothing when the permission check refuses", async () => {
    guards.assertTaskPermission.mockRejectedValueOnce(new Error("No access"));
    const call = await connect("actor");
    const result = await call("get_task", { taskId: "t1" });
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain("No access");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("keeps the fields an update does not mention", async () => {
    mockFetch.mockImplementation(async () => reply(task));
    const call = await connect();
    await call("update_task", { taskId: "t1", title: "New" });
    expect(sent()).toMatchObject({ path: "/api/task/t1", method: "PUT" });
    expect(sent().body).toEqual({
      title: "New",
      description: "",
      status: "to-do",
      priority: "low",
      boardId: "b1",
      position: 3,
      userId: "u1",
      dueDate: "2026-01-02T00:00:00.000Z",
    });
  });

  it("clears fields set to null and applies the rest", async () => {
    mockFetch.mockImplementation(async () =>
      reply({ ...task, description: "Old", position: 1 }),
    );
    const call = await connect();
    await call("update_task", {
      taskId: "t1",
      description: null,
      userId: null,
      dueDate: null,
      startDate: "2026-02-01T00:00:00Z",
      status: "done",
      priority: "high",
      boardId: "b2",
      position: 9,
    });
    expect(sent().body).toEqual({
      title: "Old title",
      description: "",
      status: "done",
      priority: "high",
      boardId: "b2",
      position: 9,
      userId: "",
      startDate: "2026-02-01T00:00:00Z",
    });
  });

  it.each([
    ["position", "missing numeric `position`"],
    ["title", "missing title"],
    ["status", "missing status"],
    ["priority", "invalid or missing priority"],
    ["boardId", "missing boardId"],
  ])("does not write a task whose %s is unknown", async (field, message) => {
    mockFetch.mockImplementation(async () => reply({ ...task, [field]: null }));
    const call = await connect();
    const result = await call("update_task", {
      taskId: "t1",
      description: "New",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain(message);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("merges a board update with what is stored", async () => {
    const board = {
      name: "Board",
      icon: "Rocket",
      slug: "BRD",
      description: "About",
      isPublic: true,
    };
    mockFetch.mockImplementation(async () => reply(board));
    const call = await connect();
    await call("update_board", { id: "b1", ownerId: null });
    expect(sent().body).toEqual({ ...board, ownerId: null });
    const next = {
      name: "Next",
      icon: "",
      slug: "NXT",
      description: "",
      isPublic: false,
    };
    await call("update_board", { id: "b1", ...next });
    expect(sent().body).toEqual(next);

    mockFetch.mockImplementation(async () => reply({ name: "B", slug: "S" }));
    await call("update_board", { id: "b1" });
    expect(sent().body).toEqual({
      name: "B",
      icon: "Layout",
      slug: "S",
      description: "",
      isPublic: false,
    });
  });

  it.each([
    [{ slug: "S" }, "missing name"],
    [{ name: "B" }, "missing slug"],
  ])("does not write a board from %j", async (stored, message) => {
    mockFetch.mockImplementation(async () => reply(stored));
    const call = await connect();
    const result = await call("update_board", { id: "b1" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain(message);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("deletes only labels that belong to a task", async () => {
    const call = await connect();
    mockFetch.mockImplementation(async () => reply({ taskId: null }));
    expect((await call("delete_label", { id: "l1" })).isError).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    mockFetch.mockImplementation(async () => reply({ taskId: "t1" }));
    expect((await call("delete_label", { id: "l1" })).isError).toBe(false);
    expect(sent()).toMatchObject({ path: "/api/label/l1", method: "DELETE" });
  });

  it.each([
    [{ message: "Nope" }, "/api/organization: Nope"],
    ["plain refusal", "/api/organization: plain refusal"],
    ["", "/api/organization: HTTP 403"],
  ])("reports the API's refusal %j", async (body, message) => {
    mockFetch.mockImplementation(async () => reply(body, 403));
    const call = await connect();
    const result = await call("list_organizations");
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.text)).toEqual({ error: message });
  });

  it("reports a failure that is not an Error and passes plain text on", async () => {
    const call = await connect();
    mockFetch.mockRejectedValueOnce("offline");
    expect((await call("whoami")).text).toContain("offline");
    mockFetch.mockImplementation(async () => reply("just text"));
    expect((await call("whoami")).text).toBe("just text");
  });
});
