import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const mockSelect = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock("../../../apps/api/src/database", () => ({
  default: {
    select: (...args: unknown[]) => mockSelect(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
  // The migrated controller core reaches the same client via the Database
  // service; expose the identical drizzle face through getDatabase.
  getDatabase: () => ({
    select: (...args: unknown[]) => mockSelect(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  }),
}));

import { eq } from "drizzle-orm";
import { milestoneTable } from "../../../apps/api/src/database/schema";
import getMilestonesByBoardId from "../../../apps/api/src/milestone/controllers/get-milestones-by-board-id";

/**
 * Flatten a drizzle SQL condition into a readable string such as
 * `milestone.board_id = ?`, walking queryChunks without tripping over the
 * circular table<->column references.
 */
function describeSql(condition: unknown): string {
  const parts: string[] = [];

  const walk = (node: unknown, seen: Set<object>) => {
    if (node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, seen);
      return;
    }
    if (typeof node !== "object") {
      parts.push(String(node));
      return;
    }
    if (seen.has(node as object)) return;
    seen.add(node as object);

    const obj = node as Record<string, unknown>;

    if (typeof obj.name === "string" && "table" in obj) {
      parts.push(`milestone.${obj.name}`);
      return;
    }
    if (Array.isArray(obj.value)) {
      parts.push(obj.value.join(""));
      return;
    }
    if (Array.isArray(obj.queryChunks)) {
      walk(obj.queryChunks, seen);
      return;
    }
  };

  walk(condition, new Set());
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Chainable `db.select().from().where().orderBy()` stub. */
function makeSelectChain(rows: unknown[], captured: unknown[]) {
  const chain: Record<string, Mock> = {
    from: vi.fn(() => chain),
    limit: vi.fn(() => Promise.resolve(rows)),
    orderBy: vi.fn(() => Promise.resolve(rows)),
    execute: vi.fn(() => Promise.resolve(rows)),
    // biome-ignore lint/suspicious/noThenProperty: drizzle query builders are thenable; the mock must mimic that.
    then: undefined as unknown as Mock,
  };
  chain.where = vi.fn((cond: unknown) => {
    captured.push(cond);
    return chain;
  });
  // biome-ignore lint/suspicious/noThenProperty: drizzle query builders are thenable; the mock must mimic that.
  chain.then = vi.fn((resolve: (value: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve),
  );
  return chain;
}

const MILESTONE_ROW = {
  id: "ms-1",
  boardId: "board-1",
  name: "v1.0",
  description: null,
  dueDate: null,
  status: "planned",
  position: 0,
  completedAt: null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};

describe("board-scoped milestones", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getMilestonesByBoardId", () => {
    it("filters the query by boardId so other boards' milestones cannot leak", async () => {
      const captured: unknown[] = [];
      mockSelect.mockReturnValue(makeSelectChain([MILESTONE_ROW], captured));

      await getMilestonesByBoardId("board-1");

      expect(captured.length).toBeGreaterThan(0);
      const expected = describeSql(eq(milestoneTable.boardId, "board-1"));
      expect(expected).toContain("milestone.board_id");

      const found = captured.some((cond) =>
        describeSql(cond).includes("milestone.board_id"),
      );
      expect(found).toBe(true);
    });
  });
});
