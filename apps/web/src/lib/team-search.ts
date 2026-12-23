/** `?team=<id>` narrows a list page to one team; the sidebar's team links set it. */
export const teamSearch = (
  search: Record<string, unknown>,
): { team?: string } => ({
  team: typeof search.team === "string" ? search.team : undefined,
});
