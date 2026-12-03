import { parseSearchQuery } from "./query.js";

type ParsedSearchQuery = ReturnType<typeof parseSearchQuery>;

export type SearchRankItem = {
  title: string;
  reference?: string;
  context?: string;
  body?: string;
  description?: string;
  content?: string;
  keywords?: string[];
  type?: string;
  createdAt?: Date | string;
  relevanceScore?: number;
};

function normalizeText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function wordsOf(value: string) {
  return normalizeText(value).split(/\s+/).filter(Boolean);
}

function acronymOf(value: string) {
  return wordsOf(value)
    .map((word) => word[0])
    .join("");
}

function isSubsequence(needle: string, haystack: string) {
  let position = 0;
  for (const character of haystack) {
    if (character === needle[position]) position += 1;
    if (position === needle.length) return true;
  }
  return false;
}

function editDistanceWithin(left: string, right: string, maxDistance: number) {
  if (Math.abs(left.length - right.length) > maxDistance) {
    return maxDistance + 1;
  }
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    let rowMinimum = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitution =
        left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
      const value = Math.min(
        previous[rightIndex] + 1,
        current[rightIndex - 1] + 1,
        previous[rightIndex - 1] + substitution,
      );
      current[rightIndex] = value;
      rowMinimum = Math.min(rowMinimum, value);
    }
    if (rowMinimum > maxDistance) return maxDistance + 1;
    previous = current;
  }
  return previous[right.length];
}

function typoDistanceFor(term: string) {
  if (term.length < 4) return 0;
  return term.length <= 6 ? 1 : 2;
}

function termRelevance(term: string, field: string) {
  const normalizedField = normalizeText(field);
  if (!term || !normalizedField) return 0;
  if (normalizedField.includes(term)) return 1;
  const words = normalizedField.split(/\s+/).filter(Boolean);
  if (term.length >= 2 && words.some((word) => word.startsWith(term))) {
    return 0.88;
  }
  const distance = typoDistanceFor(term);
  if (
    distance > 0 &&
    words.some((word) => editDistanceWithin(term, word, distance) <= distance)
  ) {
    return 0.72;
  }
  if (
    term.length >= 3 &&
    isSubsequence(term, normalizedField.replace(/\s+/g, ""))
  ) {
    return 0.35;
  }
  return 0;
}

function termCoverage(terms: string[], field: string) {
  if (!terms.length) return 0;
  return (
    terms.reduce((total, term) => total + termRelevance(term, field), 0) /
    terms.length
  );
}

function millisecondsOf(value: Date | string | undefined) {
  if (!value) return 0;
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function searchableBody(item: SearchRankItem) {
  return [item.body, item.description].filter(Boolean).join(" ");
}

function lexicalScore(item: SearchRankItem, parsed: ParsedSearchQuery) {
  const terms = parsed.terms;
  const query = normalizeText(parsed.text);
  const compactQuery = query.replace(/\s+/g, "");
  if (!query) return 0;

  const title = normalizeText(item.title);
  const reference = normalizeText(item.reference ?? "");
  const context = normalizeText(item.context ?? "");
  const body = normalizeText(searchableBody(item));
  const content = normalizeText(item.content ?? "");
  const keywords = normalizeText((item.keywords ?? []).join(" "));
  const strongDocument = [title, reference, context, body, keywords]
    .filter(Boolean)
    .join(" ");
  const document = [strongDocument, content].filter(Boolean).join(" ");

  const compactReference = reference.replace(/\s+/g, "");
  const compactTitle = title.replace(/\s+/g, "");
  if (compactReference && compactReference === compactQuery) return 1000;
  if (compactTitle && compactTitle === compactQuery) return 920;
  if (compactReference?.startsWith(compactQuery)) return 850;
  if (compactTitle?.startsWith(compactQuery)) return 800;

  const acronym = acronymOf(item.title);
  if (compactQuery.length >= 2 && acronym && acronym.startsWith(compactQuery)) {
    return 760;
  }

  return Math.max(
    termCoverage(terms, title) * 700,
    termCoverage(terms, reference) * 650,
    termCoverage(terms, keywords) * 500,
    termCoverage(terms, context) * 420,
    termCoverage(terms, body) * 360,
    termCoverage(terms, strongDocument) * 480,
    termCoverage(terms, content) * 180,
    termCoverage(terms, document) * 340,
    body.includes(query) ? 520 : 0,
  );
}

export function scoreSearchItem(
  item: SearchRankItem,
  query: string | ParsedSearchQuery,
) {
  const parsed = typeof query === "string" ? parseSearchQuery(query) : query;
  const retrievalScore = Math.min(Math.max(item.relevanceScore ?? 0, 0), 100);
  const ageMilliseconds = Date.now() - millisecondsOf(item.createdAt);
  const ageDays = Math.max(0, ageMilliseconds / 86_400_000);
  const recencyScore = millisecondsOf(item.createdAt)
    ? 8 * Math.exp(-ageDays / 60)
    : 0;
  return lexicalScore(item, parsed) + retrievalScore * 0.1 + recencyScore;
}

/**
 * Deterministic second-pass ranker for already-retrieved candidates.
 * SQL decides what is allowed into the candidate set; this orders the small
 * visible set by identifiers, exact lexical intent, cross-field coverage,
 * forgiving matches, and only then freshness.
 */
export function rankSearchItems<T extends SearchRankItem>(
  items: readonly T[],
  query: string | ParsedSearchQuery,
): T[] {
  const parsed = typeof query === "string" ? parseSearchQuery(query) : query;
  return items
    .map((item, index) => ({
      item,
      index,
      score: scoreSearchItem(item, parsed),
    }))
    .sort((left, right) => {
      if (left.score !== right.score) return right.score - left.score;
      const timeDifference =
        millisecondsOf(right.item.createdAt) -
        millisecondsOf(left.item.createdAt);
      if (timeDifference !== 0) return timeDifference;
      return left.index - right.index;
    })
    .map(({ item }) => item);
}
