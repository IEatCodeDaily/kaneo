import { useLocation } from "@tanstack/react-router";
import { SquarePen } from "lucide-react";
import { lazy, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useBoardSlug } from "@/hooks/use-board-slug";

/**
 * Lazy by design (KFL-86): this component is part of the layout rendered on
 * every route, and a static import here dragged the whole create-task modal
 * tree (~23 KB min) into the entry chunk.
 */
const CreateTaskModal = lazy(
  () => import("@/components/shared/modals/create-task-modal"),
);

export function CreateTicketButton() {
  const { t } = useTranslation();
  const [createOpen, setCreateOpen] = useState(false);
  const { pathname } = useLocation();
  const { boardId } = useBoardSlug();
  const isBacklog = pathname.endsWith("/backlog");
  const label = t("navigation:commandPalette.createTask");

  return (
    <>
      <Button
        aria-label={label}
        className="shrink-0"
        onClick={() => setCreateOpen(true)}
        size="icon-sm"
        title={label}
        variant="ghost"
      >
        <SquarePen />
      </Button>
      <CreateTaskModal
        boardId={boardId}
        onClose={() => setCreateOpen(false)}
        open={createOpen}
        status={isBacklog ? "planned" : undefined}
      />
    </>
  );
}
