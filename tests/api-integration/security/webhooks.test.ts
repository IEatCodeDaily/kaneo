import { createHmac } from "node:crypto";
import { App } from "octokit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import * as github from "../../../apps/api/src/plugins/github/utils/github-app";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K5 — webhook ingress at the edge. Both providers authenticate by HMAC over
 * the exact raw bytes; nothing downstream runs until that check passes.
 */

const syncMocks = vi.hoisted(() => ({
  syncGiteaWebhookPayload: vi.fn(async () => true),
  syncGitHubWebhookPayload: vi.fn(async () => true),
}));

vi.mock(
  "../../../apps/api/src/repo/services/webhook-sync",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../apps/api/src/repo/services/webhook-sync")
      >();
    return { ...actual, ...syncMocks };
  },
);

const secret = "per-repo-gitea-secret";
const payload = JSON.stringify(
  {
    action: "opened",
    repository: { name: "widgets", owner: { login: "acme" } },
  },
  null,
  2,
);
// One ASCII whitespace byte differs, with exactly the same parsed payload.
const changed = payload.replace("\n", " ");
const sign = (body: string, key = secret) =>
  createHmac("sha256", key).update(body).digest("hex");

async function createGiteaRepo(overrides: {
  isActive?: boolean;
  webhookSecret?: string | null;
}) {
  const owner = await createOrganizationMember({ role: "owner" });
  const config =
    overrides.webhookSecret === null
      ? { baseUrl: "https://gitea.example.com" }
      : {
          baseUrl: "https://gitea.example.com",
          webhookSecret: overrides.webhookSecret ?? secret,
        };
  const [repo] = await db
    .insert(schema.repoTable)
    .values({
      organizationId: owner.organization.id,
      provider: "gitea",
      owner: "acme",
      name: "widgets",
      slug: "acme/widgets",
      url: "https://gitea.example.com/acme/widgets",
      isActive: overrides.isActive ?? true,
      config,
    })
    .returning();
  return repo;
}

function postGitea(
  app: ReturnType<typeof createApp>["app"],
  body: string,
  signature?: string,
) {
  return app.request("/api/repo/webhook/gitea", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signature === undefined ? {} : { "x-gitea-signature": signature }),
    },
    body,
  });
}

describe("API integration: webhook signature ingress (K5)", () => {
  const { app } = createApp();

  beforeEach(async () => {
    await resetTestDatabase();
    syncMocks.syncGiteaWebhookPayload.mockClear();
    syncMocks.syncGitHubWebhookPayload.mockClear();
  });

  it("Gitea: accepts a correct HMAC over the raw bytes and hands the payload to sync", async () => {
    await createGiteaRepo({});
    const response = await postGitea(app, payload, sign(payload));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "success" });
    expect(syncMocks.syncGiteaWebhookPayload).toHaveBeenCalledExactlyOnceWith(
      JSON.parse(payload),
    );
  });

  it("Gitea: refuses a wrong or missing signature or a one-byte change before any sync work", async () => {
    await createGiteaRepo({});

    const wrong = await postGitea(
      app,
      payload,
      sign(payload, "not-the-secret"),
    );
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "Invalid webhook signature" });

    const missing = await postGitea(app, payload);
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({
      error: "Invalid webhook signature",
    });

    const reserialised = await postGitea(app, changed, sign(payload));
    expect(reserialised.status).toBe(400);
    expect(await reserialised.json()).toEqual({
      error: "Invalid webhook signature",
    });

    expect(syncMocks.syncGiteaWebhookPayload).not.toHaveBeenCalled();
  });

  it("Gitea: refuses an active repo that has no stored webhook secret", async () => {
    await createGiteaRepo({ webhookSecret: null });
    const response = await postGitea(app, payload, sign(payload));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid webhook signature",
    });
    expect(syncMocks.syncGiteaWebhookPayload).not.toHaveBeenCalled();
  });

  it("Gitea: answers 200 for a repo not managed here or an inactive one, without syncing", async () => {
    const unknown = await postGitea(app, payload, sign(payload));
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual({ status: "success" });

    await createGiteaRepo({ isActive: false });
    const inactive = await postGitea(app, payload, sign(payload));
    expect(inactive.status).toBe(200);
    expect(await inactive.json()).toEqual({ status: "success" });

    expect(syncMocks.syncGiteaWebhookPayload).not.toHaveBeenCalled();
  });

  it("Gitea: refuses malformed JSON and a payload without a repository", async () => {
    const malformed = await postGitea(app, "{not json", sign("{not json"));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "Invalid JSON payload" });

    const body = JSON.stringify({ action: "opened" });
    const noRepo = await postGitea(app, body, sign(body));
    expect(noRepo.status).toBe(400);
    expect(await noRepo.json()).toEqual({
      error: "Webhook repository is missing",
    });
  });

  it("GitHub: authenticates raw bytes before sync and rejects a one-byte change", async () => {
    const key = "github-webhook-secret";
    vi.spyOn(github, "getGithubApp").mockReturnValue(
      new App({
        appId: 1,
        privateKey: "unused-for-webhook-verification",
        webhooks: { secret: key },
      }),
    );
    const post = (body: string) =>
      app.request("/api/repo/webhook/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "issues",
          "x-github-delivery": "security-pin",
          "x-hub-signature-256": `sha256=${sign(payload, key)}`,
        },
        body,
      });
    expect((await post(payload)).status).toBe(200);
    expect(syncMocks.syncGitHubWebhookPayload).toHaveBeenCalledExactlyOnceWith(
      JSON.parse(payload),
    );
    syncMocks.syncGitHubWebhookPayload.mockClear();
    expect((await post(changed)).status).toBe(400);
    expect(syncMocks.syncGitHubWebhookPayload).not.toHaveBeenCalled();
  });

  it("GitHub: refuses a delivery without signature or event name, and refuses when the app is not configured", async () => {
    const post = (headers: Record<string, string>) =>
      app.request("/api/repo/webhook/github", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ action: "opened" }),
      });

    const noSignature = await post({ "x-github-event": "issues" });
    expect(noSignature.status).toBe(400);
    expect(await noSignature.json()).toEqual({ error: "Missing signature" });

    const noEvent = await post({
      "x-hub-signature-256": `sha256=${sign("{}")}`,
    });
    expect(noEvent.status).toBe(400);
    expect(await noEvent.json()).toEqual({ error: "Missing event name" });

    const unconfigured = await post({
      "x-hub-signature-256": `sha256=${sign("{}")}`,
      "x-github-event": "issues",
    });
    expect(unconfigured.status).toBe(400);
    expect(await unconfigured.json()).toEqual({
      error: "GitHub integration not configured",
    });
    expect(syncMocks.syncGitHubWebhookPayload).not.toHaveBeenCalled();
  });
});
