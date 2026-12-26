import { useQuery } from "@tanstack/react-query";
import getBoards from "@/fetchers/board/get-boards";

function useGetBoards({
  organizationId,
  teamId,
}: {
  organizationId: string;
  teamId?: string | null;
}) {
  return useQuery({
    queryFn: () => getBoards({ organizationId, teamId: teamId ?? undefined }),
    queryKey: ["boards", organizationId, teamId ?? "all"],
    enabled: !!organizationId,
    // Changed while no page showed it: fetch again, other mounts use the cache.
    refetchOnMount: (query) => query.state.isInvalidated,
  });
}

export default useGetBoards;
