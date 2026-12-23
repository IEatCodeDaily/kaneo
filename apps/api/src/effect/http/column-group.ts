import { Effect, Layer, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
} from "effect/http-api";
import { createColumnEffect } from "../../column/controllers/create-column";
import { deleteColumnEffect } from "../../column/controllers/delete-column";
import { getColumnsEffect } from "../../column/controllers/get-columns";
import { reorderColumnsEffect } from "../../column/controllers/reorder-columns";
import { updateColumnEffect } from "../../column/controllers/update-column";
import {
  createColumnBodySchema,
  reorderColumnsBodySchema,
  updateColumnBodySchema,
} from "../../column/wire-schemas";
import { checkedRaw } from "./contract-guard";
import { serveWireRequest, type WireEndpointConfig } from "./wire-executor";

/**
 * The column contract group on Effect HttpApi (F2b/KFL-437).
 *
 * The endpoint table mirrors the Hono face (src/column/index.ts) in the
 * same match order (PUT /reorder/:boardId before PUT /:id); handlers are
 * `handleRaw` so responses come from the shared wire executor
 * (wire-executor.ts) with byte-level parity. Every handler consumes the
 * SAME Effect core the Hono face consumes — no logic moves in this wave.
 */

export const columnHttpApi = HttpApi.make("kaneo-columns").add(
  HttpApiGroup.make("columns")
    .add(
      HttpApiEndpoint.get("getColumns", "/:boardId", {
        params: Schema.Struct({ boardId: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.post("createColumn", "/:boardId", {
        params: Schema.Struct({ boardId: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.put("reorderColumns", "/reorder/:boardId", {
        params: Schema.Struct({ boardId: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.put("updateColumn", "/:id", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.delete("deleteColumn", "/:id", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .prefix("/api/column"),
);

/** What `handleRaw` hands us: decoded params (absent on param-less
 * endpoints) + the web Request. */
type RawRequest = {
  readonly params?: Record<string, string>;
  readonly request: { readonly source: object };
};

type EndpointSpec = Omit<WireEndpointConfig, "params">;

const boardSources: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "board", idKey: "boardId" },
];
const columnSources: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "column", idKey: "id" },
  { type: "query", key: "organizationId" },
];

const serve =
  (spec: (params: Record<string, string>) => EndpointSpec) =>
  (raw: RawRequest): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
    Effect.promise(async () => {
      const response = await serveWireRequest(raw.request.source as Request, {
        params: raw.params ?? {},
        ...spec(raw.params ?? {}),
      });
      // Mount visibility: lets the parity suite (and operators during the
      // migration) tell which face served a response.
      response.headers.set("x-kaneo-face", "effect");
      return HttpServerResponse.raw(response);
    });

export const ColumnHandlers = HttpApiBuilder.group(
  columnHttpApi,
  "columns",
  (handlers) =>
    handlers
      .handleRaw(
        "getColumns",
        serve((params) =>
          checkedRaw<"GET", "/column/:boardId">()({
            orgSources: boardSources,
            core: () => getColumnsEffect(params.boardId ?? ""),
          }),
        ),
      )
      .handleRaw(
        "createColumn",
        serve((params) =>
          checkedRaw<"POST", "/column/:boardId">()({
            bodySchema: createColumnBodySchema,
            orgSources: boardSources,
            permission: { board: ["update"] },
            core: ({ body }) =>
              createColumnEffect({
                boardId: params.boardId ?? "",
                name: body.name as string,
                icon: body.icon as string | undefined,
                color: body.color as string | undefined,
                statusType: body.statusType as string | undefined,
                showOnBoard: body.showOnBoard as boolean | undefined,
              }),
          }),
        ),
      )
      .handleRaw(
        "reorderColumns",
        serve((params) =>
          checkedRaw<"PUT", "/column/reorder/:boardId">()({
            bodySchema: reorderColumnsBodySchema,
            orgSources: boardSources,
            permission: { board: ["update"] },
            core: ({ body }) =>
              reorderColumnsEffect(
                params.boardId ?? "",
                body.columns as Array<{ id: string; position: number }>,
              ),
          }),
        ),
      )
      .handleRaw(
        "updateColumn",
        serve((params) =>
          checkedRaw<"PUT", "/column/:id">()({
            bodySchema: updateColumnBodySchema,
            orgSources: columnSources,
            permission: { board: ["update"] },
            core: ({ body }) =>
              // Pass the validated body through exactly like the Hono face
              // does - a key-by-key reconstruction would silently drop new
              // schema fields.
              updateColumnEffect(
                params.id ?? "",
                body as Parameters<typeof updateColumnEffect>[1],
              ),
          }),
        ),
      )
      .handleRaw(
        "deleteColumn",
        serve((params) =>
          checkedRaw<"DELETE", "/column/:id">()({
            orgSources: columnSources,
            permission: { board: ["update"] },
            core: () => deleteColumnEffect(params.id ?? ""),
          }),
        ),
      ),
);

export const ColumnApiLive = HttpApiBuilder.layer(columnHttpApi).pipe(
  Layer.provide(ColumnHandlers),
);
