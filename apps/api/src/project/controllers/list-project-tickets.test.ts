import { Effect } from "effect";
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

const listProjectTickets = vi.hoisted(() =>
  vi.fn(async (..._: unknown[]) => ({ tickets: [], progress: {} }) as unknown),
);

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listProjectTickets,
    listProjectTicketsEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          listProjectTickets(
            ...(args as [string, string, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
  };
});

import { listProjectTicketsCtrl } from "./list-project-tickets";

describe("listProjectTicketsCtrl parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("is a pass-through of the projection", async () => {
    const result = {
      tickets: [{ id: "t1", key: "eng-1" }],
      progress: { completed: 1, eligible: 1, percent: 100 },
    };
    listProjectTickets.mockResolvedValue(result);
    expect(await listProjectTicketsCtrl("o1", "p1", "u1")).toEqual(result);
    expect(listProjectTickets).toHaveBeenCalledWith("o1", "p1", "u1");
  });
});
