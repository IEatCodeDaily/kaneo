import type { FormEvent, ReactNode } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ProjectMilestone } from "@/fetchers/project/get-project-milestones";
import {
  useCompleteProjectMilestone,
  useCreateProjectMilestone,
  useDeleteProjectMilestone,
  useReopenProjectMilestone,
  useUpdateProjectMilestone,
} from "@/hooks/mutations/project/use-project-milestone-mutations";
import type { MilestoneActions } from "./project-view";
import { WriteError } from "./work-form";

/** What a milestone menu can start, and the word for a new one. */
export type MilestoneOn = MilestoneActions & { addMilestone: () => void };

/**
 * Everything a milestone menu starts, for one project: the writes, and the two
 * dialogs they open (the form, and the confirmation before a delete). The
 * overview and the tickets list both draw milestone menus; both use this.
 */
export function useMilestoneActions(projectId: string): {
  on: MilestoneOn;
  dialogs: ReactNode;
} {
  const { t } = useTranslation();
  const create = useCreateProjectMilestone();
  const update = useUpdateProjectMilestone();
  const complete = useCompleteProjectMilestone();
  const reopen = useReopenProjectMilestone();
  const remove = useDeleteProjectMilestone();
  const [form, setForm] = useState<{ current?: ProjectMilestone } | null>(null);
  const [deleting, setDeleting] = useState<ProjectMilestone | null>(null);

  const on: MilestoneOn = {
    addMilestone: () => setForm({}),
    editMilestone: (milestone) => setForm({ current: milestone }),
    completeMilestone: (milestone) =>
      complete.mutate({ projectId, milestoneId: milestone.id }),
    reopenMilestone: (milestone) =>
      reopen.mutate({ projectId, milestoneId: milestone.id }),
    deleteMilestone: (milestone) => setDeleting(milestone),
  };

  const dialogs = (
    <>
      {form && (
        <MilestoneForm
          current={form.current}
          pending={create.isPending || update.isPending}
          error={create.error ?? update.error}
          onClose={() => setForm(null)}
          onSubmit={(fields) => {
            if (form.current)
              update.mutate({
                ...fields,
                projectId,
                milestoneId: form.current.id,
              });
            else create.mutate({ ...fields, projectId });
            setForm(null);
          }}
        />
      )}
      {deleting && (
        <AlertDialog
          open
          onOpenChange={(open) =>
            !open && !remove.isPending && setDeleting(null)
          }
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("projects:milestones.deleteTitle")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t("projects:milestones.deleteDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <WriteError error={remove.error} />
            <AlertDialogFooter>
              <Button
                disabled={remove.isPending}
                variant="outline"
                size="sm"
                render={<AlertDialogClose />}
              >
                {t("work:cancel")}
              </Button>
              <Button
                disabled={remove.isPending}
                size="sm"
                onClick={() => {
                  remove.mutate(
                    { projectId, milestoneId: deleting.id },
                    { onSuccess: () => setDeleting(null) },
                  );
                }}
              >
                {t("projects:milestones.delete")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );

  return { on, dialogs };
}

function MilestoneForm({
  current,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  current?: ProjectMilestone;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSubmit: (fields: {
    name: string;
    description: string | null;
    targetDate: string | null;
    rank: number;
  }) => void;
}) {
  const { t } = useTranslation();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      name: String(form.get("name") ?? "").trim(),
      description: String(form.get("description") ?? "").trim() || null,
      targetDate: String(form.get("targetDate") ?? "") || null,
      rank: Number.parseInt(String(form.get("rank") ?? "0"), 10) || 0,
    });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>
            {current
              ? t("projects:milestones.edit")
              : t("projects:milestones.add")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit}>
          <div className="grid gap-3">
            <label htmlFor="milestone-name" className="grid gap-1 text-sm">
              {t("projects:milestones.name")}
              <Input
                id="milestone-name"
                name="name"
                defaultValue={current?.name}
                required
                maxLength={200}
              />
            </label>
            <label
              htmlFor="milestone-description"
              className="grid gap-1 text-sm"
            >
              {t("projects:milestones.description")}
              <Input
                id="milestone-description"
                name="description"
                defaultValue={current?.description ?? ""}
                maxLength={2000}
              />
            </label>
            <label htmlFor="milestone-target" className="grid gap-1 text-sm">
              {t("projects:milestones.targetDate")}
              <Input
                id="milestone-target"
                name="targetDate"
                type="date"
                defaultValue={current?.targetDate ?? ""}
              />
            </label>
            <label htmlFor="milestone-rank" className="grid gap-1 text-sm">
              {t("projects:milestones.rank")}
              <Input
                id="milestone-rank"
                name="rank"
                type="number"
                min={0}
                defaultValue={current?.rank ?? 0}
              />
            </label>
            <WriteError error={error} />
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={onClose}>
              {t("work:cancel")}
            </Button>
            <Button type="submit" size="sm" loading={pending}>
              {t("work:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
