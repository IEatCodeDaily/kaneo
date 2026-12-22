import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import { createInstallState } from "../../../apps/api/src/organization-github/install-callback";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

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

const OWN = 42;
const FOREIGN = 43;

describe("GET /api/organization-github/install-callback", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let app: ReturnType<typeof createApp>["app"];

  const stateFor = (member: typeof owner, issuedAt = Date.now()) =>
    createInstallState({
      organizationId: member.organization.id,
      userId: member.user.id,
      issuedAt,
    });
  const callback = async (installationId: number, state: string) => {
    const response = await app.request(
      `/api/organization-github/install-callback?${new URLSearchParams({
        installation_id: String(installationId),
        state,
      })}`,
    );
    const location = response.headers.get("location");
    return {
      status: response.status,
      result: location
        ? new URL(location).searchParams.get("github-install")
        : await response.text(),
    };
  };
  const connectGithub = (userId: string, githubUserId: string) =>
    db.insert(schema.githubUserGrantTable).values({
      userId,
      providerId: "github-delegation",
      githubUserId,
      githubLogin: `login-${githubUserId}`,
      accessToken: "fixture",
    });
  const links = () =>
    db
      .select({
        organizationId:
          schema.organizationGithubInstallationTable.organizationId,
        installationId:
          schema.organizationGithubInstallationTable.installationId,
      })
      .from(schema.organizationGithubInstallationTable);

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(owner.user);
    await connectGithub(owner.user.id, "7");
    // The app itself can see every installation, as on GitHub.
    getGithubApp.mockReturnValue({
      octokit: {
        rest: {
          apps: {
            getInstallation: vi.fn(async () => ({
              data: {
                account: { id: 7, login: "acme", type: "Organization" },
                repository_selection: "all",
                permissions: {},
              },
            })),
          },
        },
      },
    });
    // The acting user can only reach OWN.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const response = Response.json({
          total_count: 1,
          installations: [{ id: OWN }],
        });
        Object.defineProperty(response, "url", {
          value: "https://api.github.com/user/installations?per_page=100",
        });
        return response;
      }),
    );
    app = createApp().app;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("links an installation the user can reach on GitHub, and no other", async () => {
    expect(await callback(FOREIGN, stateFor(owner))).toEqual({
      status: 303,
      result: "failed",
    });
    expect(await links()).toEqual([]);

    expect(await callback(OWN, stateFor(owner))).toEqual({
      status: 303,
      result: "connected",
    });
    expect(await links()).toEqual([
      { organizationId: owner.organization.id, installationId: OWN },
    ]);
  });

  it("links nothing for a user who has not connected GitHub", async () => {
    await db.delete(schema.githubUserGrantTable);
    expect(await callback(OWN, stateFor(owner))).toEqual({
      status: 303,
      result: "failed",
    });
    expect(await links()).toEqual([]);
  });

  it("links nothing when the state belongs to someone else, is altered or is old", async () => {
    const other = await createOrganizationMember({ role: "owner" });
    // Connected too, so only the state can be what stops the callback.
    await connectGithub(other.user.id, "8");
    const failed = { status: 303, result: "failed" };
    expect(await callback(OWN, stateFor(other))).toEqual(failed);
    mockAnonymousSession();
    expect(await callback(OWN, stateFor(owner))).toEqual(failed);
    mockAuthenticatedSession(owner.user);

    // The owner's signature on a payload that names the other organization.
    const signature = stateFor(owner).split(".")[1];
    const payload = Buffer.from(
      JSON.stringify({
        organizationId: other.organization.id,
        userId: owner.user.id,
        issuedAt: Date.now(),
      }),
    ).toString("base64url");
    expect(await callback(OWN, `${payload}.${signature}`)).toEqual({
      status: 400,
      result: "Invalid install state",
    });
    expect(
      await callback(OWN, stateFor(owner, Date.now() - 6 * 60 * 1000)),
    ).toEqual({ status: 400, result: "Expired install state" });
    expect(await links()).toEqual([]);

    expect((await callback(OWN, stateFor(owner))).result).toBe("connected");
  });
});
