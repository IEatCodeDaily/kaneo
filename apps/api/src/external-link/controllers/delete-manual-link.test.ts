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

import { deleteManualLink } from "./delete-manual-link";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteManualLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the link does not exist", async () => {
    state.set(fakeDb({ query: { externalLinkTable: { first: undefined } } }));
    const error = await failureOf(() =>
      deleteManualLink({ id: "missing", taskId: "t1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource link not found");
  });

  it("404s when the link belongs to another task", async () => {
    state.set(
      fakeDb({
        query: {
          externalLinkTable: {
            first: { id: "l1", taskId: "t2", resourceType: "link" },
          },
        },
      }),
    );
    const error = await failureOf(() =>
      deleteManualLink({ id: "l1", taskId: "t1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Resource link not found");
  });

  it("400s when the link is integration-owned", async () => {
    state.set(
      fakeDb({
        query: {
          externalLinkTable: {
            first: { id: "l1", taskId: "t1", resourceType: "github" },
          },
        },
      }),
    );
    const error = await failureOf(() =>
      deleteManualLink({ id: "l1", taskId: "t1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Only manually added resource links can be removed",
    );
  });

  it("deletes a manual link and reports success", async () => {
    state.set(
      fakeDb({
        query: {
          externalLinkTable: {
            first: { id: "l1", taskId: "t1", resourceType: "link" },
          },
        },
      }),
    );
    expect(await deleteManualLink({ id: "l1", taskId: "t1" })).toEqual({
      success: true,
    });
  });
});
