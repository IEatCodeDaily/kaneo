import { formatSearchToken, parseSearchQuery } from "@kaneo/search";

/**
 * Token-level model of the search box text for the search page (KFL-445).
 *
 * The server parser (`@kaneo/search`) answers "what does this query mean";
 * these helpers answer "which characters do I rewrite when a chip changes" —
 * the chip UI edits one token and leaves every other character of the text
 * alone, including tokens the filter grammar does not know (they stay plain
 * text, as they do on the server).
 *
 * One filter written twice keeps its two chips: every chip carries its token
 * index, so edits target an occurrence, not a name.
 */

/** Filter names that render as chips. `status`/`type` stay typeable. */
export const FILTER_TOKEN_NAMES = [
  "is",
  "status",
  "assignee",
  "board",
  "label",
  "priority",
  "type",
  "updated",
  "created",
] as const;

export type FilterTokenName = (typeof FILTER_TOKEN_NAMES)[number];

/** Date filters take one relative value and have no "is not" flip. */
export const DATE_TOKEN_NAMES = ["updated", "created"] as const;

export type QueryToken =
  | {
      kind: "filter";
      index: number;
      raw: string;
      name: FilterTokenName;
      values: string[];
      negated: boolean;
    }
  | { kind: "text"; index: number; raw: string };

/** Quote-aware whitespace split: `assignee:"Ayu Saraswati"` is one token. */
export function splitQueryTokens(query: string): string[] {
  return query.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
}

/** Split a token's value part on commas that sit outside quotes. */
function splitValues(valuePart: string): string[] {
  const values: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const char of valuePart) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ",") {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current);
  return values.map((value) => value.trim()).filter(Boolean);
}

export function parseFilterToken(
  raw: string,
  index: number,
): Extract<QueryToken, { kind: "filter" }> | null {
  const match = raw.match(/^(-?)([a-z]+):(.+)$/i);
  if (!match) return null;
  const name = match[2].toLowerCase() as FilterTokenName;
  if (!FILTER_TOKEN_NAMES.includes(name)) return null;
  // The server reads `is:maybe` or `-updated:<7d` as words, so no chip.
  if (parseSearchQuery(raw).text) return null;
  const values = splitValues(match[3]);
  if (values.length === 0) return null;
  return {
    kind: "filter",
    index,
    raw,
    name,
    values,
    negated: match[1] === "-",
  };
}

export function parseQueryTokens(query: string): QueryToken[] {
  return splitQueryTokens(query).map((raw, index) => {
    const filter = parseFilterToken(raw, index);
    return filter ?? { kind: "text", index, raw };
  });
}

/** A value the parser would split (space, comma, quote) gets quotes. */
export function quoteFilterValue(value: string): string {
  return formatSearchToken("", value).slice(1);
}

export function formatFilterToken(
  name: string,
  values: string[],
  negated = false,
): string {
  return `${negated ? "-" : ""}${name}:${values.map(quoteFilterValue).join(",")}`;
}

/** Rewrite one token by index. `next` null removes it. */
export function updateTokenAt(
  query: string,
  index: number,
  next: string | null,
): string {
  const tokens = splitQueryTokens(query);
  if (index < 0 || index >= tokens.length) return query.trim();
  if (next === null) tokens.splice(index, 1);
  else tokens[index] = next;
  return tokens.join(" ");
}

export function appendToken(query: string, token: string): string {
  return [...splitQueryTokens(query), token].join(" ");
}
