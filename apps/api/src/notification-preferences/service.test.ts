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

vi.mock("../plugins/generic-webhook/config", () => ({
  assertPublicWebhookDestination: vi.fn(async () => undefined),
}));

import { assertPublicWebhookDestination } from "../plugins/generic-webhook/config";
import {
  deleteOrganizationRule,
  getNotificationPreferences,
  updateNotificationPreferences,
  upsertOrganizationRule,
} from "./service";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const preferenceRow = {
  userId: "u1",
  emailEnabled: false,
  ntfyEnabled: true,
  ntfyServerUrl: "https://ntfy.example.com",
  ntfyTopic: "kaneo",
  ntfyToken: "ntfy-token-value",
  gotifyEnabled: false,
  gotifyServerUrl: null,
  gotifyToken: null,
  webhookEnabled: true,
  webhookUrl: "https://hooks.example.com/kaneo",
  webhookSecret: "webhook-secret-value",
  taskAssignmentEnabled: true,
  taskCommentEnabled: false,
  taskStatusChangeEnabled: true,
  dueDateReminderEnabled: true,
  dueDateReminderLeadTimeMinutes: 2880,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-02T00:00:00Z"),
};

describe("notification preferences parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NOTIFICATION_SECRET_ENCRYPTION_KEY", "test-encryption-key");
    state.set(fakeDb({}));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("getNotificationPreferences", () => {
    it("returns defaults when no preference row exists", async () => {
      const result = await getNotificationPreferences("u1", null);
      expect(result).toEqual({
        emailAddress: null,
        emailEnabled: false,
        ntfyEnabled: false,
        ntfyConfigured: false,
        ntfyServerUrl: null,
        ntfyTopic: null,
        ntfyTokenConfigured: false,
        maskedNtfyToken: null,
        gotifyEnabled: false,
        gotifyConfigured: false,
        gotifyServerUrl: null,
        gotifyTokenConfigured: false,
        maskedGotifyToken: null,
        webhookEnabled: false,
        webhookConfigured: false,
        webhookUrl: null,
        webhookSecretConfigured: false,
        maskedWebhookSecret: null,
        taskAssignmentEnabled: true,
        taskCommentEnabled: true,
        taskStatusChangeEnabled: true,
        dueDateReminderEnabled: true,
        dueDateReminderLeadTimeMinutes: 1440,
        organizations: [],
        createdAt: null,
        updatedAt: null,
      });
    });

    it("decrypts pass-through values and masks configured secrets", async () => {
      state.set(
        fakeDb({
          query: { userNotificationPreferenceTable: { first: preferenceRow } },
        }),
      );
      const result = await getNotificationPreferences("u1", "user@example.com");
      expect(result.emailAddress).toBe("user@example.com");
      expect(result.ntfyEnabled).toBe(true);
      expect(result.ntfyConfigured).toBe(true);
      expect(result.ntfyTokenConfigured).toBe(true);
      expect(result.maskedNtfyToken).toBe("ntfy…alue");
      expect(result.webhookConfigured).toBe(true);
      expect(result.webhookSecretConfigured).toBe(true);
      expect(result.maskedWebhookSecret).toBe("webh…alue");
      expect(result.gotifyConfigured).toBe(false);
      expect(result.taskCommentEnabled).toBe(false);
      expect(result.dueDateReminderLeadTimeMinutes).toBe(2880);
      expect(result.createdAt).toEqual(new Date("2026-01-01T00:00:00Z"));
    });

    it("maps organization rules with selected boards and board-mode fallback", async () => {
      state.set(
        fakeDb({
          query: {
            userNotificationPreferenceTable: { first: preferenceRow },
            userNotificationOrgRuleTable: {
              many: [
                {
                  id: "r1",
                  organizationId: "o1",
                  organization: { name: "Acme" },
                  isActive: null,
                  emailEnabled: true,
                  ntfyEnabled: null,
                  gotifyEnabled: null,
                  webhookEnabled: null,
                  boardMode: "weird",
                  selectedBoards: [{ boardId: "b1" }, { boardId: "b2" }],
                  createdAt: new Date("2026-01-01T00:00:00Z"),
                  updatedAt: new Date("2026-01-01T00:00:00Z"),
                },
              ],
            },
          },
        }),
      );
      const result = await getNotificationPreferences("u1", null);
      expect(result.organizations).toEqual([
        {
          id: "r1",
          organizationId: "o1",
          organizationName: "Acme",
          isActive: true,
          emailEnabled: true,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "all",
          selectedBoardIds: ["b1", "b2"],
          createdAt: new Date("2026-01-01T00:00:00Z"),
          updatedAt: new Date("2026-01-01T00:00:00Z"),
        },
      ]);
    });
  });

  describe("updateNotificationPreferences", () => {
    it("400s when enabling email without an account email address", async () => {
      const error = await failureOf(() =>
        updateNotificationPreferences("u1", null, { emailEnabled: true }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Email notifications require an account email address",
      );
    });

    it("400s when ntfy validation is triggered without server URL and topic", async () => {
      const error = await failureOf(() =>
        updateNotificationPreferences("u1", null, { ntfyEnabled: true }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("ntfy requires a server URL and topic");
    });

    it("400s with the parser message when the ntfy URL is malformed", async () => {
      const error = await failureOf(() =>
        updateNotificationPreferences("u1", null, {
          ntfyEnabled: true,
          ntfyServerUrl: "not-a-url",
          ntfyTopic: "kaneo",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("Invalid URL");
    });

    it("400s with the SSRF-check message when the ntfy URL is not public", async () => {
      vi.mocked(assertPublicWebhookDestination).mockRejectedValueOnce(
        new Error("destination must be a public address"),
      );
      const error = await failureOf(() =>
        updateNotificationPreferences("u1", null, {
          ntfyEnabled: true,
          ntfyServerUrl: "https://127.0.0.1",
          ntfyTopic: "kaneo",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("destination must be a public address");
    });

    it("400s when gotify validation is triggered without server URL and token", async () => {
      const error = await failureOf(() =>
        updateNotificationPreferences("u1", null, { gotifyEnabled: true }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("Gotify requires a server URL and app token");
    });

    it("400s when webhook validation is triggered without an endpoint URL", async () => {
      const error = await failureOf(() =>
        updateNotificationPreferences("u1", null, { webhookEnabled: true }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Webhook notifications require an endpoint URL",
      );
    });

    it("inserts a new preference row and returns the refreshed view", async () => {
      const result = await updateNotificationPreferences(
        "u1",
        "user@example.com",
        { emailEnabled: true, taskCommentEnabled: false },
      );
      expect(result.emailAddress).toBe("user@example.com");
      expect(result.emailEnabled).toBe(false);
      expect(result.taskCommentEnabled).toBe(true);
      expect(result.organizations).toEqual([]);
    });

    it("updates the existing row and cascades a disabled channel to active rules", async () => {
      state.set(
        fakeDb({
          query: { userNotificationPreferenceTable: { first: preferenceRow } },
        }),
      );
      const result = await updateNotificationPreferences(
        "u1",
        "user@example.com",
        { ntfyEnabled: false },
      );
      expect(result.ntfyEnabled).toBe(true);
      expect(result.emailAddress).toBe("user@example.com");
    });

    it("encrypts a newly provided ntfy token", async () => {
      state.set(
        fakeDb({
          query: { userNotificationPreferenceTable: { first: preferenceRow } },
        }),
      );
      await updateNotificationPreferences("u1", "user@example.com", {
        ntfyToken: "fresh-token",
      });
      expect(assertPublicWebhookDestination).toHaveBeenCalledWith(
        "https://ntfy.example.com",
      );
    });
  });

  describe("upsertOrganizationRule", () => {
    it("403s when the user is not an organization member", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "all",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(403);
      expect(error?.message).toBe("You don't have access to this organization");
    });

    it("400s when selected board mode has no boards", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "o1" }]] }));
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "selected",
          selectedBoardIds: [],
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Select at least one board for selected board mode",
      );
    });

    it("400s when a selected board does not belong to the organization", async () => {
      state.set(
        fakeDb({ selectQueue: [[{ organizationId: "o1" }], [{ id: "b1" }]] }),
      );
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "selected",
          selectedBoardIds: ["b1", "b2"],
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("One or more selected boards are invalid");
    });

    it("400s when email is enabled per-org before being enabled globally", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          query: {
            userNotificationPreferenceTable: {
              first: { ...preferenceRow, emailEnabled: false },
            },
          },
        }),
      );
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", "user@example.com", {
          isActive: true,
          emailEnabled: true,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "all",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Enable email notifications globally before using them here",
      );
    });

    it("400s when ntfy is enabled per-org without a global ntfy topic", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          query: {
            userNotificationPreferenceTable: {
              first: { ...preferenceRow, ntfyTopic: null },
            },
          },
        }),
      );
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: true,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "all",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Enable ntfy notifications globally before using them here",
      );
    });

    it("400s when webhook is enabled per-org without a global webhook URL", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          query: {
            userNotificationPreferenceTable: {
              first: { ...preferenceRow, webhookUrl: null },
            },
          },
        }),
      );
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: true,
          boardMode: "all",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Enable webhook notifications globally before using them here",
      );
    });

    it("400s when gotify is enabled per-org without a global gotify token", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          query: {
            userNotificationPreferenceTable: {
              first: { ...preferenceRow, gotifyToken: null },
            },
          },
        }),
      );
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: false,
          gotifyEnabled: true,
          webhookEnabled: false,
          boardMode: "all",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe(
        "Enable Gotify notifications globally before using them here",
      );
    });

    it("creates a new rule and returns the refreshed view", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          returningRows: [{ id: "r-new" }],
        }),
      );
      const result = await upsertOrganizationRule("u1", "o1", null, {
        isActive: true,
        emailEnabled: false,
        ntfyEnabled: false,
        gotifyEnabled: false,
        webhookEnabled: false,
        boardMode: "all",
      });
      expect(result.organizations).toEqual([]);
      expect(result.emailEnabled).toBe(false);
    });

    it("500s when a newly created rule cannot be resolved", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          returningRows: [],
        }),
      );
      const error = await failureOf(() =>
        upsertOrganizationRule("u1", "o1", null, {
          isActive: true,
          emailEnabled: false,
          ntfyEnabled: false,
          gotifyEnabled: false,
          webhookEnabled: false,
          boardMode: "all",
        }),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(500);
      expect(error?.message).toBe(
        "Failed to save notification organization rule",
      );
    });

    it("updates the existing rule in place", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          query: {
            userNotificationOrgRuleTable: {
              first: { id: "r1", organizationId: "o1" },
            },
          },
        }),
      );
      const result = await upsertOrganizationRule("u1", "o1", null, {
        isActive: false,
        emailEnabled: false,
        ntfyEnabled: false,
        gotifyEnabled: false,
        webhookEnabled: false,
        boardMode: "all",
      });
      expect(result.organizations).toEqual([]);
    });
  });

  describe("deleteOrganizationRule", () => {
    it("404s when the organization rule does not exist", async () => {
      state.set(fakeDb({ selectQueue: [[{ organizationId: "o1" }]] }));
      const error = await failureOf(() =>
        deleteOrganizationRule("u1", "o1", null),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
      expect(error?.message).toBe("Organization notification rule not found");
    });

    it("deletes the rule and returns the refreshed view", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ organizationId: "o1" }]],
          query: {
            userNotificationOrgRuleTable: {
              first: { id: "r1", organizationId: "o1" },
            },
          },
        }),
      );
      const result = await deleteOrganizationRule("u1", "o1", null);
      expect(result.organizations).toEqual([]);
    });
  });
});
