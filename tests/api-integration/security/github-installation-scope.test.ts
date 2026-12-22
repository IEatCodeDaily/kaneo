import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import { mockAuthenticatedSession } from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";

const getGithubApp = vi.hoisted(() => vi.fn());
vi.mock(
  "../../../apps/api/src/plugins/github/utils/github-app",
  async (original) => ({
    ...(await original<
      typeof import("../../../apps/api/src/plugins/github/utils/github-app")
    >()),
    getGithubApp,
  }),
);

const accounts = [
  { id: 42, login: "own" },
  { id: 43, login: "foreign" },
];

describe("GitHub accounts stay within the organizations they are connected to", () => {
  const { app } = createApp();
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let stranger: typeof owner;

  const connect = (member: typeof owner, account: (typeof accounts)[number]) =>
    db.insert(schema.organizationGithubInstallationTable).values({
      organizationId: member.organization.id,
      installationId: account.id,
      accountId: account.id,
      accountLogin: account.login,
      accountType: "Organization",
    });

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    stranger = await createOrganizationMember({ role: "owner" });
    await connect(owner, accounts[0]);
    await connect(stranger, accounts[1]);
    mockAuthenticatedSession(owner.user);
    // The app itself can reach every account that installed it, as on GitHub.
    getGithubApp.mockReturnValue({
      octokit: {
        rest: {
          apps: {
            listInstallations: async () => ({
              data: accounts.map(({ id, login }) => ({
                id,
                account: { login, type: "Organization" },
              })),
            }),
            getRepoInstallation: async (repo: { owner: string }) => {
              const found = accounts.find(({ login }) => login === repo.owner);
              if (!found) throw new Error("Not Found");
              return { data: { id: found.id } };
            },
          },
        },
      },
      getInstallationOctokit: async (id: number) => {
        const login = accounts.find((account) => account.id === id)?.login;
        return {
          rest: { apps: {} },
          paginate: async () => [
            {
              id,
              name: "secret",
              full_name: `${login}/secret`,
              private: true,
              owner: { login, avatar_url: "", type: "Organization" },
              updated_at: "2030-01-01T00:00:00.000Z",
            },
          ],
        };
      },
    });
  });

  it("lists only repositories of accounts connected to the user's organizations", async () => {
    const response = await app.request("/api/github-integration/repositories");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      repositories: { full_name: string }[];
      installations: { id: number }[];
    };
    expect(body.repositories.map((repo) => repo.full_name)).toEqual([
      "own/secret",
    ]);
    expect(body.installations.map(({ id }) => id)).toEqual([42]);
  });

  it("connects a board only to a repository of an account its organization connected", async () => {
    const { board } = await createBoardFixture({
      organizationId: owner.organization.id,
    });
    const connectBoard = (repositoryOwner: string) =>
      app.request(`/api/github-integration/board/${board.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repositoryOwner, repositoryName: "secret" }),
      });

    // "nobody" has not installed the app at all.
    for (const account of ["foreign", "nobody"]) {
      expect((await connectBoard(account)).status, account).toBe(400);
    }
    expect(await db.select().from(schema.integrationTable)).toEqual([]);

    expect((await connectBoard("own")).status).toBe(200);
    const [saved] = await db.select().from(schema.integrationTable);
    expect(JSON.parse(saved.config)).toMatchObject({
      repositoryOwner: "own",
      installationId: 42,
    });
  });
});
