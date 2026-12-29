import {
  Box,
  ChartNoAxesColumn,
  CircleCheck,
  CircleDot,
  Clock,
  Flag,
  GitBranch,
  House,
  Inbox,
  type LucideIcon,
  SquareKanban,
} from "lucide-react";
import { getApiUrl } from "@/fetchers/get-api-url";

/**
 * KFL-444 "Customize Home": one saved sidebar layout per person and one per
 * team, stored server-side (nav_layout). The pure functions here are the
 * single merge point between a saved layout and the app's default list:
 * a page added later must still show up for people who saved a layout.
 */

export type NavItem = { key: string; hidden: boolean };

/** A row can move inside its own group only; Recent is alone at the bottom. */
export const PERSONAL_NAV_KEYS = ["inbox", "myTasks"] as const;
export const WORKSPACE_NAV_KEYS = [
  "overview",
  "initiatives",
  "projects",
  "digest",
] as const;
export const HOME_NAV_KEYS = [
  ...PERSONAL_NAV_KEYS,
  ...WORKSPACE_NAV_KEYS,
  "recent",
];

/** The pages under one team. */
export const TEAM_NAV_KEYS = [
  "tickets",
  "projects",
  "boards",
  "repos",
] as const;

export type NavLayouts = {
  me: NavItem[] | null;
  teams: Record<string, NavItem[]>;
};

/** Icon + label for every customizable key (shared by the sidebar and the dialog). */
export const NAV_ITEM_META: Record<
  string,
  { icon: LucideIcon; labelKey: string }
> = {
  inbox: { icon: Inbox, labelKey: "navigation:sidebar.inbox" },
  myTasks: { icon: CircleCheck, labelKey: "navigation:sidebar.myTasks" },
  recent: { icon: Clock, labelKey: "navigation:sidebar.recent" },
  overview: { icon: House, labelKey: "navigation:sidebar.overview" },
  initiatives: { icon: Flag, labelKey: "navigation:sidebar.initiatives" },
  projects: { icon: Box, labelKey: "navigation:sidebar.projects" },
  digest: { icon: ChartNoAxesColumn, labelKey: "navigation:sidebar.digest" },
  tickets: { icon: CircleDot, labelKey: "navigation:sidebar.tickets" },
  boards: { icon: SquareKanban, labelKey: "navigation:sidebar.boards" },
  repos: { icon: GitBranch, labelKey: "navigation:sidebar.repos" },
};

/**
 * Saved order first; unknown keys (removed pages) and duplicates are ignored;
 * a key missing from the saved list goes right after the one it follows by
 * default, so a page the app adds later appears in its own place.
 * `null` (nothing saved) is the plain default order.
 */
export function mergeNavLayout(
  defaultKeys: readonly string[],
  saved: NavItem[] | null | undefined,
): NavItem[] {
  const known = new Set(defaultKeys);
  const merged: NavItem[] = [];
  const seen = new Set<string>();
  for (const item of saved ?? []) {
    if (!known.has(item.key) || seen.has(item.key)) continue;
    seen.add(item.key);
    merged.push({ key: item.key, hidden: item.hidden === true });
  }
  defaultKeys.forEach((key, index) => {
    if (seen.has(key)) return;
    const before = merged.findIndex(
      (item) => item.key === defaultKeys[index - 1],
    );
    merged.splice(before + 1, 0, { key, hidden: false });
  });
  return merged;
}

/**
 * Give `order` the places its own keys already hold; every other item stays
 * where it is. The dialog reorders only the rows it shows, so pages that are
 * switched off right now keep their saved place.
 */
export function reorderNavLayout(
  layout: readonly NavItem[],
  order: readonly string[],
): NavItem[] {
  const moved = order.flatMap((key) => layout.filter((i) => i.key === key));
  return layout.map((item) =>
    order.includes(item.key) ? (moved.shift() ?? item) : item,
  );
}

/**
 * Order and filter a concrete list by a (merged) layout: layout order wins,
 * hidden entries are dropped, and entries the layout does not mention (e.g.
 * feature-gated pages that changed per organization) keep their incoming
 * order at the end. The caller applies feature switches BEFORE this, so a
 * switched-off page stays off whatever the layout says.
 */
export function applyNavLayout<T extends { key: string }>(
  items: readonly T[],
  layout: readonly NavItem[],
): T[] {
  const remaining = new Map(items.map((item) => [item.key, item]));
  const out: T[] = [];
  for (const entry of layout) {
    const item = remaining.get(entry.key);
    if (!item) continue;
    remaining.delete(entry.key);
    if (!entry.hidden) out.push(item);
  }
  for (const item of items) {
    if (remaining.has(item.key)) out.push(item);
  }
  return out;
}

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
    throw new Error(message || "Sidebar layout request failed");
  }
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

export const getNavLayouts = (organizationId: string) =>
  request<NavLayouts>(
    `/nav-layout?organizationId=${encodeURIComponent(organizationId)}`,
  );

export const saveMyNavLayout = (
  organizationId: string,
  items: NavItem[] | null,
) =>
  request<NavItem[] | null>("/nav-layout/me", {
    method: "PUT",
    body: JSON.stringify({ organizationId, items }),
  });

export const saveTeamNavLayout = (
  organizationId: string,
  teamId: string,
  items: NavItem[] | null,
) =>
  request<NavItem[] | null>(`/nav-layout/team/${encodeURIComponent(teamId)}`, {
    method: "PUT",
    body: JSON.stringify({ organizationId, items }),
  });
