import { Effect, Layer, type Schedule } from "effect";
import { describe, expect, it } from "vitest";
import { databaseLayerMock } from "../database/service";
import { getLabelEffect } from "../label/controllers/get-label";
import { runRoute } from "./route";
import { fakeDb } from "./test";

/**
 * Platform serve pin (Stack Endgame F0): the migrated label read program
 * serves byte-identical status/body through the Hono bridge (runRoute) and
 * through an @effect/platform HttpApi on the @effect/platform-bun layer
 * (Bun.serve on an ephemeral port) — happy path.
 *
 * The known seam divergence is pinned, not hidden: a missing row resolves
 * `undefined` through runRoute (an empty 200 at the bridge) while the
 * HttpApi face errors it (500) — the F2 contract waves standardize that
 * mapping; this file pins today's behavior, it does not claim equivalence
 * on error paths.
 *
 * The platform-bun half needs the Bun runtime — the CI `unit` job runs
 * vitest on Node 20, so the whole file also runs on the Bun runtime in the
 * integration job ("Platform parity (Bun runtime)" step).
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

const missingLabelProgram = (id: string) =>
  getLabelEffect(id).pipe(
    Effect.provide(
      databaseLayerMock(
        fakeDb({ query: { labelTable: { first: undefined } } }),
      ),
    ),
  );

describe("platform serve pin (getLabel)", () => {
  it("runRoute keeps the current response shape", async () => {
    await expect(runRoute(labelProgram("label-1"))).resolves.toEqual(labelRow);
  });

  it("runRoute passes a missing row through as undefined (empty-200 seam)", async () => {
    await expect(
      runRoute(missingLabelProgram("missing")),
    ).resolves.toBeUndefined();
  });

  it.skipIf(!("Bun" in globalThis))(
    "serves the same program on a platform-bun HttpApi server",
    async () => {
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
              // A missing row dies (500) — the divergence runRoute pins
              // above, from the HttpApi side. The canned fixture ignores the
              // requested id, so the harness keys the fixture by id instead.
              Effect.flatMap(
                Effect.orDie(
                  req.params.id === "missing"
                    ? missingLabelProgram(req.params.id)
                    : labelProgram(req.params.id),
                ),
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

      const fetchStatus = (
        target: string,
      ): Effect.Effect<{ status: number; body: unknown }, Error> =>
        Effect.tryPromise({
          try: async () => {
            const response = await fetch(target);
            return {
              status: response.status,
              body: (await response.json().catch(() => null)) as unknown,
            };
          },
          catch: (cause: unknown) =>
            new Error(`fetch failed: ${String(cause)}`),
        });

      // Scoped serve: build the app with a fresh router, start Bun.serve (via
      // the platform-bun layer) on an ephemeral port, fetch, then the scope
      // closes.
      const served = (id: string) =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const respond = yield* HttpRouter.toHttpEffect(ApiLive);
              yield* HttpServer.serveEffect(respond);
              const address = (yield* HttpServer.HttpServer).address;
              if (!("port" in address)) {
                return yield* Effect.die(
                  "parity server bound to a unix socket",
                );
              }
              const url = `http://127.0.0.1:${address.port}/labels/${id}`;
              // Input must match the error channel or Retry.Return widens it
              // to unknown (Schedule's Input defaults to unknown).
              const spaced: Schedule.Schedule<number, Error> =
                Schedule.spaced("100 millis");
              return yield* Effect.retry(fetchStatus(url), {
                times: 30,
                schedule: spaced,
              });
            }).pipe(Effect.provide(BunHttpServer.layerTest)),
          ),
        );

      const ok = await served("label-1");
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual(labelRow);

      const missing = await served("missing");
      expect(missing.status).toBe(500);
    },
    30_000,
  );
});
