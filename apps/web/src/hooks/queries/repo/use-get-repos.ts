import { useQuery } from "@tanstack/react-query";
import getRepos from "@/fetchers/repo/get-repos";

function useGetRepos({
  organizationId,
  enabled = true,
  teamId,
}: {
  organizationId: string;
  enabled?: boolean;
  teamId?: string | null;
}) {
  return useQuery({
    queryFn: () => getRepos(organizationId, teamId),
    queryKey: ["repos", organizationId, teamId ?? "all"],
    enabled: enabled && !!organizationId,
    // Changed while no page showed it: fetch again, other mounts use the cache.
    refetchOnMount: (query) => query.state.isInvalidated,
  });
}

export default useGetRepos;
