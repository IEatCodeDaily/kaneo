import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { databaseLayerMock } from "../database/service";
import { fakeDb } from "../effect/test";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  privilege: vi.fn(),
  team: vi.fn(),
}));
vi.mock("../notification/controllers/create-notification", () => ({
  createNotificationEffect: mocks.notify,
}));
vi.mock("../resource-access", () => ({
  getResourcePrivilege: mocks.privilege,
  privilegeAllows: (actual: string) => actual !== "none",
}));
vi.mock("../team/effective-membership", () => ({
  getEffectiveTeamMembersEffect: mocks.team,
}));

import { checkUnassignedTicketsEffect } from "./unassigned-tickets";

const ticket = (id: string, boardId = "b1", extra = {}) => ({
  id,
  title: `Ticket ${id}`,
  number: 1,
  boardId,
  boardName: "Pilot",
  organizationId: "org",
  ownerId: null,
  ownerTeamId: null,
  ...extra,
});
const members = [
  { userId: "boss", role: "owner" },
  { userId: "ayu", role: "member" },
];
const run = async (
  tickets: unknown[],
  recorded: string[],
  people = members,
) => {
  const client = fakeDb({
    // The first select is the subquery that forgets assigned tickets.
    selectQueue: [[], tickets, people],
    returningRows: recorded.map((taskId) => ({ taskId })),
  }) as { delete: () => unknown; insert: () => unknown };
  const remove = vi.spyOn(client, "delete");
  const insert = vi.spyOn(client, "insert");
  await Effect.runPromise(
    Effect.provide(checkUnassignedTicketsEffect(), databaseLayerMock(client)),
  );
  return {
    removed: remove.mock.calls.length,
    inserts: insert.mock.calls.length,
  };
};
const told = () => mocks.notify.mock.calls.map(([input]) => input.userId);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notify.mockReturnValue(Effect.succeed({ id: "n" }));
  mocks.privilege.mockResolvedValue("view");
  mocks.team.mockReturnValue(Effect.succeed([]));
});

describe("checkUnassignedTicketsEffect", () => {
  it("sends nothing when every ticket has somebody", async () => {
    await run([], []);
    expect(told()).toEqual([]);
  });

  it("sends the organization's owners one alert with the count", async () => {
    await run([ticket("t1"), ticket("t2")], ["t1", "t2"]);
    expect(told()).toEqual(["boss"]);
    expect(mocks.notify.mock.calls[0]?.[0]).toMatchObject({
      type: "task_needs_assignee",
      eventData: { boardName: "Pilot", count: 2, taskTitle: "Ticket t1" },
      resourceId: "t1",
    });
  });

  it("leaves tickets to the server that recorded them", async () => {
    await run([ticket("t1")], []);
    expect(told()).toEqual([]);
  });

  it("tells the board's person or team if they can see the board", async () => {
    await run([ticket("t1", "b1", { ownerId: "ayu" })], ["t1"]);
    expect(told()).toEqual(["ayu"]);
    mocks.notify.mockClear();
    mocks.team.mockReturnValue(Effect.succeed([{ userId: "ayu" }]));
    await run([ticket("t1", "b1", { ownerTeamId: "team" })], ["t1"]);
    expect(told()).toEqual(["ayu"]);
    mocks.notify.mockClear();
    mocks.privilege.mockResolvedValue("none");
    await run([ticket("t1", "b1", { ownerId: "ayu" })], ["t1"]);
    expect(told()).toEqual(["boss"]);
  });

  it("goes on after a failed board, and forgets its tickets", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.notify.mockReturnValueOnce(Effect.fail(new Error("down")));
    const { removed } = await run(
      [ticket("t1", "b1"), ticket("t1", "b2")],
      ["t1"],
    );
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledOnce();
    // Once at the start of the run, once for the failed board.
    expect(removed).toBe(2);
    error.mockRestore();
  });

  it("tells the other owners when one cannot be told", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.notify.mockReturnValueOnce(Effect.fail(new Error("gone")));
    const owners = ["gone", "boss"].map((userId) => ({
      userId,
      role: "owner",
    }));
    const { removed } = await run([ticket("t1")], ["t1"], owners);
    expect(told()).toEqual(["gone", "boss"]);
    expect(error).toHaveBeenCalledOnce();
    // Somebody heard, so the ticket stays recorded.
    expect(removed).toBe(1);
    error.mockRestore();
  });

  it("records more tickets than one insert can hold", async () => {
    const many = Array.from({ length: 10_001 }, (_, i) => ticket(`t${i}`));
    expect((await run(many, ["t0"])).inserts).toBe(2);
    expect(told()).toEqual(["boss"]);
  });
});
