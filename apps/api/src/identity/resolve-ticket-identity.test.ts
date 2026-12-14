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
  resolveTicketIdentity,
  resolveTicketIdentityEffect,
} from "./resolve-ticket-identity";

const ticket = { id: "t-1", title: "Identity", number: 270, boardId: "b-1" };

const resolvedDb = () =>
  fakeDb({
    selectQueue: [
      [{ id: "org-1", slug: "nevrlabs" }],
      [{ id: "b-1", slug: "KFL" }],
      [ticket],
    ],
  });

describe("resolveTicketIdentityEffect parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns null when the organization does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[], []] }));
    expect(
      await Effect.runPromise(resolveTicketIdentityEffect("ghost", "KFL-1")),
    ).toBeNull();
  });

  it("resolves a canonical ticket key over the Database seam", async () => {
    state.set(resolvedDb());
    expect(
      await Effect.runPromise(
        resolveTicketIdentityEffect("NevrLabs", "kfl-270"),
      ),
    ).toEqual({
      ticketId: "t-1",
      ticketKey: "KFL-270",
      number: 270,
      title: "Identity",
      organization: { id: "org-1", slug: "nevrlabs" },
      board: { id: "b-1", key: "KFL" },
      resolution: {
        usedOrganizationAlias: false,
        usedBoardAlias: false,
        usedLegacyId: false,
      },
    });
  });
});

describe("resolveTicketIdentity parity (database repository)", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns null when the organization does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[], []] }));
    expect(await resolveTicketIdentity("ghost", "KFL-1")).toBeNull();
  });

  it("resolves a canonical ticket key to the shaped identity", async () => {
    state.set(resolvedDb());
    expect(await resolveTicketIdentity("NevrLabs", "kfl-270")).toEqual({
      ticketId: "t-1",
      ticketKey: "KFL-270",
      number: 270,
      title: "Identity",
      organization: { id: "org-1", slug: "nevrlabs" },
      board: { id: "b-1", key: "KFL" },
      resolution: {
        usedOrganizationAlias: false,
        usedBoardAlias: false,
        usedLegacyId: false,
      },
    });
  });

  it("returns null when the board does not exist", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "org-1", slug: "nevrlabs" }], [], []],
      }),
    );
    expect(await resolveTicketIdentity("NevrLabs", "kfl-270")).toBeNull();
  });

  it("returns null when the ticket number does not exist", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "org-1", slug: "nevrlabs" }],
          [{ id: "b-1", slug: "KFL" }],
          [],
        ],
      }),
    );
    expect(await resolveTicketIdentity("NevrLabs", "kfl-270")).toBeNull();
  });

  it("falls back to the legacy opaque-id lookup", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "org-1", slug: "nevrlabs" }],
          [{ ...ticket, boardSlug: "KFL" }],
        ],
      }),
    );
    expect(await resolveTicketIdentity("NevrLabs", "legacy-ticket")).toEqual({
      ticketId: "t-1",
      ticketKey: "KFL-270",
      number: 270,
      title: "Identity",
      organization: { id: "org-1", slug: "nevrlabs" },
      board: { id: "b-1", key: "KFL" },
      resolution: {
        usedOrganizationAlias: false,
        usedBoardAlias: false,
        usedLegacyId: true,
      },
    });
  });
});
