import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getNavLayouts,
  type NavItem,
  type NavLayouts,
  saveMyNavLayout,
  saveTeamNavLayout,
} from "./nav-layout";

/** The saved sidebar layouts of one organization: mine and my teams'. */
export function useNavLayouts(organizationId: string) {
  return useQuery({
    queryKey: ["nav-layout", organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => getNavLayouts(organizationId),
  });
}

/**
 * Save my layout, or a team's when `teamId` is given; null is the default. A
 * change shows at once and goes back if the server refuses it. The `scope`
 * sends quick changes one after the other, so the last one wins.
 */
export function useSaveNavLayout(organizationId: string, teamId?: string) {
  const queryClient = useQueryClient();
  const queryKey = ["nav-layout", organizationId];
  return useMutation({
    mutationKey: queryKey,
    scope: { id: queryKey.join(":") },
    mutationFn: (items: NavItem[] | null) =>
      teamId
        ? saveTeamNavLayout(organizationId, teamId, items)
        : saveMyNavLayout(organizationId, items),
    onMutate: async (items) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<NavLayouts>(queryKey);
      queryClient.setQueryData<NavLayouts>(
        queryKey,
        (now) =>
          now &&
          (teamId
            ? { ...now, teams: { ...now.teams, [teamId]: items ?? [] } }
            : { ...now, me: items }),
      );
      return { previous };
    },
    onError: (_error, _items, context) => {
      queryClient.setQueryData(queryKey, context?.previous);
    },
    onSettled: () => {
      // Only after the last queued change: an earlier answer is already old.
      if (queryClient.isMutating({ mutationKey: queryKey }) === 1)
        return queryClient.invalidateQueries({ queryKey });
    },
  });
}
