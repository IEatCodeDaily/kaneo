import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { repoTable } from "../../database/schema";
import { Database } from "../../database/service";
import { syncRepoEffect } from "./sync-gitea-repo";

/**
 * Resolve a provider event to the first-class Repo entity and refresh its
 * provider mirror. Webhooks deliberately do not inspect/create/update tasks.
 */
export const syncRepoFromWebhookEffect = Effect.fn("repo.syncRepoFromWebhook")(
  function* ({
    provider,
    owner,
    name,
  }: {
    provider: "github" | "gitea";
    owner: string;
    name: string;
  }) {
    const database = yield* Database;
    const repo = yield* database.query((db) =>
      db.query.repoTable.findFirst({
        where: and(
          eq(repoTable.provider, provider),
          eq(repoTable.owner, owner),
          eq(repoTable.name, name),
        ),
      }),
    );

    if (!repo || !(repo as { isActive?: boolean }).isActive) return false;
    yield* syncRepoEffect((repo as { id: string }).id);
    return true;
  },
);

/** Promise boundary consumed by the webhook plugins (name unchanged). */
export const syncRepoFromWebhook = async (input: {
  provider: "github" | "gitea";
  owner: string;
  name: string;
}): Promise<boolean> => Effect.runPromise(syncRepoFromWebhookEffect(input));

export function getWebhookRepoSlug(
  payload: unknown,
): { owner: string; name: string } | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const repository = (payload as { repository?: unknown }).repository;
  if (!repository || typeof repository !== "object") return undefined;
  const r = repository as {
    name?: unknown;
    owner?: { login?: unknown; username?: unknown };
  };
  const owner = r.owner?.login ?? r.owner?.username;
  return typeof owner === "string" && typeof r.name === "string"
    ? { owner, name: r.name }
    : undefined;
}

export async function syncGitHubWebhookPayload(payload: unknown) {
  const slug = getWebhookRepoSlug(payload);
  return slug ? syncRepoFromWebhook({ provider: "github", ...slug }) : false;
}

export async function syncGiteaWebhookPayload(payload: unknown) {
  const slug = getWebhookRepoSlug(payload);
  return slug ? syncRepoFromWebhook({ provider: "gitea", ...slug }) : false;
}
