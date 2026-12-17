import { describe, expect, it, vi } from "vitest";

import {
  endpoint,
  isRelation,
  junction,
  maxima,
  relationFor,
} from "./relations";

const relation = {
  id: "rel-1",
  organizationId: "org-1",
  sourceTableId: "t1",
  sourceFieldId: "f1",
  targetTableId: "t2",
  targetFieldId: "f2",
  sourceMax: "many",
  targetMax: "one",
  createdAt: new Date(),
  updatedAt: null,
  deletedAt: null,
};

describe("data-table relations parity", () => {
  it("derives junction names only from safe identifiers", () => {
    expect(junction("abc123")).toBe("l_abc123");
    try {
      junction("bad;id");
      expect.unreachable();
    } catch (error) {
      expect((error as { status?: number }).status).toBe(400);
      expect((error as { message?: string }).message).toBe(
        "Invalid relationship identifier",
      );
    }
  });

  it("maps cardinalities to local/opposite maxima", () => {
    expect(maxima("many-to-one")).toEqual(["one", "many"]);
    expect(maxima("one-to-many")).toEqual(["many", "one"]);
    expect(maxima("many-to-many")).toEqual(["many", "many"]);
    expect(maxima("one-to-one")).toEqual(["one", "one"]);
  });

  it("resolves either endpoint of a relation", () => {
    const source = endpoint(relation, "f1");
    expect(source.local).toBe("source_row_id");
    expect(source.opposite).toBe("target_row_id");
    expect(source.targetTableId).toBe("t2");
    expect(source.side).toBe("source");
    expect(source.localMax).toBe("many");
    const target = endpoint(relation, "f2");
    expect(target.local).toBe("target_row_id");
    expect(target.opposite).toBe("source_row_id");
    expect(target.targetTableId).toBe("t1");
    expect(target.localMax).toBe("one");
  });

  it("404s for a field that is not an endpoint", () => {
    expect(() => endpoint(relation, "f9")).toThrow("Relationship not found");
  });

  it("flags only migrated link fields as relations", () => {
    expect(
      isRelation({
        id: "f1",
        name: "L",
        type: "link",
        options: { relationId: "rel-1" },
      }),
    ).toBe(true);
    expect(isRelation({ id: "f1", name: "L", type: "link", options: {} })).toBe(
      false,
    );
    expect(
      isRelation({ id: "f1", name: "T", type: "text", options: null }),
    ).toBe(false);
  });

  it("finds a relation by field or fails with 404", async () => {
    const select = vi.fn(() => ({
      from: () => ({
        where: () => Promise.resolve([relation]),
      }),
    }));
    const found = await relationFor({ select } as never, "org-1", "t1", "f1");
    expect(found.id).toBe("rel-1");
    const missing = vi.fn(() => ({
      from: () => ({
        where: () => Promise.resolve([]),
      }),
    }));
    await expect(
      relationFor({ select: missing } as never, "org-1", "t1", "f1"),
    ).rejects.toMatchObject({ message: "Relationship not found" });
  });
});
