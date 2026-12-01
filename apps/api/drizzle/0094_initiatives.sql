CREATE TABLE IF NOT EXISTS "initiative" (
  "id" text PRIMARY KEY,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "objective" text NOT NULL,
  "success_criteria" text NOT NULL,
  "owner_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "lead_team_id" text REFERENCES "team" ("id") ON DELETE SET NULL,
  "icon" text,
  "color" text,
  "priority" text,
  "target_date" text,
  "status" text DEFAULT 'planned' NOT NULL,
  "org_privilege" text,
  "archived_at" timestamp,
  "archived_by" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_by" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "initiative_org_id_unique" UNIQUE ("organization_id", "id"),
  CONSTRAINT "initiative_status_check" CHECK ("status" IN ('planned', 'active', 'completed', 'canceled'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "initiative_org_archived_idx" ON "initiative" ("organization_id", "archived_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "initiative_slug" (
  "organization_id" text NOT NULL,
  "initiative_id" text NOT NULL,
  "slug" text NOT NULL,
  CONSTRAINT "initiative_slug_org_slug_unique" UNIQUE ("organization_id", "slug"),
  FOREIGN KEY ("organization_id", "initiative_id") REFERENCES "initiative" ("organization_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "initiative_project" (
  "organization_id" text NOT NULL,
  "initiative_id" text NOT NULL,
  "project_id" text PRIMARY KEY,
  "added_at" timestamp DEFAULT now() NOT NULL,
  "added_by" text REFERENCES "user" ("id") ON DELETE SET NULL,
  FOREIGN KEY ("organization_id", "initiative_id") REFERENCES "initiative" ("organization_id", "id") ON DELETE CASCADE,
  FOREIGN KEY ("organization_id", "project_id") REFERENCES "project" ("organization_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "initiative_project_parent_idx" ON "initiative_project" ("initiative_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "initiative_update" (
  "id" text PRIMARY KEY,
  "initiative_id" text NOT NULL REFERENCES "initiative" ("id") ON DELETE CASCADE,
  "author_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "content" text NOT NULL,
  "health" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "initiative_update_health_check" CHECK ("health" IN ('on-track', 'at-risk', 'off-track'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "initiative_update_parent_created_idx" ON "initiative_update" ("initiative_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "initiative_resource" (
  "id" text PRIMARY KEY,
  "initiative_id" text NOT NULL REFERENCES "initiative" ("id") ON DELETE CASCADE,
  "board_id" text REFERENCES "board" ("id") ON DELETE CASCADE,
  "repo_id" text REFERENCES "repo" ("id") ON DELETE CASCADE,
  "table_id" text REFERENCES "data_table" ("id") ON DELETE CASCADE,
  "relationship" text NOT NULL,
  "note" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "created_by" text REFERENCES "user" ("id") ON DELETE SET NULL,
  CONSTRAINT "initiative_resource_board_unique" UNIQUE ("initiative_id", "board_id"),
  CONSTRAINT "initiative_resource_repo_unique" UNIQUE ("initiative_id", "repo_id"),
  CONSTRAINT "initiative_resource_table_unique" UNIQUE ("initiative_id", "table_id"),
  CONSTRAINT "initiative_resource_one_target" CHECK (num_nonnulls("board_id", "repo_id", "table_id") = 1),
  CONSTRAINT "initiative_resource_relationship_check" CHECK ("relationship" IN ('context', 'supporting'))
);
--> statement-breakpoint
ALTER TABLE "resource_grant" DROP CONSTRAINT IF EXISTS "resource_grant_resource_type_check";
--> statement-breakpoint
ALTER TABLE "resource_grant" ADD CONSTRAINT "resource_grant_resource_type_check"
  CHECK ("resource_type" IN ('board', 'repo', 'table', 'project', 'initiative'));
