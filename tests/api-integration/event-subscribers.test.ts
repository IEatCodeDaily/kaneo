import { eq } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { drainEventHandlers } from "../../apps/api/src/events";
// The production entry only. Importing a router or a subscriber module here
// would register the handlers itself and hide a missing import in the entry.
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

beforeEach(resetTestDatabase);

it("records one activity and one notification when a task is assigned on creation", async () => {
  const author = await createOrganizationMember({ role: "owner" });
  const assignee = await createOrganizationMember();
  await db.insert(schema.organizationMemberTable).values({
    organizationId: author.organization.id,
    userId: assignee.user.id,
    role: "member",
    joinedAt: new Date(),
  });
  const { board } = await createBoardFixture({
    organizationId: author.organization.id,
  });

  mockAuthenticatedSession(author.user);
  const response = await createApp().app.request(`/api/task/${board.id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Assigned on creation",
      description: "",
      priority: "medium",
      status: "to-do",
      userId: assignee.user.id,
    }),
  });
  expect(response.status).toBe(200);
  const task = (await response.json()) as { id: string };
  await drainEventHandlers();

  const activities = await db
    .select()
    .from(schema.activityTable)
    .where(eq(schema.activityTable.taskId, task.id));
  expect.soft(activities).toHaveLength(1);
  expect
    .soft(activities[0])
    .toMatchObject({ type: "created", userId: author.user.id });

  const notifications = await db
    .select()
    .from(schema.notificationTable)
    .where(eq(schema.notificationTable.resourceId, task.id));
  expect.soft(notifications).toHaveLength(1);
  expect
    .soft(notifications[0])
    .toMatchObject({ type: "task_created", userId: assignee.user.id });
});
