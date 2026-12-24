import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createSavedSearch,
  deleteSavedSearch,
  getSavedSearches,
  type SavedSearch,
  type SavedSearchInput,
  updateSavedSearch,
} from "@/fetchers/search/search-page";

const key = (organizationId: string) => ["saved-searches", organizationId];

export function useSavedSearches(organizationId: string) {
  return useQuery({
    queryKey: key(organizationId),
    queryFn: async () => (await getSavedSearches(organizationId)).searches,
    enabled: Boolean(organizationId),
    staleTime: 30_000,
  });
}

function useSavedSearchMutation<TValues, TResult = SavedSearch>(
  organizationId: string,
  mutationFn: (values: TValues) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: key(organizationId) }),
  });
}

export function useCreateSavedSearch(organizationId: string) {
  return useSavedSearchMutation(
    organizationId,
    (values: Omit<SavedSearchInput, "organizationId">) =>
      createSavedSearch({ organizationId, ...values }),
  );
}

export function useUpdateSavedSearch(organizationId: string) {
  return useSavedSearchMutation(
    organizationId,
    ({
      id,
      ...values
    }: { id: string } & Partial<
      Pick<SavedSearch, "name" | "query" | "scope" | "teamId">
    >) => updateSavedSearch(id, values),
  );
}

export function useDeleteSavedSearch(organizationId: string) {
  return useSavedSearchMutation(organizationId, (id: string) =>
    deleteSavedSearch(id),
  );
}
