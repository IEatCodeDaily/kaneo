import { useLocation, useNavigate } from "@tanstack/react-router";
import { MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import type { SavedSearch } from "@/fetchers/search/search-page";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import {
  useDeleteSavedSearch,
  useSavedSearches,
} from "@/hooks/queries/search/use-saved-searches";
import { useShareableTeams } from "@/hooks/queries/search/use-shareable-teams";
import { SIDEBAR_ACTIVE_PILL } from "@/hooks/use-sidebar-active";
import { toast } from "@/lib/toast";
import { SaveSearchForm } from "./save-search-form";

/**
 * The Search side panel (KFL-445): "New search", your saved searches, one
 * section per team that shares some, and "Shared with everyone". Empty
 * sections are hidden. Rendered by the app sidebar while the search page is
 * open; the query in the URL (`?q=`) decides which row reads as active.
 */
export function SavedSearchPanel() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const organizationId = organization?.id ?? "";
  const { data: searches } = useSavedSearches(organizationId);
  const { teamName } = useShareableTeams(organizationId);
  const navigate = useNavigate();
  const location = useLocation();
  const currentQuery =
    typeof (location.search as { q?: unknown }).q === "string"
      ? ((location.search as { q: string }).q ?? "").trim()
      : "";

  if (!organization) return null;

  const run = (query: string) =>
    navigate({
      to: "/dashboard/organization/$organizationSlug/search",
      params: { organizationSlug: organization.slug },
      search: { q: query },
    });

  const mine = (searches ?? []).filter((search) => search.scope === "me");
  const shared = (searches ?? []).filter(
    (search) => search.scope === "organization",
  );
  const teamIds = [
    ...new Set(
      (searches ?? [])
        .filter((search) => search.scope === "team" && search.teamId)
        .map((search) => search.teamId as string),
    ),
  ];

  const section = (label: string, items: SavedSearch[]) =>
    items.length > 0 && (
      <SidebarGroup key={label}>
        <SidebarGroupLabel className="h-6 px-2 text-xs">
          {label}
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {items.map((item) => (
              <SavedSearchRow
                item={item}
                key={item.id}
                onRun={() => run(item.query)}
                organizationId={organizationId}
                active={item.query.trim() === currentQuery}
              />
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );

  return (
    <>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                className={SIDEBAR_ACTIVE_PILL}
                data-testid="saved-search-new"
                onClick={() => run("")}
              >
                <Plus aria-hidden="true" />
                <span>{t("organization:search.newSearch")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      {section(t("organization:search.yourSavedSearches"), mine)}
      {teamIds.map((teamId) =>
        section(
          t("organization:search.sharedWithTeam", {
            team: teamName(teamId) ?? t("organization:search.teamFallback"),
          }),
          (searches ?? []).filter(
            (search) => search.scope === "team" && search.teamId === teamId,
          ),
        ),
      )}
      {section(t("organization:search.sharedWithEveryone"), shared)}
    </>
  );
}

function SavedSearchRow({
  item,
  organizationId,
  active,
  onRun,
}: {
  item: SavedSearch;
  organizationId: string;
  active: boolean;
  onRun: () => void;
}) {
  const { t } = useTranslation();
  const remove = useDeleteSavedSearch(organizationId);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const shared = item.scope !== "me";

  const doDelete = async () => {
    try {
      await remove.mutateAsync(item.id);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("organization:search.deleteError"),
      );
    }
  };

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        className={SIDEBAR_ACTIVE_PILL}
        isActive={active}
        onClick={onRun}
        title={item.query}
      >
        <Search aria-hidden="true" />
        <span className="truncate">{item.name}</span>
      </SidebarMenuButton>
      {item.canEdit && (
        <>
          <Menu>
            <MenuTrigger
              render={
                <SidebarMenuAction
                  aria-label={t("organization:search.rowMenu", {
                    name: item.name,
                  })}
                  showOnHover
                />
              }
            >
              <MoreHorizontal aria-hidden="true" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => setEditOpen(true)}>
                <Pencil />
                {t("organization:search.editItem")}
              </MenuItem>
              <MenuItem
                onClick={() => (shared ? setDeleteOpen(true) : void doDelete())}
                variant={shared ? "destructive" : "default"}
              >
                <Trash2 />
                {t("organization:search.deleteItem")}
              </MenuItem>
            </MenuPopup>
          </Menu>
          <Dialog onOpenChange={setEditOpen} open={editOpen}>
            <DialogPopup size="sm">
              <DialogHeader>
                <DialogTitle>
                  {t("organization:search.editSavedSearch")}
                </DialogTitle>
              </DialogHeader>
              <SaveSearchForm
                initial={item}
                onDone={() => setEditOpen(false)}
                organizationId={organizationId}
              />
            </DialogPopup>
          </Dialog>
          {/* Deleting a shared search takes it from everyone; confirm. */}
          <AlertDialog onOpenChange={setDeleteOpen} open={deleteOpen}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("organization:search.deleteSharedTitle")}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("organization:search.deleteSharedDescription", {
                    name: item.name,
                  })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="outline" />}>
                  {t("organization:search.cancel")}
                </AlertDialogClose>
                <Button
                  disabled={remove.isPending}
                  onClick={async () => {
                    await doDelete();
                    setDeleteOpen(false);
                  }}
                >
                  {t("organization:search.deleteConfirm")}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </>
      )}
    </SidebarMenuItem>
  );
}
