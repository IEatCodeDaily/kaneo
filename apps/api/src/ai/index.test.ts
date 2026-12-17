import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

const mocks = vi.hoisted(() => ({
  hasPermission: vi.fn(),
  listTableFieldRows: vi.fn(),
  createTask: vi.fn(),
  createTaskEffect: vi.fn(),
  updateTaskAssignee: vi.fn(),
  updateTaskAssigneeEffect: vi.fn(),
  createLabel: vi.fn(),
  createLabelEffect: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

vi.mock("../data-table/controllers", () => ({
  listTableFieldRows: mocks.listTableFieldRows,
}));

vi.mock("../task/controllers/create-task", () => ({
  default: mocks.createTask,
  createTaskEffect: mocks.createTaskEffect,
}));

vi.mock("../task/controllers/update-task-assignee", () => ({
  default: mocks.updateTaskAssignee,
  updateTaskAssigneeEffect: mocks.updateTaskAssigneeEffect,
}));

vi.mock("../label/controllers/create-label", () => ({
  default: mocks.createLabel,
  createLabelEffect: mocks.createLabelEffect,
}));

vi.mock("../utils/require-organization-permission", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    hasOrganizationPermission: mocks.hasPermission,
  };
});

import {
  buildContextEffect,
  callProviderEffect,
  chatJsonEffect,
  executeChatEffect,
  generateDashboardEffect,
  generateDashboardSpecEffect,
  resolveProviderConfigEffect,
  settingsEffect,
  updateMemberLimitsEffect,
  updateOrgSettingsEffect,
} from "./index";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const failureOf = async (effect: Effect.Effect<unknown, unknown>) =>
  Effect.runPromise(effect).then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const c = {} as Parameters<typeof executeChatEffect>[0];

const providerRow = {
  baseUrl: "http://provider",
  model: "model-x",
  apiKey: null,
};
const settingsRow = {
  enabled: true,
  defaultTokenLimit: 1000,
  defaultCharacterLimit: 2000,
  providerBaseUrl: null,
  providerModel: null,
  providerApiKey: null,
  memberTokenLimit: null,
  memberCharacterLimit: null,
};
const fetched = (body: string, ok = true) => ({
  ok,
  text: async () => body,
});

const contentBody = (content: string) =>
  JSON.stringify({ choices: [{ message: { content } }] });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasPermission.mockResolvedValue(true);
  mocks.listTableFieldRows.mockResolvedValue([]);
  mocks.createTask.mockResolvedValue({ id: "task-9", number: 7 });
  mocks.createTaskEffect.mockImplementation(() =>
    Effect.succeed({ id: "task-9", number: 7 }),
  );
  mocks.updateTaskAssignee.mockResolvedValue(undefined);
  mocks.updateTaskAssigneeEffect.mockImplementation(() =>
    Effect.succeed(undefined),
  );
  mocks.createLabel.mockResolvedValue(undefined);
  mocks.createLabelEffect.mockImplementation(() => Effect.succeed(undefined));
  mocks.fetch.mockResolvedValue(fetched(contentBody('"ok"')));
  vi.stubGlobal("fetch", mocks.fetch);
  state.set(fakeDb({}));
  // base env: instance-level provider configured, encryption key present
  process.env.AI_API_KEY = "env-key";
  process.env.AI_SECRET_ENCRYPTION_KEY = "enc-key";
  delete process.env.AIPROXY_API_KEY;
  delete process.env.AI_API_URL;
  delete process.env.AI_MODEL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.AI_API_KEY;
  delete process.env.AI_SECRET_ENCRYPTION_KEY;
});

describe("settings parity", () => {
  it("404s when the organization row is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(settingsEffect("org1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Organization not found");
  });

  it("reports limits and key presence without exposing the stored key", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              ...settingsRow,
              providerApiKey: "enc:v1:stored",
              memberTokenLimit: 50,
              memberCharacterLimit: 60,
            },
          ],
        ],
      }),
    );
    const result = await run(settingsEffect("org1", "u1"));
    expect(result).toEqual({
      enabled: true,
      defaultTokenLimit: 1000,
      defaultCharacterLimit: 2000,
      providerBaseUrl: null,
      providerModel: null,
      memberTokenLimit: 50,
      memberCharacterLimit: 60,
      effectiveTokenLimit: 50,
      effectiveCharacterLimit: 60,
      providerApiKeySet: true,
      configured: true,
    });
  });

  it("reports unconfigured when neither stored nor env keys exist", async () => {
    delete process.env.AI_API_KEY;
    state.set(fakeDb({ selectQueue: [[settingsRow]] }));
    const result = await run(settingsEffect("org1", "u1"));
    expect(result.providerApiKeySet).toBe(false);
    expect(result.configured).toBe(false);
  });
});

describe("resolveProviderConfig parity", () => {
  it("returns null when nothing is configured", async () => {
    delete process.env.AI_API_KEY;
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await run(resolveProviderConfigEffect("org1"))).toBeNull();
  });

  it("prefers the organization key and strips trailing slashes", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ baseUrl: "http://org/", model: "org-model", apiKey: "sk-plain" }],
        ],
      }),
    );
    const result = await run(resolveProviderConfigEffect("org1"));
    expect(result).toEqual({
      apiKey: "sk-plain",
      baseUrl: "http://org",
      model: "org-model",
    });
  });

  it("falls back to instance env config and defaults", async () => {
    state.set(fakeDb({ selectQueue: [[providerRow]] }));
    const result = await run(resolveProviderConfigEffect("org1"));
    expect(result).toEqual({
      apiKey: "env-key",
      baseUrl: "http://provider",
      model: "model-x",
    });
  });
});

describe("buildContext parity", () => {
  it("fans out boards, members, labels and tasks", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "b1", name: "Board" }],
          [{ id: "u1", name: "User" }],
          [{ name: "bug", color: "#f00" }],
          [
            {
              id: "t1",
              number: 1,
              title: "Task",
              status: "to-do",
              assigneeId: "u1",
              boardId: "b1",
            },
          ],
        ],
      }),
    );
    const result = await run(buildContextEffect("org1", "t1"));
    expect(result).toEqual({
      boards: [{ id: "b1", name: "Board" }],
      members: [{ id: "u1", name: "User" }],
      labels: [{ name: "bug", color: "#f00" }],
      tasks: [
        {
          id: "t1",
          number: 1,
          title: "Task",
          status: "to-do",
          assigneeId: "u1",
          boardId: "b1",
        },
      ],
    });
  });
});

describe("chatJson parity", () => {
  const provider = {
    apiKey: "k",
    baseUrl: "http://provider",
    model: "m",
  };

  it("502s when the provider request fails", async () => {
    mocks.fetch.mockResolvedValue(fetched("", false));
    const error = await failureOf(chatJsonEffect(provider, 10, []));
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI provider request failed");
  });

  it("502s when the reply carries no content", async () => {
    mocks.fetch.mockResolvedValue(fetched(JSON.stringify({ choices: [] })));
    const error = await failureOf(chatJsonEffect(provider, 10, []));
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI returned no response");
  });

  it("parses the first JSON object when proxies append diagnostics", async () => {
    mocks.fetch.mockResolvedValue(
      fetched(`${contentBody('"ok"')} {"level":"info"}`),
    );
    expect(await run(chatJsonEffect(provider, 10, []))).toEqual("ok");
  });

  it("502s on unparseable output", async () => {
    mocks.fetch.mockResolvedValue(fetched("garbage without braces"));
    const error = await failureOf(chatJsonEffect(provider, 10, []));
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI provider returned invalid JSON");
  });

  it("502s when the content is not JSON", async () => {
    mocks.fetch.mockResolvedValue(fetched(contentBody("plain words")));
    const error = await failureOf(chatJsonEffect(provider, 10, []));
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI returned invalid JSON");
  });
});

describe("callProvider parity", () => {
  it("502s when the reply is not a command envelope", async () => {
    mocks.fetch.mockResolvedValue(fetched(contentBody('{"nope":true}')));
    const error = await failureOf(
      callProviderEffect("hi", {}, 10, {
        apiKey: "k",
        baseUrl: "http://p",
        model: "m",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI returned invalid commands");
  });

  it("returns the validated command envelope", async () => {
    mocks.fetch.mockResolvedValue(
      fetched(contentBody(JSON.stringify({ message: "done", actions: [] }))),
    );
    const result = await run(
      callProviderEffect("hi", {}, 10, {
        apiKey: "k",
        baseUrl: "http://p",
        model: "m",
      }),
    );
    expect(result).toEqual({ message: "done", actions: [] });
  });
});

describe("generateDashboardSpec parity", () => {
  const provider = { apiKey: "k", baseUrl: "http://p", model: "m" };
  const fields = [{ id: "f1", name: "Count", type: "number", options: null }];

  it("404s when the table is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(
      generateDashboardSpecEffect("org1", "tbl", "desc", 10, provider),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Data table not found");
  });

  it("502s when the spec fails the schema", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "tbl", name: "T" }]] }));
    mocks.fetch.mockResolvedValue(fetched(contentBody('{"panels":[]}')));
    const error = await failureOf(
      generateDashboardSpecEffect("org1", "tbl", "desc", 10, provider),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI returned invalid panels");
  });

  it("502s on hallucinated field references", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "tbl", name: "T" }]] }));
    mocks.listTableFieldRows.mockResolvedValue(fields);
    const spec = {
      name: "D",
      panels: [
        {
          id: "p1",
          title: "P",
          type: "stat",
          span: 6,
          query: { tableId: "other", metric: { agg: "sum", fieldId: "zzz" } },
        },
      ],
    };
    mocks.fetch.mockResolvedValue(fetched(contentBody(JSON.stringify(spec))));
    const error = await failureOf(
      generateDashboardSpecEffect("org1", "tbl", "desc", 10, provider),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("AI returned invalid panels");
  });

  it("pins queries to the requested table and validates fields", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "tbl", name: "T" }]] }));
    mocks.listTableFieldRows.mockResolvedValue(fields);
    const spec = {
      name: "D",
      panels: [
        {
          id: "p1",
          title: "P",
          type: "stat",
          span: 6,
          query: { tableId: "other", metric: { agg: "count" } },
        },
      ],
    };
    mocks.fetch.mockResolvedValue(fetched(contentBody(JSON.stringify(spec))));
    const result = await run(
      generateDashboardSpecEffect("org1", "tbl", "desc", 10, provider),
    );
    expect(result.panels[0]?.query.tableId).toBe("tbl");
  });
});

describe("updateOrgSettings parity", () => {
  it("403s without manage_settings", async () => {
    mocks.hasPermission.mockResolvedValue(false);
    const error = await failureOf(
      updateOrgSettingsEffect(c, "org1", "u1", { enabled: true }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(403);
    expect(error?.message).toBe("Forbidden");
  });

  it("updates the organization and re-reads settings", async () => {
    state.set(fakeDb({ selectQueue: [[settingsRow]] }));
    const result = await run(
      updateOrgSettingsEffect(c, "org1", "u1", {
        enabled: true,
        providerApiKey: "  sk-new  ",
      }),
    );
    expect(result.enabled).toBe(true);
    expect(result.providerApiKeySet).toBe(false);
  });
});

describe("updateMemberLimits parity", () => {
  it("403s without manage_members", async () => {
    mocks.hasPermission.mockResolvedValue(false);
    const error = await failureOf(
      updateMemberLimitsEffect(c, "org1", "m1", {
        tokenLimit: 5,
        characterLimit: 5,
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(403);
    expect(error?.message).toBe("Forbidden");
  });

  it("404s when the member row is missing", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(
      updateMemberLimitsEffect(c, "org1", "m1", {
        tokenLimit: 5,
        characterLimit: 5,
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Member not found");
  });

  it("returns the updated member row", async () => {
    const row = { id: "m1", aiTokenLimit: 5, aiCharacterLimit: 5 };
    state.set(fakeDb({ returningRows: [row] }));
    const result = await run(
      updateMemberLimitsEffect(c, "org1", "m1", {
        tokenLimit: 5,
        characterLimit: 5,
      }),
    );
    expect(result).toEqual(row);
  });
});

describe("executeChat parity", () => {
  const dbWith = (
    query: Record<string, { first?: unknown; many?: unknown[] }>,
  ) =>
    fakeDb({
      selectQueue: [[settingsRow], [providerRow], [], [], [], []],
      query,
    });

  it("503s when AI is disabled", async () => {
    state.set(fakeDb({ selectQueue: [[{ ...settingsRow, enabled: false }]] }));
    const error = await failureOf(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(503);
    expect(error?.message).toBe("AI is disabled");
  });

  it("400s when the message exceeds the character limit", async () => {
    state.set(fakeDb({ selectQueue: [[settingsRow]] }));
    const error = await failureOf(
      executeChatEffect(c, "org1", "u1", "x".repeat(2001), undefined),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Message exceeds your character limit");
  });

  it("503s when no provider is configured", async () => {
    delete process.env.AI_API_KEY;
    state.set(
      fakeDb({
        selectQueue: [[settingsRow], [{ ...providerRow, apiKey: null }]],
      }),
    );
    const error = await failureOf(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(503);
    expect(error?.message).toBe("AI is not configured");
  });

  it("404s when the board of a create_task action is missing", async () => {
    state.set(dbWith({ boardTable: { first: undefined } }));
    mocks.fetch.mockResolvedValue(
      fetched(
        contentBody(
          JSON.stringify({
            message: "m",
            actions: [
              {
                type: "create_task",
                boardId: "b1",
                title: "New task",
                description: "",
                status: "to-do",
                priority: "no-priority",
                assigneeId: null,
              },
            ],
          }),
        ),
      ),
    );
    const error = await failureOf(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("creates tasks from create_task actions", async () => {
    state.set(dbWith({ boardTable: { first: { id: "b1" } } }));
    mocks.fetch.mockResolvedValue(
      fetched(
        contentBody(
          JSON.stringify({
            message: "created",
            actions: [
              {
                type: "create_task",
                boardId: "b1",
                title: "New task",
                description: "",
                status: "to-do",
                priority: "no-priority",
                assigneeId: null,
              },
            ],
          }),
        ),
      ),
    );
    const result = await run(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(result.message).toBe("created");
    expect(result.actions).toEqual([
      {
        type: "create_task",
        boardId: "b1",
        title: "New task",
        description: "",
        status: "to-do",
        priority: "no-priority",
        assigneeId: null,
        taskId: "task-9",
        number: 7,
      },
    ]);
    expect(result.limits).toEqual({ tokenLimit: 1000, characterLimit: 2000 });
    expect(mocks.createTaskEffect).toHaveBeenCalledTimes(1);
  });

  it("assigns tasks from assign_task actions", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [settingsRow],
          [providerRow],
          [],
          [],
          [],
          [],
          [{ organizationId: "org1" }],
        ],
        query: { organizationMemberTable: { first: { id: "mem1" } } },
      }),
    );
    mocks.fetch.mockResolvedValue(
      fetched(
        contentBody(
          JSON.stringify({
            message: "assigned",
            actions: [
              {
                type: "assign_task",
                taskId: "t1",
                assigneeId: "u2",
              },
            ],
          }),
        ),
      ),
    );
    const result = await run(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(result.actions).toEqual([
      { type: "assign_task", taskId: "t1", assigneeId: "u2" },
    ]);
    expect(mocks.updateTaskAssigneeEffect).toHaveBeenCalledWith({
      id: "t1",
      userId: "u2",
      teamId: null,
      currentUserId: "u1",
      organizationId: "org1",
    });
  });

  it("404s when the task of an assign action is missing or foreign", async () => {
    state.set(
      fakeDb({
        selectQueue: [[settingsRow], [providerRow], [], [], [], [], []],
      }),
    );
    mocks.fetch.mockResolvedValue(
      fetched(
        contentBody(
          JSON.stringify({
            message: "m",
            actions: [{ type: "assign_task", taskId: "t1", assigneeId: null }],
          }),
        ),
      ),
    );
    const error = await failureOf(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("403s on label creation without the label create permission", async () => {
    mocks.hasPermission.mockImplementation(async (_c, perms) => {
      const record = perms as { label?: string[] };
      return !(record.label?.includes("create") ?? false);
    });
    state.set(
      fakeDb({
        selectQueue: [
          [settingsRow],
          [providerRow],
          [],
          [],
          [],
          [],
          [{ organizationId: "org1" }],
        ],
        query: { labelTable: { first: undefined } },
      }),
    );
    mocks.fetch.mockResolvedValue(
      fetched(
        contentBody(
          JSON.stringify({
            message: "m",
            actions: [{ type: "add_label", taskId: "t1", labelName: "bug" }],
          }),
        ),
      ),
    );
    const error = await failureOf(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(403);
    expect(error?.message).toBe("Cannot create labels");
  });

  it("adds labels with the template color or default", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [settingsRow],
          [providerRow],
          [],
          [],
          [],
          [],
          [{ organizationId: "org1" }],
        ],
        query: { labelTable: { first: { color: "#123456" } } },
      }),
    );
    mocks.fetch.mockResolvedValue(
      fetched(
        contentBody(
          JSON.stringify({
            message: "labeled",
            actions: [{ type: "add_label", taskId: "t1", labelName: "bug" }],
          }),
        ),
      ),
    );
    const result = await run(
      executeChatEffect(c, "org1", "u1", "hello", undefined),
    );
    expect(result.actions).toEqual([
      { type: "add_label", taskId: "t1", labelName: "bug", color: "#123456" },
    ]);
    // template exists -> only the task label is created
    expect(mocks.createLabelEffect).toHaveBeenCalledTimes(1);
  });
});

describe("generateDashboard parity", () => {
  it("503s when AI is disabled", async () => {
    state.set(fakeDb({ selectQueue: [[{ ...settingsRow, enabled: false }]] }));
    const error = await failureOf(
      generateDashboardEffect("org1", "u1", "tbl", "desc"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(503);
    expect(error?.message).toBe("AI is disabled");
  });

  it("returns the generated spec panels", async () => {
    state.set(
      fakeDb({
        selectQueue: [[settingsRow], [providerRow], [{ id: "tbl", name: "T" }]],
      }),
    );
    const spec = {
      name: "Dashboard",
      panels: [
        {
          id: "p1",
          title: "P",
          type: "stat",
          span: 6,
          query: { tableId: "other", metric: { agg: "count" } },
        },
      ],
    };
    mocks.fetch.mockResolvedValue(fetched(contentBody(JSON.stringify(spec))));
    const result = await run(
      generateDashboardEffect("org1", "u1", "tbl", "desc"),
    );
    expect(result.name).toBe("Dashboard");
    expect(result.panels).toEqual([
      {
        id: "p1",
        title: "P",
        type: "stat",
        span: 6,
        query: { tableId: "tbl", metric: { agg: "count" } },
      },
    ]);
  });
});
