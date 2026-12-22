import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import { getPrivateObject } from "../../../apps/api/src/storage/s3";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K4d — the /api/asset/:id edge: repo media is public by unguessable URL,
 * board media is refused without credentials and hidden (404) from members
 * without view, never just 403.
 */

vi.mock("../../../apps/api/src/storage/s3", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/storage/s3")>();
  return {
    ...actual,
    getPrivateObject: vi.fn(async () => ({
      body: new Blob(["asset-bytes"], { type: "image/png" }),
      contentType: "image/png",
      contentLength: 11,
      etag: '"mock-etag"',
      lastModified: new Date("2026-01-01T00:00:00Z"),
    })),
  };
});

type Fixture = Awaited<ReturnType<typeof createOrganizationMember>>;

async function addMember(
  organizationId: string,
  fixture: Fixture,
  role = "member",
) {
  await db.insert(schema.organizationMemberTable).values({
    organizationId,
    userId: fixture.user.id,
    role,
    joinedAt: new Date(),
  });
}

async function createBoardAsset(organizationId: string, boardId: string) {
  const [asset] = await db
    .insert(schema.assetTable)
    .values({
      organizationId,
      boardId,
      objectKey: `task/org/${organizationId}/board-${boardId}/asset.png`,
      filename: "asset.png",
      mimeType: "image/png",
      size: 11,
      kind: "image",
      surface: "description",
    })
    .returning();
  return asset;
}

async function createRepoAsset(organizationId: string, repoId: string) {
  const [asset] = await db
    .insert(schema.assetTable)
    .values({
      organizationId,
      repoId,
      objectKey: `repo/${repoId}/media.png`,
      filename: "media.png",
      mimeType: "image/png",
      size: 11,
      kind: "image",
      surface: "description",
    })
    .returning();
  return asset;
}

describe("API integration: asset access at the edge", () => {
  const { app } = createApp();
  let owner: Fixture;

  beforeEach(async () => {
    await resetTestDatabase();
    vi.mocked(getPrivateObject).mockClear();
    owner = await createOrganizationMember({ role: "owner" });
  });

  // Even public boards require credentials here: auth throws before the isPublic branch.
  it.each([false, true])(
    "requires credentials for board media (isPublic=%s) and serves members",
    async (isPublic) => {
      const board = await db
        .insert(schema.boardTable)
        .values({
          name: "Asset board",
          isPublic,
          slug: "asset-board",
          organizationId: owner.organization.id,
        })
        .returning();
      const asset = await createBoardAsset(owner.organization.id, board[0].id);
      const member = await createOrganizationMember();
      await addMember(owner.organization.id, member);

      const anonymous = await app.request(`/api/asset/${asset.id}`);
      expect(anonymous.status).toBe(401);
      expect(getPrivateObject).not.toHaveBeenCalled();

      mockAuthenticatedSession(member.user);
      const response = await app.request(`/api/asset/${asset.id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await response.text()).toBe("asset-bytes");
    },
  );

  it("hides a board asset (404, not 403) from a member without view, while the owner still gets it", async () => {
    const board = await db
      .insert(schema.boardTable)
      .values({
        name: "Hidden board",
        slug: "hidden-board",
        organizationId: owner.organization.id,
      })
      .returning();
    const asset = await createBoardAsset(owner.organization.id, board[0].id);
    const member = await createOrganizationMember();
    await addMember(owner.organization.id, member);
    await db
      .update(schema.organizationTable)
      .set({ defaultResourcePrivilege: "none" })
      .where(eq(schema.organizationTable.id, owner.organization.id));

    mockAuthenticatedSession(member.user);
    const forbidden = await app.request(`/api/asset/${asset.id}`);
    expect(forbidden.status).toBe(404);
    expect(await forbidden.text()).toBe("Asset not found");
    expect(getPrivateObject).not.toHaveBeenCalled();

    mockAuthenticatedSession(owner.user);
    const allowed = await app.request(`/api/asset/${asset.id}`);
    expect(allowed.status).toBe(200);
    expect(getPrivateObject).toHaveBeenCalledTimes(1);
  });

  it("serves repository media anonymously so GitHub's image proxy can render it", async () => {
    const repo = await db
      .insert(schema.repoTable)
      .values({
        organizationId: owner.organization.id,
        provider: "github",
        owner: "acme",
        name: "widgets",
        slug: "acme/widgets",
        url: "https://github.com/acme/widgets",
      })
      .returning();
    const asset = await createRepoAsset(owner.organization.id, repo[0].id);
    const boardAssetOwner = owner;

    // Repo media: no credential at all.
    const anonymous = await app.request(`/api/asset/${asset.id}`);
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get("content-type")).toBe("image/png");
    expect(await anonymous.text()).toBe("asset-bytes");

    // Control on the same fixture: the anonymous rule is repo-specific —
    // board media from the same organization is still refused.
    const board = await db
      .insert(schema.boardTable)
      .values({
        name: "Control board",
        slug: "control-board",
        organizationId: boardAssetOwner.organization.id,
      })
      .returning();
    const boardAsset = await createBoardAsset(
      boardAssetOwner.organization.id,
      board[0].id,
    );
    mockAnonymousSession();
    const refused = await app.request(`/api/asset/${boardAsset.id}`);
    expect(refused.status).toBe(401);
  });
});
