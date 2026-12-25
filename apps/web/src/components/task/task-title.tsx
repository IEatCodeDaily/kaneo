import { Loader2, PencilLine } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Form, FormField } from "@/components/ui/form";
import { useUpdateTaskTitle } from "@/hooks/mutations/task/use-update-task-title";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { cn } from "@/lib/cn";
import { createTaskTitleSaver } from "@/lib/task-title-save";

type TaskTitleProps = {
  taskId: string;
};

export default function TaskTitle({ taskId }: TaskTitleProps) {
  const { t } = useTranslation();
  const { data: task } = useGetTask(taskId);
  const { mutateAsync: updateTaskTitle } = useUpdateTaskTitle();
  const { canManageTasks } = useOrganizationPermission();
  const canEdit = canManageTasks();
  const isInitializedRef = useRef(false);
  const taskRef = useRef(task);
  const updateTaskRef = useRef(updateTaskTitle);
  /*
    #164 optimistic-local-wins: while the user is editing, their own text is
    authoritative. Incoming server titles (background refetch, websocket, a
    rename elsewhere) must not be written into the field under the cursor.
  */
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    taskRef.current = task;
    updateTaskRef.current = updateTaskTitle;
  }, [task, updateTaskTitle]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: taskId is not needed here
  useEffect(() => {
    isInitializedRef.current = false;
  }, [taskId]);

  const form = useForm<{
    title: string;
  }>({
    defaultValues: {
      title: task?.title || "",
    },
  });

  useEffect(() => {
    if (task?.title !== undefined) isInitializedRef.current = true;
  }, [task?.title]);

  // One saver per task: it owns the debounce window and remembers which value
  // is already persisted, so a burst of keystrokes becomes a single write
  // instead of one request (and one activity entry) per character.
  const saver = useMemo(
    () =>
      createTaskTitleSaver({
        initialTitle: taskRef.current?.title ?? "",
        save: async (title: string) => {
          const currentTask = taskRef.current;
          const updateTaskFn = updateTaskRef.current;

          if (!currentTask || !updateTaskFn) return;
          // A late flush must never write this title onto the task the drawer
          // has since navigated to.
          if (currentTask.id !== taskId) return;

          await updateTaskFn({ ...currentTask, title });
        },
        onError: (error) => {
          console.error("Failed to update title:", error);
        },
      }),
    [taskId],
  );

  // #164: subscribe to the saver so the spinner appears while a write is in
  // flight. The saver is deliberately non-React, so this bridges it in.
  const isSaving = useSyncExternalStore(
    saver.subscribe,
    saver.saving,
    () => false,
  );
  // #164: a queued-but-not-yet-sent edit is the "typing" state.
  const hasPendingEdit = useSyncExternalStore(
    saver.subscribe,
    saver.pending,
    () => false,
  );

  /*
    #164 optimistic-local-wins.

    The field used to be bound with `values: { title: task?.title }`, which
    makes react-hook-form re-sync from the server on EVERY render — so a
    background refetch mid-typing replaced the text under the cursor. That is
    the "title changes while the user is editing" report.

    A server title is now adopted only when the user is not editing and there
    is nothing queued or in flight. Local edits always win.
  */
  useEffect(() => {
    if (task?.title === undefined) return;
    if (isEditing || saver.pending() || saver.saving()) return;
    if (form.getValues("title") === task.title) return;
    form.setValue("title", task.title);
  }, [task?.title, isEditing, saver, form]);

  // Adopt server-side titles (initial load, rename from elsewhere) as the
  // baseline so they are not echoed back as a user edit.
  useEffect(() => {
    if (task?.title === undefined) return;
    if (saver.pending()) return;
    if (task.title === saver.saved()) return;
    saver.reset(task.title);
  }, [task?.title, saver]);

  const handleTitleChange = useCallback(
    (value: string) => {
      if (!isInitializedRef.current) return;
      saver.change(value);
    },
    [saver],
  );

  const flushTitle = useCallback(() => {
    void saver.flush();
  }, [saver]);

  useEffect(
    () => () => {
      // Unmount or navigation to another task can happen before the debounce
      // expires. Flush the last keystroke rather than discarding it.
      void saver.flush();
    },
    [saver],
  );

  return (
    <Form {...form}>
      <FormField
        control={form.control}
        name="title"
        render={({ field }) => (
          <div className="flex w-full items-start gap-2">
            {/* A textarea so a long title wraps; it is still one line of text.
                The hidden copy gives it its height in every browser. */}
            <h1
              className="grid min-w-0 flex-1 grid-cols-1 text-xl font-semibold after:invisible after:whitespace-pre-wrap after:wrap-break-word after:content-[attr(data-title)_'_'] after:[grid-area:1/1]"
              data-title={field.value}
            >
              <textarea
                {...field}
                aria-label={t("tasks:sort.fields.title")}
                rows={1}
                placeholder={t("tasks:detail.titlePlaceholder")}
                readOnly={!canEdit}
                className="block w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 text-foreground outline-none [grid-area:1/1] placeholder:text-faint-foreground"
                onChange={(e) => {
                  const { value, selectionEnd } = e.target;
                  const title = value
                    .replace(/\s*\n\s*$/, "")
                    .replace(/\s*\n\s*/g, " ");
                  if (title !== value) {
                    // Written here, or React would move the caret to the end.
                    const caret = title.length - (value.length - selectionEnd);
                    e.target.value = title;
                    e.target.setSelectionRange(caret, caret);
                  }
                  field.onChange(title);
                  handleTitleChange(title);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  // Safari ends a composed word with this code instead.
                  if (e.keyCode === 229) return;
                  e.preventDefault();
                  e.currentTarget.blur();
                }}
                onFocus={() => setIsEditing(true)}
                onBlur={() => {
                  field.onBlur();
                  // #164: editing ends here, so a server title may be adopted
                  // again from this point on.
                  setIsEditing(false);
                  // Leaving the field means the user is done: save now instead of
                  // waiting out the remaining debounce.
                  flushTitle();
                }}
              />
            </h1>
            {/*
              #164: the save is debounced and silent, so a rename felt like it
              might not have registered.

              Round 2 — the user asked for something more intuitive than a bare
              spinner: a small writing icon while they are typing, morphing into
              the spinner once the write actually starts. Both states occupy the
              same slot, and the icons cross-fade so the swap reads as one
              element changing rather than two icons swapping places.
            */}
            <span
              aria-hidden="true"
              className="relative mt-2 size-4 shrink-0"
              data-state={
                isSaving ? "saving" : hasPendingEdit ? "typing" : "idle"
              }
              data-testid="task-title-status"
            >
              <PencilLine
                className={cn(
                  "absolute inset-0 size-4 text-muted-foreground transition-opacity duration-200",
                  hasPendingEdit && !isSaving
                    ? "animate-pulse opacity-100"
                    : "opacity-0",
                )}
                data-testid="task-title-typing"
              />
              <Loader2
                className={cn(
                  "absolute inset-0 size-4 animate-spin text-muted-foreground transition-opacity duration-200",
                  isSaving ? "opacity-100" : "opacity-0",
                )}
                data-testid="task-title-saving"
              />
            </span>
            <span aria-live="polite" className="sr-only">
              {isSaving ? t("tasks:detail.titleSaving") : ""}
            </span>
          </div>
        )}
      />
    </Form>
  );
}
