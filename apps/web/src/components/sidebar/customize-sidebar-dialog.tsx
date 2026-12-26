import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { cn } from "@/lib/cn";
import {
  HOME_NAV_KEYS,
  mergeNavLayout,
  NAV_ITEM_META,
  type NavItem,
  PERSONAL_NAV_KEYS,
  reorderNavLayout,
  TEAM_NAV_KEYS,
  WORKSPACE_NAV_KEYS,
} from "./nav-layout";
import { useNavLayouts, useSaveNavLayout } from "./use-nav-layout";

/**
 * The Customize Home dialog (KFL-444), after Circle's customize window: drag
 * (or arrow keys on the grip) to reorder, a switch to hide. The rows are
 * grouped like the sidebar, and only pages the organization has are listed.
 * Every change saves immediately.
 */

type Group = { label?: string; keys: readonly string[] };
type Team = { id: string; name: string };

function SortableRow({
  item,
  disabled,
  onToggle,
  movable,
}: {
  item: NavItem;
  movable: boolean;
  disabled: boolean;
  onToggle: (key: string, hidden: boolean) => void;
}) {
  const { t } = useTranslation();
  const meta = NAV_ITEM_META[item.key];
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.key, disabled });
  if (!meta) return null;
  const label = t(meta.labelKey);
  const Icon = meta.icon;
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : undefined,
      }}
      className="flex min-h-8 items-center gap-2 rounded-md border border-border bg-card px-2 text-sm"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={disabled}
        aria-label={t("navigation:sidebar.reorderItem", { name: label })}
        // Hidden, not left out, so the names stay in line.
        className={cn(
          "shrink-0 cursor-grab touch-none text-muted-foreground",
          !movable && "invisible",
        )}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3.5" />
      </Button>
      <Icon
        className={cn("size-4 shrink-0", item.hidden && "opacity-50")}
        aria-hidden="true"
      />
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          item.hidden && "text-muted-foreground",
        )}
      >
        {label}
      </span>
      <Switch
        checked={!item.hidden}
        disabled={disabled}
        onCheckedChange={(visible) => onToggle(item.key, !visible)}
        aria-label={t("navigation:sidebar.showItem", { name: label })}
      />
    </div>
  );
}

function CustomizeList({
  organizationId,
  groups,
  team,
}: {
  organizationId: string;
  groups: Group[];
  team?: Team;
}) {
  const { t } = useTranslation();
  const { data: layouts, isError } = useNavLayouts(organizationId);
  const save = useSaveNavLayout(organizationId, team?.id);
  const layout = mergeNavLayout(
    team ? TEAM_NAV_KEYS : HOME_NAV_KEYS,
    team ? layouts?.teams[team.id] : layouts?.me,
  );
  // Until the saved layout is here, a change would overwrite it with defaults.
  const disabled = !layouts;
  const toggle = (key: string, hidden: boolean) =>
    save.mutate(
      layout.map((item) => (item.key === key ? { ...item, hidden } : item)),
    );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {team
          ? t("navigation:sidebar.customizeTeamNote", { team: team.name })
          : t("navigation:sidebar.customizePersonalNote")}
      </p>
      {(save.isError || (isError && disabled)) && (
        <p role="alert" className="text-xs text-destructive">
          {disabled
            ? t("navigation:sidebar.loadFailed")
            : t("navigation:sidebar.saveFailed")}
        </p>
      )}
      {groups.map(({ label, keys }) => {
        const items = layout.filter((item) => keys.includes(item.key));
        const order = items.map((item) => item.key);
        const dragEnd = ({ active, over }: DragEndEvent) => {
          if (!over || active.id === over.id) return;
          const next = arrayMove(
            order,
            order.indexOf(String(active.id)),
            order.indexOf(String(over.id)),
          );
          save.mutate(reorderNavLayout(layout, next));
        };
        return (
          <DndContext
            key={keys[0]}
            sensors={sensors}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
            onDragEnd={dragEnd}
          >
            {label && (
              <p className="mt-3 mb-1 text-xs text-muted-foreground">{label}</p>
            )}
            <SortableContext
              items={order}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-1">
                {items.map((item) => (
                  <SortableRow
                    key={item.key}
                    item={item}
                    disabled={disabled}
                    movable={items.length > 1}
                    onToggle={toggle}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        );
      })}
      <DialogFooter>
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => save.mutate(null)}
        >
          {t("navigation:sidebar.resetToDefault")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function CustomizeSidebarDialog({
  open,
  onOpenChange,
  ...list
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string;
  groups: Group[];
  team?: Team;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>
            {list.team
              ? t("navigation:sidebar.customizeTeamPages")
              : t("navigation:sidebar.customizeSidebar")}
          </DialogTitle>
        </DialogHeader>
        <CustomizeList {...list} />
      </DialogContent>
    </Dialog>
  );
}

/** The Home header's button for the caller's own sidebar. */
export function CustomizeSidebarButton({
  workEnabled,
}: {
  workEnabled: boolean;
}) {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const [open, setOpen] = useState(false);
  if (!organization) return null;
  const label = t("navigation:sidebar.customizeSidebar");
  return (
    <>
      <Button
        aria-label={label}
        className="shrink-0"
        onClick={() => setOpen(true)}
        size="icon-sm"
        title={label}
        variant="ghost"
      >
        <SlidersHorizontal />
      </Button>
      <CustomizeSidebarDialog
        open={open}
        onOpenChange={setOpen}
        organizationId={organization.id}
        groups={[
          { keys: PERSONAL_NAV_KEYS },
          {
            label: t("navigation:sidebar.workspace"),
            keys: WORKSPACE_NAV_KEYS.filter(
              (key) => workEnabled || key === "overview",
            ),
          },
          { label: t("navigation:sidebar.recent"), keys: ["recent"] },
        ]}
      />
    </>
  );
}
