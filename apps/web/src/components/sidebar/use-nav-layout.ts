import { useEffect } from "react";
import { create } from "zustand";
import {
  type NavItem,
  type NavLayouts,
  getNavLayouts,
  saveMyNavLayout,
  saveTeamNavLayout,
} from "./nav-layout";

/**
 * The sidebar's saved layouts, shared by the nav groups and the customize
 * dialog (KFL-444). The store is the optimistic-update seam: a change shows
 * at once, and rolls back with an error message when the server refuses it.
 */

type OrgLayouts = { me: NavItem[] | null; teams: Record<string, NavItem[]> };

const EMPTY: OrgLayouts = { me: null, teams: {} };

type NavLayoutState = {
  byOrganization: Record<string, OrgLayouts>;
  /** "loading" blocks a second fetch for the same organization. */
  status: Record<string, "loading" | "ready">;
  error: string | null;
  ensureLoaded: (organizationId: string) => void;
  saveMe: (organizationId: string, items: NavItem[] | null) => Promise<boolean>;
  saveTeam: (
    organizationId: string,
    teamId: string,
    items: NavItem[] | null,
  ) => Promise<boolean>;
  clearError: () => void;
};

export const useNavLayoutStore = create<NavLayoutState>((set, get) => ({
  byOrganization: {},
  status: {},
  error: null,
  ensureLoaded: (organizationId) => {
    if (!organizationId || get().status[organizationId]) return;
    set((state) => ({
      status: { ...state.status, [organizationId]: "loading" },
    }));
    // A failed load leaves no status entry, so the next mount retries; the
    // sidebar meanwhile renders the default order.
    getNavLayouts(organizationId)
      .then((layouts) =>
        set((state) => ({
          byOrganization: {
            ...state.byOrganization,
            [organizationId]: { me: layouts.me, teams: layouts.teams },
          },
          status: { ...state.status, [organizationId]: "ready" },
        })),
      )
      .catch(() => {
        set((state) => {
          const { [organizationId]: _dropped, ...status } = state.status;
          return { status };
        });
      });
  },
  saveMe: async (organizationId, items) => {
    const previous = get().byOrganization[organizationId] ?? EMPTY;
    set((state) => ({
      byOrganization: {
        ...state.byOrganization,
        [organizationId]: { ...previous, me: items },
      },
      error: null,
    }));
    try {
      const saved = await saveMyNavLayout(organizationId, items);
      set((state) => ({
        byOrganization: {
          ...state.byOrganization,
          [organizationId]: {
            ...(state.byOrganization[organizationId] ?? EMPTY),
            me: saved ?? items,
          },
        },
      }));
      return true;
    } catch {
      // ponytail: rollback restores this write's snapshot; a second change
      // racing a failing save can clobber it — per-user row, accepted.
      set((state) => ({
        byOrganization: {
          ...state.byOrganization,
          [organizationId]: previous,
        },
        error: "save-failed",
      }));
      return false;
    }
  },
  saveTeam: async (organizationId, teamId, items) => {
    const previous = get().byOrganization[organizationId] ?? EMPTY;
    set((state) => ({
      byOrganization: {
        ...state.byOrganization,
        [organizationId]: {
          ...previous,
          teams: { ...previous.teams, [teamId]: items ?? [] },
        },
      },
      error: null,
    }));
    try {
      const saved = await saveTeamNavLayout(organizationId, teamId, items);
      set((state) => ({
        byOrganization: {
          ...state.byOrganization,
          [organizationId]: {
            ...(state.byOrganization[organizationId] ?? EMPTY),
            teams: {
              ...(state.byOrganization[organizationId] ?? EMPTY).teams,
              [teamId]: saved ?? [],
            },
          },
        },
      }));
      return true;
    } catch {
      set((state) => ({
        byOrganization: {
          ...state.byOrganization,
          [organizationId]: previous,
        },
        error: "save-failed",
      }));
      return false;
    }
  },
  clearError: () => set({ error: null }),
}));

/** The saved layouts for one organization, loading them once on first use. */
export function useNavLayouts(organizationId: string | undefined) {
  const layouts = useNavLayoutStore(
    (state) => state.byOrganization[organizationId ?? ""],
  );
  const ensureLoaded = useNavLayoutStore((state) => state.ensureLoaded);
  useEffect(() => {
    ensureLoaded(organizationId ?? "");
  }, [ensureLoaded, organizationId]);
  return layouts;
}
