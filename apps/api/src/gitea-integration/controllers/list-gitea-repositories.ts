import { Effect, Result } from "effect";
import { normalizeGiteaBaseUrl } from "../../plugins/gitea/config";
import {
  createGiteaClient,
  verifyGiteaToken,
} from "../../plugins/gitea/utils/gitea-api";
import {
  GiteaIntegrationOperationError,
  GiteaIntegrationUnauthorizedError,
} from "../errors";

type RepoRow = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  owner: { login: string };
  html_url: string;
};

export const listGiteaRepositoriesEffect = Effect.fn(
  "giteaIntegration.listRepos",
)(function* ({
  baseUrl,
  accessToken,
}: {
  baseUrl: string;
  accessToken: string;
}) {
  const normalized = normalizeGiteaBaseUrl(baseUrl);

  const tokenResult = yield* Effect.result(
    Effect.tryPromise({
      try: () => verifyGiteaToken(normalized, accessToken),
      catch: (cause) => new GiteaIntegrationOperationError({ cause }),
    }),
  );
  if (Result.isFailure(tokenResult)) {
    // Pre-migration every token-check rejection surfaced as this 401.
    return yield* new GiteaIntegrationUnauthorizedError({
      message: "Invalid Gitea token or could not reach instance.",
    });
  }

  const client = createGiteaClient({
    baseUrl: normalized,
    accessToken,
  });

  return yield* Effect.tryPromise({
    try: () => listAll(client),
    catch: (cause) => new GiteaIntegrationOperationError({ cause }),
  });
});

/** Verbatim pre-migration pagination body. */
async function listAll(client: ReturnType<typeof createGiteaClient>) {
  const all: RepoRow[] = [];
  let page = 1;

  while (true) {
    const batch = await client.listUserRepos(page, 50);
    if (!batch.length) break;

    for (const repo of batch) {
      const ownerLogin = repo.owner?.login ?? repo.owner?.username ?? "";
      all.push({
        id: repo.id,
        name: repo.name,
        full_name: repo.full_name,
        private: repo.private,
        owner: { login: ownerLogin },
        html_url: repo.html_url,
      });
    }

    if (batch.length < 50) break;
    page += 1;
    if (page > 50) break;
  }

  return { repositories: all };
}

/** Promise boundary (same signature as before the migration). */
const listGiteaRepositories = (input: {
  baseUrl: string;
  accessToken: string;
}) => Effect.runPromise(listGiteaRepositoriesEffect(input));

export default listGiteaRepositories;
