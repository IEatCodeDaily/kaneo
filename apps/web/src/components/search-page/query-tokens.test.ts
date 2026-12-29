import { parseSearchQuery } from "@kaneo/search";
import { describe, expect, it } from "vitest";
import {
  appendToken,
  formatFilterToken,
  parseQueryTokens,
  quoteFilterValue,
  splitQueryTokens,
  updateTokenAt,
} from "./query-tokens";

describe("splitQueryTokens", () => {
  it("splits on whitespace outside quotes", () => {
    expect(splitQueryTokens('is:open assignee:"Ayu Saraswati" fix')).toEqual([
      "is:open",
      'assignee:"Ayu Saraswati"',
      "fix",
    ]);
  });
  it("keeps single-quoted values together", () => {
    expect(splitQueryTokens("label:'on site' pump")).toEqual([
      "label:'on site'",
      "pump",
    ]);
  });
  it("returns no tokens for blank text", () => {
    expect(splitQueryTokens("   ")).toEqual([]);
  });
});

describe("parseQueryTokens", () => {
  it("reads negation, name and the comma list", () => {
    const [token] = parseQueryTokens("-priority:urgent,high");
    expect(token).toEqual({
      kind: "filter",
      index: 0,
      raw: "-priority:urgent,high",
      name: "priority",
      values: ["urgent", "high"],
      negated: true,
    });
  });
  it("keeps a quoted value with a space as one value", () => {
    const [token] = parseQueryTokens('assignee:"Ayu Saraswati",me');
    expect(token.kind).toBe("filter");
    if (token.kind === "filter") {
      expect(token.values).toEqual(["Ayu Saraswati", "me"]);
    }
  });
  it("treats unknown filters and plain words as text", () => {
    const tokens = parseQueryTokens("foo:bar hello -label:site");
    expect(tokens.map((token) => token.kind)).toEqual([
      "text",
      "text",
      "filter",
    ]);
  });
  it("treats a filter without a value as text", () => {
    const [token] = parseQueryTokens("label:");
    expect(token.kind).toBe("text");
  });
  it.each(["is:maybe", "updated:soon", "-updated:<7d"])(
    "treats %s as text, like the server",
    (query) => {
      expect(parseQueryTokens(query)[0].kind).toBe("text");
    },
  );
  it("reads date filters with their operator in the value", () => {
    const [token] = parseQueryTokens("updated:<7d");
    expect(token).toMatchObject({
      kind: "filter",
      name: "updated",
      values: ["<7d"],
      negated: false,
    });
  });
});

describe("formatFilterToken", () => {
  it("round-trips a plain list", () => {
    expect(formatFilterToken("priority", ["urgent", "high"], true)).toBe(
      "-priority:urgent,high",
    );
  });
  it("quotes values that contain whitespace", () => {
    expect(formatFilterToken("assignee", ["Ayu Saraswati"])).toBe(
      'assignee:"Ayu Saraswati"',
    );
  });
});

describe("quoteFilterValue", () => {
  it("leaves plain values alone", () => {
    expect(quoteFilterValue("urgent")).toBe("urgent");
  });
  it.each(["O'Brien", 'Ayu "A" Saraswati', "a, b"])(
    "keeps %s one value for the server",
    (name) => {
      const parsed = parseSearchQuery(formatFilterToken("assignee", [name]));
      expect(parsed.filters.assignee).toEqual([name.toLowerCase()]);
      expect(parsed.text).toBe("");
    },
  );
});

describe("updateTokenAt", () => {
  it("rewrites only the addressed occurrence", () => {
    expect(
      updateTokenAt("priority:high fix priority:low", 2, "priority:urgent"),
    ).toBe("priority:high fix priority:urgent");
  });
  it("removes the token when next is null", () => {
    expect(updateTokenAt("is:open pump label:bug", 2, null)).toBe(
      "is:open pump",
    );
  });
  it("keeps the text when the index is stale", () => {
    expect(updateTokenAt("is:open", 5, "priority:low")).toBe("is:open");
  });
});

describe("appendToken", () => {
  it("appends to a blank box without leading space", () => {
    expect(appendToken("", "is:open")).toBe("is:open");
  });
  it("appends after existing text", () => {
    expect(appendToken("pump", "label:bug")).toBe("pump label:bug");
  });
});
