import { describe, expect, it } from "vitest";
import { rankSearchItems, type SearchRankItem } from "./rank";

type TestItem = SearchRankItem & { id: string };

const item = (title: string, fields: Partial<TestItem> = {}): TestItem => ({
  id: title,
  title,
  relevanceScore: 40,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  ...fields,
});

describe("rankSearchItems", () => {
  it("ranks an exact title ahead of a newer longer title with the same SQL score", () => {
    const exact = item("Pressure control", {
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const longer = item("Pressure control calibration", {
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    expect(
      rankSearchItems([longer, exact], "pressure control").map(
        (result) => result.id,
      ),
    ).toEqual(["Pressure control", "Pressure control calibration"]);
  });

  it("ranks explicit identifiers ahead of loose title matches", () => {
    const board = item("Kaneo Feature List", {
      reference: "KFL",
      type: "board",
    });
    const loose = item("KFL migration notes", { type: "task" });

    expect(
      rankSearchItems([loose, board], "kfl").map((result) => result.id),
    ).toEqual(["Kaneo Feature List", "KFL migration notes"]);
  });

  it("uses the title, context, body and keywords as one generic document", () => {
    const spread = item("Pressure sensor", {
      id: "spread-across-fields",
      body: "calibration notes",
      context: "Hardware",
    });
    const partial = item("Pressure sensor", {
      id: "title-only",
      body: "commissioning",
    });

    expect(
      rankSearchItems([partial, spread], "calibration pressure").map(
        (result) => result.id,
      )[0],
    ).toBe("spread-across-fields");
  });

  it("keeps comment evidence below title and description evidence", () => {
    const exactDescription = item("Replace gasket", {
      id: "exact-description",
      description: "pressure control",
      createdAt: new Date("2025-01-01T00:00:00.000Z"),
    });
    const reorderedDescription = item("Investigate", {
      id: "reordered-description",
      description: "control pressure",
      createdAt: new Date("2025-01-03T00:00:00.000Z"),
    });
    const comment = item("Pressure sensor", {
      id: "comment-evidence",
      description: "calibration",
      content: "control pressure measured",
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    expect(
      rankSearchItems(
        [comment, reorderedDescription, exactDescription],
        "pressure control",
      ).map((result) => result.id),
    ).toEqual([
      "exact-description",
      "reordered-description",
      "comment-evidence",
    ]);
  });

  it("is forgiving of compact initials and small typos", () => {
    const acronym = item("Kaneo Feature List");
    const typo = item("Pressure control");
    const unrelated = item("Unrelated work");

    expect(rankSearchItems([unrelated, acronym], "kfl")[0]?.id).toBe(
      "Kaneo Feature List",
    );
    expect(rankSearchItems([unrelated, typo], "presure")[0]?.id).toBe(
      "Pressure control",
    );
  });
});
