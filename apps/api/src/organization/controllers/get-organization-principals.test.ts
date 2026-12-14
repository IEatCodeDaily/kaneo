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

import getOrganizationPrincipals from "./get-organization-principals";

describe("getOrganizationPrincipals parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("maps user roles to the kind discriminator", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "u-1",
              name: "Ada",
              email: "ada@x.io",
              image: null,
              role: "agent",
            },
            {
              id: "u-2",
              name: "Bob",
              email: "bob@x.io",
              image: null,
              role: "member",
            },
          ],
        ],
      }),
    );
    expect(await getOrganizationPrincipals("o-1")).toEqual([
      {
        id: "u-1",
        name: "Ada",
        email: "ada@x.io",
        image: null,
        kind: "agent",
      },
      {
        id: "u-2",
        name: "Bob",
        email: "bob@x.io",
        image: null,
        kind: "user",
      },
    ]);
  });
});
