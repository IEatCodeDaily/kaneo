export const SEARCH_FILTERS = [
  "is",
  "status",
  "assignee",
  "board",
  "label",
  "priority",
  "type",
] as const;

export type SearchFilter = (typeof SEARCH_FILTERS)[number];

export type SearchDateRange = { op: "<" | ">"; days: number };

const TYPE_ALIASES: Record<string, string> = {
  ticket: "ticket",
  task: "ticket",
  board: "board",
  repo: "repo",
  repository: "repo",
  issue: "issue",
  pr: "pr",
  pullrequest: "pr",
  "pull-request": "pr",
  pull_request: "pr",
  comment: "comment",
  activity: "activity",
};

function canonicalType(value: string) {
  return TYPE_ALIASES[value.toLowerCase()];
}

/**
 * Writes one filter back to query text, quoting values the parser would
 * split (spaces, commas, quotes). `exclude` adds the leading minus.
 */
export function formatSearchToken(
  name: string,
  value: string,
  options?: { exclude?: boolean },
) {
  const quoted = /[\s,"']/.test(value)
    ? value.includes('"')
      ? `'${value}'`
      : `"${value}"`
    : value;
  return `${options?.exclude ? "-" : ""}${name}:${quoted}`;
}

/** Comma-separated values, each optionally quoted: a,"b c",d. */
function splitValues(raw: string) {
  return (raw.match(/(?:[^,"']+|"[^"]*"|'[^']*')+/g) ?? []).map((part) =>
    part.replace(/^([\"'])(.*)\1$/, "$2"),
  );
}

/**
 * The validated, lowercased values of one list filter, or undefined when
 * any value is invalid (the whole token then stays plain text, as before).
 */
function listValues(name: SearchFilter, raw: string): string[] | undefined {
  const values = splitValues(raw).map((value) => value.toLowerCase());
  if (values.length === 0 || values.some((value) => !value)) return undefined;
  if (
    name === "is" &&
    values.some((value) => !["open", "closed", "done"].includes(value))
  ) {
    return undefined;
  }
  if (name === "type") {
    const canonical = values.map((value) => canonicalType(value));
    if (canonical.some((value) => !value)) return undefined;
    return canonical as string[];
  }
  return values;
}

const DATE_PATTERN = /^(updated|created):([<>])(\d+)d$/i;

/** Quoted values support column/member names with spaces. Unknown syntax stays text. */
export function parseSearchQuery(query: string) {
  const filters: Partial<Record<SearchFilter, string[]>> = {};
  const exclude: Partial<Record<SearchFilter, string[]>> = {};
  const dates: {
    updated?: SearchDateRange;
    created?: SearchDateRange;
  } = {};
  const text: string[] = [];
  for (const token of query.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []) {
    const date = token.match(DATE_PATTERN);
    if (date) {
      const days = Number(date[3]);
      if (days > 0 && Number.isSafeInteger(days)) {
        dates[date[1]?.toLowerCase() as "updated" | "created"] = {
          op: date[2] as "<" | ">",
          days,
        };
        continue;
      }
    }
    const match = token.match(/^(-?)([a-z]+):(.+)$/i);
    const name = match?.[2]?.toLowerCase() as SearchFilter;
    const values =
      match?.[3] && SEARCH_FILTERS.includes(name)
        ? listValues(name, match[3])
        : undefined;
    if (values) {
      const target = match?.[1] === "-" ? exclude : filters;
      target[name] ??= [];
      target[name].push(...values);
    } else text.push(token);
  }
  const term = text.join(" ");
  const key = term.match(/^(?:([a-z][\w-]*)-)?#?(\d+)$/i);
  const number = key?.[2] ? Number(key[2]) : undefined;
  const validKey =
    number !== undefined &&
    Number.isSafeInteger(number) &&
    number <= 2147483647;
  return {
    text: term,
    terms: Array.from(term.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []),
    filters,
    exclude,
    dates,
    key: validKey ? { slug: key?.[1]?.toLowerCase(), number } : undefined,
    enabled:
      term.length >= 3 ||
      validKey ||
      Object.keys(filters).length > 0 ||
      Object.keys(exclude).length > 0 ||
      Object.keys(dates).length > 0,
  };
}
