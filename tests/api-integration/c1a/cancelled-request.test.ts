// @sentry/bun is aliased to tests/api-integration/mocks/sentry.ts by
// vitest.integration.config.ts.
import * as Sentry from "@sentry/bun";
import { eq, sql } from "drizzle-orm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { mockAuthenticatedSession } from "../helpers/auth";
import {
  ensureTestDatabaseMigrated,
  resetTestDatabase,
} from "../helpers/database";
import { bothFaces } from "../helpers/faces";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * KFL-441: a request the browser cancels is not a failure. It is not logged or
 * reported, and a write that already started still finishes.
 */

const waitingOnLock = async () => {
  const { rows } = await db.execute(sql`
    select 1 from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`);
  return rows.length;
};

describe("API integration: cancelled requests", () => {
  beforeAll(ensureTestDatabaseMigrated);
  beforeEach(async () => {
    await resetTestDatabase();
    vi.mocked(Sentry.captureException).mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const [name, face] of bothFaces()) {
    it.each(["GET", "PUT"])(
      `${name}: a cancelled %s is not reported`,
      async (method) => {
        const member = await createOrganizationMember();
        mockAuthenticatedSession(member.user);
        const [label] = await db
          .insert(schema.labelTable)
          .values({
            name: "before",
            color: "#111111",
            organizationId: member.organization.id,
          })
          .returning();
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        const browser = new AbortController();

        // Hold the table so the request is certainly in progress when cancelled.
        let answer: Promise<Response> | undefined;
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`lock table ${schema.labelTable} in access exclusive mode`,
          );
          answer = face(`/api/label/${label.id}`, {
            method,
            signal: browser.signal,
            ...(method === "PUT" && {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ name: "after", color: "#222222" }),
            }),
          });
          await vi.waitFor(async () => expect(await waitingOnLock()).toBe(1), {
            timeout: 10_000,
          });
          browser.abort();
          // Never wait for good: an answer that needs the lock would hang here.
          await Promise.race([
            answer,
            new Promise((resolve) => setTimeout(resolve, 2_000)),
          ]);
        });

        expect((await answer)?.status).toBe(499);
        expect(errors).not.toHaveBeenCalled();
        expect(Sentry.captureException).not.toHaveBeenCalled();

        if (method === "PUT") {
          await vi.waitFor(async () => {
            const [row] = await db
              .select()
              .from(schema.labelTable)
              .where(eq(schema.labelTable.id, label.id));
            expect(row?.name).toBe("after");
          });
        }
      },
    );
  }
});
