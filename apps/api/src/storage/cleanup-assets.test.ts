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

vi.mock("./s3", () => ({
  deleteS3Object: vi.fn(async () => undefined),
}));

import {
  contentReferencesAsset,
  deleteOrphanedAssets,
  extractAssetIds,
  getTaskAssetKeys,
} from "./cleanup-assets";
import { deleteS3Object } from "./s3";

describe("extractAssetIds (pure)", () => {
  it("extracts unique asset ids from asset urls", () => {
    expect(
      extractAssetIds(
        "x /api/asset/abc123 y /api/asset/abc123 /api/asset/def456",
      ),
    ).toEqual(new Set(["abc123", "def456"]));
  });

  it("returns an empty set for empty content", () => {
    expect(extractAssetIds(null)).toEqual(new Set());
    expect(extractAssetIds(undefined)).toEqual(new Set());
  });

  it("contentReferencesAsset checks membership", () => {
    expect(contentReferencesAsset("/api/asset/abc1", "abc1")).toBe(true);
    expect(contentReferencesAsset("/api/asset/abc1", "zzz")).toBe(false);
  });
});

describe("cleanup-assets parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns early without queries when nothing was removed", async () => {
    await deleteOrphanedAssets("/api/asset/a1", "/api/asset/a1", {
      taskId: "t1",
    });
    expect(deleteS3Object).not.toHaveBeenCalled();
  });

  it("deletes unreferenced assets from S3 and the database", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "a1", objectKey: "key-a1" }], [undefined], [], []],
      }),
    );
    await deleteOrphanedAssets("/api/asset/a1", "", { taskId: "t1" });
    expect(deleteS3Object).toHaveBeenCalledWith("key-a1");
  });

  it("keeps assets still referenced by the task description", async () => {
    state.set(
      fakeDb({
        selectQueue: [
          [{ id: "a1", objectKey: "key-a1" }],
          [{ description: "see /api/asset/a1" }],
          [],
          [],
        ],
      }),
    );
    await deleteOrphanedAssets("/api/asset/a1", "", { taskId: "t1" });
    expect(deleteS3Object).not.toHaveBeenCalled();
  });

  it("keeps assets when their S3 delete fails", async () => {
    vi.mocked(deleteS3Object).mockRejectedValueOnce(new Error("s3 down"));
    state.set(
      fakeDb({
        selectQueue: [[{ id: "a1", objectKey: "key-a1" }], [undefined], [], []],
      }),
    );
    await deleteOrphanedAssets("/api/asset/a1", "", { taskId: "t1" });
    expect(deleteS3Object).toHaveBeenCalledWith("key-a1");
  });

  it("returns the object keys for a task", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ objectKey: "k1" }, { objectKey: "k2" }]],
      }),
    );
    expect(await getTaskAssetKeys("t1")).toEqual(["k1", "k2"]);
  });
});
