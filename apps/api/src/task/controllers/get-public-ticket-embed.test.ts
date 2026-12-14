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

import getPublicTicketEmbed from "./get-public-ticket-embed";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("getPublicTicketEmbed parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns only the three public fields for a public-board ticket", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: {
            first: {
              id: "t1",
              number: 177,
              title: "Ticket Embed Feature",
              board: {
                slug: "kfl",
                isPublic: true,
                organization: { name: "Kaneo" },
              },
            },
          },
        },
      }),
    );
    const result = await getPublicTicketEmbed("t1");
    expect(result).toEqual({
      ticketKey: "KFL-177",
      title: "Ticket Embed Feature",
      organizationName: "Kaneo",
    });
    // The whole risk of an unauthenticated endpoint is over-serialisation.
    expect(Object.keys(result).sort()).toEqual([
      "organizationName",
      "ticketKey",
      "title",
    ]);
  });

  it("404s a private-board ticket like a missing one", async () => {
    state.set(
      fakeDb({
        query: {
          taskTable: {
            first: {
              id: "t1",
              number: 1,
              title: "T",
              board: {
                slug: "kfl",
                isPublic: false,
                organization: { name: "Kaneo" },
              },
            },
          },
        },
      }),
    );
    const error = await failureOf(() => getPublicTicketEmbed("t1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Ticket not found");
  });

  it("404s an unknown ticket", async () => {
    state.set(fakeDb({ query: { taskTable: { first: undefined } } }));
    const error = await failureOf(() => getPublicTicketEmbed("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Ticket not found");
  });
});
