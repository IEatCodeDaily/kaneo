import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = {
    db: {} as unknown,
    validate: (() => Promise.resolve({ valid: true })) as (
      config: unknown,
    ) => Promise<{ valid: boolean; errors?: string[] }>,
  };
  return {
    getDb: () => holder.db,
    setDb: (value: unknown) => {
      holder.db = value;
    },
    setValidate: (
      fn: (config: unknown) => Promise<{ valid: boolean; errors?: string[] }>,
    ) => {
      holder.validate = fn;
    },
    getValidate: () => holder.validate,
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.getDb();
    },
    getDatabase: state.getDb,
  };
});

vi.mock("../../plugins/generic-webhook/config", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    validateGenericWebhookConfig: (config: unknown) =>
      state.getValidate()(config),
  };
});

import {
  deleteGenericWebhookIntegration,
  getGenericWebhookIntegration,
  saveGenericWebhookIntegration,
  updateGenericWebhookIntegration,
} from "./generic-webhook-controller";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const row = {
  id: "gi1",
  boardId: "b1",
  config: JSON.stringify({
    webhookUrl: "https://hooks.example.com/abcdef1234567890",
    secret: "shhh-secret-value",
    events: { taskCreated: true },
    dueDateReminderLeadTimeMinutes: 60,
  }),
  isActive: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const validConfig = {
  webhookUrl: "https://hooks.example.com/abcdef1234567890",
  events: undefined,
};

describe("generic-webhook cores parity (inline handlers, pre-migration)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setValidate(() => Promise.resolve({ valid: true }));
    state.setDb(fakeDb({}));
  });

  it("get returns null when no integration exists", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    expect(await getGenericWebhookIntegration("b1")).toBeNull();
  });

  it("get maps the config with masking and defaults", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await getGenericWebhookIntegration("b1")) as Record<
      string,
      unknown
    >;
    expect(result.webhookConfigured).toBe(true);
    expect(result.maskedWebhookUrl).toBe("http…7890");
    expect(result.secretConfigured).toBe(true);
    expect(result.maskedSecret).toBe("shhh…alue");
    expect(result.dueDateReminderLeadTimeMinutes).toBe(60);
  });

  it("save 400s with joined validation errors", async () => {
    state.setValidate(() =>
      Promise.resolve({ valid: false, errors: ["url must be public", "bad"] }),
    );
    const error = await failureOf(() =>
      saveGenericWebhookIntegration({ boardId: "b1", config: validConfig }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("url must be public, bad");
  });

  it("save inserts when absent and updates when present", async () => {
    state.setDb(
      fakeDb({
        query: { integrationTable: { first: null } },
      }),
    );
    const created = (await saveGenericWebhookIntegration({
      boardId: "b1",
      config: validConfig,
    })) as unknown;
    expect(created).toBeNull(); // fakeDb replays no rows on the read-back

    state.setDb(
      fakeDb({
        query: { integrationTable: { first: row } },
        returningRows: [],
      }),
    );
    const updated = (await saveGenericWebhookIntegration({
      boardId: "b1",
      config: validConfig,
    })) as Record<string, unknown>;
    expect(updated?.id).toBe("gi1");
    expect(updated?.isActive).toBe(true);
  });

  it("update 404s when missing", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() =>
      updateGenericWebhookIntegration({ boardId: "b1", body: {} }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Generic webhook integration not found");
  });

  it("update merges onto the current config and defaults isActive", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const seen: unknown[] = [];
    state.setValidate((config: unknown) => {
      seen.push(config);
      return Promise.resolve({ valid: true });
    });
    const result = (await updateGenericWebhookIntegration({
      boardId: "b1",
      body: { events: { taskDeleted: true } },
    })) as Record<string, unknown>;
    expect(result.id).toBe("gi1");
    const validated = seen[0] as {
      events: Record<string, boolean>;
      webhookUrl: string;
      secret?: string;
    };
    // events merge onto the current config through the normalizer's defaults
    expect(validated.events.taskCreated).toBe(true);
    expect(validated.events.taskDeleted).toBe(true);
    expect(validated.webhookUrl).toBe(
      "https://hooks.example.com/abcdef1234567890",
    );
    expect(validated.secret).toBe("shhh-secret-value");
  });

  it("delete 404s when missing and succeeds otherwise", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() => deleteGenericWebhookIntegration("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    expect(await deleteGenericWebhookIntegration("b1")).toEqual({
      success: true,
    });
  });
});
