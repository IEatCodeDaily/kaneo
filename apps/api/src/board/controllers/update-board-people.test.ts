import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { databaseLayerMock } from "../../database/service";
import { expectEffectFailure, fakeDb } from "../../effect/test";
import { getBoardAssigneeEffect } from "../assignee";
import { updateBoardEffect } from "./update-board";

type People = {
  defaultAssigneeId?: string | null;
  defaultAssigneeTeamId?: string | null;
  ownerId?: string | null;
  ownerTeamId?: string | null;
};
const nobody = {
  defaultAssigneeId: null,
  defaultAssigneeTeamId: null,
  ownerId: null,
  ownerTeamId: null,
};

/** `found` is what the lookup of each named person or team answers. */
function update(
  current: People,
  sent: People,
  found: unknown[] = [{ id: "x" }],
) {
  const client = fakeDb({
    selectQueue: [[{ id: "b", ...nobody, ...current }], found],
    returningRows: [{ id: "b" }],
  }) as { set: (values: unknown) => unknown };
  const set = vi.spyOn(client, "set");
  const program = Effect.provide(
    updateBoardEffect(
      "b",
      "Board",
      "Folder",
      "board",
      "",
      false,
      "org",
      undefined,
      sent.defaultAssigneeId,
      sent.defaultAssigneeTeamId,
      sent.ownerId,
      sent.ownerTeamId,
    ),
    databaseLayerMock(client),
  );
  return { program, saved: () => set.mock.calls[0]?.[0] };
}

describe("updateBoardEffect: owner and default assignee", () => {
  it.each<[string, People, People, People]>([
    [
      "a person replaces a team",
      { ownerTeamId: "t" },
      { ownerId: "u" },
      { ownerId: "u", ownerTeamId: null },
    ],
    [
      "a team replaces a person",
      { defaultAssigneeId: "u" },
      { defaultAssigneeTeamId: "t" },
      { defaultAssigneeId: null, defaultAssigneeTeamId: "t" },
    ],
    [
      "a null alone leaves the other kind",
      { ownerTeamId: "t" },
      { ownerId: null },
      { ownerId: null, ownerTeamId: "t" },
    ],
    [
      "both null gives the board to the organization",
      { ownerId: "u" },
      { ownerId: null, ownerTeamId: null },
      { ownerId: null, ownerTeamId: null },
    ],
  ])("%s", async (_name, current, sent, expected) => {
    const { program, saved } = update(current, sent);
    await Effect.runPromise(program);
    expect(saved()).toMatchObject(expected);
  });

  it("changes neither when nothing was sent", async () => {
    const { program, saved } = update({ ownerId: "u" }, {});
    await Effect.runPromise(program);
    expect(saved()).not.toHaveProperty("ownerId");
    expect(saved()).not.toHaveProperty("defaultAssigneeId");
  });

  it.each<[string, People, People, unknown[]]>([
    ["two at once", {}, { ownerId: "u", ownerTeamId: "t" }, [{ id: "x" }]],
    ["a person from outside", {}, { ownerId: "u" }, []],
    ["a team from outside", {}, { defaultAssigneeTeamId: "t" }, []],
    [
      "clearing the default",
      { defaultAssigneeId: "u" },
      { defaultAssigneeId: null },
      [],
    ],
  ])("refuses %s", async (_name, current, sent, found) => {
    await expectEffectFailure(
      update(current, sent, found).program,
      "BoardValidationError",
    );
  });
});

describe("getBoardAssigneeEffect", () => {
  it.each([
    ["the default person", { userId: "u", teamId: "t" }, ["u", null]],
    ["the default team", { teamId: "t", ownerId: "o" }, [null, "t"]],
    ["the owner", { ownerId: "o", ownerTeamId: "ot" }, ["o", null]],
    ["the owning team", { ownerTeamId: "ot" }, [null, "ot"]],
    ["nobody", {}, [null, null]],
  ])("answers %s", async (_name, row, [userId, teamId]) => {
    const answer = await Effect.runPromise(
      Effect.provide(
        getBoardAssigneeEffect("b"),
        databaseLayerMock(fakeDb({ select: [row] })),
      ),
    );
    expect(answer).toEqual({ userId, teamId });
  });
});
