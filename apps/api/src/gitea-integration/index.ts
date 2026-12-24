import { Effect } from "effect";
import { wireJson } from "../effect/http/wire";
import { runRoute } from "../effect/route";
import { handleGiteaWebhookRequest } from "../plugins/gitea/webhook-handler";
import { GiteaIntegrationOperationError } from "./errors";

const webhookEffect = Effect.fn("giteaIntegration.webhook")(function* (
  request: Request,
) {
  const arrayBuffer = yield* Effect.tryPromise({
    try: () => request.arrayBuffer(),
    catch: (cause) => new GiteaIntegrationOperationError({ cause }),
  });
  const body = Buffer.from(arrayBuffer).toString("utf8");
  const signature =
    (request.headers.get("x-gitea-signature") ?? undefined) ||
    (request.headers.get("X-Gitea-Signature") ?? undefined);
  const result = yield* Effect.tryPromise({
    try: () => handleGiteaWebhookRequest(body, signature),
    catch: (cause) => new GiteaIntegrationOperationError({ cause }),
  });

  if (!result.success) {
    return { status: 400 as const, body: { error: result.error } };
  }
  return { status: 200 as const, body: { status: "success" } };
});

/** First-class Repo Gitea webhook: identify the repo from its signed payload. */
export async function handleGiteaWebhookRoute(request: Request) {
  const result = await runRoute(webhookEffect(request));
  return wireJson(result.body, result.status);
}
