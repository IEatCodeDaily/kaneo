import { Effect } from "effect";
import { subscribeToEvent } from "../events";
import { createActivityEffect } from "./controllers/create-activity";

subscribeToEvent<{
  taskId: string;
  currentUserId: string;
  type: string;
  content: string | null;
}>("task.created", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      if (!data.currentUserId || !data.taskId || !data.type) {
        return;
      }
      yield* createActivityEffect(
        data.taskId,
        data.type,
        data.currentUserId,
        null,
        {},
      );
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  type: string;
  content: string;
  fromBoardId: string;
  fromBoardName: string;
  toBoardId: string;
  toBoardName: string;
  oldStatus: string;
  newStatus: string;
}>("task.moved", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const {
        fromBoardId,
        fromBoardName,
        toBoardId,
        toBoardName,
        oldStatus,
        newStatus,
      } = data;

      yield* createActivityEffect(data.taskId, data.type, data.userId, null, {
        fromBoardId,
        fromBoardName,
        toBoardId,
        toBoardName,
        oldStatus,
        newStatus,
      });
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldStatus: string;
  newStatus: string;
  title: string;
  assigneeId?: string;
  type: string;
}>("task.status_changed", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* createActivityEffect(data.taskId, data.type, data.userId, null, {
        oldStatus: data.oldStatus,
        newStatus: data.newStatus,
      });
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldPriority: string;
  newPriority: string;
  title: string;
  type: string;
}>("task.priority_changed", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* createActivityEffect(data.taskId, data.type, data.userId, null, {
        oldPriority: data.oldPriority,
        newPriority: data.newPriority,
      });
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  title: string;
  type: string;
}>("task.unassigned", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* createActivityEffect(
        data.taskId,
        data.type,
        data.userId,
        null,
        {},
      );
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldAssignee: string | null;
  newAssignee: string;
  newAssigneeId: string;
  title: string;
  type: string;
}>("task.assignee_changed", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* createActivityEffect(data.taskId, data.type, data.userId, null, {
        newAssigneeId: data.newAssigneeId,
        newAssignee: data.newAssignee,
        isSelfAssigned: data.userId === data.newAssigneeId,
      });
    }),
  ),
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  oldDueDate: Date | null;
  newDueDate: Date;
  title: string;
  type: string;
}>("task.due_date_changed", (data) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* createActivityEffect(data.taskId, data.type, data.userId, null, {
        oldDueDate:
          data.oldDueDate instanceof Date
            ? data.oldDueDate.toISOString()
            : data.oldDueDate,
        newDueDate:
          data.newDueDate instanceof Date
            ? data.newDueDate.toISOString()
            : data.newDueDate,
      });
    }),
  ),
);

type TaskFlagActivityEvent = {
  taskId: string;
  userId: string;
  type: "flag_raised" | "flag_resolved";
  flagId: string;
  flagTypeId: string;
  flagTypeName?: string;
  flagTypeColor?: string | null;
  flagTypeIcon?: string | null;
  targetUserId: string | null;
  targetTeamId: string | null;
  note?: string | null;
  /** Mandatory reason supplied when resolving a flag (#167). */
  resolveNote?: string | null;
  resolvedBy?: string;
};

for (const eventName of ["task.flag_raised", "task.flag_resolved"] as const) {
  subscribeToEvent<TaskFlagActivityEvent>(eventName, (data) =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* createActivityEffect(data.taskId, data.type, data.userId, null, {
          flagId: data.flagId,
          flagTypeId: data.flagTypeId,
          flagTypeName: data.flagTypeName,
          flagTypeColor: data.flagTypeColor,
          flagTypeIcon: data.flagTypeIcon,
          targetUserId: data.targetUserId,
          targetTeamId: data.targetTeamId,
          note: data.note,
          // Raising and resolving use intentionally distinct note fields. Keeping
          // only `note` here silently discarded the mandatory unflag reason before
          // the activity row was written.
          resolveNote: data.resolveNote,
          resolvedBy: data.resolvedBy,
        });
      }),
    ),
  );
}
