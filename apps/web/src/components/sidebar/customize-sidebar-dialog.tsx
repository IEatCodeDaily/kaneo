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
import { GripVertical } from "lucide-react";
import { useEffect } from "react";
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
import { cn } from "@/lib/cn";
import {
  HOME_NAV_KEYS,
  mergeNavLayout,
  NAV_ITEM_META,
  type NavItem,
  TEAM_NAV_KEYS,
} from "./nav-layout";
import { useNavLayoutStore, useNavLayouts } from "./use-nav-layout";

/**
 * The Customize Home dialog (KFL-444), after Circle's customize window: one
 * list, drag (or arrow keys on the grip) to reorder, a switch to hide. Every
 * change saves immediately and shows at once; a failed save rolls the list
 * back and says so.
 */

export type CustomizeScope =
  | { kind: "me" }
  | { kind: "team"; teamId: string; teamName: string };

function SortableRow({
  item,
  onToggle,
}: {
  item: NavItem;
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
  } = useSortable({ id: item.key });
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
        aria-label={t("navigation:sidebar.reorderItem", { name: label })}
        className="shrink-0 cursor-grab touch-none text-muted-foreground"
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
        onCheckedChange={(visible) => onToggle(item.key, !visible)}
        aria-label={t("navigation:sidebar.showItem", { name: label })}
      />
    </div>
  );
}

export function CustomizeSidebarDialog({
  open,
  onOpenChange,
  scope,
  organizationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: CustomizeScope;
  organizationId: string;
}) {
  const { t } = useTranslation();
  const layouts = useNavLayouts(open ? organizationId : undefined);
  const saveMe = useNavLayoutStore((state) => state.saveMe);
  const saveTeam = useNavLayoutStore((state) => state.saveTeam);
  const error = useNavLayoutStore((state) => state.error);
  const clearError = useNavLayoutStore((state) => state.clearError);

  const defaultKeys = scope.kind === "me" ? HOME_NAV_KEYS : TEAM_NAV_KEYS;
  const saved =
    scope.kind === "me"
      ? layouts?.me
      : (layouts?.teams?.[scope.teamId] ?? null);
  const items = mergeNavLayout(defaultKeys, saved);

  const save = (next: NavItem[]) => {
    if (scope.kind === "me") {
      void saveMe(organizationId, next);
    } else {
      void saveTeam(organizationId, scope.teamId, next);
    }
  };
  const toggle = (key: string, hidden: boolean) =>
    save(items.map((item) => (item.key === key ? { ...item, hidden } : item)));
  const dragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = items.findIndex((item) => item.key === active.id);
    const to = items.findIndex((item) => item.key === over.id);
    if (from >= 0 && to >= 0) save(arrayMove(items, from, to));
  };
  const reset = () => {
    if (scope.kind === "me") {
      void saveMe(organizationId, null);
    } else {
      void saveTeam(organizationId, scope.teamId, null);
    }
  };

  const title =
    scope.kind === "me"
      ? t("navigation:sidebar.customizeSidebar")
      : t("navigation:sidebar.customizeTeamPages");
  const note =
    scope.kind === "me"
      ? t("navigation:sidebar.customizePersonalNote")
      : t("navigation:sidebar.customizeTeamNote", { team: scope.teamName });

  useEffect(() => {
    if (open) clearError();
  }, [open, clearError]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        clearError();
        onOpenChange(next);
      }}
    >
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{note}</p>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t("navigation:sidebar.saveFailed")}
          </p>
        )}
        <DndContext
          sensors={sensors}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={dragEnd}
        >
          <SortableContext
            items={items.map((item) => item.key)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-1">
              {items.map((item) => (
                <SortableRow key={item.key} item={item} onToggle={toggle} />
              ))}
            </div>
          </SortableContext>
        </DndContext>
        <DialogFooter>
          <Button variant="outline" onClick={reset}>
            {t("navigation:sidebar.resetToDefault")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
