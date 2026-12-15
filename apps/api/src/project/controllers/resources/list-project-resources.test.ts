import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

const privileges = vi.hoisted(() => new Map<string, string>());
const access = vi.hoisted(() => ({
  visible: new Set<string>(),
}));

vi.mock("../../../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    requireResourcePrivilege: vi.fn(
      async (input: { resourceId: string; required: string }) =>
        (privileges.get(input.resourceId) ?? "none") === input.required ||
        (privileges.get(input.resourceId) ?? "none") === "manage",
    ),
    listAccessibleResourceIds: vi.fn(async (input: { resourceIds: string[] }) =>
      input.resourceIds.filter((id) => access.visible.has(id)),
    ),
  };
});

import listProjectResources from "./list-project-resources";
import { assertProjectPrivilegeEffect } from "./shared";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const createdAt = new Date("2026-08-31T12:00:00.000Z");

describe("listProjectResources parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    privileges.set("p1", "view");
    access.visible = new Set(["board-visible"]);
    state.set(fakeDb({}));
  });

  it("404s (no leak) when the project guard denies", async () => {
    privileges.set("p1", "none");
    const error = await failureOf(() => listProjectResources("o1", "p1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("unions the three link tables in rank order, omitting inaccessible resources", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [
            {
              id: "b-link",
              projectId: "p1",
              boardId: "board-visible",
              relationship: "context",
              label: null,
              note: null,
              rank: 2,
              createdBy: "u1",
              createdAt,
            },
          ],
          [
            {
              id: "r-link",
              projectId: "p1",
              repoId: "repo-visible",
              relationship: "dependency",
              label: null,
              note: null,
              rank: 1,
              createdBy: "u1",
              createdAt,
            },
          ],
          [
            {
              id: "t-link",
              projectId: "p1",
              tableId: "table-hidden",
              relationship: "context",
              label: null,
              note: null,
              rank: 0,
              createdBy: "u1",
              createdAt,
            },
          ],
          // board rows for the visible set
          [
            {
              id: "board-visible",
              slug: "visible-board",
              name: "Visible board",
              icon: null,
              archivedAt: null,
            },
          ],
          // repo rows for the visible set
          [
            {
              id: "repo-visible",
              owner: "acme",
              name: "repo",
              provider: "github",
              url: "https://example.test/acme/repo",
              description: null,
              isActive: true,
            },
          ],
          // table rows (none visible)
          [],
        ],
      }),
    );
    access.visible = new Set(["board-visible", "repo-visible"]);
    const links = await listProjectResources("o1", "p1", "u1");
    expect(links.map((link) => link.id)).toEqual(["r-link", "b-link"]);
    expect(links[0]).toMatchObject({
      resourceType: "repo",
      resourceId: "repo-visible",
    });
    expect(links[1]).toMatchObject({
      resourceType: "board",
      resource: { id: "board-visible" },
    });
    // The hidden table link is omitted with no metadata leakage.
    expect(JSON.stringify(links)).not.toContain("table-hidden");
  });

  it("typed privilege guard twin resolves on success", async () => {
    await expect(
      Effect.runPromise(
        assertProjectPrivilegeEffect("o1", "p1", "u1", "view") as Effect.Effect<
          void,
          unknown
        >,
      ),
    ).resolves.toBeUndefined();
  });
});
