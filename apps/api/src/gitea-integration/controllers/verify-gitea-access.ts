import { Effect, Result } from "effect";
import { normalizeGiteaBaseUrl } from "../../plugins/gitea/config";
import {
  createGiteaClient,
  GiteaApiError,
  verifyGiteaToken,
} from "../../plugins/gitea/utils/gitea-api";
import {
  GiteaIntegrationOperationError,
  GiteaIntegrationUnauthorizedError,
} from "../errors";

type VerifyShape = {
  isInstalled: boolean;
  hasRequiredPermissions: boolean;
  repositoryExists: boolean;
  repositoryPrivate: boolean | null;
  missingPermissions: string[];
  message: string;
  failureReason:
    | "not_a_gitea_instance"
    | "redirected"
    | "repository_not_found"
    | null;
};

const notGiteaInstance: VerifyShape = {
  isInstalled: false,
  hasRequiredPermissions: false,
  repositoryExists: false,
  repositoryPrivate: null,
  missingPermissions: [],
  message: "The URL does not point to a Gitea instance.",
  failureReason: "not_a_gitea_instance",
};

/**
 * Shared failure classifier: every rejection below the token check funnels
 * through the same branch order the pre-migration catch used (GiteaApiError
 * kinds, then status 404 / 401, then a message-led 500).
 */
function classifyFailure(
  error: unknown,
): Effect.Effect<
  VerifyShape,
  GiteaIntegrationUnauthorizedError | GiteaIntegrationOperationError
> {
  if (error instanceof GiteaApiError) {
    if (error.kind === "REDIRECT") {
      return Effect.succeed({
        isInstalled: false,
        hasRequiredPermissions: false,
        repositoryExists: false,
        repositoryPrivate: null,
        missingPermissions: [],
        message: `The Gitea URL redirected (HTTP ${error.status}). This usually means the server forces HTTPS. Please use the final URL directly.`,
        failureReason: "redirected",
      });
    }

    if (error.kind === "INVALID_JSON") {
      return Effect.succeed(notGiteaInstance);
    }
  }

  const err = error as { status?: number; message?: string };

  if (err?.status === 404) {
    return Effect.succeed({
      isInstalled: false,
      hasRequiredPermissions: false,
      repositoryExists: false,
      repositoryPrivate: null,
      missingPermissions: [],
      message: "Repository not found or not accessible with this token.",
      failureReason: "repository_not_found",
    });
  }

  if (err?.status === 401) {
    return Effect.fail(
      new GiteaIntegrationUnauthorizedError({
        message: "Invalid Gitea token or unauthorized.",
      }),
    );
  }

  return Effect.fail(
    new GiteaIntegrationOperationError({
      message:
        error instanceof Error
          ? error.message
          : "Failed to verify Gitea access",
      cause: error,
    }),
  );
}

export const verifyGiteaAccessEffect = Effect.fn("giteaIntegration.verify")(
  function* ({
    baseUrl,
    accessToken,
    repositoryOwner,
    repositoryName,
  }: {
    baseUrl: string;
    accessToken: string;
    repositoryOwner: string;
    repositoryName: string;
  }) {
    const normalized = normalizeGiteaBaseUrl(baseUrl);

    const tokenResult = yield* Effect.result(
      Effect.tryPromise({
        try: () => verifyGiteaToken(normalized, accessToken),
        catch: (cause) => new GiteaIntegrationOperationError({ cause }),
      }),
    );
    if (Result.isFailure(tokenResult)) {
      // A 404 from /user means the URL does not point at a Gitea instance
      // (or the token endpoint is misrouted), not a repository lookup
      // failure. Treat it like any other non-Gitea-instance signal.
      const error = tokenResult.failure.cause;
      if (error instanceof GiteaApiError && error.status === 404) {
        return notGiteaInstance;
      }
      return yield* classifyFailure(error);
    }

    const client = createGiteaClient({
      baseUrl: normalized,
      accessToken,
    });

    const repoResult = yield* Effect.result(
      Effect.tryPromise({
        try: () => client.getRepo(repositoryOwner, repositoryName),
        catch: (cause) => new GiteaIntegrationOperationError({ cause }),
      }),
    );
    if (Result.isFailure(repoResult)) {
      return yield* classifyFailure(repoResult.failure.cause);
    }
    const repo = repoResult.success;

    const perms = repo.permissions;
    const hasIssuesWrite = perms?.admin === true || perms?.push === true;

    return {
      isInstalled: true,
      hasRequiredPermissions: Boolean(hasIssuesWrite),
      repositoryExists: true,
      repositoryPrivate: repo.private,
      missingPermissions: hasIssuesWrite ? [] : ["issues (write)"],
      message: hasIssuesWrite
        ? "Token can access the repository."
        : "Token may not have sufficient permissions to manage issues.",
      failureReason: null,
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const verifyGiteaAccess = (input: {
  baseUrl: string;
  accessToken: string;
  repositoryOwner: string;
  repositoryName: string;
}) => Effect.runPromise(verifyGiteaAccessEffect(input));

export default verifyGiteaAccess;
