import { describe, expect, it } from "vitest";
import { formatSearchToken, parseSearchQuery } from "./query";

describe("search query", () => {
  it("parses every supported filter and quoted names without consuming text", () => {
    const parsed = parseSearchQuery(
      'pump leak is:open status:"In Progress" assignee:"Ayu Saraswati" board:KFL label:bug priority:high type:ticket',
    );
    expect(parsed.text).toBe("pump leak");
    expect(parsed.filters).toEqual({
      is: ["open"],
      status: ["in progress"],
      assignee: ["ayu saraswati"],
      board: ["kfl"],
      label: ["bug"],
      priority: ["high"],
      type: ["ticket"],
    });
  });

  it("canonicalizes friendly entity aliases", () => {
    expect(
      parseSearchQuery("type:task type:repository type:pull-request").filters
        .type,
    ).toEqual(["ticket", "repo", "pr"]);
  });

  it("splits separator-written words so in-progress matches in progress", () => {
    expect(parseSearchQuery("in-progress").terms).toEqual(["in", "progress"]);
  });

  it("preserves unknown, incomplete and invalid syntax as text", () => {
    expect(
      parseSearchQuery("hello foo:bar status: is:maybe type:nope").text,
    ).toBe("hello foo:bar status: is:maybe type:nope");
  });

  it.each(["KFL-123", "123", "#123", "1", "board:x", "is:done"])(
    "lifts minimum for %s",
    (query) => {
      expect(parseSearchQuery(query).enabled).toBe(true);
    },
  );

  it("does not accept overflowing numeric keys or short text", () => {
    expect(parseSearchQuery("#9999999999999999").key).toBeUndefined();
    expect(parseSearchQuery("ab").enabled).toBe(false);
    expect(parseSearchQuery("").enabled).toBe(false);
  });

  it("supports repeated constraints and case insensitive syntax", () => {
    expect(parseSearchQuery("IS:OPEN board:a board:b").filters).toEqual({
      is: ["open"],
      board: ["a", "b"],
    });
  });

  it("splits comma lists into any-of values, quoted names included", () => {
    const parsed = parseSearchQuery(
      'priority:urgent,high label:"in review",bug is:open,closed',
    );
    expect(parsed.filters).toEqual({
      priority: ["urgent", "high"],
      label: ["in review", "bug"],
      is: ["open", "closed"],
    });
    expect(parsed.text).toBe("");
  });

  it("reads a leading minus as exclusion, several values meaning none of these", () => {
    const parsed = parseSearchQuery(
      '-label:site -priority:urgent,high -assignee:me -board:"my board"',
    );
    expect(parsed.exclude).toEqual({
      label: ["site"],
      priority: ["urgent", "high"],
      assignee: ["me"],
      board: ["my board"],
    });
    expect(parsed.filters).toEqual({});
    expect(parsed.text).toBe("");
  });

  it("reads relative date filters with a direction", () => {
    const parsed = parseSearchQuery("updated:<7d created:<30d updated:>30d");
    expect(parsed.dates).toEqual({
      updated: { op: ">", days: 30 },
      created: { op: "<", days: 30 },
    });
  });

  it("keeps malformed dates and unknown exclusions as plain text", () => {
    expect(
      parseSearchQuery(
        "updated:7d updated:<7w updated:<0d -foo:bar -updated:<7d",
      ).text,
    ).toBe("updated:7d updated:<7w updated:<0d -foo:bar -updated:<7d");
    // More days than a Date can go back would crash the search.
    expect(parseSearchQuery("updated:<999999999d").dates).toEqual({});
    expect(parseSearchQuery("label:,").text).toBe("label:,");
    expect(parseSearchQuery("-is:maybe").text).toBe("-is:maybe");
  });

  it("enables search on exclusions and dates alone", () => {
    expect(parseSearchQuery("-label:site").enabled).toBe(true);
    expect(parseSearchQuery("updated:<7d").enabled).toBe(true);
    expect(parseSearchQuery("assignee:none").enabled).toBe(true);
  });

  it("formats a filter back to text with correct quoting", () => {
    expect(formatSearchToken("priority", "urgent")).toBe("priority:urgent");
    expect(formatSearchToken("label", "in review")).toBe('label:"in review"');
    expect(formatSearchToken("label", "a,b")).toBe('label:"a,b"');
    expect(formatSearchToken("assignee", "me", { exclude: true })).toBe(
      "-assignee:me",
    );
    expect(formatSearchToken("label", 'say "hi"')).toBe("label:'say \"hi\"'");
    // Round trip: the formatted token parses back to the same value.
    for (const [name, value] of [
      ["label", "in review"],
      ["board", "my board"],
      ["status", "To Do"],
    ]) {
      const parsed = parseSearchQuery(formatSearchToken(name, value));
      expect(parsed.filters[name as keyof typeof parsed.filters]).toEqual([
        value.toLowerCase(),
      ]);
    }
  });
});
