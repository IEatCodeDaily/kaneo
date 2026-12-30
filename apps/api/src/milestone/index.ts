import * as v from "valibot";

export const milestoneStatusSchema = v.picklist([
  "planned",
  "active",
  "completed",
  "archived",
]);
export const milestoneDueDateSchema = v.pipe(
  v.string(),
  v.regex(/^\d{4}-\d{2}-\d{2}$/, "dueDate must use YYYY-MM-DD"),
);
