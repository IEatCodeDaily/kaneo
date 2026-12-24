CREATE TABLE IF NOT EXISTS "saved_search" (
  "id" text PRIMARY KEY,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "team_id" text REFERENCES "team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "created_by" text REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "name" text NOT NULL,
  "query" text NOT NULL,
  "scope" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "saved_search_scope_check" CHECK ("scope" IN ('me', 'team', 'organization')),
  CONSTRAINT "saved_search_scope_team_check" CHECK (("scope" = 'team') = ("team_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "saved_search_organizationId_idx" ON "saved_search" ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "saved_search_teamId_idx" ON "saved_search" ("team_id");
