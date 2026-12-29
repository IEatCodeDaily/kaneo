import { Check, LoaderCircle, Users } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  SavedSearch,
  SavedSearchScope,
} from "@/fetchers/search/search-page";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import {
  useCreateSavedSearch,
  useUpdateSavedSearch,
} from "@/hooks/queries/search/use-saved-searches";
import { useShareableTeams } from "@/hooks/queries/search/use-shareable-teams";
import { toast } from "@/lib/toast";

/**
 * The save-search form (KFL-445): a name and who sees it — just me, one of
 * my teams, or everyone. Rendered in a popover for "Save search" (create)
 * and in a dialog from a saved row's menu (rename + re-share).
 */
export function SaveSearchForm({
  organizationId,
  query,
  initial,
  onDone,
}: {
  organizationId: string;
  /** Create mode: the text the saved search will run. */
  query?: string;
  /** Edit mode: the row being renamed / re-shared. */
  initial?: SavedSearch;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const [name, setName] = useState(initial?.name ?? "");
  const [scope, setScope] = useState<SavedSearchScope>(initial?.scope ?? "me");
  const [teamId, setTeamId] = useState<string | null>(initial?.teamId ?? null);
  const create = useCreateSavedSearch(organizationId);
  const update = useUpdateSavedSearch(organizationId);
  const { teams } = useShareableTeams(organizationId);
  const pending = create.isPending || update.isPending;

  const pick = (nextScope: SavedSearchScope, nextTeamId: string | null) => {
    setScope(nextScope);
    setTeamId(nextTeamId);
  };
  const selected = (nextScope: SavedSearchScope, nextTeamId: string | null) =>
    scope === nextScope && (nextScope !== "team" || teamId === nextTeamId);

  const submit = async () => {
    if (pending) return;
    const trimmed = name.trim() || t("organization:search.untitled");
    // The server takes no teamId, not even null, outside team scope.
    const sharedTeamId = scope === "team" && teamId ? teamId : undefined;
    if (scope === "team" && !sharedTeamId) return;
    try {
      if (initial) {
        await update.mutateAsync({
          id: initial.id,
          name: trimmed,
          scope,
          teamId: sharedTeamId,
        });
      } else {
        await create.mutateAsync({
          name: trimmed,
          query: query?.trim() ?? "",
          scope,
          teamId: sharedTeamId,
        });
      }
      onDone();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("organization:search.saveError"),
      );
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Input
        aria-label={t("organization:search.nameLabel")}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") submit();
        }}
        placeholder={t("organization:search.nameLabel")}
        value={name}
      />
      <div
        className="flex flex-col"
        role="radiogroup"
        aria-label={t("organization:search.scopeLabel")}
      >
        <ScopeOption
          checked={selected("me", null)}
          label={t("organization:search.scopeMe")}
          onSelect={() => pick("me", null)}
        />
        {teams.map((team) => (
          <ScopeOption
            checked={selected("team", team.id)}
            key={team.id}
            label={team.name}
            onSelect={() => pick("team", team.id)}
            team
          />
        ))}
        <ScopeOption
          checked={selected("organization", null)}
          label={t("organization:search.scopeEveryone", {
            organization: organization?.name ?? "",
          })}
          onSelect={() => pick("organization", null)}
        />
      </div>
      <Button
        className="self-end"
        disabled={pending || (scope === "team" && !teamId)}
        onClick={submit}
        size="sm"
      >
        {pending && <LoaderCircle className="size-3.5 animate-spin" />}
        {t("organization:search.save")}
      </Button>
    </div>
  );
}

function ScopeOption({
  label,
  checked,
  onSelect,
  team = false,
}: {
  label: string;
  checked: boolean;
  onSelect: () => void;
  team?: boolean;
}) {
  return (
    <Button
      aria-checked={checked}
      className="w-full justify-start gap-2"
      onClick={onSelect}
      role="radio"
      size="sm"
      variant="ghost"
    >
      <span className="flex size-4 items-center justify-center">
        {checked && <Check className="size-3.5" />}
      </span>
      {team && <Users className="size-3.5 text-muted-foreground" />}
      <span className="truncate">{label}</span>
    </Button>
  );
}
