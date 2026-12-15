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
  deleteOrganizationAvatar,
  getOrganizationAvatar,
  saveOrganizationAvatar,
} from "./avatar";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("organization avatar parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("saveOrganizationAvatar stores the data URL and returns the public shape", async () => {
    state.set(fakeDb({ returningRows: [{ id: "o-1" }] }));
    expect(
      await saveOrganizationAvatar({
        organizationId: "o-1",
        contentType: "image/png",
        data: PNG,
      }),
    ).toEqual({
      id: "o-1",
      url: "/api/organization/avatar/o-1",
      size: 70,
    });
  });

  it("saveOrganizationAvatar returns null when the organization is missing", async () => {
    state.set(fakeDb({ returningRows: [] }));
    expect(
      await saveOrganizationAvatar({
        organizationId: "missing",
        contentType: "image/png",
        data: PNG,
      }),
    ).toBeNull();
  });

  it("saveOrganizationAvatar fails with the exact decode message", async () => {
    const error = await failureOf(() =>
      saveOrganizationAvatar({
        organizationId: "o-1",
        contentType: "image/gif",
        data: PNG,
      }),
    );
    expect(error?.message).toBe(
      "Unsupported image type. Upload a PNG, JPEG, or WebP image.",
    );
  });

  it("getOrganizationAvatar decodes the stored data URL with an etag", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ logo: `data:image/png;base64,${PNG}` }]],
      }),
    );
    const result = await getOrganizationAvatar("o-1");
    expect(result?.mimeType).toBe("image/png");
    expect(result?.etag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(result?.bytes.length).toBe(70);
  });

  it("getOrganizationAvatar returns null for missing org or unparsable logo", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getOrganizationAvatar("missing")).toBeNull();
    state.set(fakeDb({ selectQueue: [[{ logo: "not-a-data-url" }]] }));
    expect(await getOrganizationAvatar("o-1")).toBeNull();
  });

  it("deleteOrganizationAvatar reports whether a row was cleared", async () => {
    state.set(fakeDb({ returningRows: [{ id: "o-1" }] }));
    expect(await deleteOrganizationAvatar("o-1")).toEqual({ deleted: true });
    state.set(fakeDb({ returningRows: [] }));
    expect(await deleteOrganizationAvatar("missing")).toEqual({
      deleted: false,
    });
  });
});
