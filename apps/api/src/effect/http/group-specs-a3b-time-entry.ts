import * as v from "valibot";
import { createTimeEntryEffect } from "../../time-entry/controllers/create-time-entry";
import { getTimeEntriesByTaskIdEffect } from "../../time-entry/controllers/get-time-entries";
import { getTimeEntryEffect } from "../../time-entry/controllers/get-time-entry";
import { updateTimeEntryEffect } from "../../time-entry/controllers/update-time-entry";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A3b spec (KFL-438): time-entry (4 routes). The Date
 * coercion (`new Date(startTime)` / optional `new Date(endTime)`) is the
 * hono face's core-input conversion - replayed verbatim.
 */

type Sources = WireEndpointConfig["orgSources"];

const fromTaskId: Sources = [
  { type: "lookup", resource: "task", idKey: "taskId" },
  { type: "query", key: "organizationId" },
];
const fromTimeEntry: Sources = [
  { type: "lookup", resource: "timeEntry", idKey: "id" },
  { type: "query", key: "organizationId" },
];

const timeEntryBody = v.object({
  startTime: v.string(),
  endTime: v.optional(v.string()),
  description: v.optional(v.string()),
});

export const timeEntrySpec: GroupSpec = {
  id: "time-entry",
  prefix: "/api/time-entry",
  endpoints: [
    {
      id: "getTimeEntriesByTaskId",
      method: "GET",
      path: "/task/:taskId",
      orgSources: fromTaskId,
      core: ({ params }) => getTimeEntriesByTaskIdEffect(params.taskId ?? ""),
    },
    {
      id: "getTimeEntry",
      method: "GET",
      path: "/:id",
      orgSources: fromTimeEntry,
      core: ({ params }) => getTimeEntryEffect(params.id ?? ""),
    },
    {
      id: "createTimeEntry",
      method: "POST",
      path: "/",
      bodySchema: v.object({
        taskId: v.string(),
        startTime: v.string(),
        endTime: v.optional(v.string()),
        description: v.optional(v.string()),
      }),
      orgSources: fromTaskId,
      permission: { task: ["update"] },
      core: ({ body, userId }) =>
        createTimeEntryEffect({
          taskId: body.taskId as string,
          userId,
          startTime: new Date(body.startTime as string),
          endTime:
            typeof body.endTime === "string"
              ? new Date(body.endTime)
              : undefined,
          description: body.description as string | undefined,
        }),
    },
    {
      id: "updateTimeEntry",
      method: "PUT",
      path: "/:id",
      bodySchema: timeEntryBody,
      orgSources: fromTimeEntry,
      permission: { task: ["update"] },
      core: ({ params, body }) =>
        updateTimeEntryEffect({
          timeEntryId: params.id ?? "",
          startTime: new Date(body.startTime as string),
          endTime:
            typeof body.endTime === "string"
              ? new Date(body.endTime)
              : undefined,
          description: body.description as string | undefined,
        }),
    },
  ],
};
