import { Effect, Layer, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
} from "effect/http-api";
import { assignLabelToTaskEffect } from "../../label/controllers/assign-label-to-task";
import { createLabelEffect } from "../../label/controllers/create-label";
import { deleteLabelEffect } from "../../label/controllers/delete-label";
import { getLabelEffect } from "../../label/controllers/get-label";
import { getLabelsByOrganizationIdEffect } from "../../label/controllers/get-labels-by-organization-id";
import { getLabelsByTaskIdEffect } from "../../label/controllers/get-labels-by-task-id";
import { unassignLabelFromTaskEffect } from "../../label/controllers/unassign-label-from-task";
import { updateLabelEffect } from "../../label/controllers/update-label";
import {
  attachTaskBodySchema,
  createLabelBodySchema,
  updateLabelBodySchema,
} from "../../label/wire-schemas";
import { checkedRaw } from "./contract-guard";
import { serveWireRequest, type WireEndpointConfig } from "./wire-executor";

/**
 * The label contract group on Effect HttpApi (F2a/KFL-436).
 *
 * The endpoint table mirrors the Hono face (src/label/index.ts) in the same
 * match order; handlers are `handleRaw` so responses come from the shared
 * wire executor (wire-executor.ts) with byte-level parity. Every handler
 * consumes the SAME Effect core the Hono face consumes — no logic moves in
 * this wave.
 */

export const labelHttpApi = HttpApi.make("kaneo-labels").add(
  HttpApiGroup.make("labels")
    .add(
      HttpApiEndpoint.get("getTaskLabels", "/task/:taskId", {
        params: Schema.Struct({ taskId: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.get(
        "getOrganizationLabels",
        "/organization/:organizationId",
        {
          params: Schema.Struct({ organizationId: Schema.String }),
          success: Schema.Void,
        },
      ),
    )
    .add(
      HttpApiEndpoint.post("createLabel", "/", {
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.get("getLabel", "/:id", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.put("attachLabelToTask", "/:id/task", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.delete("detachLabelFromTask", "/:id/task", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.put("updateLabel", "/:id", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .add(
      HttpApiEndpoint.delete("deleteLabel", "/:id", {
        params: Schema.Struct({ id: Schema.String }),
        success: Schema.Void,
      }),
    )
    .prefix("/api/label"),
);

/** What `handleRaw` hands us: decoded params (absent on param-less endpoints)
 * + the web Request. */
type RawRequest = {
  readonly params?: Record<string, string>;
  readonly request: { readonly source: object };
};

type EndpointSpec = Omit<WireEndpointConfig, "params">;

const taskSources: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "task", idKey: "taskId" },
  { type: "query", key: "organizationId" },
];
const labelSources: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "label", idKey: "id" },
  { type: "query", key: "organizationId" },
];
const bodyOrgSource: WireEndpointConfig["orgSources"] = [
  { type: "body", key: "organizationId" },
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

export const LabelHandlers = HttpApiBuilder.group(
  labelHttpApi,
  "labels",
  (handlers) =>
    handlers
      .handleRaw(
        "getTaskLabels",
        serve((params) =>
          checkedRaw<"GET", "/label/task/:taskId">()({
            orgSources: taskSources,
            core: () => getLabelsByTaskIdEffect(params.taskId ?? ""),
          }),
        ),
      )
      .handleRaw(
        "getOrganizationLabels",
        serve((params) =>
          checkedRaw<"GET", "/label/organization/:organizationId">()({
            orgSources: [
              { type: "param", key: "organizationId" },
            ] as WireEndpointConfig["orgSources"],
            core: () =>
              getLabelsByOrganizationIdEffect(params.organizationId ?? ""),
          }),
        ),
      )
      .handleRaw(
        "createLabel",
        serve(() =>
          checkedRaw<"POST", "/label">()({
            bodySchema: createLabelBodySchema,
            orgSources: bodyOrgSource,
            permission: { label: ["create"] },
            core: ({ body, userId }) =>
              createLabelEffect(
                body.name as string,
                body.color as string,
                body.taskId as string | undefined,
                body.organizationId as string,
                userId,
              ),
          }),
        ),
      )
      .handleRaw(
        "getLabel",
        serve((params) => ({
          orgSources: labelSources,
          core: () => getLabelEffect(params.id ?? ""),
        })),
      )
      .handleRaw(
        "attachLabelToTask",
        serve((params) => ({
          bodySchema: attachTaskBodySchema,
          orgSources: labelSources,
          permission: { label: ["update"] },
          core: ({ body, userId }) =>
            assignLabelToTaskEffect(
              params.id ?? "",
              body.taskId as string,
              userId,
            ),
        })),
      )
      .handleRaw(
        "detachLabelFromTask",
        serve((params) => ({
          orgSources: labelSources,
          permission: { label: ["update"] },
          core: ({ userId }) =>
            unassignLabelFromTaskEffect(params.id ?? "", userId),
        })),
      )
      .handleRaw(
        "updateLabel",
        serve((params) =>
          checkedRaw<"PUT", "/label/:id">()({
            bodySchema: updateLabelBodySchema,
            orgSources: labelSources,
            permission: { label: ["update"] },
            core: ({ body }) =>
              updateLabelEffect(
                params.id ?? "",
                body.name as string,
                body.color as string,
              ),
          }),
        ),
      )
      .handleRaw(
        "deleteLabel",
        serve((params) =>
          checkedRaw<"DELETE", "/label/:id">()({
            orgSources: labelSources,
            permission: { label: ["delete"] },
            core: ({ userId }) => deleteLabelEffect(params.id ?? "", userId),
          }),
        ),
      ),
);

export const LabelApiLive = HttpApiBuilder.layer(labelHttpApi).pipe(
  Layer.provide(LabelHandlers),
);
