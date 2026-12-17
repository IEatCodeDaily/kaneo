import { Effect, Layer, type Schedule } from "effect";
import { describe, expect, it } from "vitest";
import { databaseLayerMock } from "../database/service";
import { getLabelEffect } from "../label/controllers/get-label";
import { runRoute } from "./route";
import { fakeDb } from "./test";

/**
 * Platform parity pin (Stack Endgame F0): the same migrated read program
 * (label getLabel) must keep its current response shape through the Hono
 * bridge (runRoute) and serve byte-identical status/body through an
 * @effect/platform HttpApi served by the @effect/platform-bun layer
 * (Bun.serve on an ephemeral port).
 *
 * The platform-bun half needs the Bun runtime — vitest runs on Node 20 in CI,
 * so it is skipped there and exercised on the Bun runtime (locally via
 * `bun --bun vitest run`, and reviewable in CI only through the bun lane).
 */

const labelRow = {
  id: "label-1",
  name: "bug",
  color: "#f00",
  taskId: null,
  organizationId: "o1",
};

const labelProgram = (id: string) =>
  getLabelEffect(id).pipe(
    Effect.provide(
      databaseLayerMock(fakeDb({ query: { labelTable: { first: labelRow } } })),
    ),
  );

describe("platform parity (getLabel)", () => {
  it("runRoute keeps the current response shape", async () => {
    await expect(runRoute(labelProgram("label-1"))).resolves.toEqual(labelRow);
  });

  it.skipIf(
    !("Bun" in globalThis),
  )("serves the same program on a platform-bun HttpApi server", async () => {
    const { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } =
      await import("effect/http-api");
    const { HttpRouter, HttpServer } = await import("effect/http");
    const { BunHttpServer } = await import("@effect/platform-bun");
    const { Schema, Schedule } = await import("effect");

    const LabelSuccess = Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      color: Schema.String,
      taskId: Schema.NullOr(Schema.String),
      organizationId: Schema.NullOr(Schema.String),
    });

    const api = HttpApi.make("parity").add(
      HttpApiGroup.make("labels").add(
        HttpApiEndpoint.get("getLabel", "/labels/:id", {
          params: Schema.Struct({ id: Schema.String }),
          success: LabelSuccess,
        }),
      ),
    );

    const ApiLive = HttpApiBuilder.layer(api).pipe(
      Layer.provide(
        HttpApiBuilder.group(api, "labels", (handlers) =>
          handlers.handle("getLabel", (req) =>
            // orDie: the fixture DB cannot fail; the endpoint declares no
            // error schema. The projection narrows the stored row to the
            // served contract (missing fields would fail the encode).
            Effect.flatMap(
              Effect.orDie(labelProgram(req.params.id)),
              (row) =>
                row === undefined
                  ? Effect.die("parity fixture row missing")
                  : Effect.succeed({
                    id: row.id,
                    name: row.name,
                    color: row.color,
                    taskId: row.taskId,
                    organizationId: row.organizationId,
                  }),
            ),
          ),
        ),
      ),
    );

    const fetchJson = (
      target: string,
    ): Effect.Effect<{ status: number; body: unknown }, Error> =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(target);
          return {
            status: response.status,
            body: (await response.json()) as unknown,
          };
        },
        catch: (cause: unknown) =>
          new Error(`fetch failed: ${String(cause)}`),
      });

    // Scoped serve: build the app with a fresh router, start Bun.serve (via the
    // platform-bun layer) on an ephemeral port, fetch, then the scope closes.
    const { status, body } = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const respond = yield* HttpRouter.toHttpEffect(ApiLive);
          yield* HttpServer.serveEffect(respond);
          const address = (yield* HttpServer.HttpServer).address;
          if (!("port" in address)) {
            return yield* Effect.die("parity server bound to a unix socket");
          }
          const url = `http://127.0.0.1:${address.port}/labels/label-1`;
          // Input must match the error channel or Retry.Return widens it to
          // unknown (Schedule's Input defaults to unknown).
          const spaced: Schedule.Schedule<number, Error> = Schedule.spaced(
            "100 millis",
          );
          return yield* Effect.retry(fetchJson(url), {
            times: 30,
            schedule: spaced,
          });
        }).pipe(Effect.provide(BunHttpServer.layerTest)),
      ),
    );

    expect(status).toBe(200);
    expect(body).toEqual(labelRow);
  }, 30_000);
});
