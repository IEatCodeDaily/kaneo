import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import db from "../database";
import {
  boardKeyAliasTable,
  boardTable,
  organizationSlugAliasTable,
  organizationTable,
} from "../database/schema";
import { Database } from "../database/service";

export type IdentityAliasInventory = {
  organization: { currentSlug: string; aliases: string[] };
  boards: Array<{
    boardId: string;
    boardName: string;
    currentKey: string;
    aliases: string[];
  }>;
};

export type IdentityAliasRepository = {
  findOrganization(id: string): Promise<{ id: string; slug: string } | null>;
  listOrganizationAliases(id: string): Promise<string[]>;
  listBoards(
    id: string,
  ): Promise<Array<{ id: string; name: string; key: string }>>;
  listBoardAliases(
    id: string,
  ): Promise<Array<{ boardId: string; key: string }>>;
};

/** Pure composition shared by the Promise boundary and the Effect core. */
export const composeIdentityAliasInventory = (
  organization: { id: string; slug: string },
  aliases: string[],
  boards: Array<{ id: string; name: string; key: string }>,
  boardAliases: Array<{ boardId: string; key: string }>,
): IdentityAliasInventory => ({
  organization: {
    currentSlug: organization.slug,
    aliases: aliases.sort((a, b) => a.localeCompare(b)),
  },
  boards: boards
    .map((board) => ({
      boardId: board.id,
      boardName: board.name,
      currentKey: board.key,
      aliases: boardAliases
        .filter((alias) => alias.boardId === board.id)
        .map((alias) => alias.key)
        .sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.boardName.localeCompare(b.boardName)),
});

export const listIdentityAliasesEffect = Effect.fn("identity.listAliases")(
  function* (organizationId: string) {
    const database = yield* Database;
    const [organization] = yield* database.query((db) =>
      db
        .select({ id: organizationTable.id, slug: organizationTable.slug })
        .from(organizationTable)
        .where(eq(organizationTable.id, organizationId))
        .limit(1),
    );
    if (!organization) return null;

    // Pre-migration this was a concurrent Promise.all (README pattern 9).
    const [aliases, boards, boardAliases] = yield* Effect.all(
      [
        database.query((db) =>
          db
            .select({ slug: organizationSlugAliasTable.slug })
            .from(organizationSlugAliasTable)
            .where(
              eq(organizationSlugAliasTable.organizationId, organization.id),
            )
            .orderBy(asc(organizationSlugAliasTable.slug)),
        ),
        database.query((db) =>
          db
            .select({
              id: boardTable.id,
              name: boardTable.name,
              key: boardTable.slug,
            })
            .from(boardTable)
            .where(eq(boardTable.organizationId, organization.id))
            .orderBy(asc(boardTable.name)),
        ),
        database.query((db) =>
          db
            .select({
              boardId: boardKeyAliasTable.boardId,
              key: boardKeyAliasTable.key,
            })
            .from(boardKeyAliasTable)
            .where(eq(boardKeyAliasTable.organizationId, organization.id))
            .orderBy(asc(boardKeyAliasTable.key)),
        ),
      ],
      { concurrency: "unbounded" },
    );

    return composeIdentityAliasInventory(
      organization,
      aliases.map((row) => row.slug),
      boards,
      boardAliases,
    );
  },
);

export async function listIdentityAliases(
  organizationId: string,
  repository: IdentityAliasRepository = databaseIdentityAliasRepository,
): Promise<IdentityAliasInventory | null> {
  const organization = await repository.findOrganization(organizationId);
  if (!organization) return null;

  const [aliases, boards, boardAliases] = await Promise.all([
    repository.listOrganizationAliases(organization.id),
    repository.listBoards(organization.id),
    repository.listBoardAliases(organization.id),
  ]);

  return composeIdentityAliasInventory(
    organization,
    aliases,
    boards,
    boardAliases,
  );
}

export const databaseIdentityAliasRepository: IdentityAliasRepository = {
  async findOrganization(id) {
    const [organization] = await db
      .select({ id: organizationTable.id, slug: organizationTable.slug })
      .from(organizationTable)
      .where(eq(organizationTable.id, id))
      .limit(1);
    return organization ?? null;
  },
  async listOrganizationAliases(id) {
    const rows = await db
      .select({ slug: organizationSlugAliasTable.slug })
      .from(organizationSlugAliasTable)
      .where(eq(organizationSlugAliasTable.organizationId, id))
      .orderBy(asc(organizationSlugAliasTable.slug));
    return rows.map((row) => row.slug);
  },
  async listBoards(id) {
    const rows = await db
      .select({
        id: boardTable.id,
        name: boardTable.name,
        key: boardTable.slug,
      })
      .from(boardTable)
      .where(eq(boardTable.organizationId, id))
      .orderBy(asc(boardTable.name));
    return rows;
  },
  async listBoardAliases(id) {
    return db
      .select({
        boardId: boardKeyAliasTable.boardId,
        key: boardKeyAliasTable.key,
      })
      .from(boardKeyAliasTable)
      .where(eq(boardKeyAliasTable.organizationId, id))
      .orderBy(asc(boardKeyAliasTable.key));
  },
};
