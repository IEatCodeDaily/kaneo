-- KFL-447: a board belongs to a person, a team, or (both empty) the organization.
ALTER TABLE "board"
ADD COLUMN IF NOT EXISTS "owner_id" text
REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
--> statement-breakpoint
ALTER TABLE "board"
ADD COLUMN IF NOT EXISTS "owner_team_id" text
REFERENCES "team" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
--> statement-breakpoint
ALTER TABLE "board" DROP CONSTRAINT IF EXISTS "board_one_owner_check";
--> statement-breakpoint
ALTER TABLE "board"
ADD CONSTRAINT "board_one_owner_check"
CHECK ("owner_id" IS NULL OR "owner_team_id" IS NULL);
--> statement-breakpoint
-- Tickets that have nobody today count as alerted, or the first run would send
-- an alert for each of them.
INSERT INTO "task_reminder_sent" ("id", "task_id", "reminder_type")
SELECT 'unassigned-' || "id", "id", 'unassigned' FROM "task"
WHERE "assignee_id" IS NULL AND "team_assignee_id" IS NULL
ON CONFLICT DO NOTHING;
