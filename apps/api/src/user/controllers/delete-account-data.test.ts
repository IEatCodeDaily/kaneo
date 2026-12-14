import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import deleteAccountData from "./delete-account-data";

const noRetainedDb = (own: unknown[], members: unknown[]) =>
  // 2 membership selects + 7 empty retained-record selects
  fakeDb({ selectQueue: [own, members, [], [], [], [], [], [], []] });

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: unknown) => error,
  );

describe("deleteAccountData parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("plans nothing when the user has no memberships", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await deleteAccountData("u-1")).toEqual({
      blockedOrganizationNames: [],
      organizationIdsToDelete: [],
      organizationIdsToLeave: [],
    });
  });

  it("deletes organizations the user is the only member of", async () => {
    state.set(
      noRetainedDb(
        [{ organizationId: "o1" }],
        [
          {
            organizationId: "o1",
            organizationName: "Solo",
            userId: "u-1",
            role: "owner",
          },
        ],
      ),
    );
    expect(await deleteAccountData("u-1")).toEqual({
      blockedOrganizationNames: [],
      organizationIdsToDelete: ["o1"],
      organizationIdsToLeave: [],
    });
  });

  it("leaves shared organizations the user is a plain member of", async () => {
    state.set(
      noRetainedDb(
        [{ organizationId: "o1" }],
        [
          {
            organizationId: "o1",
            organizationName: "Shared",
            userId: "u-1",
            role: "member",
          },
          {
            organizationId: "o1",
            organizationName: "Shared",
            userId: "u-2",
            role: "member",
          },
        ],
      ),
    );
    expect(await deleteAccountData("u-1")).toEqual({
      blockedOrganizationNames: [],
      organizationIdsToDelete: [],
      organizationIdsToLeave: ["o1"],
    });
  });

  it("conflicts with the exact message when the user is the sole owner of a shared org", async () => {
    state.set(
      noRetainedDb(
        [{ organizationId: "o1" }],
        [
          {
            organizationId: "o1",
            organizationName: "Nevrlabs",
            userId: "u-1",
            role: "owner",
          },
          {
            organizationId: "o1",
            organizationName: "Nevrlabs",
            userId: "u-2",
            role: "member",
          },
        ],
      ),
    );
    const error = await failureOf(() => deleteAccountData("u-1"));
    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).status).toBe("CONFLICT");
    expect((error as APIError).message).toBe(
      'You are the only owner of "Nevrlabs". Transfer ownership or delete it before deleting your account.',
    );
  });

  it("conflicts with the exact message when project records are retained", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ organizationId: "o1" }],
          [
            {
              organizationId: "o1",
              organizationName: "Shared",
              userId: "u-1",
              role: "member",
            },
            {
              organizationId: "o1",
              organizationName: "Shared",
              userId: "u-2",
              role: "member",
            },
          ],
          [{ id: "p1" }],
          [],
          [],
          [],
          [],
          [],
          [],
          [{ name: "Proj" }],
        ],
      }),
    );
    const error = await failureOf(() => deleteAccountData("u-1"));
    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).status).toBe("CONFLICT");
    expect((error as APIError).message).toBe(
      'You still lead or authored records in "Proj". Reassign the project lead or ask an admin to archive it before deleting your account.',
    );
  });
});
