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
    getDatabase: () => state.get(),
  };
});

import { runRoute } from "../effect/route";
import {
  createViewEffect,
  deleteViewEffect,
  listViewsEffect,
  updateViewEffect,
} from "./views";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const tableRow = { id: "table-1", organizationId: "org-1", deletedAt: null };
const viewRow = {
  id: "view-1",
  organizationId: "org-1",
  tableId: "table-1",
  name: "Default",
  config: null,
  isDefault: true,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: null,
};

describe("data-table views parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  describe("listViews", () => {
    it("404s when the table is missing or foreign", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        runRoute(listViewsEffect("org-1", "table-1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
      expect(error?.message).toBe("Table view not found");
    });

    it("lists the table's views in creation order", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [viewRow]] }));
      const views = await runRoute(listViewsEffect("org-1", "table-1"));
      expect(views).toEqual([viewRow]);
    });
  });

  describe("createView", () => {
    it("404s when the table is missing or foreign", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() =>
        runRoute(createViewEffect("org-1", "table-1", { name: "V" })),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
    });

    it("400s while the table is trashed", async () => {
      state.set(
        fakeDb({
          selectQueue: [[{ ...tableRow, deletedAt: new Date() }]],
        }),
      );
      const error = await failureOf(() =>
        runRoute(createViewEffect("org-1", "table-1", { name: "V" })),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("Restore the table before editing views");
    });

    it("404s when the duplicate source view is missing", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [], [{ id: "f1" }]] }));
      const error = await failureOf(() =>
        runRoute(
          createViewEffect("org-1", "table-1", {
            name: "V",
            duplicateFrom: "view-x",
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
    });

    it("400s when config references fields outside the table", async () => {
      state.set(
        fakeDb({
          selectQueue: [[tableRow], [{ id: "f1" }]],
          returningRows: [viewRow],
        }),
      );
      const error = await failureOf(() =>
        runRoute(
          createViewEffect("org-1", "table-1", {
            name: "V",
            config: {
              filters: [],
              sort: null,
              groupFieldId: null,
              hiddenFields: ["f-unknown"],
              fieldOrder: [],
              columnWidths: {},
              rowHeight: "compact",
              frozenColumns: 0,
              summaries: {},
              showSystemFields: false,
            },
          }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("View fields must belong to this table");
    });

    it("creates the view with the given config", async () => {
      const created = { ...viewRow, id: "view-2", name: "V", isDefault: false };
      state.set(
        fakeDb({
          selectQueue: [[tableRow], [{ id: "f1" }]],
          returningRows: [created],
        }),
      );
      const result = await runRoute(
        createViewEffect("org-1", "table-1", { name: "V" }),
      );
      expect(result).toEqual(created);
    });
  });

  describe("updateView", () => {
    it("404s when the view is missing", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], []] }));
      const error = await failureOf(() =>
        runRoute(
          updateViewEffect("org-1", "table-1", "view-1", { name: "Renamed" }),
        ),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
    });

    it("returns the current view untouched for initialize-only saves", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [viewRow]] }));
      const result = await runRoute(
        updateViewEffect("org-1", "table-1", "view-1", {
          config: {
            filters: [],
            sort: null,
            groupFieldId: null,
            hiddenFields: [],
            fieldOrder: [],
            columnWidths: {},
            rowHeight: "compact",
            frozenColumns: 0,
            summaries: {},
            showSystemFields: false,
          },
          initializeOnly: true,
        }),
      );
      expect(result).toEqual(viewRow);
    });

    it("updates name and config", async () => {
      const updated = { ...viewRow, name: "Renamed" };
      state.set(
        fakeDb({
          selectQueue: [[tableRow], [viewRow], [{ id: "f1" }]],
          returningRows: [updated],
        }),
      );
      const result = await runRoute(
        updateViewEffect("org-1", "table-1", "view-1", {
          name: "Renamed",
        }),
      );
      expect(result).toEqual(updated);
    });
  });

  describe("deleteView", () => {
    it("404s when the view is missing", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [viewRow]] }));
      const error = await failureOf(() =>
        runRoute(deleteViewEffect("org-1", "table-1", "view-x")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(404);
    });

    it("400s when deleting the last view", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [viewRow]] }));
      const error = await failureOf(() =>
        runRoute(deleteViewEffect("org-1", "table-1", "view-1")),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(error?.message).toBe("Cannot delete the last view");
    });

    it("deletes the view and promotes the next one when default", async () => {
      const next = { ...viewRow, id: "view-2", isDefault: false };
      state.set(fakeDb({ selectQueue: [[tableRow], [viewRow, next]] }));
      const result = await runRoute(
        deleteViewEffect("org-1", "table-1", "view-1"),
      );
      expect(result).toEqual({ success: true });
    });
  });
});
