import { beforeEach, describe, expect, it, vi } from "vitest";

const getTasksMock = vi.hoisted(() => vi.fn());

vi.mock("../../task/controllers/get-tasks", () => ({
  default: getTasksMock,
}));

import { getPublicBoard } from "./get-public-board";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("getPublicBoard parity", () => {
  beforeEach(() => {
    getTasksMock.mockReset();
  });

  it("returns the board data when public", async () => {
    getTasksMock.mockResolvedValue({ data: { isPublic: true, id: "b1" } });
    expect(await getPublicBoard("b1")).toEqual({ isPublic: true, id: "b1" });
    expect(getTasksMock).toHaveBeenCalledWith("b1");
  });

  it("404s when the board data is absent", async () => {
    getTasksMock.mockResolvedValue({ data: null });
    const error = await failureOf(() => getPublicBoard("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("403s when the board is not public", async () => {
    getTasksMock.mockResolvedValue({ data: { isPublic: false } });
    const error = await failureOf(() => getPublicBoard("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(403);
    expect(error?.message).toBe("Board is not public");
  });
});
