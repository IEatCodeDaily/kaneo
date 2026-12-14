import { Data, Effect } from "effect";
import { describe, expect, it } from "vitest";
import { expectEffectFailure, fakeDb, itEffect } from "./test";

class Boom extends Data.TaggedError("Boom")<{
  readonly message: string;
}> {}

class Quiet extends Data.TaggedError("Quiet")<{
  readonly code: number;
}> {}

describe("itEffect runner", () => {
  itEffect("runs a succeeding program as a test", Effect.succeed(2));
});

describe("expectEffectFailure", () => {
  it("returns the tagged error and asserts the tag", async () => {
    const error = await expectEffectFailure(
      Effect.fail(new Boom({ message: "x" })),
      "Boom",
    );
    expect(error.message).toBe("x");
  });

  it("rejects when the program succeeds", async () => {
    await expect(
      expectEffectFailure(Effect.succeed(1), "Boom"),
    ).rejects.toThrow("expected program to fail with Boom");
  });

  it("rejects when a different tag fails", async () => {
    await expect(
      expectEffectFailure(Effect.fail(new Quiet({ code: 1 })), "Boom"),
    ).rejects.toThrow("expected Boom, got Quiet");
  });
});

describe("fakeDb", () => {
  it("returns canned rows through the select chain", async () => {
    const db = fakeDb({ select: [{ id: "1" }] });
    const rows = await (
      db as {
        select: () => {
          from: (t: unknown) => {
            innerJoin: (
              t: unknown,
              on: unknown,
            ) => {
              where: (w: unknown) => {
                limit: (n: number) => Promise<unknown[]>;
              };
            };
          };
        };
      }
    )
      .select()
      .from({})
      .innerJoin({}, {})
      .where({})
      .limit(1);
    expect(rows).toEqual([{ id: "1" }]);
  });

  it("orderBy resolves the canned rows", async () => {
    const db = fakeDb({ select: [{ id: "2" }] });
    const rows = await (
      db as { select: () => { orderBy: (c: unknown) => Promise<unknown[]> } }
    )
      .select()
      .orderBy({});
    expect(rows).toEqual([{ id: "2" }]);
  });

  it("returns an empty row set when nothing is canned", async () => {
    const db = fakeDb();
    const rows = await (
      db as {
        select: () => { limit: (n: number) => Promise<unknown[]> };
      }
    )
      .select()
      .limit(1);
    expect(rows).toEqual([]);
  });

  it("execute resolves query rows and carries the driver .rows", async () => {
    const db = fakeDb({ rows: [{ exists: true }] });
    const result = await (
      db as {
        execute: (q: unknown) => Promise<{ rows: unknown[] } & unknown[]>;
      }
    ).execute({});
    // Raw driver face: `.rows` carries the canned driver rows.
    expect(result.rows).toEqual([{ exists: true }]);
    // Without a pending select the builder face resolves empty.
    expect(result).toHaveLength(0);
  });

  it("insert().values() resolves", async () => {
    const db = fakeDb();
    await expect(
      (
        db as {
          insert: (t: unknown) => {
            values: (rows: unknown) => Promise<unknown>;
          };
        }
      )
        .insert({})
        .values([]),
    ).resolves.toEqual({});
  });
});
