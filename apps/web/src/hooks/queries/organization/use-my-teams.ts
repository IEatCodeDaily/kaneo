import { useQuery } from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";

/** The signed-in user's own teams in one organization. */
export function useMyTeams(organizationId: string, enabled = true) {
  return useQuery({
    queryKey: ["organization-teams", organizationId, "mine"],
    enabled: enabled && Boolean(organizationId),
    queryFn: async () => {
      const { data, error } = await authClient.organization.listUserTeams();
      if (error) throw new Error(error.message || "Failed to load teams");
      return (data ?? [])
        .filter((team) => team.organizationId === organizationId)
        .map(({ id, name }) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}
