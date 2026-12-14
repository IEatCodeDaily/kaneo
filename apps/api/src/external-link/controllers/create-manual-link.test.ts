import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import { createManualLink } from "./create-manual-link";

describe("createManualLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the existing link when the URL is already attached", async () => {
    state.set(
      fakeDb({
        query: {
          externalLinkTable: {
            first: { id: "l1", url: "https://x.dev", metadata: '{"x":2}' },
          },
        },
      }),
    );
    expect(
      await createManualLink({
        taskId: "t1",
        url: "https://x.dev",
        title: null,
      }),
    ).toEqual({ id: "l1", url: "https://x.dev", metadata: { x: 2 } });
  });

  it("creates the manual link with a null metadata face", async () => {
    const created = { id: "l2", url: "https://y.dev", title: null };
    state.set(
      fakeDb({
        query: { externalLinkTable: { first: undefined } },
        returningRows: [created],
      }),
    );
    expect(
      await createManualLink({
        taskId: "t1",
        url: "https://y.dev",
        title: "  Y  ",
      }),
    ).toEqual({ ...created, metadata: null });
  });

  it("resolves undefined when the insert returns no rows", async () => {
    state.set(
      fakeDb({
        query: { externalLinkTable: { first: undefined } },
        returningRows: [],
      }),
    );
    expect(
      await createManualLink({ taskId: "t1", url: "https://z.dev" }),
    ).toBeUndefined();
  });
});
