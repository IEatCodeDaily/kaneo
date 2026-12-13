import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { expectEffectFailure, fakeDb } from "../effect/test";
import { Database, databaseLayerMock } from "./service";

describe("Database service", () => {
  it("live database (default) maps a rejected query to DatabaseError", async () => {
    const program = Effect.gen(function* () {
      const database = yield* Database;
      return yield* database.query(() =>
        Promise.reject(new Error("con pezzo")),
      );
    });
    const error = await expectEffectFailure(program, "DatabaseError");
    expect((error as { cause: unknown }).cause).toBeInstanceOf(Error);
  });

  it("databaseLayerMock swaps in an in-memory client", async () => {
    const client = fakeDb({ select: [{ id: "u1" }] });
    const program = Effect.gen(function* () {
      const database = yield* Database;
      return yield* database.query((db) => {
        const fake = db as unknown as {
          select: () => {
            from: (t: unknown) => {
              where: (w: unknown) => {
                limit: (n: number) => Promise<unknown[]>;
              };
            };
          };
        };
        return fake.select().from({}).where({}).limit(1);
      });
    });
    const rows = await Effect.runPromise(
      Effect.provide(program, databaseLayerMock(client)),
    );
    expect(rows).toEqual([{ id: "u1" }]);
  });

  it("databaseLayerMock maps client failures to DatabaseError", async () => {
    const client = {
      select: () => {
        throw new Error("boom");
      },
    };
    const program = Effect.gen(function* () {
      const database = yield* Database;
      return yield* database.query((db) => {
        const broken = db as unknown as {
          select: () => never;
        };
        return broken.select();
      });
    });
    const error = await expectEffectFailure(
      Effect.provide(program, databaseLayerMock(client)),
      "DatabaseError",
    );
    expect((error as { cause: unknown }).cause).toBeInstanceOf(Error);
  });
});
