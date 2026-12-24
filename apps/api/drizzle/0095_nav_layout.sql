CREATE TABLE IF NOT EXISTS "nav_layout" (
  "id" text PRIMARY KEY,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "user_id" text REFERENCES "user" ("id") ON DELETE CASCADE,
  "team_id" text REFERENCES "team" ("id") ON DELETE CASCADE,
  "items" jsonb NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "nav_layout_one_target" CHECK (num_nonnulls("user_id", "team_id") = 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "nav_layout_user_unique" ON "nav_layout" ("organization_id", "user_id") WHERE "team_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "nav_layout_team_unique" ON "nav_layout" ("organization_id", "team_id") WHERE "user_id" IS NULL;
