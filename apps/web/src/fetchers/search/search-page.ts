import { getApiUrl } from "@/fetchers/get-api-url";

/**
 * The search page's API surface (KFL-445): ticket results from the existing
 * `/search` endpoint, and the saved-search CRUD from `feat/search-api`.
 * Plain `fetch`, like the data-table fetcher — the page predates a typed
 * client for these routes.
 */

export type SearchPageTicket = {
  id: string;
  type: "task" | string;
  title: string;
  boardId?: string;
  boardName?: string;
  boardSlug?: string;
  taskNumber?: number;
  priority?: string;
  status?: string;
  /** New on feat/search-api; absent while that branch is not merged. */
  labels?: { name: string; color: string }[];
  assignee?: { id: string; name: string; image?: string | null } | null;
};

export type SearchPageResult = {
  results: SearchPageTicket[];
  totalCount: number;
};

export type SavedSearchScope = "me" | "team" | "organization";

export type SavedSearch = {
  id: string;
  name: string;
  query: string;
  scope: SavedSearchScope;
  teamId: string | null;
  createdBy: { id: string; name: string } | null;
  canEdit: boolean;
};

export type SavedSearchInput = {
  organizationId: string;
  name: string;
  query: string;
  scope: SavedSearchScope;
  teamId?: string | null;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(getApiUrl(path), {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || "Search request failed");
  }
  return response.json() as Promise<T>;
}

export const RESULT_LIMIT = 50;

export function searchTickets(
  organizationId: string,
  q: string,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({
    q,
    organizationId,
    type: "tasks",
    limit: String(RESULT_LIMIT),
  });
  return request<SearchPageResult>(`/search?${query}`, { signal });
}

export const getSavedSearches = (organizationId: string) =>
  request<{ searches: SavedSearch[] }>(
    `/saved-search?organizationId=${encodeURIComponent(organizationId)}`,
  );

export const createSavedSearch = (input: SavedSearchInput) =>
  request<SavedSearch>("/saved-search", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateSavedSearch = (
  id: string,
  values: Partial<Pick<SavedSearch, "name" | "query" | "scope" | "teamId">>,
) =>
  request<SavedSearch>(`/saved-search/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(values),
  });

export const deleteSavedSearch = (id: string) =>
  request<{ success: true }>(`/saved-search/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
