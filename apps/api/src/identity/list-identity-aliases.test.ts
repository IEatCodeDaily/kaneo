import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import {
  listIdentityAliases,
  listIdentityAliasesEffect,
} from "./list-identity-aliases";

const inventory = {
  organization: { currentSlug: "nevrlabs", aliases: ["alpha", "OLD-NAME"] },
  boards: [
    {
      boardId: "board-1",
      boardName: "Features",
      currentKey: "KFL",
      aliases: ["FEATURE", "KFLTMP"],
    },
    {
      boardId: "board-2",
      boardName: "Product",
      currentKey: "PROD",
      aliases: [],
    },
  ],
};

const aliasDb = () =>
  fakeDb({
    selectQueue: [
      [{ id: "org-1", slug: "nevrlabs" }],
      [{ slug: "OLD-NAME" }, { slug: "alpha" }],
      [
        { id: "board-2", name: "Product", key: "PROD" },
        { id: "board-1", name: "Features", key: "KFL" },
      ],
      [
        { boardId: "board-1", key: "KFLTMP" },
        { boardId: "board-1", key: "FEATURE" },
      ],
    ],
  });

describe("listIdentityAliasesEffect parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns null when the organization does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(
      await Effect.runPromise(listIdentityAliasesEffect("missing")),
    ).toBeNull();
  });

  it("returns the grouped inventory over the Database seam", async () => {
    state.set(aliasDb());
    expect(await Effect.runPromise(listIdentityAliasesEffect("org-1"))).toEqual(
      inventory,
    );
  });
});

describe("listIdentityAliases parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns null when the organization does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await listIdentityAliases("missing")).toBeNull();
  });

  it("returns the grouped inventory through the database repository", async () => {
    state.set(aliasDb());
    expect(await listIdentityAliases("org-1")).toEqual(inventory);
  });

  it("keeps the injected-repository seam working", async () => {
    const repository = {
      findOrganization: async () => ({ id: "org-1", slug: "nevrlabs" }),
      listOrganizationAliases: async () => ["OLD-NAME", "alpha"],
      listBoards: async () => [
        { id: "board-2", name: "Product", key: "PROD" },
        { id: "board-1", name: "Features", key: "KFL" },
      ],
      listBoardAliases: async () => [
        { boardId: "board-1", key: "KFLTMP" },
        { boardId: "board-1", key: "FEATURE" },
      ],
    };
    expect(await listIdentityAliases("org-1", repository)).toEqual(inventory);
  });
});
