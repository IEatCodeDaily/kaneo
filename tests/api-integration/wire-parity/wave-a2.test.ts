import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A2 wire parity (KFL-438): task-template, external-link,
 * search. Both faces through the real app chain; the Effect face must
 * serve every case (x-kaneo-face) with byte-identical bodies and headers.
 * The querySchema replay (search) and the taskId-by-query DELETE are the
 * new executor surfaces under test.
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
  number: number,
) => {
  const inserted = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      columnId,
      userId,
      title: "Wave A2 task",
      number,
      position: 0,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
};

describe("API integration: F2-final wave A2 wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("task-template: GET empty, POST create, GET non-empty - both faces", async () => {
    // Per-face ORGANIZATIONS: task_template has unique(organizationId, name),
    // so a same-org second create is a raw DatabaseError 500 - parity
    // compares two first-creates in two orgs instead.
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    mockAuthenticatedSession(memberA.user);
    const honoGet0 = await honoFace(
      `/api/task-template/organization/${memberA.organization.id}`,
    );
    const honoGet0Text = await honoGet0.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet0 = await effectFace(
      `/api/task-template/organization/${memberB.organization.id}`,
    );
    const effectGet0Text = await effectGet0.text();
    expect(effectGet0.status).toBe(honoGet0.status);
    expect(honoGet0.status).toBe(200);
    expect(effectGet0.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGet0Text).toBe(honoGet0Text);
    expect(sortedHeaders(effectGet0)).toBe(sortedHeaders(honoGet0));

    const body = {
      name: "Bug report",
      data: {
        title: "Template task",
        description: null,
        priority: null,
        startDate: null,
        dueDate: null,
        labels: ["triage"],
        startDateOffset: "+1d",
        dueDateOffset: "-2w",
      },
    };
    mockAuthenticatedSession(memberA.user);
    const honoPost = await honoFace(
      `/api/task-template/organization/${memberA.organization.id}`,
      jsonInit("POST", body),
    );
    const honoText = await honoPost.text();
    mockAuthenticatedSession(memberB.user);
    const effectPost = await effectFace(
      `/api/task-template/organization/${memberB.organization.id}`,
      jsonInit("POST", body),
    );
    const effectText = await effectPost.text();
    expect(effectPost.status).toBe(honoPost.status);
    expect(honoPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(["id", "organizationId", "createdAt", "updatedAt"])(
        effectText,
      ),
    ).toBe(
      normalizeBody(["id", "organizationId", "createdAt", "updatedAt"])(
        honoText,
      ),
    );
    expect(sortedHeaders(effectPost)).toBe(sortedHeaders(honoPost));
    const honoTemplate = JSON.parse(honoText) as { id: string };
    const effectTemplate = JSON.parse(effectText) as { id: string };

    // GET non-empty: each face lists its own org's single template; the
    // volatile id values are normalized away.
    mockAuthenticatedSession(memberA.user);
    const honoGet1 = await honoFace(
      `/api/task-template/organization/${memberA.organization.id}`,
    );
    const honoGet1Text = await honoGet1.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet1 = await effectFace(
      `/api/task-template/organization/${memberB.organization.id}`,
    );
    const effectGet1Text = await effectGet1.text();
    expect(effectGet1.status).toBe(honoGet1.status);
    const getVolatile = ["id", "organizationId", "createdAt", "updatedAt"];
    expect(normalizeBody(getVolatile)(effectGet1Text)).toBe(
      normalizeBody(getVolatile)(honoGet1Text),
    );

    // DELETE each face's own template
    mockAuthenticatedSession(memberA.user);
    const honoDel = await honoFace(
      `/api/task-template/organization/${memberA.organization.id}/${honoTemplate.id}`,
      { method: "DELETE" },
    );
    const honoDelText = await honoDel.text();
    mockAuthenticatedSession(memberB.user);
    const effectDel = await effectFace(
      `/api/task-template/organization/${memberB.organization.id}/${effectTemplate.id}`,
      { method: "DELETE" },
    );
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(["id", "organizationId", "createdAt", "updatedAt"])(
        effectDelText,
      ),
    ).toBe(
      normalizeBody(["id", "organizationId", "createdAt", "updatedAt"])(
        honoDelText,
      ),
    );
    expect(sortedHeaders(effectDel)).toBe(sortedHeaders(honoDel));
  });

  it("task-template: unauthenticated is 401 and invalid body is 400 on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAnonymousSession } = await import("../helpers/auth");
    mockAnonymousSession();
    const hono = await honoFace(
      `/api/task-template/organization/${member.organization.id}`,
      jsonInit("POST", { name: "x", data: { title: "t" } }),
    );
    const effect = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
      jsonInit("POST", { name: "x", data: { title: "t" } }),
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect.text()).toBe(await hono.text());
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));

    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const bad = { name: "", data: { title: "t", startDateOffset: "nope" } };
    const hono400 = await honoFace(
      `/api/task-template/organization/${member.organization.id}`,
      jsonInit("POST", bad),
    );
    const effect400 = await effectFace(
      `/api/task-template/organization/${member.organization.id}`,
      jsonInit("POST", bad),
    );
    expect(effect400.status).toBe(hono400.status);
    expect(hono400.status).toBe(400);
    expect(effect400.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(await effect400.text())).toBe(
      normalizeBody([])(await hono400.text()),
    );
  });

  it("external-link: list empty, create, delete (taskId by query) - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      1,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const honoList0 = await honoFace(`/api/external-link/task/${taskA.id}`);
    const effectList0 = await effectFace(`/api/external-link/task/${taskB.id}`);
    expect(effectList0.status).toBe(honoList0.status);
    expect(honoList0.status).toBe(200);
    expect(effectList0.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effectList0.text()).toBe(await honoList0.text());

    const createBody = {
      taskId: "",
      url: "https://example.com/issue/42",
      title: "Upstream issue",
    };
    const honoPost = await honoFace(
      "/api/external-link",
      jsonInit("POST", { ...createBody, taskId: taskA.id }),
    );
    const effectPost = await effectFace(
      "/api/external-link",
      jsonInit("POST", { ...createBody, taskId: taskB.id }),
    );
    expect(effectPost.status).toBe(honoPost.status);
    expect(honoPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    const linkVolatile = ["id", "taskId", "createdAt", "updatedAt"];
    const honoPostText = await honoPost.text();
    const effectPostText = await effectPost.text();
    expect(normalizeBody(linkVolatile)(effectPostText)).toBe(
      normalizeBody(linkVolatile)(honoPostText),
    );
    const honoLink = JSON.parse(honoPostText) as { id: string };
    const effectLink = JSON.parse(effectPostText) as { id: string };

    // DELETE with taskId in the query string (the hono face documents this)
    const honoDel = await honoFace(
      `/api/external-link/${honoLink.id}?taskId=${taskA.id}`,
      { method: "DELETE" },
    );
    const effectDel = await effectFace(
      `/api/external-link/${effectLink.id}?taskId=${taskB.id}`,
      { method: "DELETE" },
    );
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    const delVolatile = ["id", "taskId", "createdAt", "updatedAt"];
    expect(normalizeBody(delVolatile)(await effectDel.text())).toBe(
      normalizeBody(delVolatile)(await honoDel.text()),
    );
    expect(sortedHeaders(effectDel)).toBe(sortedHeaders(honoDel));
  });

  it("search: missing q is the same validation-400; valid query matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // Missing q -> the querySchema replay must produce hono's failure face
    const hono400 = await honoFace("/api/search?organizationId=nope");
    const effect400 = await effectFace("/api/search?organizationId=nope");
    expect(effect400.status).toBe(hono400.status);
    expect(hono400.status).toBe(400);
    expect(effect400.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(await effect400.text())).toBe(
      normalizeBody([])(await hono400.text()),
    );
    expect(sortedHeaders(effect400)).toBe(sortedHeaders(hono400));

    // Valid query: organizationId required by the query source, q present
    const hono = await honoFace(
      `/api/search?q=wave&organizationId=${member.organization.id}&limit=10`,
    );
    const effect = await effectFace(
      `/api/search?q=wave&organizationId=${member.organization.id}&limit=10`,
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect.text()).toBe(await hono.text());
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
  });

  it("external-link: adversarial url/taskId validation matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      3,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      member.user.id,
      4,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // ftp: and javascript: schemes, whitespace-padded, >2048 chars: every
    // hono rejection must replay byte-for-byte on the Effect face.
    // NOTE: whitespace-padded https URLs are VALID on both faces (the
    // validator trims first), so they are not in this list.
    const cases = [
      { url: "ftp://example.com/file", title: "ftp" },
      { url: "javascript:alert(1)", title: "js" },
      { url: `https://example.com/${"a".repeat(2100)}`, title: "long" },
    ];
    for (const bad of cases) {
      const hono = await honoFace(
        "/api/external-link",
        jsonInit("POST", { ...bad, taskId: taskA.id }),
      );
      const honoText = await hono.text();
      const effect = await effectFace(
        "/api/external-link",
        jsonInit("POST", { ...bad, taskId: taskB.id }),
      );
      const effectText = await effect.text();
      expect(effect.status, `effect face for ${bad.title}`).toBe(hono.status);
      expect(hono.status, `hono face for ${bad.title}`).toBe(400);
      expect(effect.headers.get("x-kaneo-face")).toBe("effect");
      // the failure payload echoes the raw input incl. the per-face taskId
      expect(normalizeBody(["taskId"])(effectText)).toBe(
        normalizeBody(["taskId"])(honoText),
      );
      expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
    }

    // DELETE without taskId: the hono face's query validator must 400 and
    // the Effect face must replay that (not an org-access 404).
    const honoDel = await honoFace("/api/external-link/some-id", {
      method: "DELETE",
    });
    const effectDel = await effectFace("/api/external-link/some-id", {
      method: "DELETE",
    });
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(400);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(await effectDel.text())).toBe(
      normalizeBody([])(await honoDel.text()),
    );
    expect(sortedHeaders(effectDel)).toBe(sortedHeaders(honoDel));
  });

  it("search: limit defaults to the hono validator's 20 on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const hono = await honoFace(
      `/api/search?q=limit-default&organizationId=${member.organization.id}`,
    );
    const effect = await effectFace(
      `/api/search?q=limit-default&organizationId=${member.organization.id}`,
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect.text()).toBe(await hono.text());
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
  });
});
