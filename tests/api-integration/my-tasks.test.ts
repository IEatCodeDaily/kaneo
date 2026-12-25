import { beforeEach, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  flagTypeTable,
  taskFlagTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

beforeEach(resetTestDatabase);

// KFL-448: My Tickets draws the same ticket parts as a board card.
it("sends the flag icon, the assignee's picture and the team's name", async () => {
  const { organization, user } = await createOrganizationMember();
  const { board, columns } = await createBoardFixture({
    organizationId: organization.id,
  });
  await db.update(schema.userTable).set({ image: "https://example.com/a.png" });
  await db.insert(schema.teamTable).values({
    id: "team-1",
    name: "Platform",
    organizationId: organization.id,
    createdAt: new Date(),
  });
  await db
    .insert(schema.teamMemberTable)
    .values({ id: "tm-1", teamId: "team-1", userId: user.id });
  const base = {
    boardId: board.id,
    columnId: columns.todo.id,
    status: "to-do",
  };
  await db.insert(schema.taskTable).values([
    { ...base, id: "mine", title: "Mine", number: 1, userId: user.id },
    { ...base, id: "teams", title: "Team's", number: 2, teamId: "team-1" },
  ]);
  const [flagType] = await db
    .insert(flagTypeTable)
    .values({ boardId: board.id, name: "Stop", color: "#f00", icon: "ban" })
    .returning();
  await db.insert(taskFlagTable).values({
    taskId: "mine",
    flagTypeId: flagType?.id ?? "",
    targetUserId: user.id,
  });

  mockAuthenticatedSession(user);
  const response = await createApp().app.request("/api/task/my-tasks");
  expect(response.status).toBe(200);
  const tasks = (await response.json()) as { id: string }[];
  expect(tasks.find(({ id }) => id === "mine")).toMatchObject({
    assigneeImage: "https://example.com/a.png",
    teamAssigneeName: null,
    flagName: "Stop",
    flagIcon: "ban",
  });
  expect(tasks.find(({ id }) => id === "teams")).toMatchObject({
    assigneeImage: null,
    teamAssigneeName: "Platform",
    flagIcon: null,
  });
});
