import { useQuery } from "@tanstack/react-query";
import { useMyTeams } from "@/hooks/queries/organization/use-my-teams";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { authClient } from "@/lib/auth-client";

/**
 * The teams a saved search may be shared with (KFL-445): every member can
 * share with a team they belong to; admins can share with any team. Also
 * serves id → name lookups for the sidebar's team sections.
 */
export function useShareableTeams(organizationId: string) {
  const { isAdmin } = useOrganizationPermission();
  const { data: myTeams } = useMyTeams(organizationId);
  const { data: allTeams } = useQuery({
    queryKey: ["organization-teams", organizationId, "all"],
    enabled: isAdmin && Boolean(organizationId),
    queryFn: async () => {
      const result = await authClient.organization.listTeams({
        query: { organizationId },
      });
      if (result.error)
        throw new Error(result.error.message || "Failed to load teams");
      return (result.data ?? []).map((team) => ({
        id: team.id,
        name: team.name,
      }));
    },
  });
  const teams = isAdmin ? (allTeams ?? myTeams ?? []) : (myTeams ?? []);
  return {
    teams,
    teamName: (id: string | null) => teams.find((team) => team.id === id)?.name,
  };
}
