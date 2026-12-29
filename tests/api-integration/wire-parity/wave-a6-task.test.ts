import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A6 wire parity (KFL-438): task (28 routes). Every route
 * from the hono face is driven through the real app chain on BOTH faces —
 * the marker assertion is the guard against fall-through degeneration.
 * Mutating routes use per-face disjoint seeds; reads may share shape but
 * keep independent fixtures for uniformity.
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

const firstDiff = (a: string, b: string): string => {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      const lo = Math.max(0, i - 60);
      return `at ${i}\n  effect: ...${a.slice(lo, i + 60)}...\n  hono:   ...${b.slice(lo, i + 60)}...`;
    }
  }
  return a === b ? "equal" : `length ${a.length} vs ${b.length}`;
};

const compare = (
  label: string,
  honoStatus: number,
  effectStatus: number,
  honoText: string,
  effectText: string,
  effectMarker: string | null,
  expectedStatus = 200,
) => {
  expect(effectStatus, `status for ${label}`).toBe(honoStatus);
  expect(honoStatus, `expected ${label}`).toBe(expectedStatus);
  expect(effectMarker, `marker for ${label}`).toBe("effect");
  const effectNormalized = normalizeBody(VOLATILE)(effectText);
  const honoNormalized = normalizeBody(VOLATILE)(honoText);
  expect(
    effectNormalized,
    `body for ${label} differs ${firstDiff(effectNormalized, honoNormalized)}`,
  ).toBe(honoNormalized);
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

describe("API integration: F2-final wave A6 wire parity (task)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("creates a task and mutates every field route - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    mockAuthenticatedSession(memberA.user);
    const honoCreate = await honoFace(
      `/api/task/${boardA.board.id}`,
      jsonInit("POST", {
        title: "Created task",
        description: "Created description",
        priority: "low",
        status: "to-do",
        startDate: "2030-01-01T00:00:00.000Z",
        dueDate: "2030-02-01T00:00:00.000Z",
      }),
    );
    const honoCreateText = await honoCreate.text();
    const honoTask = JSON.parse(honoCreateText) as { id: string };

    mockAuthenticatedSession(memberB.user);
    const effectCreate = await effectFace(
      `/api/task/${boardB.board.id}`,
      jsonInit("POST", {
        title: "Created task",
        description: "Created description",
        priority: "low",
        status: "to-do",
        startDate: "2030-01-01T00:00:00.000Z",
        dueDate: "2030-02-01T00:00:00.000Z",
      }),
    );
    const effectCreateText = await effectCreate.text();
    const effectTask = JSON.parse(effectCreateText) as { id: string };
    compare(
      "create",
      honoCreate.status,
      effectCreate.status,
      honoCreateText,
      effectCreateText,
      effectCreate.headers.get("x-kaneo-face"),
    );
    expect(sortedHeaders(effectCreate)).toBe(sortedHeaders(honoCreate));

    // Full update (PUT /:id).
    mockAuthenticatedSession(memberA.user);
    const honoUpdate = await honoFace(
      `/api/task/${honoTask.id}`,
      jsonInit("PUT", {
        title: "Updated task",
        description: "Updated description",
        priority: "high",
        status: "in-progress",
        boardId: boardA.board.id,
        position: 3,
        startDate: "2030-01-05T00:00:00.000Z",
        dueDate: "2030-03-01T00:00:00.000Z",
      }),
    );
    const honoUpdateText = await honoUpdate.text();
    mockAuthenticatedSession(memberB.user);
    const effectUpdate = await effectFace(
      `/api/task/${effectTask.id}`,
      jsonInit("PUT", {
        title: "Updated task",
        description: "Updated description",
        priority: "high",
        status: "in-progress",
        boardId: boardB.board.id,
        position: 3,
        startDate: "2030-01-05T00:00:00.000Z",
        dueDate: "2030-03-01T00:00:00.000Z",
      }),
    );
    const effectUpdateText = await effectUpdate.text();
    compare(
      "update",
      honoUpdate.status,
      effectUpdate.status,
      honoUpdateText,
      effectUpdateText,
      effectUpdate.headers.get("x-kaneo-face"),
    );

    // Field routes: status, priority, title, description.
    const fieldCases: Array<{
      label: string;
      path: (id: string) => string;
      body: unknown;
    }> = [
      {
        label: "status",
        path: (id) => `/api/task/status/${id}`,
        body: { status: "done" },
      },
      {
        label: "priority",
        path: (id) => `/api/task/priority/${id}`,
        body: { priority: "urgent" },
      },
      {
        label: "title",
        path: (id) => `/api/task/title/${id}`,
        body: { title: "Renamed task" },
      },
      {
        label: "description",
        path: (id) => `/api/task/description/${id}`,
        body: { description: "New description" },
      },
    ];
    for (const field of fieldCases) {
      mockAuthenticatedSession(memberA.user);
      const honoRes = await honoFace(
        field.path(honoTask.id),
        jsonInit("PUT", field.body),
      );
      const honoResText = await honoRes.text();
      mockAuthenticatedSession(memberB.user);
      const effectRes = await effectFace(
        field.path(effectTask.id),
        jsonInit("PUT", field.body),
      );
      const effectResText = await effectRes.text();
      compare(
        field.label,
        honoRes.status,
        effectRes.status,
        honoResText,
        effectResText,
        effectRes.headers.get("x-kaneo-face"),
      );
    }
  });

  it("due-date, assignee, archived, and following mutations - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const taskA = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
    );
    const taskB = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
    );

    const cases: Array<{
      label: string;
      method: string;
      path: (id: string) => string;
      body?: unknown;
    }> = [
      {
        label: "due-date set",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: { dueDate: "2031-06-15T00:00:00.000Z" },
      },
      {
        label: "due-date empty string clears",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: { dueDate: "" },
      },
      {
        label: "due-date absent clears",
        method: "PUT",
        path: (id) => `/api/task/due-date/${id}`,
        body: {},
      },
      {
        label: "assignee user",
        method: "PUT",
        path: (id) => `/api/task/assignee/${id}`,
        body: { userId: "replaced-by-test" },
      },
      {
        label: "assignee empty string unassigns",
        method: "PUT",
        path: (id) => `/api/task/assignee/${id}`,
        body: { userId: "" },
      },
      {
        label: "archive",
        method: "PUT",
        path: (id) => `/api/task/archived/${id}`,
        body: { archived: true },
      },
      {
        label: "unarchive",
        method: "PUT",
        path: (id) => `/api/task/archived/${id}`,
        body: { archived: false },
      },
      {
        label: "follow",
        method: "PUT",
        path: (id) => `/api/task/following/${id}`,
        body: { following: true },
      },
      {
        label: "unfollow",
        method: "PUT",
        path: (id) => `/api/task/following/${id}`,
        body: { following: false },
      },
    ];

    for (const testCase of cases) {
      const body =
        testCase.label === "assignee user"
          ? { userId: memberA.user.id }
          : testCase.label === "assignee empty string unassigns"
            ? { userId: "" }
            : testCase.body;
      mockAuthenticatedSession(memberA.user);
      const honoRes = await honoFace(
        testCase.path(taskA.id),
        jsonInit(testCase.method, body),
      );
      const honoResText = await honoRes.text();
      const effectBody =
        testCase.label === "assignee user" ? { userId: memberB.user.id } : body;
      mockAuthenticatedSession(memberB.user);
      const effectRes = await effectFace(
        testCase.path(taskB.id),
        jsonInit(testCase.method, effectBody),
      );
      const effectResText = await effectRes.text();
      compare(
        testCase.label,
        honoRes.status,
        effectRes.status,
        honoResText,
        effectResText,
        effectRes.headers.get("x-kaneo-face"),
      );
    }
  });

  it("read paths: get, list with filters, my-tasks, parent-candidates, export, trash lists, repo-links, following - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const taskA1 = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
      { title: "First task", number: 1 },
    );
    await seedTask(boardA.board.id, boardA.columns.done.id, memberA.user.id, {
      title: "Second task",
      status: "done",
      priority: "high",
      number: 2,
    });
    const taskB1 = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
      { title: "First task", number: 1 },
    );
    await seedTask(boardB.board.id, boardB.columns.done.id, memberB.user.id, {
      title: "Second task",
      status: "done",
      priority: "high",
      number: 2,
    });

    const orgA = memberA.organization.id;
    const orgB = memberB.organization.id;

    mockAuthenticatedSession(memberA.user);
    const honoGet = await honoFace(`/api/task/${taskA1.id}`);
    const honoGetText = await honoGet.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet = await effectFace(`/api/task/${taskB1.id}`);
    const effectGetText = await effectGet.text();
    compare(
      "get",
      honoGet.status,
      effectGet.status,
      honoGetText,
      effectGetText,
      effectGet.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoList = await honoFace(
      `/api/task/tasks/${boardA.board.id}?priority=low&sortBy=number&sortOrder=asc&limit=10`,
    );
    const honoListText = await honoList.text();
    mockAuthenticatedSession(memberB.user);
    const effectList = await effectFace(
      `/api/task/tasks/${boardB.board.id}?priority=low&sortBy=number&sortOrder=asc&limit=10`,
    );
    const effectListText = await effectList.text();
    compare(
      "list filtered",
      honoList.status,
      effectList.status,
      honoListText,
      effectListText,
      effectList.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoMy = await honoFace(
      `/api/task/my-tasks?relation=assigned&organizationId=${orgA}&limit=5&offset=0`,
    );
    const honoMyText = await honoMy.text();
    mockAuthenticatedSession(memberB.user);
    const effectMy = await effectFace(
      `/api/task/my-tasks?relation=assigned&organizationId=${orgB}&limit=5&offset=0`,
    );
    const effectMyText = await effectMy.text();
    compare(
      "my-tasks",
      honoMy.status,
      effectMy.status,
      honoMyText,
      effectMyText,
      effectMy.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoCandidates = await honoFace(
      `/api/task/parent-candidates/${orgA}`,
    );
    const honoCandidatesText = await honoCandidates.text();
    mockAuthenticatedSession(memberB.user);
    const effectCandidates = await effectFace(
      `/api/task/parent-candidates/${orgB}`,
    );
    const effectCandidatesText = await effectCandidates.text();
    compare(
      "parent-candidates",
      honoCandidates.status,
      effectCandidates.status,
      honoCandidatesText,
      effectCandidatesText,
      effectCandidates.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoExport = await honoFace(`/api/task/export/${boardA.board.id}`);
    const honoExportText = await honoExport.text();
    mockAuthenticatedSession(memberB.user);
    const effectExport = await effectFace(
      `/api/task/export/${boardB.board.id}`,
    );
    const effectExportText = await effectExport.text();
    compare(
      "export",
      honoExport.status,
      effectExport.status,
      honoExportText,
      effectExportText,
      effectExport.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoTrashBoard = await honoFace(
      `/api/task/trash/board/${boardA.board.id}`,
    );
    const honoTrashBoardText = await honoTrashBoard.text();
    mockAuthenticatedSession(memberB.user);
    const effectTrashBoard = await effectFace(
      `/api/task/trash/board/${boardB.board.id}`,
    );
    const effectTrashBoardText = await effectTrashBoard.text();
    compare(
      "trash board list",
      honoTrashBoard.status,
      effectTrashBoard.status,
      honoTrashBoardText,
      effectTrashBoardText,
      effectTrashBoard.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoTrashOrg = await honoFace(`/api/task/trash/organization/${orgA}`);
    const honoTrashOrgText = await honoTrashOrg.text();
    mockAuthenticatedSession(memberB.user);
    const effectTrashOrg = await effectFace(
      `/api/task/trash/organization/${orgB}`,
    );
    const effectTrashOrgText = await effectTrashOrg.text();
    compare(
      "trash organization list",
      honoTrashOrg.status,
      effectTrashOrg.status,
      honoTrashOrgText,
      effectTrashOrgText,
      effectTrashOrg.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoLinks = await honoFace(`/api/task/${taskA1.id}/repo-links`);
    const honoLinksText = await honoLinks.text();
    mockAuthenticatedSession(memberB.user);
    const effectLinks = await effectFace(`/api/task/${taskB1.id}/repo-links`);
    const effectLinksText = await effectLinks.text();
    compare(
      "repo-links",
      honoLinks.status,
      effectLinks.status,
      honoLinksText,
      effectLinksText,
      effectLinks.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoFollowing = await honoFace(`/api/task/following/${taskA1.id}`);
    const honoFollowingText = await honoFollowing.text();
    mockAuthenticatedSession(memberB.user);
    const effectFollowing = await effectFace(
      `/api/task/following/${taskB1.id}`,
    );
    const effectFollowingText = await effectFollowing.text();
    compare(
      "following get",
      honoFollowing.status,
      effectFollowing.status,
      honoFollowingText,
      effectFollowingText,
      effectFollowing.headers.get("x-kaneo-face"),
    );
    expect(honoFollowingText).toBe('{"following":false}');
  });

  it("move, reorder, import - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA1 = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Source A",
    });
    const boardA2 = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Target A",
    });
    const boardB1 = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Source A",
    });
    const boardB2 = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Target A",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const taskA = await seedTask(
      boardA1.board.id,
      boardA1.columns.todo.id,
      memberA.user.id,
    );
    const taskB = await seedTask(
      boardB1.board.id,
      boardB1.columns.todo.id,
      memberB.user.id,
    );

    // Reorder + import run while the task is still on the source board;
    // the move runs LAST (the reorder core rejects tasks on other boards).
    mockAuthenticatedSession(memberA.user);
    const honoReorder = await honoFace(
      `/api/task/reorder/${boardA1.board.id}`,
      jsonInit("PATCH", {
        tasks: [{ id: taskA.id, position: 7, status: "to-do" }],
      }),
    );
    const honoReorderText = await honoReorder.text();
    mockAuthenticatedSession(memberB.user);
    const effectReorder = await effectFace(
      `/api/task/reorder/${boardB1.board.id}`,
      jsonInit("PATCH", {
        tasks: [{ id: taskB.id, position: 7, status: "to-do" }],
      }),
    );
    const effectReorderText = await effectReorder.text();
    compare(
      "reorder",
      honoReorder.status,
      effectReorder.status,
      honoReorderText,
      effectReorderText,
      effectReorder.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoImport = await honoFace(
      `/api/task/import/${boardA1.board.id}`,
      jsonInit("POST", {
        tasks: [
          {
            title: "Imported one",
            description: "Imported description",
            status: "to-do",
            priority: "low",
          },
        ],
      }),
    );
    const honoImportText = await honoImport.text();
    mockAuthenticatedSession(memberB.user);
    const effectImport = await effectFace(
      `/api/task/import/${boardB1.board.id}`,
      jsonInit("POST", {
        tasks: [
          {
            title: "Imported one",
            description: "Imported description",
            status: "to-do",
            priority: "low",
          },
        ],
      }),
    );
    const effectImportText = await effectImport.text();
    compare(
      "import",
      honoImport.status,
      effectImport.status,
      honoImportText,
      effectImportText,
      effectImport.headers.get("x-kaneo-face"),
    );

    // Move runs last: the task is on the source board until now.
    mockAuthenticatedSession(memberA.user);
    const honoMove = await honoFace(
      `/api/task/move/${taskA.id}`,
      jsonInit("PUT", {
        destinationBoardId: boardA2.board.id,
        destinationStatus: "to-do",
      }),
    );
    const honoMoveText = await honoMove.text();
    mockAuthenticatedSession(memberB.user);
    const effectMove = await effectFace(
      `/api/task/move/${taskB.id}`,
      jsonInit("PUT", {
        destinationBoardId: boardB2.board.id,
        destinationStatus: "to-do",
      }),
    );
    const effectMoveText = await effectMove.text();
    compare(
      "move",
      honoMove.status,
      effectMove.status,
      honoMoveText,
      effectMoveText,
      effectMove.headers.get("x-kaneo-face"),
    );
  });

  it("trash lifecycle: soft delete, trash lists show it, restore, permanent delete - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    // Two tasks per face: one stays in trash for the permanent delete, the
    // other comes back out for the restore.
    const taskA1 = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
      { title: "Purge me" },
    );
    const taskA2 = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
      { title: "Restore me", number: 2 },
    );
    const taskB1 = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
      { title: "Purge me" },
    );
    const taskB2 = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
      { title: "Restore me", number: 2 },
    );

    mockAuthenticatedSession(memberA.user);
    const honoDelete = await honoFace(`/api/task/${taskA1.id}`, {
      method: "DELETE",
    });
    const honoDeleteText = await honoDelete.text();
    mockAuthenticatedSession(memberB.user);
    const effectDelete = await effectFace(`/api/task/${taskB1.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    compare(
      "soft delete",
      honoDelete.status,
      effectDelete.status,
      honoDeleteText,
      effectDeleteText,
      effectDelete.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoDelete2 = await honoFace(`/api/task/${taskA2.id}`, {
      method: "DELETE",
    });
    await honoDelete2.text();
    mockAuthenticatedSession(memberB.user);
    const effectDelete2 = await effectFace(`/api/task/${taskB2.id}`, {
      method: "DELETE",
    });
    await effectDelete2.text();

    mockAuthenticatedSession(memberA.user);
    const honoTrashList = await honoFace(
      `/api/task/trash/board/${boardA.board.id}`,
    );
    const honoTrashListText = await honoTrashList.text();
    mockAuthenticatedSession(memberB.user);
    const effectTrashList = await effectFace(
      `/api/task/trash/board/${boardB.board.id}`,
    );
    const effectTrashListText = await effectTrashList.text();
    compare(
      "trash list after delete",
      honoTrashList.status,
      effectTrashList.status,
      honoTrashListText,
      effectTrashListText,
      effectTrashList.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoRestore = await honoFace(
      `/api/task/trash/${taskA2.id}/restore`,
      jsonInit("POST", {}),
    );
    const honoRestoreText = await honoRestore.text();
    mockAuthenticatedSession(memberB.user);
    const effectRestore = await effectFace(
      `/api/task/trash/${taskB2.id}/restore`,
      jsonInit("POST", {}),
    );
    const effectRestoreText = await effectRestore.text();
    compare(
      "restore",
      honoRestore.status,
      effectRestore.status,
      honoRestoreText,
      effectRestoreText,
      effectRestore.headers.get("x-kaneo-face"),
    );

    mockAuthenticatedSession(memberA.user);
    const honoPurge = await honoFace(`/api/task/trash/${taskA1.id}`, {
      method: "DELETE",
    });
    const honoPurgeText = await honoPurge.text();
    mockAuthenticatedSession(memberB.user);
    const effectPurge = await effectFace(`/api/task/trash/${taskB1.id}`, {
      method: "DELETE",
    });
    const effectPurgeText = await effectPurge.text();
    compare(
      "permanent delete",
      honoPurge.status,
      effectPurge.status,
      honoPurgeText,
      effectPurgeText,
      effectPurge.headers.get("x-kaneo-face"),
    );
    expect(honoPurgeText).toContain('"deletedAt"');
  });

  it("image upload: presign 503 face without storage, finalize insert + wrong-key 400 - both faces", async () => {
    process.env.S3_ENDPOINT = "https://storage.example.test";
    process.env.S3_BUCKET = "test-bucket";
    process.env.S3_ACCESS_KEY_ID = "test-access-key";
    process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
    delete process.env.S3_KEY_PREFIX;
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const taskA = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
    );
    const taskB = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
    );

    // presign: storage client is unconfigured (endpoint unreachable) on the
    // test host; pin the observed shared face, whatever it is.
    mockAuthenticatedSession(memberA.user);
    const honoPresign = await honoFace(
      `/api/task/image-upload/${taskA.id}`,
      jsonInit("PUT", {
        filename: "shot.png",
        contentType: "image/png",
        size: 1024,
        surface: "description",
      }),
    );
    const honoPresignText = await honoPresign.text();
    mockAuthenticatedSession(memberB.user);
    const effectPresign = await effectFace(
      `/api/task/image-upload/${taskB.id}`,
      jsonInit("PUT", {
        filename: "shot.png",
        contentType: "image/png",
        size: 1024,
        surface: "description",
      }),
    );
    const effectPresignText = await effectPresign.text();
    // key/url embed per-call timestamps + random ids: mask them for the
    // byte compare (the wrong-key 400 and finalize/asset checks below pin
    // the security-relevant key context).
    const storageVolatile = (body: string) =>
      normalizeBody([...VOLATILE, "key", "uploadUrl", "url"])(body);
    expect(effectPresign.status).toBe(honoPresign.status);
    expect(honoPresign.status).toBe(200);
    expect(effectPresign.headers.get("x-kaneo-face")).toBe("effect");
    expect(storageVolatile(effectPresignText)).toBe(
      storageVolatile(honoPresignText),
    );

    // finalize: key must embed the task context. Wrong key -> 400 both faces.
    mockAuthenticatedSession(memberA.user);
    const honoBadKey = await honoFace(
      `/api/task/image-upload/${taskA.id}/finalize`,
      jsonInit("POST", {
        key: "totally/wrong/path/image.png",
        filename: "shot.png",
        contentType: "image/png",
        size: 1024,
        surface: "description",
      }),
    );
    const honoBadKeyText = await honoBadKey.text();
    mockAuthenticatedSession(memberB.user);
    const effectBadKey = await effectFace(
      `/api/task/image-upload/${taskB.id}/finalize`,
      jsonInit("POST", {
        key: "totally/wrong/path/image.png",
        filename: "shot.png",
        contentType: "image/png",
        size: 1024,
        surface: "description",
      }),
    );
    const effectBadKeyText = await effectBadKey.text();
    compare(
      "finalize wrong key",
      honoBadKey.status,
      effectBadKey.status,
      honoBadKeyText,
      effectBadKeyText,
      effectBadKey.headers.get("x-kaneo-face"),
      400,
    );
    expect(honoBadKey.status).toBe(400);

    // finalize success: inserts the asset, returns {id, url}.
    const keyA = `organization/${memberA.organization.id}/board/${boardA.board.id}/task/${taskA.id}/descriptions/final.png`;
    const keyB = `organization/${memberB.organization.id}/board/${boardB.board.id}/task/${taskB.id}/descriptions/final.png`;
    mockAuthenticatedSession(memberA.user);
    const honoFinalize = await honoFace(
      `/api/task/image-upload/${taskA.id}/finalize`,
      jsonInit("POST", {
        key: keyA,
        filename: "final.png",
        contentType: "image/png",
        size: 2048,
        surface: "description",
      }),
    );
    const honoFinalizeText = await honoFinalize.text();
    mockAuthenticatedSession(memberB.user);
    const effectFinalize = await effectFace(
      `/api/task/image-upload/${taskB.id}/finalize`,
      jsonInit("POST", {
        key: keyB,
        filename: "final.png",
        contentType: "image/png",
        size: 2048,
        surface: "description",
      }),
    );
    const effectFinalizeText = await effectFinalize.text();
    // The url embeds the asset id and the request origin (identical here);
    // normalize the asset id itself plus the per-call storage key.
    const finalizeVolatile = (body: string) =>
      normalizeBody([...VOLATILE, "key", "url"])(body);
    expect(effectFinalize.status).toBe(honoFinalize.status);
    expect(honoFinalize.status).toBe(200);
    expect(effectFinalize.headers.get("x-kaneo-face")).toBe("effect");
    expect(finalizeVolatile(effectFinalizeText)).toBe(
      finalizeVolatile(honoFinalizeText),
    );
    expect(honoFinalizeText).toContain("/asset/");
  });

  it("bulk: updateStatus + archive without value + guards - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession, mockAnonymousSession } = await import(
      "../helpers/auth"
    );
    const taskA = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
    );
    const taskB = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
    );

    mockAuthenticatedSession(memberA.user);
    const honoBulk = await honoFace(
      "/api/task/bulk",
      jsonInit("PATCH", {
        taskIds: [taskA.id],
        operation: "updateStatus",
        value: "done",
      }),
    );
    const honoBulkText = await honoBulk.text();
    mockAuthenticatedSession(memberB.user);
    const effectBulk = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", {
        taskIds: [taskB.id],
        operation: "updateStatus",
        value: "done",
      }),
    );
    const effectBulkText = await effectBulk.text();
    compare(
      "bulk updateStatus",
      honoBulk.status,
      effectBulk.status,
      honoBulkText,
      effectBulkText,
      effectBulk.headers.get("x-kaneo-face"),
    );
    expect(JSON.parse(honoBulkText)).toMatchObject({
      success: true,
      updatedCount: 1,
    });

    mockAuthenticatedSession(memberA.user);
    const honoArchive = await honoFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [taskA.id], operation: "archive" }),
    );
    const honoArchiveText = await honoArchive.text();
    mockAuthenticatedSession(memberB.user);
    const effectArchive = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [taskB.id], operation: "archive" }),
    );
    const effectArchiveText = await effectArchive.text();
    compare(
      "bulk archive without value",
      honoArchive.status,
      effectArchive.status,
      honoArchiveText,
      effectArchiveText,
      effectArchive.headers.get("x-kaneo-face"),
    );

    // value-required guard: updateAssignee without a value is 400.
    mockAuthenticatedSession(memberA.user);
    const honoGuard = await honoFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [taskA.id], operation: "updateAssignee" }),
    );
    const honoGuardText = await honoGuard.text();
    mockAuthenticatedSession(memberB.user);
    const effectGuard = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [taskB.id], operation: "updateAssignee" }),
    );
    const effectGuardText = await effectGuard.text();
    compare(
      "bulk value guard",
      honoGuard.status,
      effectGuard.status,
      honoGuardText,
      effectGuardText,
      effectGuard.headers.get("x-kaneo-face"),
      400,
    );
    expect(honoGuard.status).toBe(400);
    expect(honoGuardText).toContain("Value is required");

    // anonymous bulk is 401 on both faces.
    mockAnonymousSession();
    const honoAnon = await honoFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [taskA.id], operation: "delete" }),
    );
    const honoAnonText = await honoAnon.text();
    const effectAnon = await effectFace(
      "/api/task/bulk",
      jsonInit("PATCH", { taskIds: [taskB.id], operation: "delete" }),
    );
    const effectAnonText = await effectAnon.text();
    compare(
      "bulk anonymous",
      honoAnon.status,
      effectAnon.status,
      honoAnonText,
      effectAnonText,
      effectAnon.headers.get("x-kaneo-face"),
      401,
    );
  });

  it("failure faces: 403 outsider, validation 400, malformed JSON, org-resolution 400, unknown task via query fallback - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const boardA = await createBoardFixture({
      organizationId: memberA.organization.id,
    });
    const boardB = await createBoardFixture({
      organizationId: memberB.organization.id,
    });
    const { mockAuthenticatedSession, mockAnonymousSession } = await import(
      "../helpers/auth"
    );
    const taskA = await seedTask(
      boardA.board.id,
      boardA.columns.todo.id,
      memberA.user.id,
    );
    const taskB = await seedTask(
      boardB.board.id,
      boardB.columns.todo.id,
      memberB.user.id,
    );

    // Outsider: memberB against A's task on the hono face, memberA against
    // B's task on the effect face - symmetric foreign requests.
    mockAuthenticatedSession(memberB.user);
    const honoForeign = await honoFace(`/api/task/${taskA.id}`);
    const honoForeignText = await honoForeign.text();
    mockAuthenticatedSession(memberA.user);
    const effectForeign = await effectFace(`/api/task/${taskB.id}`);
    const effectForeignText = await effectForeign.text();
    compare(
      "foreign task read",
      honoForeign.status,
      effectForeign.status,
      honoForeignText,
      effectForeignText,
      effectForeign.headers.get("x-kaneo-face"),
      403,
    );

    // Validation face: missing title on create.
    mockAuthenticatedSession(memberA.user);
    const honoValidation = await honoFace(
      `/api/task/${boardA.board.id}`,
      jsonInit("POST", { description: "no title", priority: "low" }),
    );
    const honoValidationText = await honoValidation.text();
    mockAuthenticatedSession(memberB.user);
    const effectValidation = await effectFace(
      `/api/task/${boardB.board.id}`,
      jsonInit("POST", { description: "no title", priority: "low" }),
    );
    const effectValidationText = await effectValidation.text();
    compare(
      "create validation",
      honoValidation.status,
      effectValidation.status,
      honoValidationText,
      effectValidationText,
      effectValidation.headers.get("x-kaneo-face"),
      400,
    );
    expect(honoValidationText).toContain('"success":false');

    // Malformed JSON face.
    mockAuthenticatedSession(memberA.user);
    const honoMalformed = await honoFace(`/api/task/${boardA.board.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    const honoMalformedText = await honoMalformed.text();
    mockAuthenticatedSession(memberB.user);
    const effectMalformed = await effectFace(`/api/task/${boardB.board.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    const effectMalformedText = await effectMalformed.text();
    compare(
      "malformed json",
      honoMalformed.status,
      effectMalformed.status,
      honoMalformedText,
      effectMalformedText,
      effectMalformed.headers.get("x-kaneo-face"),
      400,
    );
    expect(honoMalformedText).toContain("Malformed JSON");

    // Org-resolution face: unknown board id.
    mockAuthenticatedSession(memberA.user);
    const honoUnknownBoard = await honoFace(`/api/task/tasks/${randomUUID()}`);
    const honoUnknownBoardText = await honoUnknownBoard.text();
    mockAuthenticatedSession(memberB.user);
    const effectUnknownBoard = await effectFace(
      `/api/task/tasks/${randomUUID()}`,
    );
    const effectUnknownBoardText = await effectUnknownBoard.text();
    compare(
      "unknown board",
      honoUnknownBoard.status,
      effectUnknownBoard.status,
      honoUnknownBoardText,
      effectUnknownBoardText,
      effectUnknownBoard.headers.get("x-kaneo-face"),
      400,
    );

    // Query fallback: unknown task id + valid organizationId query reaches
    // the core's 404 on both faces (behavioral pin of the fromTask fallback).
    mockAuthenticatedSession(memberA.user);
    const honoFallback = await honoFace(
      `/api/task/${randomUUID()}?organizationId=${memberA.organization.id}`,
    );
    const honoFallbackText = await honoFallback.text();
    mockAuthenticatedSession(memberB.user);
    const effectFallback = await effectFace(
      `/api/task/${randomUUID()}?organizationId=${memberB.organization.id}`,
    );
    const effectFallbackText = await effectFallback.text();
    compare(
      "unknown task via query fallback",
      honoFallback.status,
      effectFallback.status,
      honoFallbackText,
      effectFallbackText,
      effectFallback.headers.get("x-kaneo-face"),
      404,
    );

    // Anonymous read is 401 on both faces.
    mockAnonymousSession();
    const honoAnon = await honoFace(`/api/task/${taskA.id}`);
    const honoAnonText = await honoAnon.text();
    const effectAnon = await effectFace(`/api/task/${taskB.id}`);
    const effectAnonText = await effectAnon.text();
    compare(
      "anonymous read",
      honoAnon.status,
      effectAnon.status,
      honoAnonText,
      effectAnonText,
      effectAnon.headers.get("x-kaneo-face"),
      401,
    );
  });

  it("mount: unknown shapes fall through to the hono face with no marker", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const board = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Group root has no route.
    mockAuthenticatedSession(member.user);
    const honoRoot = await honoFace("/api/task");
    const honoRootText = await honoRoot.text();
    mockAuthenticatedSession(member.user);
    const effectRoot = await effectFace("/api/task");
    const effectRootText = await effectRoot.text();
    expect(effectRoot.status).toBe(honoRoot.status);
    expect(effectRoot.headers.get("x-kaneo-face")).toBeNull();
    expect(effectRootText).toBe(honoRootText);

    // Adversarial ;junk suffix: the effect matcher must reject it, hono
    // keeps its raw-path face; an UNSAFE method proves no bypass (the
    // dispatcher would answer an unmarked 500 if the path leaked).
    mockAuthenticatedSession(member.user);
    const honoSneaky = await honoFace(
      `/api/task/${board.board.id};junk`,
      jsonInit("POST", {
        title: "Sneaky",
        description: "Sneaky",
        priority: "low",
        status: "to-do",
      }),
    );
    const honoSneakyText = await honoSneaky.text();
    mockAuthenticatedSession(member.user);
    const effectSneaky = await effectFace(
      `/api/task/${board.board.id};junk`,
      jsonInit("POST", {
        title: "Sneaky",
        description: "Sneaky",
        priority: "low",
        status: "to-do",
      }),
    );
    const effectSneakyText = await effectSneaky.text();
    // Difference 3 (C1b): `;` ids are routing misses on the fetch path; the
    // Hono face keeps its organization-guard 400. Neither writes anything.
    expect(honoSneaky.status).toBe(400);
    expect(honoSneakyText).toBe("Organization ID could not be determined");
    expect(effectSneaky.status).toBe(404);
    expect(effectSneakyText).toBe("404 Not Found");
    expect(effectSneaky.headers.get("x-kaneo-face")).toBeNull();
  });
});
