import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { taskFollowerTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A6 wire contract (KFL-438, D1 evidence conversion): task
 * (28 routes). Every case states its expected answer itself — explicit
 * status, body and the x-kaneo-face / content-type headers — with writes
 * read back from the database and volatile ids and timestamps checked by
 * type. The marker assertion is the guard against fall-through
 * degeneration.
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const seedTask = async (
  boardId: string,
  columnId: string,
  userId: string,
  overrides?: Partial<{
    title: string;
    status: string;
    priority: string;
    number: number;
    position: number;
    description: string;
  }>,
) => {
  const [row] = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      columnId,
      userId,
      title: overrides?.title ?? "Seed task",
      description: overrides?.description ?? "Seeded description",
      status: overrides?.status ?? "to-do",
      priority: overrides?.priority ?? "low",
      number: overrides?.number ?? 1,
      position: overrides?.position ?? 0,
    })
    .returning();
  return row;
};

const readTask = async (id: string) => {
  const rows = await db
    .select()
    .from(schema.taskTable)
    .where(eq(schema.taskTable.id, id))
    .limit(1);
  return rows[0];
};

/**
 * Whole-body expectation helper: ids and timestamps are pinned by type
 * (expect.any(String)), every other field by value.
 */
const volatile = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, expect.any(String)]));

/** A task row as the API answers it, whole (21 fields). */
const taskRow = (expected: {
  id?: string;
  boardId: string;
  position: number;
  number: number;
  userId: string | null;
  title: string;
  description: string;
  descriptionHistory: unknown[];
  status: string;
  columnId: string;
  priority: string;
  milestoneId?: string | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
}) => ({
  id: expected.id ?? expect.any(String),
  boardId: expected.boardId,
  position: expected.position,
  number: expected.number,
  userId: expected.userId,
  teamId: null,
  title: expected.title,
  description: expected.description,
  descriptionHistory: expected.descriptionHistory,
  status: expected.status,
  columnId: expected.columnId,
  priority: expected.priority,
  milestoneId: expected.milestoneId ?? null,
  archivedAt: expected.archivedAt ?? null,
  archivedBy: expected.archivedBy ?? null,
  deletedAt: expected.deletedAt ?? null,
  deletedBy: expected.deletedBy ?? null,
  startDate: expected.startDate ?? null,
  dueDate: expected.dueDate ?? null,
  ...volatile(["createdAt", "updatedAt"]),
});

/** A single-task detail row as getTaskEffect / deleteTaskEffect answers it (25 fields). */
const taskDetailRow = (expected: {
  id: string;
  boardId: string;
  position: number;
  number: number;
  userId: string | null;
  assigneeName: string | null;
  assigneeId: string | null;
  title: string;
  description: string | null;
  descriptionHistory: unknown[];
  status: string;
  priority: string;
  milestoneId?: string | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archivedByName?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
}) => ({
  id: expected.id,
  title: expected.title,
  number: expected.number,
  description: expected.description,
  descriptionHistory: expected.descriptionHistory,
  status: expected.status,
  priority: expected.priority,
  startDate: expected.startDate ?? null,
  dueDate: expected.dueDate ?? null,
  position: expected.position,
  ...volatile(["createdAt", "updatedAt"]),
  archivedAt: expected.archivedAt ?? null,
  archivedBy: expected.archivedBy ?? null,
  archivedByName: expected.archivedByName ?? null,
  userId: expected.userId,
  teamId: null,
  milestoneId: expected.milestoneId ?? null,
  assigneeName: expected.assigneeName,
  assigneeId: expected.assigneeId,
  teamAssigneeName: null,
  boardId: expected.boardId,
  boardArchivedAt: null,
  deletedAt: expected.deletedAt ?? null,
  deletedBy: expected.deletedBy ?? null,
});

describe("API integration: F2-final wave A6 wire parity (task)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("creates a task and mutates every field route", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    const createInit = {
      title: "Created task",
      description: "Created description",
      priority: "low",
      status: "to-do",
      startDate: "2030-01-01T00:00:00.000Z",
      dueDate: "2030-02-01T00:00:00.000Z",
    };
    mockAuthenticatedSession(member.user);
    const effectCreate = await effectFace(
      `/api/task/${board.board.id}`,
      jsonInit("POST", createInit),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectCreate.headers.get("content-type")).toBe("application/json");
    const task = JSON.parse(effectCreateText) as Record<string, unknown>;
    // The whole created row: first task on the board claims number 1 and
    // position 1 in the to-do column; no assignee was requested.
    expect(task).toEqual(
      taskRow({
        boardId: board.board.id,
        position: 1,
        number: 1,
        userId: null,
        title: "Created task",
        description: "Created description",
        descriptionHistory: [],
        status: "to-do",
        columnId: board.columns.todo.id,
        priority: "low",
        startDate: "2030-01-01T00:00:00.000Z",
        dueDate: "2030-02-01T00:00:00.000Z",
      }),
    );
    const persisted = await readTask(String(task.id));
    expect(persisted).toMatchObject({
      title: "Created task",
      description: "Created description",
      priority: "low",
      status: "to-do",
    });

    // Full update (PUT /:id) - boardId and position are required inputs.
    const updateInit = (boardId: string) =>
      jsonInit("PUT", {
        title: "Updated task",
        description: "Updated description",
        priority: "high",
        status: "in-progress",
        boardId,
        position: 3,
        startDate: "2030-01-05T00:00:00.000Z",
        dueDate: "2030-03-01T00:00:00.000Z",
      });
    mockAuthenticatedSession(member.user);
    const effectUpdate = await effectFace(
      `/api/task/${task.id}`,
      updateInit(board.board.id),
    );
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(200);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectUpdateText)).toEqual(
      taskRow({
        id: String(task.id),
        boardId: board.board.id,
        position: 3,
        number: 1,
        userId: null,
        title: "Updated task",
        description: "Updated description",
        descriptionHistory: [],
        status: "in-progress",
        columnId: board.columns.inProgress.id,
        priority: "high",
        startDate: "2030-01-05T00:00:00.000Z",
        dueDate: "2030-03-01T00:00:00.000Z",
      }),
    );

    // Field routes: status, priority, title, description. Each answer is
    // the whole row at that moment, tracked step by step.
    const afterUpdate = taskRow({
      id: String(task.id),
      boardId: board.board.id,
      position: 3,
      number: 1,
      userId: null,
      title: "Updated task",
      description: "Updated description",
      descriptionHistory: [],
      status: "in-progress",
      columnId: board.columns.inProgress.id,
      priority: "high",
      startDate: "2030-01-05T00:00:00.000Z",
      dueDate: "2030-03-01T00:00:00.000Z",
    });
    const fieldCases: Array<{
      label: string;
      path: (id: string) => string;
      body: unknown;
      row: Record<string, unknown>;
    }> = [
      {
        label: "status",
        path: (id) => `/api/task/status/${id}`,
        body: { status: "done" },
        row: {
          ...afterUpdate,
          status: "done",
          columnId: board.columns.done.id,
        },
      },
      {
        label: "priority",
        path: (id) => `/api/task/priority/${id}`,
        body: { priority: "urgent" },
        row: {
          ...afterUpdate,
          priority: "urgent",
          status: "done",
          columnId: board.columns.done.id,
        },
      },
      {
        label: "title",
        path: (id) => `/api/task/title/${id}`,
        body: { title: "Renamed task" },
        row: {
          ...afterUpdate,
          title: "Renamed task",
          priority: "urgent",
          status: "done",
          columnId: board.columns.done.id,
        },
      },
      {
        label: "description",
        path: (id) => `/api/task/description/${id}`,
        body: { description: "New description" },
        // The description route appends the previous text to the history.
        row: {
          ...afterUpdate,
          title: "Renamed task",
          priority: "urgent",
          status: "done",
          columnId: board.columns.done.id,
          description: "New description",
          descriptionHistory: [
            {
              content: "Updated description",
              editedAt: expect.any(String),
              userId: member.user.id,
            },
          ],
        },
      },
    ];
    for (const field of fieldCases) {
      mockAuthenticatedSession(member.user);
      const effectRes = await effectFace(
        field.path(String(task.id)),
        jsonInit("PUT", field.body),
      );
      const effectResText = await effectRes.text();
      expect(effectRes.status, `field route ${field.label}`).toBe(200);
      expect(effectRes.headers.get("x-kaneo-face")).toBe("effect");
      expect(JSON.parse(effectResText), field.label).toEqual(field.row);
    }
    const finalRow = await readTask(String(task.id));
    expect(finalRow).toMatchObject({
      status: "done",
      priority: "urgent",
      title: "Renamed task",
      description: "New description",
    });
  });

  it("due-date, assignee, archived, and following mutations", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );

    // Each mutation's answer is the whole row at that moment (tracked
    // step by step), except follow/unfollow which answer {taskId, following}.
    const base = taskRow({
      id: task.id,
      boardId: board.board.id,
      position: 0,
      number: 1,
      userId: member.user.id,
      title: "Seed task",
      description: "Seeded description",
      descriptionHistory: [],
      status: "to-do",
      columnId: board.columns.todo.id,
      priority: "low",
    });
    const cases: Array<{
      label: string;
      method: string;
      path: (id: string) => string;
      body: (userId: string) => unknown;
      expected: Record<string, unknown>;
      readback?: () => Promise<void>;
    }> = [
      {
        label: "due-date set",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: () => ({ dueDate: "2031-06-15T00:00:00.000Z" }),
        expected: { ...base, dueDate: "2031-06-15T00:00:00.000Z" },
        readback: async () => {
          expect((await readTask(task.id))?.dueDate?.toISOString()).toBe(
            "2031-06-15T00:00:00.000Z",
          );
        },
      },
      {
        label: "due-date empty string clears",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: () => ({ dueDate: "" }),
        expected: { ...base, dueDate: null },
        readback: async () => {
          expect((await readTask(task.id))?.dueDate).toBeNull();
        },
      },
      {
        label: "due-date absent clears",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: () => ({}),
        expected: { ...base, dueDate: null },
        readback: async () => {
          expect((await readTask(task.id))?.dueDate).toBeNull();
        },
      },
      {
        label: "assignee user",
        method: "PUT",
        path: (id) => `/api/task/assignee/${id}`,
        body: (userId) => ({ userId }),
        expected: { ...base, dueDate: null, userId: member.user.id },
        readback: async () => {
          expect((await readTask(task.id))?.userId).toBe(member.user.id);
        },
      },
      {
        label: "assignee empty string unassigns",
        method: "PUT",
        path: (id) => `/api/task/assignee/${id}`,
        body: () => ({ userId: "" }),
        expected: { ...base, dueDate: null, userId: null },
        readback: async () => {
          expect((await readTask(task.id))?.userId).toBeNull();
        },
      },
      {
        label: "archive",
        method: "PUT",
        path: (id) => `/api/task/archived/${id}`,
        body: () => ({ archived: true }),
        expected: {
          ...base,
          dueDate: null,
          userId: null,
          archivedAt: expect.any(String),
          archivedBy: member.user.id,
        },
        readback: async () => {
          expect((await readTask(task.id))?.archivedAt).not.toBeNull();
        },
      },
      {
        label: "unarchive",
        method: "PUT",
        path: (id) => `/api/task/archived/${id}`,
        body: () => ({ archived: false }),
        expected: { ...base, dueDate: null, userId: null },
        readback: async () => {
          expect((await readTask(task.id))?.archivedAt).toBeNull();
        },
      },
      {
        label: "follow",
        method: "PUT",
        path: (id) => `/api/task/following/${id}`,
        body: () => ({ following: true }),
        expected: { taskId: task.id, following: true },
        readback: async () => {
          const followers = await db
            .select()
            .from(taskFollowerTable)
            .where(eq(taskFollowerTable.taskId, task.id))
            .limit(1);
          expect(followers[0]?.userId).toBe(member.user.id);
        },
      },
      {
        label: "unfollow",
        method: "PUT",
        path: (id) => `/api/task/following/${id}`,
        body: () => ({ following: false }),
        expected: { taskId: task.id, following: false },
        readback: async () => {
          const followers = await db
            .select()
            .from(taskFollowerTable)
            .where(eq(taskFollowerTable.taskId, task.id))
            .limit(1);
          expect(followers.length).toBe(0);
        },
      },
    ];

    for (const testCase of cases) {
      mockAuthenticatedSession(member.user);
      const effectRes = await effectFace(
        testCase.path(task.id),
        jsonInit(testCase.method, testCase.body(member.user.id)),
      );
      const effectResText = await effectRes.text();
      expect(effectRes.status, `mutation ${testCase.label}`).toBe(200);
      expect(effectRes.headers.get("x-kaneo-face")).toBe("effect");
      expect(JSON.parse(effectResText), testCase.label).toEqual(
        testCase.expected,
      );
      await testCase.readback?.();
    }
  });

  it("read paths: get, list with filters, my-tasks, parent-candidates, export, trash lists, repo-links, following", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task1 = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
      { title: "First task", number: 1 },
    );
    await seedTask(board.board.id, board.columns.done.id, member.user.id, {
      title: "Second task",
      status: "done",
      priority: "high",
      number: 2,
    });
    const org = member.organization.id;

    mockAuthenticatedSession(member.user);
    const effectGet = await effectFace(`/api/task/${task1.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGet.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectGetText)).toEqual(
      taskDetailRow({
        id: task1.id,
        boardId: board.board.id,
        position: 0,
        number: 1,
        userId: member.user.id,
        assigneeName: member.user.name,
        assigneeId: member.user.id,
        title: "First task",
        description: "Seeded description",
        descriptionHistory: [],
        status: "to-do",
        priority: "low",
      }),
    );

    const listPath = `/api/task/tasks/${board.board.id}?priority=low&sortBy=number&sortOrder=asc&limit=10`;
    const effectList = await effectFace(listPath);
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    // The whole board payload: five on-board buckets (to-do holds the
    // low-priority First task; the high-priority Second task is filtered
    // out by priority=low), three backlog buckets, empty archived/planned
    // lists, and the pagination block.
    const bucket = (
      column: {
        slug: string;
        name: string;
        icon: string | null;
        isFinal: boolean;
        statusType: string;
      },
      tasks: unknown[],
    ) => ({
      id: column.slug,
      slug: column.slug,
      name: column.name,
      icon: column.icon,
      isFinal: column.isFinal,
      statusType: column.statusType,
      tasks,
    });
    const firstBoardTask = {
      id: task1.id,
      title: "First task",
      number: 1,
      status: "to-do",
      priority: "low",
      startDate: null,
      dueDate: null,
      position: 0,
      createdAt: expect.any(String),
      detailVersion: expect.any(String),
      archivedAt: null,
      userId: member.user.id,
      teamId: null,
      milestoneId: null,
      milestoneName: null,
      assigneeName: member.user.name,
      assigneeId: member.user.id,
      assigneeImage: null,
      teamAssigneeName: null,
      boardId: board.board.id,
      boardArchivedAt: null,
      labels: [],
      externalLinks: [],
      repoLinks: [],
      flags: [],
      parentTask: null,
    };
    expect(JSON.parse(effectListText)).toEqual({
      data: {
        id: board.board.id,
        name: board.board.name,
        slug: board.board.slug,
        icon: board.board.icon,
        description: board.board.description,
        isPublic: board.board.isPublic,
        organizationId: member.organization.id,
        defaultAssigneeId: null,
        defaultAssigneeTeamId: null,
        ownerId: null,
        ownerTeamId: null,
        orgPrivilege: null,
        subtaskDepthLimit: 4,
        columns: [
          bucket(board.columns.todo, [firstBoardTask]),
          bucket(board.columns.inProgress, []),
          bucket(board.columns.inReview, []),
          bucket(board.columns.done, []),
          bucket(board.columns.canceled, []),
        ],
        backlogColumns: [
          bucket(board.columns.triage, []),
          bucket(board.columns.planned, []),
          bucket(board.columns.duplicate, []),
        ],
        archivedTasks: [],
        plannedTasks: [],
      },
      pagination: {
        total: 1,
        page: 1,
        pageSize: 10,
        totalPages: 1,
      },
    });

    const myPath = `/api/task/my-tasks?relation=assigned&organizationId=${org}&limit=5&offset=0`;
    const effectMy = await effectFace(myPath);
    const effectMyText = await effectMy.text();
    expect(effectMy.status).toBe(200);
    expect(effectMy.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectMyText)).toEqual([
      {
        id: task1.id,
        title: "First task",
        number: 1,
        status: "to-do",
        priority: "low",
        dueDate: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        boardId: board.board.id,
        boardName: board.board.name,
        boardSlug: board.board.slug,
        boardArchivedAt: null,
        organizationId: member.organization.id,
        columnId: board.columns.todo.id,
        columnName: "To Do",
        columnIcon: null,
        isFinal: false,
        assigneeId: member.user.id,
        assigneeName: "Integration Test User",
        assigneeImage: null,
        teamId: null,
        teamAssigneeName: null,
        milestoneId: null,
        milestoneName: null,
        flagged: false,
        flagName: null,
        flagColor: null,
        flagIcon: null,
        labels: [],
      },
    ]);

    const candidatesPath = `/api/task/parent-candidates/${org}`;
    const effectCandidates = await effectFace(candidatesPath);
    const effectCandidatesText = await effectCandidates.text();
    expect(effectCandidates.status).toBe(200);
    expect(effectCandidates.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectCandidatesText)).toEqual([
      {
        id: task1.id,
        title: "First task",
        number: 1,
        boardId: board.board.id,
        boardName: board.board.name,
        boardSlug: board.board.slug,
      },
      {
        id: expect.any(String),
        title: "Second task",
        number: 2,
        boardId: board.board.id,
        boardName: board.board.name,
        boardSlug: board.board.slug,
      },
    ]);

    const exportPath = `/api/task/export/${board.board.id}`;
    const effectExport = await effectFace(exportPath);
    const effectExportText = await effectExport.text();
    expect(effectExport.status).toBe(200);
    expect(effectExport.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectExport.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectExportText)).toEqual({
      board: {
        name: board.board.name,
        slug: board.board.slug,
        description: board.board.description,
        exportedAt: expect.any(String),
      },
      tasks: [
        {
          title: "First task",
          description: "Seeded description",
          status: "to-do",
          priority: "low",
          dueDate: null,
          startDate: null,
          userId: member.user.id,
        },
        {
          title: "Second task",
          description: "Seeded description",
          status: "done",
          priority: "high",
          dueDate: null,
          startDate: null,
          userId: member.user.id,
        },
      ],
    });

    const trashBoardPath = `/api/task/trash/board/${board.board.id}`;
    const effectTrashBoard = await effectFace(trashBoardPath);
    const effectTrashBoardText = await effectTrashBoard.text();
    expect(effectTrashBoard.status).toBe(200);
    expect(effectTrashBoard.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectTrashBoardText).toBe("[]");

    const trashOrgPath = `/api/task/trash/organization/${org}`;
    const effectTrashOrg = await effectFace(trashOrgPath);
    const effectTrashOrgText = await effectTrashOrg.text();
    expect(effectTrashOrg.status).toBe(200);
    expect(effectTrashOrg.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectTrashOrgText).toBe("[]");

    const linksPath = `/api/task/${task1.id}/repo-links`;
    const effectLinks = await effectFace(linksPath);
    const effectLinksText = await effectLinks.text();
    expect(effectLinks.status).toBe(200);
    expect(effectLinks.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectLinksText).toBe("[]");

    const followingPath = `/api/task/following/${task1.id}`;
    const effectFollowing = await effectFace(followingPath);
    const effectFollowingText = await effectFollowing.text();
    expect(effectFollowing.status).toBe(200);
    expect(effectFollowing.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectFollowingText).toBe('{"following":false}');
  });

  it("move, reorder, import", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const source = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Source E",
    });
    const target = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Target E",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task = await seedTask(
      source.board.id,
      source.columns.todo.id,
      member.user.id,
    );

    // Reorder + import run while the task is still on the source board;
    // the move runs LAST (the reorder core rejects tasks on other boards).
    const reorderInit = (taskId: string) =>
      jsonInit("PATCH", {
        tasks: [{ id: taskId, position: 7, status: "to-do" }],
      });
    mockAuthenticatedSession(member.user);
    const effectReorder = await effectFace(
      `/api/task/reorder/${source.board.id}`,
      reorderInit(task.id),
    );
    const effectReorderText = await effectReorder.text();
    expect(effectReorder.status).toBe(200);
    expect(effectReorder.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectReorderText)).toEqual({
      success: true,
      updatedCount: 1,
    });
    expect((await readTask(task.id))?.position).toBe(7);

    const importInit = jsonInit("POST", {
      tasks: [
        {
          title: "Imported one",
          description: "Imported description",
          status: "to-do",
          priority: "low",
        },
      ],
    });
    mockAuthenticatedSession(member.user);
    const effectImport = await effectFace(
      `/api/task/import/${source.board.id}`,
      importInit,
    );
    expect(effectImport.status).toBe(200);
    expect(effectImport.headers.get("x-kaneo-face")).toBe("effect");
    // The whole import answer: envelope with the imported row (number 2 on
    // the board, default position 0 in the to-do column) and no warnings key.
    expect(JSON.parse(await effectImport.text())).toEqual({
      importedAt: expect.any(String),
      project: {
        id: source.board.id,
        name: source.board.name,
        slug: source.board.slug,
      },
      results: {
        total: 1,
        successful: 1,
        failed: 0,
        tasks: [
          {
            success: true,
            task: taskRow({
              boardId: source.board.id,
              position: 0,
              number: 2,
              userId: null,
              title: "Imported one",
              description: "Imported description",
              descriptionHistory: [],
              status: "to-do",
              columnId: source.columns.todo.id,
              priority: "low",
            }),
          },
        ],
      },
    });
    const imported = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.title, "Imported one"))
      .limit(1);
    expect(imported[0]).toMatchObject({
      boardId: source.board.id,
      description: "Imported description",
      priority: "low",
    });
    // Move runs last: the task is on the source board until now.
    const moveInit = (destinationBoardId: string) =>
      jsonInit("PUT", { destinationBoardId, destinationStatus: "to-do" });
    mockAuthenticatedSession(member.user);
    const effectMove = await effectFace(
      `/api/task/move/${task.id}`,
      moveInit(target.board.id),
    );
    const effectMoveText = await effectMove.text();
    expect(effectMove.status).toBe(200);
    expect(effectMove.headers.get("x-kaneo-face")).toBe("effect");
    // The whole move answer: the wrapped moved row (re-claimed number 1
    // and position 1 on the fresh target board) plus the hop ids.
    expect(JSON.parse(effectMoveText)).toEqual({
      task: taskRow({
        id: task.id,
        boardId: target.board.id,
        position: 1,
        number: 1,
        userId: member.user.id,
        title: "Seed task",
        description: "Seeded description",
        descriptionHistory: [],
        status: "to-do",
        columnId: target.columns.todo.id,
        priority: "low",
      }),
      sourceProjectId: source.board.id,
      destinationBoardId: target.board.id,
    });
    expect((await readTask(task.id))?.boardId).toBe(target.board.id);
  });

  it("trash lifecycle: soft delete, trash lists show it, restore, permanent delete", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    // Two tasks: one stays in trash for the permanent delete, the
    // other comes back out for the restore.
    const purgeTask = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
      { title: "Purge me" },
    );
    const restoreTask = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
      { title: "Restore me", number: 2 },
    );

    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(`/api/task/${purgeTask.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    // deleteTaskEffect returns the pre-delete getTaskEffect snapshot while
    // stamping deletedAt/deletedBy in the database.
    expect(JSON.parse(effectDeleteText)).toEqual(
      taskDetailRow({
        id: purgeTask.id,
        boardId: board.board.id,
        position: 0,
        number: 1,
        userId: member.user.id,
        assigneeName: member.user.name,
        assigneeId: member.user.id,
        title: "Purge me",
        description: "Seeded description",
        descriptionHistory: [],
        status: "to-do",
        priority: "low",
      }),
    );
    expect((await readTask(purgeTask.id))?.deletedAt).not.toBeNull();

    mockAuthenticatedSession(member.user);
    const effectDelete2 = await effectFace(`/api/task/${restoreTask.id}`, {
      method: "DELETE",
    });
    expect(effectDelete2.status).toBe(200);

    mockAuthenticatedSession(member.user);
    const effectTrashList = await effectFace(
      `/api/task/trash/board/${board.board.id}`,
    );
    const effectTrashListText = await effectTrashList.text();
    expect(effectTrashList.status).toBe(200);
    expect(effectTrashList.headers.get("x-kaneo-face")).toBe("effect");
    // The trash list rows are the 14-field summary shape, newest
    // deletedAt first (restoreTask was deleted after purgeTask).
    expect(JSON.parse(effectTrashListText)).toEqual([
      {
        id: restoreTask.id,
        title: "Restore me",
        number: 2,
        description: "Seeded description",
        status: "to-do",
        priority: "low",
        position: 0,
        createdAt: expect.any(String),
        boardId: board.board.id,
        userId: member.user.id,
        deletedAt: expect.any(String),
        deletedBy: member.user.id,
        deletedByName: "Integration Test User",
        boardName: board.board.name,
      },
      {
        id: purgeTask.id,
        title: "Purge me",
        number: 1,
        description: "Seeded description",
        status: "to-do",
        priority: "low",
        position: 0,
        createdAt: expect.any(String),
        boardId: board.board.id,
        userId: member.user.id,
        deletedAt: expect.any(String),
        deletedBy: member.user.id,
        deletedByName: "Integration Test User",
        boardName: board.board.name,
      },
    ]);

    mockAuthenticatedSession(member.user);
    const effectRestore = await effectFace(
      `/api/task/trash/${restoreTask.id}/restore`,
      jsonInit("POST", {}),
    );
    const effectRestoreText = await effectRestore.text();
    expect(effectRestore.status).toBe(200);
    expect(effectRestore.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectRestoreText)).toEqual(
      taskRow({
        id: restoreTask.id,
        boardId: board.board.id,
        position: 0,
        number: 2,
        userId: member.user.id,
        title: "Restore me",
        description: "Seeded description",
        descriptionHistory: [],
        status: "to-do",
        columnId: board.columns.todo.id,
        priority: "low",
      }),
    );
    expect((await readTask(restoreTask.id))?.deletedAt).toBeNull();

    mockAuthenticatedSession(member.user);
    const effectPurge = await effectFace(`/api/task/trash/${purgeTask.id}`, {
      method: "DELETE",
    });
    const effectPurgeText = await effectPurge.text();
    expect(effectPurge.status).toBe(200);
    expect(effectPurge.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPurgeText)).toEqual(
      taskRow({
        id: purgeTask.id,
        boardId: board.board.id,
        position: 0,
        number: 1,
        userId: member.user.id,
        title: "Purge me",
        description: "Seeded description",
        descriptionHistory: [],
        status: "to-do",
        columnId: board.columns.todo.id,
        priority: "low",
        deletedAt: expect.any(String),
        deletedBy: member.user.id,
      }),
    );
    const rows = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, purgeTask.id))
      .limit(1);
    expect(rows.length).toBe(0);
  });

  it("image upload: presign, finalize insert + wrong-key 400", async () => {
    process.env.S3_ENDPOINT = "https://storage.example.test";
    process.env.S3_BUCKET = "test-bucket";
    process.env.S3_ACCESS_KEY_ID = "test-access-key";
    process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
    delete process.env.S3_KEY_PREFIX;
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );

    // presign: the storage client never round-trips in the test env, so
    // the face is the locally-built presign payload.
    const presignInit = jsonInit("PUT", {
      filename: "shot.png",
      contentType: "image/png",
      size: 1024,
      surface: "description",
    });
    mockAuthenticatedSession(member.user);
    const effectPresign = await effectFace(
      `/api/task/image-upload/${task.id}`,
      presignInit,
    );
    const effectPresignText = await effectPresign.text();
    expect(effectPresign.status).toBe(200);
    expect(effectPresign.headers.get("x-kaneo-face")).toBe("effect");
    const presigned = JSON.parse(effectPresignText) as {
      key: string;
      uploadUrl: string;
      headers: Record<string, string>;
    };
    // The whole answer is {key, uploadUrl, headers}; key/uploadUrl embed the
    // environment (storage endpoint, uuid path), so they are pinned by type
    // plus the task-context structure of the key.
    expect(presigned).toEqual({
      key: expect.any(String),
      uploadUrl: expect.any(String),
      headers: { "Content-Type": "image/png" },
    });
    expect(presigned.key).toContain(`task/${task.id}/`);

    // finalize: key must embed the task context. Wrong key -> 400.
    const badKeyInit = jsonInit("POST", {
      key: "totally/wrong/path/image.png",
      filename: "shot.png",
      contentType: "image/png",
      size: 1024,
      surface: "description",
    });
    mockAuthenticatedSession(member.user);
    const effectBadKey = await effectFace(
      `/api/task/image-upload/${task.id}/finalize`,
      badKeyInit,
    );
    const effectBadKeyText = await effectBadKey.text();
    expect(effectBadKey.status).toBe(400);
    expect(effectBadKey.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectBadKeyText).toBe(
      "Image upload key does not match the task context.",
    );

    // finalize success: inserts the asset, returns {id, url}.
    const key = `organization/${member.organization.id}/board/${board.board.id}/task/${task.id}/descriptions/final.png`;
    const finalizeInit = (k: string) =>
      jsonInit("POST", {
        key: k,
        filename: "final.png",
        contentType: "image/png",
        size: 2048,
        surface: "description",
      });
    mockAuthenticatedSession(member.user);
    const effectFinalize = await effectFace(
      `/api/task/image-upload/${task.id}/finalize`,
      finalizeInit(key),
    );
    const effectFinalizeText = await effectFinalize.text();
    expect(effectFinalize.status).toBe(200);
    expect(effectFinalize.headers.get("x-kaneo-face")).toBe("effect");
    const finalized = JSON.parse(effectFinalizeText) as {
      id: string;
      url: string;
    };
    // The whole answer is {id, url}; the url embeds the environment's API
    // origin, so it is pinned by type plus its /asset/<id> structure.
    expect(finalized).toEqual({
      id: expect.any(String),
      url: expect.any(String),
    });
    expect(finalized.url.endsWith(`/asset/${finalized.id}`)).toBe(true);
    const asset = await db
      .select()
      .from(schema.assetTable)
      .where(eq(schema.assetTable.id, finalized.id))
      .limit(1);
    expect(asset[0]).toMatchObject({
      id: finalized.id,
      createdBy: member.user.id,
      objectKey: key,
      filename: "final.png",
      size: 2048,
    });
  });

  it("bulk: updateStatus + archive without value + guards", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession, mockAnonymousSession } = await import(
      "../helpers/auth"
    );
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );

    mockAuthenticatedSession(member.user);
    const effectBulk = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", {
        taskIds: [task.id],
        operation: "updateStatus",
        value: "done",
      }),
    );
    const effectBulkText = await effectBulk.text();
    expect(effectBulk.status).toBe(200);
    expect(effectBulk.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectBulkText)).toEqual({
      success: true,
      updatedCount: 1,
    });
    expect((await readTask(task.id))?.status).toBe("done");

    mockAuthenticatedSession(member.user);
    const effectArchive = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [task.id], operation: "archive" }),
    );
    const effectArchiveText = await effectArchive.text();
    expect(effectArchive.status).toBe(200);
    expect(effectArchive.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectArchiveText)).toEqual({
      success: true,
      updatedCount: 1,
    });
    expect((await readTask(task.id))?.archivedAt).not.toBeNull();

    // value-required guard: updateAssignee without a value is 400.
    mockAuthenticatedSession(member.user);
    const effectGuard = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [task.id], operation: "updateAssignee" }),
    );
    const effectGuardText = await effectGuard.text();
    expect(effectGuard.status).toBe(400);
    expect(effectGuard.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGuardText).toBe("Value is required for this operation");

    // anonymous bulk is 401.
    mockAnonymousSession();
    const effectAnon = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [task.id], operation: "delete" }),
    );
    const effectAnonText = await effectAnon.text();
    expect(effectAnon.status).toBe(401);
    expect(effectAnon.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectAnonText).toBe("Unauthorized");
  });

  it("failure faces: 403 outsider, validation 400, malformed JSON, org-resolution 400, unknown task via query fallback", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const foreign = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const foreignBoard = await createBoardFixture({
      organizationId: foreign.organization.id,
    });
    const { mockAuthenticatedSession, mockAnonymousSession } = await import(
      "../helpers/auth"
    );
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );
    const foreignTask = await seedTask(
      foreignBoard.board.id,
      foreignBoard.columns.todo.id,
      foreign.user.id,
    );

    // Outsider: member against the foreign org's task.
    mockAuthenticatedSession(member.user);
    const effectForeign = await effectFace(`/api/task/${foreignTask.id}`);
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );

    // Validation face: missing title and status on create.
    mockAuthenticatedSession(member.user);
    const invalidCreateBody = {
      description: "no title",
      priority: "low",
    };
    const validationInit = jsonInit("POST", invalidCreateBody);
    const effectValidation = await effectFace(
      `/api/task/${board.board.id}`,
      validationInit,
    );
    const effectValidationText = await effectValidation.text();
    expect(effectValidation.status).toBe(400);
    expect(effectValidation.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectValidation.headers.get("content-type")).toBe(
      "application/json",
    );
    expect(JSON.parse(effectValidationText)).toEqual({
      data: invalidCreateBody,
      error: [
        {
          kind: "schema",
          type: "object",
          expected: '"title"',
          received: "undefined",
          message: 'Invalid key: Expected "title" but received undefined',
          path: [
            {
              type: "object",
              origin: "key",
              input: invalidCreateBody,
              key: "title",
            },
          ],
        },
        {
          kind: "schema",
          type: "object",
          expected: '"status"',
          received: "undefined",
          message: 'Invalid key: Expected "status" but received undefined',
          path: [
            {
              type: "object",
              origin: "key",
              input: invalidCreateBody,
              key: "status",
            },
          ],
        },
      ],
      success: false,
    });

    // Malformed JSON face.
    mockAuthenticatedSession(member.user);
    const malformedInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    };
    const effectMalformed = await effectFace(
      `/api/task/${board.board.id}`,
      malformedInit,
    );
    const effectMalformedText = await effectMalformed.text();
    expect(effectMalformed.status).toBe(400);
    expect(effectMalformed.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectMalformedText).toBe("Malformed JSON in request body");

    // Org-resolution face: unknown board id.
    mockAuthenticatedSession(member.user);
    const effectUnknownBoard = await effectFace(
      `/api/task/tasks/${randomUUID()}`,
    );
    const effectUnknownBoardText = await effectUnknownBoard.text();
    expect(effectUnknownBoard.status).toBe(400);
    expect(effectUnknownBoard.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectUnknownBoardText).toBe(
      "Organization ID could not be determined",
    );

    // Query fallback: unknown task id + valid organizationId query reaches
    // the core's 404 (the fromTask fallback).
    mockAuthenticatedSession(member.user);
    const effectFallback = await effectFace(
      `/api/task/${randomUUID()}?organizationId=${member.organization.id}`,
    );
    const effectFallbackText = await effectFallback.text();
    expect(effectFallback.status).toBe(404);
    expect(effectFallback.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectFallbackText).toBe("Resource not found");

    // Anonymous read is 401.
    mockAnonymousSession();
    const effectAnon = await effectFace(`/api/task/${task.id}`);
    const effectAnonText = await effectAnon.text();
    expect(effectAnon.status).toBe(401);
    expect(effectAnon.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectAnonText).toBe("Unauthorized");
  });

  it("mount: unknown shapes are the 404 miss face with no marker", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Group root has no route.
    mockAuthenticatedSession(member.user);
    const effectRoot = await effectFace("/api/task");
    const effectRootText = await effectRoot.text();
    expect(effectRoot.status).toBe(404);
    expect(effectRoot.headers.get("x-kaneo-face")).toBeNull();
    expect(effectRootText).toBe("404 Not Found");
    expect(effectRoot.headers.get("content-type")).toBe(
      "text/plain; charset=UTF-8",
    );

    // Adversarial ;junk suffix: the effect matcher must reject it; an
    // UNSAFE method proves no bypass (the dispatcher would answer an
    // unmarked 500 if the path leaked).
    const sneakyInit = jsonInit("POST", {
      title: "Sneaky",
      description: "Sneaky",
      priority: "low",
      status: "to-do",
    });
    const effectSneaky = await effectFace(
      `/api/task/${board.board.id};junk`,
      sneakyInit,
    );
    const effectSneakyText = await effectSneaky.text();
    // Difference 3 (C1b): `;` ids are routing misses on the fetch path.
    // Neither writes anything.
    expect(effectSneaky.status).toBe(404);
    expect(effectSneakyText).toBe("404 Not Found");
    expect(effectSneaky.headers.get("x-kaneo-face")).toBeNull();
  });
});
