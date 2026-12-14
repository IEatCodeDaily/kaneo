import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import {
  renameBoardKey,
  renameOrganizationSlug,
  renameProjectSlug,
} from "./rename-identity";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("renameOrganizationSlug parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("400s on an invalid slug", async () => {
    const error = await failureOf(() => renameOrganizationSlug("org-1", "a"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Invalid organization slug");
  });

  it("404s when the organization does not exist", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      renameOrganizationSlug("org-1", "new-slug"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Organization not found");
  });

  it("returns the organization unchanged when the slug already matches", async () => {
    const organization = { id: "org-1", slug: "nevrlabs" };
    state.set(fakeDb({ selectQueue: [[organization]] }));
    expect(await renameOrganizationSlug("org-1", "NevrLabs")).toEqual(
      organization,
    );
  });

  it("409s when another organization owns the slug", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "org-1", slug: "old-name" }],
          [{ id: "org-2" }],
          [],
        ],
      }),
    );
    const error = await failureOf(() => renameOrganizationSlug("org-1", "taken"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Organization slug is already reserved");
  });

  it("409s when an alias owned by another organization claims the slug", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "org-1", slug: "old-name" }],
          [],
          [{ organizationId: "org-9" }],
        ],
      }),
    );
    const error = await failureOf(() => renameOrganizationSlug("org-1", "aliased"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Organization slug is already reserved");
  });

  it("renames and returns the updated row when the only claim is the org's own alias", async () => {
    const updated = { id: "org-1", slug: "new-name" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "org-1", slug: "old-name" }],
          [],
          [{ organizationId: "org-1" }],
        ],
        returningRows: [updated],
      }),
    );
    expect(await renameOrganizationSlug("org-1", "new-name")).toEqual(updated);
  });
});

describe("renameBoardKey parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("400s on an invalid key", async () => {
    const error = await failureOf(() => renameBoardKey("b1", "org-1", "a"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Invalid board key");
  });

  it("404s when the board does not exist in the organization", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => renameBoardKey("b1", "org-1", "NEWKEY"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("returns the unchanged key when the board already uses it", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "b1", slug: "KFL" }]] }));
    expect(await renameBoardKey("b1", "org-1", "kfl")).toEqual({
      id: "b1",
      key: "KFL",
    });
  });

  it("409s when another board owns the key", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "b1", slug: "OLDK" }],
          [{ id: "b2" }],
          [],
        ],
      }),
    );
    const error = await failureOf(() => renameBoardKey("b1", "org-1", "TAKEN"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Board key is already reserved");
  });

  it("renames and returns the updated key when the only claim is the board's own alias", async () => {
    const updated = { id: "b1", key: "NEWK" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "b1", slug: "OLDK" }],
          [],
          [{ boardId: "b1" }],
        ],
        returningRows: [updated],
      }),
    );
    expect(await renameBoardKey("b1", "org-1", "newk")).toEqual(updated);
  });
});

describe("renameProjectSlug parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("400s on an invalid slug", async () => {
    const error = await failureOf(() => renameProjectSlug("p1", "org-1", "a"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Invalid project slug");
  });

  it("404s when the project does not exist in the organization", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      renameProjectSlug("p1", "org-1", "new-slug"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("returns the unchanged slug when the project already uses it", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "p1", slug: "alpha" }]] }));
    expect(await renameProjectSlug("p1", "org-1", "ALPHA")).toEqual({
      id: "p1",
      slug: "alpha",
    });
  });

  it("409s when another project owns the slug", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "p1", slug: "old" }],
          [{ id: "p2" }],
          [],
        ],
      }),
    );
    const error = await failureOf(() => renameProjectSlug("p1", "org-1", "new"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Project slug is already reserved");
  });

  it("renames and returns the updated row when the only claim is the project's own alias", async () => {
    const updated = { id: "p1", slug: "new" };
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "p1", slug: "old" }],
          [],
          [{ projectId: "p1" }],
        ],
        returningRows: [updated],
      }),
    );
    expect(await renameProjectSlug("p1", "org-1", "new")).toEqual(updated);
  });
});
