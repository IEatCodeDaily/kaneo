import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono-openapi";
import * as v from "valibot";
import { organizationGithubInstallationTable } from "../database/schema";
import { Database } from "../database/service";
import { runRoute } from "../effect/route";
import { getGithubApp } from "../plugins/github/utils/github-app";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import {
  listAdministeredInstallationsEffect,
  toInstallationResponse,
} from "./controllers/list-administered-installations";
import {
  GithubAppNotConfiguredError,
  GithubInstallationForbiddenError,
} from "./errors";
import {
  buildOrganizationGithubInstallUrl,
  saveOrganizationInstallationEffect,
} from "./install-callback";

const listOrganizationInstallationsEffect = Effect.fn(
  "organizationGithub.listInstallations",
)(function* (organizationId: string) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .select()
      .from(organizationGithubInstallationTable)
      .where(
        eq(organizationGithubInstallationTable.organizationId, organizationId),
      ),
  );
});

const listInstallationRepositoriesEffect = Effect.fn(
  "organizationGithub.listRepositories",
)(function* (organizationId: string) {
  const installations =
    yield* listOrganizationInstallationsEffect(organizationId);
  const app = getGithubApp();
  if (!app) {
    return yield* new GithubAppNotConfiguredError({
      message: "GitHub App is not configured",
    });
  }
  return yield* Effect.tryPromise({
    try: async () => {
      const repositories = [] as unknown[];
      for (const installation of installations) {
        const octokit = await app.getInstallationOctokit(
          installation.installationId,
        );
        const repos = await octokit.paginate(
          octokit.rest.apps.listReposAccessibleToInstallation,
          { per_page: 100 },
        );
        repositories.push(
          ...repos.map((repo) => ({
            id: repo.id,
            owner: repo.owner.login,
            name: repo.name,
            fullName: repo.full_name,
            url: repo.html_url,
            description: repo.description,
            isPrivate: repo.private,
            defaultBranch: repo.default_branch,
            installationId: installation.installationId,
          })),
        );
      }
      return repositories;
    },
    catch: (cause) => {
      // Declared delta (review F2): the octokit rejection rides the defect
      // channel → runRoute → HTTPException 500 with the message as PLAIN
      // TEXT. Pre-migration the raw throw reached app.onError's JSON
      // envelope {"message":"Internal Server Error","error":<msg>} — the
      // 500 status is kept, the body shape is not. Pinned in index.test.ts.
      throw cause;
    },
  });
});

export { listInstallationRepositoriesEffect };

const deleteOrganizationInstallationEffect = Effect.fn(
  "organizationGithub.deleteInstallation",
)(function* (organizationId: string, installationId: number) {
  const database = yield* Database;
  yield* database.query((db) =>
    db
      .delete(organizationGithubInstallationTable)
      .where(
        and(
          eq(
            organizationGithubInstallationTable.organizationId,
            organizationId,
          ),
          eq(
            organizationGithubInstallationTable.installationId,
            installationId,
          ),
        ),
      ),
  );
  return { success: true };
});

const organizationGithub = new Hono<{
  Variables: { organizationId: string; userId: string };
}>()
  .get(
    "/install-url",
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    requireOrganizationPermission({ organization: ["manage_connections"] }),
    (c) =>
      c.json({
        url: buildOrganizationGithubInstallUrl(
          c.get("organizationId"),
          c.get("userId"),
        ),
      }),
  )
  .get(
    "/",
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    async (c) => {
      const organizationId = c.get("organizationId");
      return c.json(
        await runRoute(listOrganizationInstallationsEffect(organizationId)),
      );
    },
  )
  .get(
    "/available",
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    requireOrganizationPermission({ organization: ["manage_connections"] }),
    async (c) => {
      const installations = await runRoute(
        listAdministeredInstallationsEffect({
          organizationId: c.get("organizationId"),
          userId: c.get("userId"),
        }),
      );
      return c.json(installations.map(toInstallationResponse));
    },
  )
  .post(
    "/",
    validator(
      "json",
      v.object({ organizationId: v.string(), installationId: v.number() }),
    ),
    organizationAccess.fromBody(),
    requireOrganizationPermission({ organization: ["manage_connections"] }),
    async (c) => {
      const { organizationId, installationId } = c.req.valid("json");
      const userId = c.get("userId");
      const app = getGithubApp();
      if (!app)
        throw new HTTPException(503, {
          message: "GitHub App is not configured",
        });

      return c.json(
        await runRoute(
          Effect.gen(function* () {
            // Defence in depth: the UI only offers installations the user
            // administers, but the endpoint must enforce it too, or any org
            // could claim any installation by calling this directly.
            const administered = yield* listAdministeredInstallationsEffect({
              organizationId,
              userId,
            });
            if (!administered.some((i) => i.id === installationId)) {
              return yield* new GithubInstallationForbiddenError({
                message: "You do not administer this GitHub App installation",
              });
            }
            return yield* saveOrganizationInstallationEffect(
              organizationId,
              installationId,
            );
          }),
        ),
      );
    },
  )
  .get(
    "/repositories",
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    async (c) => {
      const organizationId = c.get("organizationId");
      return c.json(
        await runRoute(listInstallationRepositoriesEffect(organizationId)),
      );
    },
  )
  .delete(
    "/:installationId",
    validator(
      "param",
      v.object({ installationId: v.pipe(v.string(), v.transform(Number)) }),
    ),
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    requireOrganizationPermission({ organization: ["manage_connections"] }),
    async (c) => {
      const { installationId } = c.req.valid("param");
      const organizationId = c.get("organizationId");
      return c.json(
        await runRoute(
          deleteOrganizationInstallationEffect(organizationId, installationId),
        ),
      );
    },
  );
export default organizationGithub;
