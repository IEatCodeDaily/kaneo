import { Effect } from "effect";
import { wireJson } from "../effect/http/wire";
import { runRoute } from "../effect/route";
import { handleGitHubWebhook } from "../plugins/github/webhook-handler";
import { GitHubIntegrationOperationError } from "./errors";

const webhookEffect = Effect.fn("githubIntegration.webhook")(function* (
  request: Request,
) {
  const arrayBuffer = yield* Effect.tryPromise({
    try: () => request.arrayBuffer(),
    catch: (cause) => new GitHubIntegrationOperationError({ cause }),
  });
  const body = Buffer.from(arrayBuffer).toString("utf8");

  const signature = request.headers.get("x-hub-signature-256");
  if (!signature) {
    return { status: 400 as const, body: { error: "Missing signature" } };
  }

  const eventName = request.headers.get("x-github-event");
  if (!eventName) {
    return { status: 400 as const, body: { error: "Missing event name" } };
  }

  const deliveryId = request.headers.get("x-github-delivery") || "";

  const result = yield* Effect.tryPromise({
    try: () => handleGitHubWebhook(body, signature, eventName, deliveryId),
    catch: (cause) => new GitHubIntegrationOperationError({ cause }),
  });

  if (!result.success) {
    return { status: 400 as const, body: { error: result.error } };
  }

  return { status: 200 as const, body: { status: "success" } };
});

export async function handleGithubWebhookRoute(request: Request) {
  const result = await runRoute(webhookEffect(request));
  return wireJson(result.body, result.status);
}
