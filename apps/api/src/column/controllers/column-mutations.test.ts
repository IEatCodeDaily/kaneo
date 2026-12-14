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

import deleteColumn from "./delete-column";
import getColumns from "./get-columns";
import reorderColumns from "./reorder-columns";
import updateColumn from "./update-column";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("column mutations parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("delete 404s when the status does not exist", async () => {
    state.set(fakeDb({ query: { columnTable: { first: undefined } } }));
    const error = await failureOf(() => deleteColumn("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Status not found");
  });

  it("delete 409s when the status still has tickets", async () => {
    state.set(
      fakeDb({
        query: {
          columnTable: {
            first: {
              id: "col-1",
              boardId: "b1",
              statusType: "done",
              name: "Done",
            },
          },
        },
        selectQueue: [[{ n: 3 }], [{ count: 5 }]],
      }),
    );
    const error = await failureOf(() => deleteColumn("col-1"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "Cannot delete a status that has tickets. Move or delete them first.",
    );
  });

  it("delete returns the existing row after a successful delete", async () => {
    const existing = {
      id: "col-1",
      boardId: "b1",
      statusType: "done",
      name: "Done",
    };
    state.set(
      fakeDb({
        query: { columnTable: { first: existing } },
        selectQueue: [[{ n: 3 }], [{ count: 0 }]],
      }),
    );
    expect(await deleteColumn("col-1")).toEqual(existing);
  });

  it("getColumns sorts by the status taxonomy", async () => {
    // compareStatuses ranks by type, then position; feed rows out of order.
    const started = { id: "s", statusType: "started", position: 1 };
    const completed = { id: "c", statusType: "completed", position: 0 };
    const backlog = { id: "b", statusType: "backlog", position: 0 };
    state.set(fakeDb({ select: [completed, started, backlog] }));
    const columns = await getColumns("b1");
    expect(columns.map((col) => col.id)).toEqual(["b", "s", "c"]);
  });

  it("reorder with an empty list just returns the board's columns", async () => {
    state.set(fakeDb({ select: [{ id: "col-1" }] }));
    expect(await reorderColumns("b1", [])).toEqual([{ id: "col-1" }]);
  });

  it("reorder 400s when an id is not on this board", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ id: "col-1", statusType: "started" }]] }),
    );
    const error = await failureOf(() =>
      reorderColumns("b1", [
        { id: "col-1", position: 0 },
        { id: "foreign", position: 1 },
      ]),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Every status must belong to this board");
  });

  it("reorder 400s across types", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            { id: "col-1", statusType: "started" },
            { id: "col-2", statusType: "completed" },
          ],
        ],
      }),
    );
    const error = await failureOf(() =>
      reorderColumns("b1", [
        { id: "col-1", position: 0 },
        { id: "col-2", position: 1 },
      ]),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Statuses can only be reordered within one type",
    );
  });

  it("update 404s when the status does not exist", async () => {
    state.set(fakeDb({ query: { columnTable: { first: undefined } } }));
    const error = await failureOf(() => updateColumn("missing", { name: "x" }));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Status not found");
  });

  it("update 400s on an invalid statusType", async () => {
    state.set(
      fakeDb({
        query: {
          columnTable: {
            first: {
              id: "col-1",
              statusType: "started",
              boardId: "b1",
              name: "S",
            },
          },
        },
      }),
    );
    const error = await failureOf(() =>
      updateColumn("col-1", { statusType: "bogus" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Invalid statusType. Valid types: triage, backlog, unstarted, started, completed, canceled, duplicate",
    );
  });

  it("update 409s when re-typing the last status of its type", async () => {
    state.set(
      fakeDb({
        query: {
          columnTable: {
            first: {
              id: "col-1",
              statusType: "done-ish",
              boardId: "b1",
              name: "S",
            },
          },
        },
        selectQueue: [[{ n: 1 }]],
      }),
    );
    const error = await failureOf(() =>
      updateColumn("col-1", { statusType: "started" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      '"S" is the board\'s only done-ish status. Add another done-ish status first.',
    );
  });

  it("update returns the updated row", async () => {
    const updated = { id: "col-1", name: "Renamed" };
    state.set(
      fakeDb({
        query: {
          columnTable: {
            first: {
              id: "col-1",
              statusType: "started",
              boardId: "b1",
              name: "S",
            },
          },
        },
        returningRows: [updated],
      }),
    );
    expect(await updateColumn("col-1", { name: "Renamed" })).toEqual(updated);
  });
});
