import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, sortedHeaders } from "./harness";

const root = "/api/project";
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };
const create = (organizationId: string, leadUserId: string) => ({
  organizationId,
  leadUserId,
  name: "Wire project",
  summary: "Launch",
  slug: "wire-project",
});
const edit = (leadUserId: string) => ({
  leadUserId,
  name: "Updated",
  summary: "Launch",
  status: "started",
  priority: "high",
  icon: null,
  color: null,
  description: null,
  successCriteria: null,
  leadTeamId: null,
  startDate: null,
  targetDate: null,
  orgPrivilege: "view",
});
const update = { content: "  On schedule  ", health: "on-track" };
const milestone = { name: "Launch", rank: 3 };
const resource = { relationship: "context", rank: 1 };

async function seed() {
  const { user, organization } = await createOrganizationMember({
    role: "owner",
  });
  const org = organization.id;
  mockAuthenticatedSession(user);
  const data = create(org, user.id);
  const response = await effectFace(root, json("POST", data));
  expect(response.status).toBe(200);
  const { id } = (await response.json()) as { id: string };
  expect(id).toBeTruthy();
  return { org, user, data, id };
}

function routes({
  org,
  user,
  data,
  id,
}: Awaited<ReturnType<typeof seed>>): [string, string, unknown?][] {
  const project = `/${id}`;
  return [
    ["GET", `/sidebar?organizationId=${org}`],
    ["GET", `?organizationId=${org}`],
    ["POST", "", data],
    ["GET", `/resolve?organizationId=${org}&slug=${data.slug}`],
    ["GET", project],
    ["PUT", project, edit(user.id)],
    ["PUT", `${project}/slug`, { slug: "renamed" }],
    ["PUT", `${project}/archive`],
    ["PUT", `${project}/unarchive`],
    ["GET", `${project}/tickets`],
    ["POST", `${project}/tickets`, { taskId: "task" }],
    ["DELETE", `${project}/tickets/task`],
    ["GET", `${project}/resources`],
    [
      "POST",
      `${project}/resources`,
      { ...resource, resourceType: "board", resourceId: "board" },
    ],
    ["PUT", `${project}/resources/link`, resource],
    ["DELETE", `${project}/resources/link`],
    ["GET", `${project}/milestones`],
    ["POST", `${project}/milestones`, milestone],
    ["PUT", `${project}/milestones/milestone`, milestone],
    ["DELETE", `${project}/milestones/milestone`],
    ["PUT", `${project}/milestones/milestone/complete`],
    ["PUT", `${project}/milestones/milestone/reopen`],
    ["PUT", `${project}/tickets/task`, { projectMilestoneId: null }],
    ["GET", `${project}/updates`],
    ["POST", `${project}/updates`, update],
    ["PUT", `${project}/updates/update`, update],
    ["DELETE", `${project}/updates/update`],
  ];
}

// Every declared route answers from the Effect face; the resource-link
// DELETE replays its bare 204 via the executor's emptyResponse hook.
async function request(
  face: typeof effectFace,
  method: string,
  suffix: string,
  body: unknown,
  status: number,
) {
  const response = await face(root + suffix, json(method, body));
  const text = await response.text();
  const label = `${method} ${root}${suffix}`;
  expect(response.headers.get("x-kaneo-face"), label).toBe("effect");
  expect(response.status, `${label}: ${text}`).toBe(status);
  if (status === 204) {
    expect(response.headers.get("content-type"), label).toBeNull();
  } else if (status === 200 || text.startsWith("{") || text.startsWith("[")) {
    expect(response.headers.get("content-type"), label).toBe(
      "application/json",
    );
  }
  return { status: response.status, headers: sortedHeaders(response), text };
}

async function compare(
  method: string,
  suffix: string,
  status: number,
  body?: unknown,
  expected?: string,
) {
  const effect = await request(effectFace, method, suffix, body, status);
  if (expected !== undefined) {
    expect(effect.text, `expected body for ${method} ${suffix}`).toBe(expected);
  }
  return effect.text;
}

// Only substitute actual generated
// identities (including references) and non-null timestamps, never slug,
// content, or null values.
const normalizeTimestamps = (body: string) =>
  body.replace(
    /"(createdAt|updatedAt|addedAt|editedAt|archivedAt|completedAt)":"[^"]+"/g,
    '"$1":"V"',
  );
async function lifecycle(face: typeof effectFace) {
  const { user, organization } = await createOrganizationMember({
    role: "owner",
  });
  const org = organization.id;
  mockAuthenticatedSession(user);
  const { board, columns } = await createBoardFixture({
    organizationId: org,
    slug: "wire",
  });
  if (!board) throw new Error("Missing board");
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      boardId: board.id,
      columnId: columns.todo.id,
      title: "Scoped",
      number: 1,
    })
    .returning();
  if (!task) throw new Error("Missing task");
  const ids = [org, user.id, board.id, task.id];
  const responses: Awaited<ReturnType<typeof request>>[] = [];
  async function send(method: string, suffix: string, body?: unknown) {
    // The resource-link DELETE answers a bare 204 (the
    // executor's emptyResponse replay); everything else is a JSON envelope.
    const status =
      method === "DELETE" && suffix.includes("/resources/") ? 204 : 200;
    const result = await request(face, method, suffix, body, status);
    if (status === 204) expect(result.text).toBe("");
    const value = status === 204 ? null : JSON.parse(result.text);
    if (method === "POST" && !suffix.endsWith("/tickets")) {
      expect(value.id).toEqual(expect.any(String));
      expect(ids).not.toContain(value.id);
      ids.push(value.id);
    }
    const text = ids.reduce(
      (out, id, i) => out.replaceAll(JSON.stringify(id), `"@${i}"`),
      result.text,
    );
    responses.push({
      ...result,
      text: normalizeTimestamps(text),
    });
    return value;
  }
  const data = create(org, user.id);
  const project = await send("POST", "", data);
  expect(project).toMatchObject({
    organizationId: org,
    createdBy: user.id,
    slug: data.slug,
  });
  expect(
    await db
      .select()
      .from(schema.projectTable)
      .where(eq(schema.projectTable.id, project.id)),
  ).toMatchObject([
    {
      id: project.id,
      organizationId: org,
      slug: data.slug,
      name: data.name,
      status: "planned",
      archivedAt: null,
      createdBy: user.id,
    },
  ]);
  const path = `/${project.id}`;
  const query = `?organizationId=${org}`;
  expect(await send("GET", `/sidebar${query}`)).toMatchObject([
    { id: project.id },
  ]);
  await send("PUT", path, edit(user.id));
  expect(
    await db
      .select()
      .from(schema.projectTable)
      .where(eq(schema.projectTable.id, project.id)),
  ).toMatchObject([
    {
      id: project.id,
      name: "Updated",
      status: "started",
      priority: "high",
      orgPrivilege: "view",
    },
  ]);
  await send("PUT", `${path}/slug`, { slug: "renamed" });
  expect(
    await db
      .select()
      .from(schema.projectTable)
      .where(eq(schema.projectTable.id, project.id)),
  ).toMatchObject([{ id: project.id, slug: "renamed" }]);
  expect(
    await db
      .select()
      .from(schema.projectSlugAliasTable)
      .where(eq(schema.projectSlugAliasTable.projectId, project.id)),
  ).toMatchObject([{ projectId: project.id, slug: data.slug }]);
  expect(await send("GET", `/resolve${query}&slug=${data.slug}`)).toMatchObject(
    { id: project.id, slug: "renamed", usedSlugAlias: true },
  );
  expect(await send("GET", path)).toMatchObject({
    id: project.id,
    name: "Updated",
  });

  const ms = `${path}/milestones`;
  const m = await send("POST", ms, milestone);
  expect(
    await db
      .select()
      .from(schema.projectMilestoneTable)
      .where(eq(schema.projectMilestoneTable.id, m.id)),
  ).toMatchObject([
    {
      id: m.id,
      projectId: project.id,
      name: "Launch",
      rank: 3,
      completedAt: null,
      completedBy: null,
    },
  ]);
  const mpath = `${ms}/${m.id}`;
  await send("PUT", mpath, { ...milestone, name: "Beta" });
  expect(
    await db
      .select()
      .from(schema.projectMilestoneTable)
      .where(eq(schema.projectMilestoneTable.id, m.id)),
  ).toMatchObject([{ id: m.id, name: "Beta", rank: 3 }]);
  expect(await send("GET", ms)).toMatchObject([{ id: m.id, name: "Beta" }]);
  const tickets = `${path}/tickets`;
  const ticketPath = `${tickets}/${task.id}`;
  expect(
    await send("POST", tickets, { taskId: task.id, rank: 2 }),
  ).toMatchObject({ id: task.id, rank: 2 });
  expect(
    await db
      .select()
      .from(schema.projectTicketTable)
      .where(eq(schema.projectTicketTable.projectId, project.id)),
  ).toMatchObject([
    {
      projectId: project.id,
      taskId: task.id,
      rank: 2,
      projectMilestoneId: null,
      addedBy: user.id,
    },
  ]);
  await send("PUT", ticketPath, { projectMilestoneId: m.id });
  expect(
    await db
      .select()
      .from(schema.projectTicketTable)
      .where(eq(schema.projectTicketTable.projectId, project.id)),
  ).toMatchObject([
    { projectId: project.id, taskId: task.id, projectMilestoneId: m.id },
  ]);
  expect(await send("GET", tickets)).toMatchObject({
    tickets: [{ id: task.id, projectMilestoneId: m.id }],
  });
  expect(await send("DELETE", ticketPath)).toEqual({ ok: true });
  expect(
    await db
      .select()
      .from(schema.projectTicketTable)
      .where(eq(schema.projectTicketTable.projectId, project.id)),
  ).toEqual([]);
  expect((await send("GET", tickets)).tickets).toEqual([]);
  expect((await send("PUT", `${mpath}/complete`)).completedBy.id).toBe(user.id);
  expect(
    await db
      .select()
      .from(schema.projectMilestoneTable)
      .where(eq(schema.projectMilestoneTable.id, m.id)),
  ).toMatchObject([
    { id: m.id, completedBy: user.id, completedAt: expect.any(Date) },
  ]);
  expect((await send("PUT", `${mpath}/reopen`)).completedAt).toBeNull();
  expect(
    await db
      .select()
      .from(schema.projectMilestoneTable)
      .where(eq(schema.projectMilestoneTable.id, m.id)),
  ).toMatchObject([{ id: m.id, completedBy: null, completedAt: null }]);
  expect(await send("DELETE", mpath)).toEqual({ ok: true });
  expect(
    await db
      .select()
      .from(schema.projectMilestoneTable)
      .where(eq(schema.projectMilestoneTable.id, m.id)),
  ).toEqual([]);
  expect(await send("GET", ms)).toEqual([]);

  const resources = `${path}/resources`;
  const link = await send("POST", resources, {
    ...resource,
    resourceType: "board",
    resourceId: board.id,
  });
  expect(
    await db
      .select()
      .from(schema.projectBoardTable)
      .where(eq(schema.projectBoardTable.id, link.id)),
  ).toMatchObject([
    {
      id: link.id,
      projectId: project.id,
      boardId: board.id,
      relationship: "context",
      rank: 1,
    },
  ]);
  const linkPath = `${resources}/${link.id}`;
  await send("PUT", linkPath, { relationship: "deliverable" });
  expect(
    await db
      .select()
      .from(schema.projectBoardTable)
      .where(eq(schema.projectBoardTable.id, link.id)),
  ).toMatchObject([{ id: link.id, relationship: "deliverable", rank: 0 }]);
  expect(await send("GET", resources)).toMatchObject([
    { id: link.id, resourceId: board.id, relationship: "deliverable" },
  ]);
  await send("DELETE", linkPath);
  expect(
    await db
      .select()
      .from(schema.projectBoardTable)
      .where(eq(schema.projectBoardTable.id, link.id)),
  ).toEqual([]);
  expect(await send("GET", resources)).toEqual([]);

  const updates = `${path}/updates`;
  const post = await send("POST", updates, update);
  expect(post).toMatchObject({ content: "On schedule", authorId: user.id });
  expect(
    await db
      .select()
      .from(schema.projectUpdateTable)
      .where(eq(schema.projectUpdateTable.id, post.id)),
  ).toMatchObject([
    {
      id: post.id,
      projectId: project.id,
      authorId: user.id,
      content: "On schedule",
      health: "on-track",
    },
  ]);
  const postPath = `${updates}/${post.id}`;
  await send("PUT", postPath, { content: "Delayed", health: "at-risk" });
  expect(
    await db
      .select()
      .from(schema.projectUpdateTable)
      .where(eq(schema.projectUpdateTable.id, post.id)),
  ).toMatchObject([{ id: post.id, content: "Delayed", health: "at-risk" }]);
  expect(await send("GET", updates)).toMatchObject([
    {
      id: post.id,
      content: "Delayed",
      editHistory: [{ content: "On schedule" }],
    },
  ]);
  expect(await send("DELETE", postPath)).toEqual({ success: true });
  expect(
    await db
      .select()
      .from(schema.projectUpdateTable)
      .where(eq(schema.projectUpdateTable.id, post.id)),
  ).toEqual([]);
  expect(await send("GET", updates)).toEqual([]);

  await send("PUT", `${path}/archive`);
  expect(
    await db
      .select()
      .from(schema.projectTable)
      .where(eq(schema.projectTable.id, project.id)),
  ).toMatchObject([
    { id: project.id, archivedBy: user.id, archivedAt: expect.any(Date) },
  ]);
  expect(await send("GET", query)).toEqual([]);
  expect(await send("GET", `${query}&includeArchived=true`)).toMatchObject([
    { id: project.id, archivedBy: user.id },
  ]);
  await send("PUT", `${path}/unarchive`);
  expect(
    await db
      .select()
      .from(schema.projectTable)
      .where(eq(schema.projectTable.id, project.id)),
  ).toMatchObject([{ id: project.id, archivedBy: null, archivedAt: null }]);
  expect(await send("GET", query)).toMatchObject([
    { id: project.id, archivedAt: null },
  ]);
  return responses;
}

// Every expected wire answer of the lifecycle replay above, in send order.
// Ids are the send-scoped @N substitutions; "V" marks masked timestamps.
const expectedLifecycleTranscript = [
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"wire-project","name":"Wire project","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"planned","priority":null,"leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":null,"archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null}',
  },
  {
    status: 200,
    text: '[{"id":"@4","organizationId":"@0","slug":"wire-project","name":"Wire project","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"planned","priority":null,"leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":null,"archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","progress":{"completed":0,"eligible":0,"percent":null},"health":null,"viewerPrivilege":"manage","leadTeam":null,"resources":[]}]',
  },
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"wire-project","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null}',
  },
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null}',
  },
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null,"initiative":null,"usedSlugAlias":true}',
  },
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null,"initiative":null}',
  },
  {
    status: 200,
    text: '{"id":"@5","projectId":"@4","name":"Launch","description":null,"targetDate":null,"rank":3,"completedAt":null,"completedBy":null,"createdAt":"V","updatedAt":"V","progress":{"completed":0,"eligible":0,"percent":null}}',
  },
  {
    status: 200,
    text: '{"id":"@5","projectId":"@4","name":"Beta","description":null,"targetDate":null,"rank":3,"completedAt":null,"completedBy":null,"createdAt":"V","updatedAt":"V","progress":{"completed":0,"eligible":0,"percent":null}}',
  },
  {
    status: 200,
    text: '[{"id":"@5","projectId":"@4","name":"Beta","description":null,"targetDate":null,"rank":3,"completedAt":null,"completedBy":null,"createdAt":"V","updatedAt":"V","progress":{"completed":0,"eligible":0,"percent":null}}]',
  },
  {
    status: 200,
    text: '{"id":"@3","boardId":"@2","boardSlug":"wire","boardName":"Integration Board","number":1,"key":"wire-1","title":"Scoped","status":"to-do","priority":"low","archivedAt":null,"startDate":null,"dueDate":null,"projectMilestoneId":null,"rank":2,"addedAt":"V","addedBy":"@1"}',
  },
  {
    status: 200,
    text: '{"id":"@3","boardId":"@2","boardSlug":"wire","boardName":"Integration Board","number":1,"key":"wire-1","title":"Scoped","status":"to-do","priority":"low","archivedAt":null,"startDate":null,"dueDate":null,"projectMilestoneId":"@5","rank":2,"addedAt":"V","addedBy":"@1"}',
  },
  {
    status: 200,
    text: '{"tickets":[{"id":"@3","boardId":"@2","boardSlug":"wire","boardName":"Integration Board","number":1,"key":"wire-1","title":"Scoped","status":"to-do","priority":"low","archivedAt":null,"startDate":null,"dueDate":null,"projectMilestoneId":"@5","rank":2,"addedAt":"V","addedBy":"@1"}],"progress":{"completed":0,"eligible":1,"percent":0}}',
  },
  { status: 200, text: '{"ok":true}' },
  {
    status: 200,
    text: '{"tickets":[],"progress":{"completed":0,"eligible":0,"percent":null}}',
  },
  {
    status: 200,
    text: '{"id":"@5","projectId":"@4","name":"Beta","description":null,"targetDate":null,"rank":3,"completedAt":"V","completedBy":{"id":"@1","name":"Integration Test User"},"createdAt":"V","updatedAt":"V","progress":{"completed":0,"eligible":0,"percent":null}}',
  },
  {
    status: 200,
    text: '{"id":"@5","projectId":"@4","name":"Beta","description":null,"targetDate":null,"rank":3,"completedAt":null,"completedBy":null,"createdAt":"V","updatedAt":"V","progress":{"completed":0,"eligible":0,"percent":null}}',
  },
  { status: 200, text: '{"ok":true}' },
  { status: 200, text: "[]" },
  {
    status: 200,
    text: '{"id":"@6","projectId":"@4","resourceType":"board","resourceId":"@2","relationship":"context","label":null,"note":null,"rank":1,"createdBy":"@1","createdAt":"V","resource":{"id":"@2","slug":"wire","name":"Integration Board","icon":"Folder","archivedAt":null}}',
  },
  {
    status: 200,
    text: '{"id":"@6","projectId":"@4","resourceType":"board","resourceId":"@2","relationship":"deliverable","label":null,"note":null,"rank":0,"createdBy":"@1","createdAt":"V","resource":{"id":"@2","slug":"wire","name":"Integration Board","icon":"Folder","archivedAt":null}}',
  },
  {
    status: 200,
    text: '[{"id":"@6","projectId":"@4","resourceType":"board","resourceId":"@2","relationship":"deliverable","label":null,"note":null,"rank":0,"createdBy":"@1","createdAt":"V","resource":{"id":"@2","slug":"wire","name":"Integration Board","icon":"Folder","archivedAt":null}}]',
  },
  { status: 204, text: "" },
  { status: 200, text: "[]" },
  {
    status: 200,
    text: '{"id":"@7","organizationId":"@0","projectId":"@4","authorId":"@1","content":"On schedule","health":"on-track","editHistory":[],"createdAt":"V","updatedAt":"V"}',
  },
  {
    status: 200,
    text: '{"id":"@7","organizationId":"@0","projectId":"@4","authorId":"@1","content":"Delayed","health":"at-risk","editHistory":[{"userId":"@1","content":"On schedule","editedAt":"V"}],"createdAt":"V","updatedAt":"V"}',
  },
  {
    status: 200,
    text: '[{"id":"@7","organizationId":"@0","projectId":"@4","authorId":"@1","authorName":"Integration Test User","content":"Delayed","health":"at-risk","editHistory":[{"userId":"@1","content":"On schedule","editedAt":"V"}],"createdAt":"V","updatedAt":"V"}]',
  },
  { status: 200, text: '{"success":true}' },
  { status: 200, text: "[]" },
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":"V","archivedBy":"@1","archivedByName":"Integration Test User","createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null}',
  },
  { status: 200, text: "[]" },
  {
    status: 200,
    text: '[{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":"V","archivedBy":"@1","archivedByName":"Integration Test User","createdAt":"V","updatedAt":"V","createdBy":"@1","progress":{"completed":0,"eligible":0,"percent":null},"health":null,"viewerPrivilege":"manage","initiative":null,"nextMilestone":null}]',
  },
  {
    status: 200,
    text: '{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","viewerPrivilege":"manage","progress":{"completed":0,"eligible":0,"percent":null},"health":null}',
  },
  {
    status: 200,
    text: '[{"id":"@4","organizationId":"@0","slug":"renamed","name":"Updated","icon":null,"color":null,"summary":"Launch","description":null,"successCriteria":null,"status":"started","priority":"high","leadUserId":"@1","leadUserName":"Integration Test User","leadTeamId":null,"leadTeamName":null,"startDate":null,"targetDate":null,"orgPrivilege":"view","archivedAt":null,"archivedBy":null,"archivedByName":null,"createdAt":"V","updatedAt":"V","createdBy":"@1","progress":{"completed":0,"eligible":0,"percent":null},"health":null,"viewerPrivilege":"manage","initiative":null,"nextMilestone":null}]',
  },
];

describe("API integration: F2-final wave C1 project wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });
  it("authenticates every route and hides project ids from outsiders", async () => {
    const fixture = await seed();
    const cases = routes(fixture);
    mockAnonymousSession();
    for (const [method, suffix, body] of cases) {
      expect(await compare(method, suffix, 401, body)).toBe("Unauthorized");
    }
    mockAuthenticatedSession((await createOrganizationMember()).user);
    for (const [method, suffix, body] of cases) {
      const byId = suffix.startsWith(`/${fixture.id}`);
      expect(await compare(method, suffix, byId ? 404 : 403, body)).toBe(
        byId
          ? "Project not found"
          : "You don't have access to this organization",
      );
    }
  });
  it("replays the project, milestone, ticket, resource and health update lifecycle", async () => {
    const effect = await lifecycle(effectFace);
    expect(
      effect.map(({ status, text }) => ({ status, text })),
      "effect transcript states every expected wire answer",
    ).toEqual(expectedLifecycleTranscript);
  });
  it("preserves validator, missing project and typed conflict faces", async () => {
    const { id, org, data } = await seed();
    await compare(
      "GET",
      `?organizationId=${org}&organizationId=other`,
      400,
      undefined,
      `{"data":{"organizationId":["${org}","other"]},"error":[{"kind":"schema","type":"string","input":["${org}","other"],"expected":"string","received":"Array","message":"Invalid type: Expected string but received Array","path":[{"type":"object","origin":"value","input":{"organizationId":["${org}","other"]},"key":"organizationId","value":["${org}","other"]}]}],"success":false}`,
    );
    await compare(
      "POST",
      `/${id}/updates`,
      400,
      { ...update, content: "   " },
      JSON.stringify({
        data: { content: "   ", health: "on-track" },
        error: [
          {
            kind: "validation",
            type: "min_length",
            input: "",
            expected: ">=1",
            received: "0",
            message: "Invalid length: Expected >=1 but received 0",
            requirement: 1,
            path: [
              {
                type: "object",
                origin: "value",
                input: { content: "   ", health: "on-track" },
                key: "content",
                value: "   ",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    expect(await compare("GET", "/missing", 404)).toBe("Project not found");
    expect(await compare("POST", "", 409, data)).toBe(
      "Project slug is already reserved",
    );
  });
  it("checks milestone validation before privilege, then organization permission", async () => {
    const { id, org } = await seed();
    const { user } = await createOrganizationMember();
    await db.insert(schema.organizationMemberTable).values({
      organizationId: org,
      userId: user.id,
      role: "member",
      joinedAt: new Date(),
    });
    mockAuthenticatedSession(user);
    const path = `/${id}/milestones`;
    await db
      .update(schema.projectTable)
      .set({ orgPrivilege: "view" })
      .where(eq(schema.projectTable.id, id));
    expect(await compare("GET", path, 200)).toBe("[]");
    expect(await compare("POST", path, 404, milestone)).toBe(
      "Project not found",
    );
    await compare("POST", `/${id}/updates`, 404, update, "Project not found");
    await db
      .update(schema.projectTable)
      .set({ orgPrivilege: "edit" })
      .where(eq(schema.projectTable.id, id));
    await compare(
      "POST",
      path,
      400,
      {},
      JSON.stringify({
        data: {},
        error: [
          {
            kind: "schema",
            type: "object",
            expected: '"name"',
            received: "undefined",
            message: 'Invalid key: Expected "name" but received undefined',
            path: [{ type: "object", origin: "key", input: {}, key: "name" }],
          },
        ],
        success: false,
      }),
    );
    expect(await compare("POST", path, 403, milestone)).toBe(
      "Insufficient permissions",
    );
  });
  it("also requires task:update on each ticket mutation", async () => {
    const { org, id } = await seed();
    await db.insert(schema.organizationRoleTable).values({
      organizationId: org,
      role: "owner",
      permission: JSON.stringify({ project: ["update"] }),
    });
    const path = `/${id}/tickets`;
    await compare(
      "POST",
      path,
      403,
      { taskId: "missing" },
      "Insufficient permissions",
    );
    await compare(
      "DELETE",
      `${path}/missing`,
      403,
      undefined,
      "Insufficient permissions",
    );
    await compare(
      "PUT",
      `${path}/missing`,
      403,
      { projectMilestoneId: null },
      "Insufficient permissions",
    );
  });
});
