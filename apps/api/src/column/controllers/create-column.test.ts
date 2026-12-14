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

import createColumn, { toSlug } from "./create-column";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("createColumn parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("400s when the name has no alphanumeric characters", async () => {
    const error = await failureOf(() =>
      createColumn({ boardId: "b1", name: "***" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Status name must contain at least one alphanumeric character",
    );
  });

  it("400s when no statusType resolves from the slug", async () => {
    const error = await failureOf(() =>
      createColumn({ boardId: "b1", name: "Custom Lane" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "statusType is required. Valid types: triage, backlog, unstarted, started, completed, canceled, duplicate",
    );
  });

  it("409s when the slug already exists on the board", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "col-1" }]] }));
    const error = await failureOf(() =>
      createColumn({ boardId: "b1", name: "Done", statusType: "completed" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      'A status with slug "done" already exists in this board',
    );
  });

  it("500s when the insert returns nothing", async () => {
    state.set(
      fakeDb({ selectQueue: [[], [{ maxPosition: 2 }]], returningRows: [] }),
    );
    const error = await failureOf(() =>
      createColumn({ boardId: "b1", name: "Done", statusType: "completed" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create status");
  });

  it("creates at the end of its type group with taxonomy-derived flags", async () => {
    const created = {
      id: "col-2",
      boardId: "b1",
      name: "Done",
      slug: "done",
      position: 3,
      statusType: "completed",
      isFinal: true,
      showOnBoard: true,
    };
    state.set(
      fakeDb({
        selectQueue: [[], [{ maxPosition: 2 }]],
        returningRows: [created],
      }),
    );
    expect(
      await createColumn({
        boardId: "b1",
        name: "Done",
        statusType: "completed",
      }),
    ).toEqual(created);
  });

  it("derives the statusType from a seeded slug", async () => {
    const created = { id: "col-3", slug: "triage", statusType: "triage" };
    state.set(fakeDb({ selectQueue: [[], []], returningRows: [created] }));
    expect(await createColumn({ boardId: "b1", name: "Triage" })).toEqual(
      created,
    );
  });

  it("toSlug normalizes, strips punctuation, and rejects symbol-only names", () => {
    expect(toSlug("  Done!  ")).toBe("done");
    expect(toSlug("In Progress")).toBe("in-progress");
    expect(toSlug("日本語")).toBe("日本語");
    expect(toSlug("***")).toBe("");
  });
});
