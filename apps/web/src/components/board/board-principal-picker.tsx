import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import DefaultAvatar from "@/components/avatar/default-avatar";
import PrincipalPickerList, {
  type PrincipalPickerOption,
} from "@/components/principal-picker-list";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useGetOrganizationPrincipals } from "@/hooks/queries/organization-members/use-get-organization-principals";
import { authClient } from "@/lib/auth-client";
import { getAvatarTone } from "@/lib/avatar-tone";
import { getInitials } from "@/lib/get-initials";
import {
  buildPrincipalPickerOptions,
  resolvePrincipalSelection,
} from "@/lib/principal-picker-options";
import { toast } from "@/lib/toast";

type Selection = { userId: string | null; teamId: string | null };

type Props = {
  /** What is being picked, for screen readers: "Owner". */
  label: string;
  organizationId: string;
  value: Selection;
  /** Shown when neither a person nor a team is set. */
  emptyLabel: string;
  /** Neither a person nor a team means the organization: offers it as a row. */
  clearable?: boolean;
  canEdit: boolean;
  onChange: (value: Selection) => Promise<unknown>;
};

/** One person, agent or team for a board setting; saves as soon as it is picked. */
export function BoardPrincipalPicker({
  label,
  organizationId,
  value,
  emptyLabel,
  clearable = false,
  canEdit,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // KFL-160: principals carry `kind`, so agents land in the Agents group.
  const people = useGetOrganizationPrincipals(organizationId);
  const principals = people.data;
  const teams = useQuery({
    queryKey: ["organization-teams", organizationId, "board-principal"],
    // A saved team needs its name before the list is opened.
    enabled: Boolean(organizationId) && (open || Boolean(value.teamId)),
    queryFn: async () => {
      const result = await authClient.organization.listTeams({
        query: { organizationId },
      });
      if (result.error)
        throw new Error(result.error.message || "Failed to load teams");
      return result.data ?? [];
    },
  });

  const failed = people.isError || teams.isError;
  const options = useMemo<PrincipalPickerOption[]>(
    () => buildPrincipalPickerOptions(principals, teams.data),
    [principals, teams.data],
  );

  const member = principals?.find(({ id }) => id === value.userId);
  const team = teams.data?.find(({ id }) => id === value.teamId);
  const name = value.userId
    ? (member?.name ??
      (principals ? t("settings:boardGeneral.noLongerMember") : "…"))
    : value.teamId
      ? (team?.name ?? "…")
      : emptyLabel;

  const emptyIcon = clearable ? (
    <DefaultAvatar id={organizationId} kind="org" name={emptyLabel} />
  ) : (
    "?"
  );

  const pick = async (option?: PrincipalPickerOption) => {
    const isTeam = option?.type === "team";
    try {
      await onChange({
        userId: option && !isTeam ? option.value : null,
        teamId: isTeam ? option.value : null,
      });
      setOpen(false);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("settings:boardGeneral.principalSaveFailed"),
      );
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${label}: ${name}`}
          disabled={!canEdit}
          className="justify-start h-7 gap-1.5 rounded-md border border-border bg-transparent px-2 hover:bg-accent/50"
        >
          {value.teamId ? (
            <div className="flex size-4 flex-shrink-0 items-center justify-center rounded-full bg-muted">
              <DefaultAvatar id={value.teamId} kind="team" name={team?.name} />
            </div>
          ) : value.userId ? (
            <Avatar
              className={`size-4 ${getAvatarTone(value.userId, member?.email)}`}
            >
              <AvatarImage src={member?.image ?? ""} alt={member?.name ?? ""} />
              <AvatarFallback className="bg-transparent text-xs font-medium border border-border/30 flex-shrink-0 size-4">
                {getInitials(member?.name)}
              </AvatarFallback>
            </Avatar>
          ) : (
            <div className="size-4 overflow-hidden rounded-full bg-muted border border-border flex items-center justify-center flex-shrink-0">
              <span className="flex text-xs font-medium text-muted-foreground">
                {emptyIcon}
              </span>
            </div>
          )}
          <span className="text-xs font-semibold truncate max-w-30">
            {name}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent inset="panel" className="w-64" align="end">
        {failed && (
          <p className="p-2 text-sm text-muted-foreground" role="alert">
            {t("settings:boardGeneral.peopleLoadFailed")}
          </p>
        )}
        <PrincipalPickerList
          clearIcon={emptyIcon}
          clearLabel={clearable ? emptyLabel : undefined}
          emptyMessage={failed ? "" : undefined}
          loading={people.isLoading || teams.isLoading}
          onSelect={pick}
          options={options}
          selected={resolvePrincipalSelection(value, principals)}
        />
      </PopoverContent>
    </Popover>
  );
}

export default BoardPrincipalPicker;
