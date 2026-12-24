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
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A6 wire contract (KFL-438, D1 evidence conversion): task
 * (28 routes). Every case states its expected answer itself — explicit
 * status, body and the x-kaneo-face / content-type headers — with writes
 * read back from the database and volatile ids and timestamps checked by
 * type. The marker assertion is the guard against fall-through
 * degeneration. While Hono still exists, each case also proves the written
 * values are what the legacy Hono face answers (honoProof); that proof
 * block goes with Hono in D1's removal commit.
 */

const VOLATILE = [
  "id",
  "boardId",
  "columnId",
  "userId",
  "teamId",
  "organizationId",
  "createdAt",
  "updatedAt",
  "deletedAt",
  "taskId",
  "assigneeId",
  "editedAt",
  "archivedAt",
  "archivedBy",
  "trashedAt",
  "deletedBy",
  "restoredAt",
  "sourceProjectId",
  "sourceBoardId",
  "destinationBoardId",
  "slug",
  "boardSlug",
  "detailVersion",
  "importedAt",
  "exportedAt",
] as const;

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * D1 proof step (deleted with Hono): the legacy face must answer the same
 * status, headers and body (volatile values normalized away) as the
 * explicit expectations asserted on the Effect face. Returns the legacy
 * answer so a case can chain a follow-up proof call off it.
 */
async function honoProof(
  path: string,
  init: RequestInit | undefined,
  effect: Response,
  effectText: string,
  volatileFields: readonly string[] = VOLATILE,
): Promise<{ status: number; text: string }> {
  const hono = await honoFace(path, init);
  const honoText = await hono.text();
  expect(hono.status, `status vs legacy for ${path}`).toBe(effect.status);
  expect(sortedHeaders(hono)).toBe(sortedHeaders(effect));
  expect(normalizeBody(volatileFields)(honoText)).toBe(
    normalizeBody(volatileFields)(effectText),
  );
  return { status: hono.status, text: honoText };
}

/** Volatile values (ids, timestamps) are pinned by type, not by value. */
const expectVolatileFields = (
  row: Record<string, unknown>,
  fields: readonly string[],
) => {
  for (const field of fields) {
    expect(typeof row[field], `${field} must serialize as a string`).toBe(
      "string",
    );
  }
};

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

describe("API integration: F2-final wave A6 wire parity (task)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("creates a task and mutates every field route - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const proofBoard = await createBoardFixture({
      organizationId: proofMember.organization.id,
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
    expect(task).toMatchObject({
      boardId: board.board.id,
      title: "Created task",
      description: "Created description",
      priority: "low",
      status: "to-do",
      startDate: "2030-01-01T00:00:00.000Z",
      dueDate: "2030-02-01T00:00:00.000Z",
    });
    expectVolatileFields(task, ["id", "createdAt", "updatedAt"]);
    const persisted = await readTask(String(task.id));
    expect(persisted).toMatchObject({
      title: "Created task",
      description: "Created description",
      priority: "low",
      status: "to-do",
    });
    mockAuthenticatedSession(proofMember.user);
    const proofCreate = await honoProof(
      `/api/task/${proofBoard.board.id}`,
      jsonInit("POST", createInit),
      effectCreate,
      effectCreateText,
    );
    const proofTaskId = (JSON.parse(proofCreate.text) as { id: string }).id;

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
    expect(JSON.parse(effectUpdateText)).toMatchObject({
      id: task.id,
      title: "Updated task",
      description: "Updated description",
      priority: "high",
      status: "in-progress",
      position: 3,
      startDate: "2030-01-05T00:00:00.000Z",
      dueDate: "2030-03-01T00:00:00.000Z",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/${proofTaskId}`,
      updateInit(proofBoard.board.id),
      effectUpdate,
      effectUpdateText,
    );

    // Field routes: status, priority, title, description.
    const fieldCases: Array<{
      label: string;
      path: (id: string) => string;
      body: unknown;
      expected: Record<string, unknown>;
    }> = [
      {
        label: "status",
        path: (id) => `/api/task/status/${id}`,
        body: { status: "done" },
        expected: { status: "done" },
      },
      {
        label: "priority",
        path: (id) => `/api/task/priority/${id}`,
        body: { priority: "urgent" },
        expected: { priority: "urgent" },
      },
      {
        label: "title",
        path: (id) => `/api/task/title/${id}`,
        body: { title: "Renamed task" },
        expected: { title: "Renamed task" },
      },
      {
        label: "description",
        path: (id) => `/api/task/description/${id}`,
        body: { description: "New description" },
        expected: { description: "New description" },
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
      expect(JSON.parse(effectResText)).toMatchObject({
        id: task.id,
        ...field.expected,
      });
      mockAuthenticatedSession(proofMember.user);
      await honoProof(
        field.path(proofTaskId),
        jsonInit("PUT", field.body),
        effectRes,
        effectResText,
      );
    }
    const finalRow = await readTask(String(task.id));
    expect(finalRow).toMatchObject({
      status: "done",
      priority: "urgent",
      title: "Renamed task",
      description: "New description",
    });
  });

  it("due-date, assignee, archived, and following mutations - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const proofBoard = await createBoardFixture({
      organizationId: proofMember.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );
    const proofTask = await seedTask(
      proofBoard.board.id,
      proofBoard.columns.todo.id,
      proofMember.user.id,
    );

    const cases: Array<{
      label: string;
      method: string;
      path: (id: string) => string;
      body: (userId: string) => unknown;
      expected?: Record<string, unknown>;
      readback?: () => Promise<void>;
      proofReadback?: () => Promise<void>;
    }> = [
      {
        label: "due-date set",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: () => ({ dueDate: "2031-06-15T00:00:00.000Z" }),
        expected: { dueDate: "2031-06-15T00:00:00.000Z" },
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
        expected: { dueDate: null },
        readback: async () => {
          expect((await readTask(task.id))?.dueDate).toBeNull();
        },
      },
      {
        label: "due-date absent clears",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: () => ({}),
        expected: { dueDate: null },
        readback: async () => {
          expect((await readTask(task.id))?.dueDate).toBeNull();
        },
      },
      {
        label: "assignee user",
        method: "PUT",
        path: (id) => `/api/task/assignee/${id}`,
        body: (userId) => ({ userId }),
        expected: { userId: member.user.id },
        readback: async () => {
          expect((await readTask(task.id))?.userId).toBe(member.user.id);
        },
      },
      {
        label: "assignee empty string unassigns",
        method: "PUT",
        path: (id) => `/api/task/assignee/${id}`,
        body: () => ({ userId: "" }),
        expected: { userId: null },
        readback: async () => {
          expect((await readTask(task.id))?.userId).toBeNull();
        },
      },
      {
        label: "archive",
        method: "PUT",
        path: (id) => `/api/task/archived/${id}`,
        body: () => ({ archived: true }),
        readback: async () => {
          expect((await readTask(task.id))?.archivedAt).not.toBeNull();
        },
      },
      {
        label: "unarchive",
        method: "PUT",
        path: (id) => `/api/task/archived/${id}`,
        body: () => ({ archived: false }),
        readback: async () => {
          expect((await readTask(task.id))?.archivedAt).toBeNull();
        },
      },
      {
        label: "follow",
        method: "PUT",
        path: (id) => `/api/task/following/${id}`,
        body: () => ({ following: true }),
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
      if (testCase.expected) {
        expect(JSON.parse(effectResText), testCase.label).toMatchObject({
          id: task.id,
          ...testCase.expected,
        });
      }
      await testCase.readback?.();
      mockAuthenticatedSession(proofMember.user);
      await honoProof(
        testCase.path(proofTask.id),
        jsonInit(testCase.method, testCase.body(proofMember.user.id)),
        effectRes,
        effectResText,
      );
    }
  });

  it("read paths: get, list with filters, my-tasks, parent-candidates, export, trash lists, repo-links, following - both faces", async () => {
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
    expect(JSON.parse(effectGetText)).toMatchObject({
      id: task1.id,
      boardId: board.board.id,
      title: "First task",
      status: "to-do",
      priority: "low",
    });
    await honoProof(
      `/api/task/${task1.id}`,
      undefined,
      effectGet,
      effectGetText,
    );

    const listPath = `/api/task/tasks/${board.board.id}?priority=low&sortBy=number&sortOrder=asc&limit=10`;
    const effectList = await effectFace(listPath);
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    const boardPayload = (
      JSON.parse(effectListText) as {
        data: {
          id: string;
          name: string;
          columns: { tasks: { title: string }[] }[];
        };
      }
    ).data;
    expect(boardPayload.id).toBe(board.board.id);
    expect(boardPayload.name).toBe(board.board.name);
    const titles = boardPayload.columns
      .flatMap((column) => column.tasks)
      .map((row) => row.title);
    expect(titles).toContain("First task");
    expect(titles).not.toContain("Second task");
    await honoProof(listPath, undefined, effectList, effectListText);

    const myPath = `/api/task/my-tasks?relation=assigned&organizationId=${org}&limit=5&offset=0`;
    const effectMy = await effectFace(myPath);
    const effectMyText = await effectMy.text();
    expect(effectMy.status).toBe(200);
    expect(effectMy.headers.get("x-kaneo-face")).toBe("effect");
    const myTasks = JSON.parse(effectMyText) as { id: string }[];
    expect(myTasks.length).toBe(1);
    expect(myTasks[0]?.id).toBe(task1.id);
    await honoProof(myPath, undefined, effectMy, effectMyText);

    const candidatesPath = `/api/task/parent-candidates/${org}`;
    const effectCandidates = await effectFace(candidatesPath);
    const effectCandidatesText = await effectCandidates.text();
    expect(effectCandidates.status).toBe(200);
    expect(effectCandidates.headers.get("x-kaneo-face")).toBe("effect");
    const candidates = JSON.parse(effectCandidatesText) as {
      title: string;
    }[];
    expect(candidates.map((row) => row.title).sort()).toEqual([
      "First task",
      "Second task",
    ]);
    await honoProof(
      candidatesPath,
      undefined,
      effectCandidates,
      effectCandidatesText,
    );

    const exportPath = `/api/task/export/${board.board.id}`;
    const effectExport = await effectFace(exportPath);
    const effectExportText = await effectExport.text();
    expect(effectExport.status).toBe(200);
    expect(effectExport.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectExport.headers.get("content-type")).toBe("application/json");
    const exported = JSON.parse(effectExportText) as {
      board: { name: string; exportedAt: string };
      tasks: { title: string }[];
    };
    expect(exported.board.name).toBe(board.board.name);
    expect(typeof exported.board.exportedAt).toBe("string");
    expect(exported.tasks.map((row) => row.title).sort()).toEqual([
      "First task",
      "Second task",
    ]);
    await honoProof(exportPath, undefined, effectExport, effectExportText, [
      ...VOLATILE,
      "exportedAt",
    ]);

    const trashBoardPath = `/api/task/trash/board/${board.board.id}`;
    const effectTrashBoard = await effectFace(trashBoardPath);
    const effectTrashBoardText = await effectTrashBoard.text();
    expect(effectTrashBoard.status).toBe(200);
    expect(effectTrashBoard.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectTrashBoardText).toBe("[]");
    await honoProof(
      trashBoardPath,
      undefined,
      effectTrashBoard,
      effectTrashBoardText,
    );

    const trashOrgPath = `/api/task/trash/organization/${org}`;
    const effectTrashOrg = await effectFace(trashOrgPath);
    const effectTrashOrgText = await effectTrashOrg.text();
    expect(effectTrashOrg.status).toBe(200);
    expect(effectTrashOrg.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectTrashOrgText).toBe("[]");
    await honoProof(
      trashOrgPath,
      undefined,
      effectTrashOrg,
      effectTrashOrgText,
    );

    const linksPath = `/api/task/${task1.id}/repo-links`;
    const effectLinks = await effectFace(linksPath);
    const effectLinksText = await effectLinks.text();
    expect(effectLinks.status).toBe(200);
    expect(effectLinks.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectLinksText).toBe("[]");
    await honoProof(linksPath, undefined, effectLinks, effectLinksText);

    const followingPath = `/api/task/following/${task1.id}`;
    const effectFollowing = await effectFace(followingPath);
    const effectFollowingText = await effectFollowing.text();
    expect(effectFollowing.status).toBe(200);
    expect(effectFollowing.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectFollowingText).toBe('{"following":false}');
    await honoProof(
      followingPath,
      undefined,
      effectFollowing,
      effectFollowingText,
    );
  });

  it("move, reorder, import - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const source = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Source E",
    });
    const target = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Target E",
    });
    const proofSource = await createBoardFixture({
      organizationId: proofMember.organization.id,
      name: "Source H",
    });
    const proofTarget = await createBoardFixture({
      organizationId: proofMember.organization.id,
      name: "Target H",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task = await seedTask(
      source.board.id,
      source.columns.todo.id,
      member.user.id,
    );
    const proofTask = await seedTask(
      proofSource.board.id,
      proofSource.columns.todo.id,
      proofMember.user.id,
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
    expect(JSON.parse(effectReorderText)).toMatchObject({
      success: true,
      updatedCount: 1,
    });
    expect((await readTask(task.id))?.position).toBe(7);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/reorder/${proofSource.board.id}`,
      reorderInit(proofTask.id),
      effectReorder,
      effectReorderText,
    );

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
    const effectImportText = await effectImport.text();
    expect(effectImport.status).toBe(200);
    expect(effectImport.headers.get("x-kaneo-face")).toBe("effect");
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
    mockAuthenticatedSession(proofMember.user);
    // Proof for the import: status + headers only. The body embeds
    // per-face ids and number sequences too deep to normalize honestly;
    // the persisted row above carries the real assertion.
    const proofImport = await honoFace(
      `/api/task/import/${proofSource.board.id}`,
      importInit,
    );
    expect(proofImport.status).toBe(effectImport.status);
    expect(sortedHeaders(proofImport)).toBe(sortedHeaders(effectImport));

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
    // The move answer wraps the moved task row.
    expect(JSON.parse(effectMoveText).task).toMatchObject({
      id: task.id,
      boardId: target.board.id,
      status: "to-do",
    });
    expect((await readTask(task.id))?.boardId).toBe(target.board.id);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/move/${proofTask.id}`,
      moveInit(proofTarget.board.id),
      effectMove,
      effectMoveText,
    );
  });

  it("trash lifecycle: soft delete, trash lists show it, restore, permanent delete - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const proofBoard = await createBoardFixture({
      organizationId: proofMember.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    // Two tasks per face: one stays in trash for the permanent delete, the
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
    const proofPurge = await seedTask(
      proofBoard.board.id,
      proofBoard.columns.todo.id,
      proofMember.user.id,
      { title: "Purge me" },
    );
    const proofRestore = await seedTask(
      proofBoard.board.id,
      proofBoard.columns.todo.id,
      proofMember.user.id,
      { title: "Restore me", number: 2 },
    );

    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(`/api/task/${purgeTask.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDeleteText)).toMatchObject({ id: purgeTask.id });
    expect((await readTask(purgeTask.id))?.deletedAt).not.toBeNull();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/${proofPurge.id}`,
      { method: "DELETE" },
      effectDelete,
      effectDeleteText,
    );

    mockAuthenticatedSession(member.user);
    const effectDelete2 = await effectFace(`/api/task/${restoreTask.id}`, {
      method: "DELETE",
    });
    expect(effectDelete2.status).toBe(200);
    mockAuthenticatedSession(proofMember.user);
    await effectFace(`/api/task/${proofRestore.id}`, { method: "DELETE" });

    mockAuthenticatedSession(member.user);
    const effectTrashList = await effectFace(
      `/api/task/trash/board/${board.board.id}`,
    );
    const effectTrashListText = await effectTrashList.text();
    expect(effectTrashList.status).toBe(200);
    expect(effectTrashList.headers.get("x-kaneo-face")).toBe("effect");
    const trashed = JSON.parse(effectTrashListText) as { id: string }[];
    expect(trashed.length).toBe(2);
    expect(trashed.map((row) => row.id).sort()).toEqual(
      [purgeTask.id, restoreTask.id].sort(),
    );
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/trash/board/${proofBoard.board.id}`,
      undefined,
      effectTrashList,
      effectTrashListText,
    );

    mockAuthenticatedSession(member.user);
    const effectRestore = await effectFace(
      `/api/task/trash/${restoreTask.id}/restore`,
      jsonInit("POST", {}),
    );
    const effectRestoreText = await effectRestore.text();
    expect(effectRestore.status).toBe(200);
    expect(effectRestore.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectRestoreText)).toMatchObject({ id: restoreTask.id });
    expect((await readTask(restoreTask.id))?.deletedAt).toBeNull();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/trash/${proofRestore.id}/restore`,
      jsonInit("POST", {}),
      effectRestore,
      effectRestoreText,
    );

    mockAuthenticatedSession(member.user);
    const effectPurge = await effectFace(`/api/task/trash/${purgeTask.id}`, {
      method: "DELETE",
    });
    const effectPurgeText = await effectPurge.text();
    expect(effectPurge.status).toBe(200);
    expect(effectPurge.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPurgeText)).toMatchObject({ id: purgeTask.id });
    expect(effectPurgeText).toContain('"deletedAt"');
    const rows = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, purgeTask.id))
      .limit(1);
    expect(rows.length).toBe(0);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/trash/${proofPurge.id}`,
      { method: "DELETE" },
      effectPurge,
      effectPurgeText,
    );
  });

  it("image upload: presign, finalize insert + wrong-key 400 - both faces", async () => {
    process.env.S3_ENDPOINT = "https://storage.example.test";
    process.env.S3_BUCKET = "test-bucket";
    process.env.S3_ACCESS_KEY_ID = "test-access-key";
    process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
    delete process.env.S3_KEY_PREFIX;
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const proofBoard = await createBoardFixture({
      organizationId: proofMember.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );
    const proofTask = await seedTask(
      proofBoard.board.id,
      proofBoard.columns.todo.id,
      proofMember.user.id,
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
    };
    expect(typeof presigned.key).toBe("string");
    expect(typeof presigned.uploadUrl).toBe("string");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/image-upload/${proofTask.id}`,
      presignInit,
      effectPresign,
      effectPresignText,
      [...VOLATILE, "key", "uploadUrl", "url"],
    );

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/image-upload/${proofTask.id}/finalize`,
      badKeyInit,
      effectBadKey,
      effectBadKeyText,
    );

    // finalize success: inserts the asset, returns {id, url}.
    const key = `organization/${member.organization.id}/board/${board.board.id}/task/${task.id}/descriptions/final.png`;
    const proofKey = `organization/${proofMember.organization.id}/board/${proofBoard.board.id}/task/${proofTask.id}/descriptions/final.png`;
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
    expect(typeof finalized.id).toBe("string");
    expect(finalized.url).toContain("/asset/");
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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task/image-upload/${proofTask.id}/finalize`,
      finalizeInit(proofKey),
      effectFinalize,
      effectFinalizeText,
      [...VOLATILE, "key", "url"],
    );
  });

  it("bulk: updateStatus + archive without value + guards - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const proofBoard = await createBoardFixture({
      organizationId: proofMember.organization.id,
    });
    const { mockAuthenticatedSession, mockAnonymousSession } = await import(
      "../helpers/auth"
    );
    const task = await seedTask(
      board.board.id,
      board.columns.todo.id,
      member.user.id,
    );
    const proofTask = await seedTask(
      proofBoard.board.id,
      proofBoard.columns.todo.id,
      proofMember.user.id,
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
    expect(JSON.parse(effectBulkText)).toMatchObject({
      success: true,
      updatedCount: 1,
    });
    expect((await readTask(task.id))?.status).toBe("done");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/task/bulk",
      jsonInit("PATCH", {
        taskIds: [proofTask.id],
        operation: "updateStatus",
        value: "done",
      }),
      effectBulk,
      effectBulkText,
    );

    mockAuthenticatedSession(member.user);
    const effectArchive = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [task.id], operation: "archive" }),
    );
    const effectArchiveText = await effectArchive.text();
    expect(effectArchive.status).toBe(200);
    expect(effectArchive.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectArchiveText)).toMatchObject({ success: true });
    expect((await readTask(task.id))?.archivedAt).not.toBeNull();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [proofTask.id], operation: "archive" }),
      effectArchive,
      effectArchiveText,
    );

    // value-required guard: updateAssignee without a value is 400.
    mockAuthenticatedSession(member.user);
    const effectGuard = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [task.id], operation: "updateAssignee" }),
    );
    const effectGuardText = await effectGuard.text();
    expect(effectGuard.status).toBe(400);
    expect(effectGuard.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGuardText).toContain("Value is required");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/task/bulk",
      jsonInit("PATCH", {
        taskIds: [proofTask.id],
        operation: "updateAssignee",
      }),
      effectGuard,
      effectGuardText,
    );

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
    await honoProof(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [proofTask.id], operation: "delete" }),
      effectAnon,
      effectAnonText,
    );
  });

  it("failure faces: 403 outsider, validation 400, malformed JSON, org-resolution 400, unknown task via query fallback - both faces", async () => {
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
    mockAuthenticatedSession(foreign.user);
    await honoProof(
      `/api/task/${task.id}`,
      undefined,
      effectForeign,
      effectForeignText,
    );

    // Validation face: missing title on create.
    mockAuthenticatedSession(member.user);
    const validationInit = jsonInit("POST", {
      description: "no title",
      priority: "low",
    });
    const effectValidation = await effectFace(
      `/api/task/${board.board.id}`,
      validationInit,
    );
    const effectValidationText = await effectValidation.text();
    expect(effectValidation.status).toBe(400);
    expect(effectValidation.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectValidationText)).toMatchObject({ success: false });
    mockAuthenticatedSession(foreign.user);
    await honoProof(
      `/api/task/${foreignBoard.board.id}`,
      validationInit,
      effectValidation,
      effectValidationText,
    );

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
    mockAuthenticatedSession(foreign.user);
    await honoProof(
      `/api/task/${foreignBoard.board.id}`,
      malformedInit,
      effectMalformed,
      effectMalformedText,
    );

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
    mockAuthenticatedSession(foreign.user);
    await honoProof(
      `/api/task/tasks/${randomUUID()}`,
      undefined,
      effectUnknownBoard,
      effectUnknownBoardText,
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
    mockAuthenticatedSession(foreign.user);
    await honoProof(
      `/api/task/${randomUUID()}?organizationId=${foreign.organization.id}`,
      undefined,
      effectFallback,
      effectFallbackText,
    );

    // Anonymous read is 401.
    mockAnonymousSession();
    const effectAnon = await effectFace(`/api/task/${task.id}`);
    const effectAnonText = await effectAnon.text();
    expect(effectAnon.status).toBe(401);
    expect(effectAnon.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectAnonText).toBe("Unauthorized");
    await honoProof(
      `/api/task/${foreignTask.id}`,
      undefined,
      effectAnon,
      effectAnonText,
    );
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
    // Removed with Hono: the legacy face answers the same miss.
    const honoRoot = await honoFace("/api/task");
    expect(honoRoot.status).toBe(effectRoot.status);
    expect(await honoRoot.text()).toBe(effectRootText);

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
    // Difference 3 (C1b): `;` ids are routing misses on the fetch path; the
    // Hono face keeps its organization-guard 400. Neither writes anything.
    expect(effectSneaky.status).toBe(404);
    expect(effectSneakyText).toBe("404 Not Found");
    expect(effectSneaky.headers.get("x-kaneo-face")).toBeNull();
    // Removed with Hono: the legacy difference.
    const honoSneaky = await honoFace(
      `/api/task/${board.board.id};junk`,
      sneakyInit,
    );
    expect(honoSneaky.status).toBe(400);
    expect(await honoSneaky.text()).toBe(
      "Organization ID could not be determined",
    );
  });
});
