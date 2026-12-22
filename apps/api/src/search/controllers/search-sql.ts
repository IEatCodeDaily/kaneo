import { parseSearchQuery } from "@kaneo/search";
import { and, ilike, or, type SQL, sql } from "drizzle-orm";

export { parseSearchQuery };
export function searchDocument(title: SQL, body: SQL) {
  return sql<string>`coalesce(${title}, '') || ' ' || coalesce(${body}, '')`;
}

/**
 * Substring match on the whole document. Terms are single words
 * (parseSearchQuery), so this covers full-text hits without re-parsing each
 * body per row. Exception: full-text ignored sub/superscript digits, so "10²"
 * no longer matches a plain "10".
 */
export function textMatch(document: SQL, text: string) {
  return ilike(document, `%${text.replace(/[\\%_]/g, "\\$&")}%`);
}

/**
 * Typo tolerance is for titles only: trigram similarity over full PR and
 * ticket bodies cost ~400ms per query, and the planner cannot see through
 * kaneo_search_typo to use the trigram indexes.
 */
function typoMatch(title: SQL, text: string) {
  return sql`kaneo_search_typo(coalesce(${title}, ''), ${text})`;
}

/** Every word must match, possibly in a different field or ticket comment. */
export function rankedSearch(
  title: SQL,
  body: SQL,
  query: ReturnType<typeof parseSearchQuery>,
  exact?: SQL,
  commentMatch?: (term: string) => SQL,
) {
  const document = searchDocument(title, body);
  const words = query.terms;
  const wordMatch = (field: SQL, word: string) =>
    or(textMatch(field, word), typoMatch(title, word));
  const match = query.text
    ? or(
        exact,
        words.length
          ? and(
              ...words.map((term) =>
                or(wordMatch(document, term), commentMatch?.(term)),
              ),
            )
          : sql`false`,
      )
    : sql`true`;
  const titleWords = words.length
    ? and(...words.map((word) => wordMatch(title, word)))
    : sql`false`;
  const prefix = `${query.text.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  const score = sql<number>`case
    when ${exact ?? sql`false`} then 100
    when ${query.text ? ilike(title, prefix) : sql`false`} then 80
    when ${titleWords} then 70
    when ${words.length ? and(...words.map((word) => wordMatch(document, word))) : sql`false`} then 40
    else 20 end`;
  return { match, score };
}
