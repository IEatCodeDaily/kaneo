import { Effect } from "effect";
import {
  encodeShapeOffset,
  notificationShapeHandle,
  parseShapeOffset,
  shapeChangesSince,
  shapeHead,
} from "../shape-log";
import {
  type GetNotificationsOptions,
  getNotificationsEffect,
} from "./get-notifications";

/** Same rows the list endpoint serves; the shape endpoint reuses them so
 * synced and listed rows never drift. */
const fetchEnrichedNotifications = (
  userId: string,
  options: GetNotificationsOptions,
) => Effect.runPromise(getNotificationsEffect(userId, options));

export type ShapeOperation = "insert" | "update" | "delete";

export type ShapeMessage = {
  key?: string;
  value?: Record<string, unknown> | null;
  headers: {
    operation?: ShapeOperation;
    control?: "up-to-date" | "must-refetch";
  };
};

export type NotificationShapeResponse =
  | {
      status: 200;
      handle: string;
      offset: string;
      messages: ShapeMessage[];
    }
  | { status: 409; handle: string; messages: ShapeMessage[] };

// Same window as the list endpoint: the shape is the inbox's data source.
const INITIAL_SNAPSHOT_LIMIT = 50;
// Live long-poll: hold for changes, waking within ~POLL_INTERVAL_MS of the
// append, so a mark-read in one tab reaches another tab in about a second.
const LIVE_HOLD_MS = 25_000;
const LIVE_POLL_INTERVAL_MS = 750;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function insertMessages(
  rows: Array<Record<string, unknown> & { id: string }>,
): ShapeMessage[] {
  return rows.map((row) => ({
    key: row.id,
    value: row,
    headers: { operation: "insert" as const },
  }));
}

function upToDateMessage(): ShapeMessage {
  return { headers: { control: "up-to-date" } };
}

function mustRefetchResponse(handle: string): NotificationShapeResponse {
  return {
    status: 409,
    handle,
    messages: [{ headers: { control: "must-refetch" } }],
  };
}

/**
 * The build outcome for an incremental request. `reset` means the log can
 * no longer serve the requested offset (restart or aged-out): the caller
 * answers 409 must-refetch. A discriminated result instead of a throw —
 * naked control-flow throws are census violations (KFL-429 conventions).
 */
type IncrementalBuild =
  | { status: "reset" }
  | { status: "ok"; messages: ShapeMessage[]; lastSeq: number };

async function buildIncrementalMessages(
  userId: string,
  epoch: number,
  since: number,
): Promise<IncrementalBuild> {
  const result = shapeChangesSince(epoch, since, userId);
  if (!result.servicable) {
    // The log restarted (or the offset aged out) while this response was
    // being built: fail closed rather than serve the new log from the old
    // position.
    return { status: "reset" };
  }

  // Collapse to one message per notification. The newest op wins, except:
  // a row the client has never seen must arrive as an insert (it cannot be
  // updated into existence), and a delete always wins — a created-and-deleted
  // row must retire the client row, never resurrect it.
  const latest = new Map<
    string,
    { id: string; op: ShapeOperation; seedInsert: boolean }
  >();
  for (const entry of result.entries) {
    const current = latest.get(entry.id);
    if (!current) {
      latest.set(entry.id, {
        id: entry.id,
        op: entry.op,
        seedInsert: entry.op === "insert",
      });
      continue;
    }
    current.seedInsert ||= entry.op === "insert";
    current.op = entry.op;
  }

  const changeIds = [...latest.values()]
    .filter((entry) => entry.op !== "delete")
    .map((entry) => entry.id);
  const rowsById = changeIds.length
    ? new Map(
        (await fetchEnrichedNotifications(userId, { ids: changeIds })).map(
          (row) => [row.id, row],
        ),
      )
    : new Map<string, Record<string, unknown> & { id: string }>();

  const messages: ShapeMessage[] = [...latest.values()].map((entry) => {
    const row = rowsById.get(entry.id);
    if (entry.op === "delete" || !row) {
      return {
        key: entry.id,
        value: { id: entry.id },
        headers: { operation: "delete" as const },
      };
    }
    const operation: ShapeOperation =
      entry.seedInsert && entry.op === "update" ? "insert" : entry.op;
    return { key: entry.id, value: row, headers: { operation } };
  });
  messages.push(upToDateMessage());
  // The offset travels with the exact read that produced the messages: a
  // later read's head could already cover entries this response never
  // carried, and those would be skipped forever.
  return { status: "ok", messages, lastSeq: result.lastSeq };
}

/**
 * Electric-compatible shape stream for the current user's notifications.
 *
 * offset=-1 serves the full snapshot; any other servable offset serves the
 * changes after it (long-polled when live=true); an offset the in-memory log
 * can no longer serve answers 409 must-refetch so the client refetches from
 * -1 (the Electric reset path — restarts and other boots included).
 *
 * The request's electric-handle must match this process's handle whenever it
 * is presented, and offsets minted by another boot always 409: stale clients
 * fail closed instead of silently diverging. The 409 carries the CURRENT
 * handle so the client's reset resumes against this process.
 */
export default async function getNotificationShape({
  userId,
  offset,
  handle,
  live = false,
  isAborted = () => false,
}: {
  userId: string;
  offset: string;
  handle?: string;
  live?: boolean;
  isAborted?: () => boolean;
}): Promise<NotificationShapeResponse> {
  const currentHandle = notificationShapeHandle();

  // Validate the handle on every request that presents one; once the client
  // holds an offset it must also present the handle it got with it. A fresh
  // snapshot (offset=-1) or a "now" jump is the legitimate first contact
  // without one.
  if (handle !== undefined && handle !== currentHandle) {
    return mustRefetchResponse(currentHandle);
  }
  if (handle === undefined && offset !== "-1" && offset !== "now") {
    return mustRefetchResponse(currentHandle);
  }

  if (offset === "now") {
    // Skip history: start live from the current head.
    return {
      status: 200,
      handle: currentHandle,
      offset: shapeHead(),
      messages: [upToDateMessage()],
    };
  }

  if (offset !== "-1") {
    const parsed = parseShapeOffset(offset);
    if (!parsed) {
      return mustRefetchResponse(currentHandle);
    }
    let result = shapeChangesSince(parsed.epoch, parsed.seq, userId);
    if (!result.servicable) {
      return mustRefetchResponse(currentHandle);
    }

    if (live && result.entries.length === 0) {
      const deadline = Date.now() + LIVE_HOLD_MS;
      while (Date.now() < deadline && !isAborted()) {
        await sleep(LIVE_POLL_INTERVAL_MS);
        result = shapeChangesSince(parsed.epoch, parsed.seq, userId);
        if (!result.servicable || result.entries.length > 0) break;
      }
    }
    if (!result.servicable) {
      // The log restarted while this request was holding: the offset's epoch
      // no longer matches, so anything served from the new log would be
      // silent divergence. Re-read the handle: if this process died and a
      // replacement is serving, the reset must carry the NEW process's
      // handle, never the one captured before the hold.
      return mustRefetchResponse(notificationShapeHandle());
    }

    const built = await buildIncrementalMessages(
      userId,
      parsed.epoch,
      parsed.seq,
    );
    if (built.status === "reset") {
      return mustRefetchResponse(notificationShapeHandle());
    }
    return {
      status: 200,
      handle: notificationShapeHandle(),
      offset: encodeShapeOffset(built.lastSeq),
      messages: built.messages,
    };
  }

  // Head read BEFORE the rows: anything appended mid-query lands after this
  // offset, so the client's next incremental request re-delivers it — the
  // client applies the overlap idempotently by key. Reading the head after
  // the query would advance past a change the response never carried.
  const head = shapeHead();
  const rows = await fetchEnrichedNotifications(userId, {
    limit: INITIAL_SNAPSHOT_LIMIT,
  });
  const messages: ShapeMessage[] = [...insertMessages(rows), upToDateMessage()];
  return {
    status: 200,
    handle: currentHandle,
    offset: head,
    messages,
  };
}
