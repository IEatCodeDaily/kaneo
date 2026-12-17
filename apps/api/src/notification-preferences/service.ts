import { and, eq, inArray, or } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  organizationMemberTable,
  userNotificationOrgBoardTable,
  userNotificationOrgRuleTable,
  userNotificationPreferenceTable,
} from "../database/schema";
import { Database } from "../database/service";
import { assertPublicWebhookDestination } from "../plugins/generic-webhook/config";
import {
  NotificationMembershipError,
  NotificationOperationError,
  NotificationRuleNotFoundError,
  NotificationValidationError,
} from "./errors";
import { decryptSecretEffect, encryptSecretEffect } from "./secrets";

export type NotificationPreferenceBoardMode = "all" | "selected";

export type NotificationPreferenceResponse = {
  emailAddress: string | null;
  emailEnabled: boolean;
  ntfyEnabled: boolean;
  ntfyConfigured: boolean;
  ntfyServerUrl: string | null;
  ntfyTopic: string | null;
  ntfyTokenConfigured: boolean;
  maskedNtfyToken: string | null;
  gotifyEnabled: boolean;
  gotifyConfigured: boolean;
  gotifyServerUrl: string | null;
  gotifyTokenConfigured: boolean;
  maskedGotifyToken: string | null;
  webhookEnabled: boolean;
  webhookConfigured: boolean;
  webhookUrl: string | null;
  webhookSecretConfigured: boolean;
  maskedWebhookSecret: string | null;
  taskAssignmentEnabled: boolean;
  taskCommentEnabled: boolean;
  taskStatusChangeEnabled: boolean;
  dueDateReminderEnabled: boolean;
  dueDateReminderLeadTimeMinutes: number;
  organizations: Array<{
    id: string;
    organizationId: string;
    organizationName: string;
    isActive: boolean;
    emailEnabled: boolean;
    ntfyEnabled: boolean;
    gotifyEnabled: boolean;
    webhookEnabled: boolean;
    boardMode: NotificationPreferenceBoardMode;
    selectedBoardIds: string[];
    createdAt: Date;
    updatedAt: Date;
  }>;
  createdAt: Date | null;
  updatedAt: Date | null;
};

export type UpdateNotificationPreferenceInput = {
  emailEnabled?: boolean;
  ntfyEnabled?: boolean;
  ntfyServerUrl?: string | null;
  ntfyTopic?: string | null;
  ntfyToken?: string | null;
  gotifyEnabled?: boolean;
  gotifyServerUrl?: string | null;
  gotifyToken?: string | null;
  webhookEnabled?: boolean;
  webhookUrl?: string | null;
  webhookSecret?: string | null;
  taskAssignmentEnabled?: boolean;
  taskCommentEnabled?: boolean;
  taskStatusChangeEnabled?: boolean;
  dueDateReminderEnabled?: boolean;
  dueDateReminderLeadTimeMinutes?: number;
};

export type UpsertOrganizationRuleInput = {
  isActive: boolean;
  emailEnabled: boolean;
  ntfyEnabled: boolean;
  gotifyEnabled: boolean;
  webhookEnabled: boolean;
  boardMode: NotificationPreferenceBoardMode;
  selectedBoardIds?: string[];
};

type OrganizationRuleChannelState = {
  emailEnabled: boolean;
  ntfyEnabled: boolean;
  gotifyEnabled: boolean;
  webhookEnabled: boolean;
};

function normalizeOptionalString(value: string | null | undefined) {
  if (typeof value !== "string") {
    return value === null ? null : undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function maskValue(value: string | undefined | null): string | null {
  if (!value) return null;
  return value.length > 8 ? `${value.slice(0, 4)}…${value.slice(-4)}` : "••••";
}

function normalizeSecretInput(
  inputValue: string | null | undefined,
  existingValue: string | null | undefined,
) {
  if (inputValue === undefined) {
    return normalizeOptionalString(existingValue ?? undefined);
  }

  return normalizeOptionalString(inputValue);
}

const assertOrganizationMembershipEffect = Effect.fn(
  "notificationPreferences.assertOrganizationMembership",
)(function* (userId: string, organizationId: string) {
  const database = yield* Database;
  const [membership] = yield* database.query((db) =>
    db
      .select({ organizationId: organizationMemberTable.organizationId })
      .from(organizationMemberTable)
      .where(
        and(
          eq(organizationMemberTable.userId, userId),
          eq(organizationMemberTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );

  if (!membership) {
    return yield* new NotificationMembershipError({
      message: "You don't have access to this organization",
    });
  }
});

export const validateBoardSelectionEffect = Effect.fn(
  "notificationPreferences.validateBoardSelection",
)(function* (organizationId: string, selectedBoardIds: string[]) {
  const database = yield* Database;

  if (selectedBoardIds.length === 0) {
    return yield* new NotificationValidationError({
      message: "Select at least one board for selected board mode",
    });
  }

  const boards = yield* database.query((db) =>
    db
      .select({ id: boardTable.id })
      .from(boardTable)
      .where(
        and(
          eq(boardTable.organizationId, organizationId),
          inArray(boardTable.id, selectedBoardIds),
        ),
      ),
  );

  if (boards.length !== selectedBoardIds.length) {
    return yield* new NotificationValidationError({
      message: "One or more selected boards are invalid",
    });
  }
});

export async function validateBoardSelection(
  organizationId: string,
  selectedBoardIds: string[],
) {
  await Effect.runPromise(
    validateBoardSelectionEffect(organizationId, selectedBoardIds),
  );
}

export const getNotificationPreferencesEffect = Effect.fn(
  "notificationPreferences.get",
)(function* (userId: string, emailAddress: string | null) {
  const database = yield* Database;

  const preference = yield* database.query((db) =>
    db.query.userNotificationPreferenceTable.findFirst({
      where: eq(userNotificationPreferenceTable.userId, userId),
    }),
  );

  const decryptedPreference = preference
    ? {
        ...preference,
        ntfyToken: yield* decryptSecretEffect(preference.ntfyToken),
        gotifyToken: yield* decryptSecretEffect(preference.gotifyToken),
        webhookSecret: yield* decryptSecretEffect(preference.webhookSecret),
      }
    : null;

  const rules = yield* database.query((db) =>
    db.query.userNotificationOrgRuleTable.findMany({
      where: eq(userNotificationOrgRuleTable.userId, userId),
      with: {
        organization: true,
        selectedBoards: true,
      },
      orderBy: (table, { asc }) => [asc(table.createdAt)],
    }),
  );

  return {
    emailAddress,
    emailEnabled: decryptedPreference?.emailEnabled ?? false,
    ntfyEnabled: decryptedPreference?.ntfyEnabled ?? false,
    ntfyConfigured: Boolean(
      decryptedPreference?.ntfyServerUrl && decryptedPreference?.ntfyTopic,
    ),
    ntfyServerUrl: decryptedPreference?.ntfyServerUrl ?? null,
    ntfyTopic: decryptedPreference?.ntfyTopic ?? null,
    ntfyTokenConfigured: Boolean(decryptedPreference?.ntfyToken),
    maskedNtfyToken: maskValue(decryptedPreference?.ntfyToken),
    gotifyEnabled: decryptedPreference?.gotifyEnabled ?? false,
    gotifyConfigured: Boolean(
      decryptedPreference?.gotifyServerUrl && decryptedPreference?.gotifyToken,
    ),
    gotifyServerUrl: decryptedPreference?.gotifyServerUrl ?? null,
    gotifyTokenConfigured: Boolean(decryptedPreference?.gotifyToken),
    maskedGotifyToken: maskValue(decryptedPreference?.gotifyToken),
    webhookEnabled: decryptedPreference?.webhookEnabled ?? false,
    webhookConfigured: Boolean(decryptedPreference?.webhookUrl),
    webhookUrl: decryptedPreference?.webhookUrl ?? null,
    webhookSecretConfigured: Boolean(decryptedPreference?.webhookSecret),
    maskedWebhookSecret: maskValue(decryptedPreference?.webhookSecret),
    taskAssignmentEnabled: preference?.taskAssignmentEnabled ?? true,
    taskCommentEnabled: preference?.taskCommentEnabled ?? true,
    taskStatusChangeEnabled: preference?.taskStatusChangeEnabled ?? true,
    dueDateReminderEnabled: preference?.dueDateReminderEnabled ?? true,
    dueDateReminderLeadTimeMinutes:
      preference?.dueDateReminderLeadTimeMinutes ?? 1440,
    organizations: rules.map((rule) => ({
      id: rule.id,
      organizationId: rule.organizationId,
      organizationName: rule.organization.name,
      isActive: rule.isActive ?? true,
      emailEnabled: rule.emailEnabled ?? false,
      ntfyEnabled: rule.ntfyEnabled ?? false,
      gotifyEnabled: rule.gotifyEnabled ?? false,
      webhookEnabled: rule.webhookEnabled ?? false,
      boardMode: rule.boardMode === "selected" ? "selected" : ("all" as const),
      selectedBoardIds: rule.selectedBoards.map((board) => board.boardId),
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    })),
    createdAt: preference?.createdAt ?? null,
    updatedAt: preference?.updatedAt ?? null,
  };
});

const validatePublicUrl = (url: string, fallbackMessage: string) =>
  Effect.tryPromise({
    try: async () => {
      new URL(url);
      await assertPublicWebhookDestination(url);
    },
    catch: (error) =>
      new NotificationValidationError({
        message: error instanceof Error ? error.message : fallbackMessage,
      }),
  });

export const updateNotificationPreferencesEffect = Effect.fn(
  "notificationPreferences.update",
)(function* (
  userId: string,
  emailAddress: string | null,
  input: UpdateNotificationPreferenceInput,
) {
  const database = yield* Database;

  const existing = yield* database.query((db) =>
    db.query.userNotificationPreferenceTable.findFirst({
      where: eq(userNotificationPreferenceTable.userId, userId),
    }),
  );

  const decryptedExisting = existing
    ? {
        ...existing,
        ntfyToken: yield* decryptSecretEffect(existing.ntfyToken),
        gotifyToken: yield* decryptSecretEffect(existing.gotifyToken),
        webhookSecret: yield* decryptSecretEffect(existing.webhookSecret),
      }
    : null;

  const ntfyServerUrl = normalizeOptionalString(
    input.ntfyServerUrl ?? decryptedExisting?.ntfyServerUrl,
  );
  const ntfyTopic = normalizeOptionalString(
    input.ntfyTopic ?? decryptedExisting?.ntfyTopic,
  );
  const ntfyToken = normalizeSecretInput(
    input.ntfyToken,
    decryptedExisting?.ntfyToken,
  );
  const gotifyServerUrl = normalizeOptionalString(
    input.gotifyServerUrl ?? decryptedExisting?.gotifyServerUrl,
  );
  const gotifyToken = normalizeSecretInput(
    input.gotifyToken,
    decryptedExisting?.gotifyToken,
  );
  const webhookUrl = normalizeOptionalString(
    input.webhookUrl ?? decryptedExisting?.webhookUrl,
  );
  const webhookSecret = normalizeSecretInput(
    input.webhookSecret,
    decryptedExisting?.webhookSecret,
  );

  const emailEnabled =
    input.emailEnabled ?? decryptedExisting?.emailEnabled ?? false;
  const ntfyEnabled =
    input.ntfyEnabled ?? decryptedExisting?.ntfyEnabled ?? false;
  const gotifyEnabled =
    input.gotifyEnabled ?? decryptedExisting?.gotifyEnabled ?? false;
  const webhookEnabled =
    input.webhookEnabled ?? decryptedExisting?.webhookEnabled ?? false;

  const enabledRuleCascade: OrganizationRuleChannelState = {
    emailEnabled: false,
    ntfyEnabled: false,
    gotifyEnabled: false,
    webhookEnabled: false,
  };

  const shouldValidateNtfy =
    ntfyEnabled ||
    input.ntfyServerUrl !== undefined ||
    input.ntfyTopic !== undefined ||
    input.ntfyToken !== undefined;

  const shouldValidateGotify =
    gotifyEnabled ||
    input.gotifyServerUrl !== undefined ||
    input.gotifyToken !== undefined;

  const shouldValidateWebhook =
    webhookEnabled ||
    input.webhookUrl !== undefined ||
    input.webhookSecret !== undefined;

  if (emailEnabled && !emailAddress) {
    return yield* new NotificationValidationError({
      message: "Email notifications require an account email address",
    });
  }

  if (shouldValidateNtfy) {
    if (!ntfyServerUrl || !ntfyTopic) {
      return yield* new NotificationValidationError({
        message: "ntfy requires a server URL and topic",
      });
    }

    yield* validatePublicUrl(ntfyServerUrl, "Invalid ntfy server URL");
  }

  if (shouldValidateGotify) {
    if (!gotifyServerUrl || !gotifyToken) {
      return yield* new NotificationValidationError({
        message: "Gotify requires a server URL and app token",
      });
    }

    yield* validatePublicUrl(gotifyServerUrl, "Invalid Gotify server URL");
  }

  if (shouldValidateWebhook) {
    if (!webhookUrl) {
      return yield* new NotificationValidationError({
        message: "Webhook notifications require an endpoint URL",
      });
    }

    yield* validatePublicUrl(webhookUrl, "Invalid webhook URL");
  }

  const data = {
    userId,
    emailEnabled,
    ntfyEnabled,
    ntfyServerUrl,
    ntfyTopic,
    ntfyToken:
      input.ntfyToken === undefined
        ? (existing?.ntfyToken ?? null)
        : ((yield* encryptSecretEffect(ntfyToken)) ?? null),
    gotifyEnabled,
    gotifyServerUrl,
    gotifyToken:
      input.gotifyToken === undefined
        ? (existing?.gotifyToken ?? null)
        : ((yield* encryptSecretEffect(gotifyToken)) ?? null),
    webhookEnabled,
    webhookUrl,
    webhookSecret:
      input.webhookSecret === undefined
        ? (existing?.webhookSecret ?? null)
        : ((yield* encryptSecretEffect(webhookSecret)) ?? null),
    taskAssignmentEnabled:
      input.taskAssignmentEnabled ?? existing?.taskAssignmentEnabled ?? true,
    taskCommentEnabled:
      input.taskCommentEnabled ?? existing?.taskCommentEnabled ?? true,
    taskStatusChangeEnabled:
      input.taskStatusChangeEnabled ??
      existing?.taskStatusChangeEnabled ??
      true,
    dueDateReminderEnabled:
      input.dueDateReminderEnabled ?? existing?.dueDateReminderEnabled ?? true,
    dueDateReminderLeadTimeMinutes:
      input.dueDateReminderLeadTimeMinutes ??
      existing?.dueDateReminderLeadTimeMinutes ??
      1440,
  };

  if (existing) {
    yield* database.query((db) =>
      db
        .update(userNotificationPreferenceTable)
        .set({
          ...data,
          updatedAt: new Date(),
        })
        .where(eq(userNotificationPreferenceTable.userId, userId)),
    );
  } else {
    yield* database.query((db) =>
      db.insert(userNotificationPreferenceTable).values(data),
    );
  }

  const ruleCascade: {
    emailEnabled?: boolean;
    ntfyEnabled?: boolean;
    gotifyEnabled?: boolean;
    webhookEnabled?: boolean;
  } = {};

  const hadEmailEnabled = decryptedExisting?.emailEnabled ?? false;
  const hadNtfyEnabled = decryptedExisting?.ntfyEnabled ?? false;
  const hadGotifyEnabled = decryptedExisting?.gotifyEnabled ?? false;
  const hadWebhookEnabled = decryptedExisting?.webhookEnabled ?? false;

  if (!emailEnabled) {
    ruleCascade.emailEnabled = false;
  }

  if (!ntfyEnabled || !ntfyServerUrl || !ntfyTopic) {
    ruleCascade.ntfyEnabled = false;
  }

  if (!gotifyEnabled || !gotifyServerUrl || !data.gotifyToken) {
    ruleCascade.gotifyEnabled = false;
  }

  if (!webhookEnabled || !webhookUrl) {
    ruleCascade.webhookEnabled = false;
  }

  if (emailEnabled && !hadEmailEnabled && emailAddress) {
    enabledRuleCascade.emailEnabled = true;
  }

  if (ntfyEnabled && !hadNtfyEnabled && ntfyServerUrl && ntfyTopic) {
    enabledRuleCascade.ntfyEnabled = true;
  }

  if (
    gotifyEnabled &&
    !hadGotifyEnabled &&
    gotifyServerUrl &&
    data.gotifyToken
  ) {
    enabledRuleCascade.gotifyEnabled = true;
  }

  if (webhookEnabled && !hadWebhookEnabled && webhookUrl) {
    enabledRuleCascade.webhookEnabled = true;
  }

  const ruleEnableCascade = Object.fromEntries(
    Object.entries(enabledRuleCascade).filter(([, value]) => value),
  ) as Partial<OrganizationRuleChannelState>;

  if (
    Object.keys(ruleCascade).length > 0 ||
    Object.keys(ruleEnableCascade).length > 0
  ) {
    yield* database.query((db) =>
      db
        .update(userNotificationOrgRuleTable)
        .set({
          ...ruleEnableCascade,
          ...ruleCascade,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(userNotificationOrgRuleTable.userId, userId),
            eq(userNotificationOrgRuleTable.isActive, true),
            or(
              eq(userNotificationOrgRuleTable.emailEnabled, true),
              eq(userNotificationOrgRuleTable.ntfyEnabled, true),
              eq(userNotificationOrgRuleTable.gotifyEnabled, true),
              eq(userNotificationOrgRuleTable.webhookEnabled, true),
            ),
          ),
        ),
    );
  }

  return yield* getNotificationPreferencesEffect(userId, emailAddress);
});

export const upsertOrganizationRuleEffect = Effect.fn(
  "notificationPreferences.upsertOrganizationRule",
)(function* (
  userId: string,
  organizationId: string,
  emailAddress: string | null,
  input: UpsertOrganizationRuleInput,
) {
  const database = yield* Database;

  yield* assertOrganizationMembershipEffect(userId, organizationId);

  if (input.boardMode === "selected") {
    yield* validateBoardSelectionEffect(
      organizationId,
      input.selectedBoardIds ?? [],
    );
  }

  const preference = yield* database.query((db) =>
    db.query.userNotificationPreferenceTable.findFirst({
      where: eq(userNotificationPreferenceTable.userId, userId),
    }),
  );

  if (input.emailEnabled && (!preference?.emailEnabled || !emailAddress)) {
    return yield* new NotificationValidationError({
      message: "Enable email notifications globally before using them here",
    });
  }

  if (
    input.ntfyEnabled &&
    (!preference?.ntfyEnabled ||
      !preference.ntfyServerUrl ||
      !preference.ntfyTopic)
  ) {
    return yield* new NotificationValidationError({
      message: "Enable ntfy notifications globally before using them here",
    });
  }

  if (
    input.webhookEnabled &&
    (!preference?.webhookEnabled || !preference.webhookUrl)
  ) {
    return yield* new NotificationValidationError({
      message: "Enable webhook notifications globally before using them here",
    });
  }

  if (
    input.gotifyEnabled &&
    (!preference?.gotifyEnabled ||
      !preference.gotifyServerUrl ||
      !preference.gotifyToken)
  ) {
    return yield* new NotificationValidationError({
      message: "Enable Gotify notifications globally before using them here",
    });
  }

  const existing = yield* database.query((db) =>
    db.query.userNotificationOrgRuleTable.findFirst({
      where: and(
        eq(userNotificationOrgRuleTable.userId, userId),
        eq(userNotificationOrgRuleTable.organizationId, organizationId),
      ),
    }),
  );

  let ruleId = existing?.id;

  if (existing) {
    yield* database.query((db) =>
      db
        .update(userNotificationOrgRuleTable)
        .set({
          isActive: input.isActive,
          emailEnabled: input.emailEnabled,
          ntfyEnabled: input.ntfyEnabled,
          gotifyEnabled: input.gotifyEnabled,
          webhookEnabled: input.webhookEnabled,
          boardMode: input.boardMode,
          updatedAt: new Date(),
        })
        .where(eq(userNotificationOrgRuleTable.id, existing.id)),
    );
  } else {
    const [createdRule] = yield* database.query((db) =>
      db
        .insert(userNotificationOrgRuleTable)
        .values({
          userId,
          organizationId,
          isActive: input.isActive,
          emailEnabled: input.emailEnabled,
          ntfyEnabled: input.ntfyEnabled,
          gotifyEnabled: input.gotifyEnabled,
          webhookEnabled: input.webhookEnabled,
          boardMode: input.boardMode,
        })
        .returning({ id: userNotificationOrgRuleTable.id }),
    );
    ruleId = createdRule?.id;
  }

  if (!ruleId) {
    return yield* new NotificationOperationError({
      message: "Failed to save notification organization rule",
    });
  }

  const orgRuleId = ruleId;

  yield* database.query((db) =>
    db
      .delete(userNotificationOrgBoardTable)
      .where(eq(userNotificationOrgBoardTable.orgRuleId, orgRuleId)),
  );

  if (input.boardMode === "selected") {
    yield* database.query((db) =>
      db.insert(userNotificationOrgBoardTable).values(
        (input.selectedBoardIds ?? []).map((boardId) => ({
          organizationId,
          orgRuleId,
          boardId,
        })),
      ),
    );
  }

  return yield* getNotificationPreferencesEffect(userId, emailAddress);
});

export const deleteOrganizationRuleEffect = Effect.fn(
  "notificationPreferences.deleteOrganizationRule",
)(function* (
  userId: string,
  organizationId: string,
  emailAddress: string | null,
) {
  const database = yield* Database;

  yield* assertOrganizationMembershipEffect(userId, organizationId);

  const existing = yield* database.query((db) =>
    db.query.userNotificationOrgRuleTable.findFirst({
      where: and(
        eq(userNotificationOrgRuleTable.userId, userId),
        eq(userNotificationOrgRuleTable.organizationId, organizationId),
      ),
    }),
  );

  if (!existing) {
    return yield* new NotificationRuleNotFoundError({
      message: "Organization notification rule not found",
    });
  }

  yield* database.query((db) =>
    db
      .delete(userNotificationOrgRuleTable)
      .where(eq(userNotificationOrgRuleTable.id, existing.id)),
  );

  return yield* getNotificationPreferencesEffect(userId, emailAddress);
});

/** Promise boundaries for unmigrated callers (same signatures as before). */
export const getNotificationPreferences = (
  userId: string,
  emailAddress: string | null,
) => Effect.runPromise(getNotificationPreferencesEffect(userId, emailAddress));

export const updateNotificationPreferences = (
  userId: string,
  emailAddress: string | null,
  input: UpdateNotificationPreferenceInput,
) =>
  Effect.runPromise(
    updateNotificationPreferencesEffect(userId, emailAddress, input),
  );

export const upsertOrganizationRule = (
  userId: string,
  organizationId: string,
  emailAddress: string | null,
  input: UpsertOrganizationRuleInput,
) =>
  Effect.runPromise(
    upsertOrganizationRuleEffect(userId, organizationId, emailAddress, input),
  );

export const deleteOrganizationRule = (
  userId: string,
  organizationId: string,
  emailAddress: string | null,
) =>
  Effect.runPromise(
    deleteOrganizationRuleEffect(userId, organizationId, emailAddress),
  );
