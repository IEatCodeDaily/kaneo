const MINUTE_MS = 60 * 1000;

export const REMINDER_WINDOW_MINUTES = 10;

/** `task_reminder_sent` type for "the board's owner knows nobody has this". */
export const UNASSIGNED_REMINDER = "unassigned";

export function isReminderDue({
  dueDate,
  leadTimeMinutes,
  now,
}: {
  dueDate: Date;
  leadTimeMinutes: number;
  now: Date;
}) {
  const targetTime = dueDate.getTime() - leadTimeMinutes * MINUTE_MS;
  const elapsedSinceTarget = now.getTime() - targetTime;

  return (
    elapsedSinceTarget >= 0 &&
    elapsedSinceTarget <= REMINDER_WINDOW_MINUTES * MINUTE_MS
  );
}
