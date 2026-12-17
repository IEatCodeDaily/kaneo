import { createId } from "@paralleldrive/cuid2";

export type ShapeOperation = "insert" | "update" | "delete";

type ShapeEntry = {
  seq: number;
  userId: string;
  op: ShapeOperation;
  id: string;
};

/**
 * In-process change log backing the Electric-compatible notification shape
 * endpoint. Every notification mutation appends an entry; clients resume from
 * the last offset they saw and receive everything after it. Entries carry only
 * op + id — the endpoint re-reads the current (enriched) row at serve time, so
 * log entries can never go stale.
 *
 * ponytail: single-process in-memory log — a restart empties it, and resume
 * offsets from a previous boot exceed the fresh head, which answers
 * must-refetch (the Electric reset path) so clients refetch the full shape.
 * A Postgres-backed log is the upgrade path if the shape endpoint ever has to
 * survive restarts or run multi-instance.
 */
const MAX_LOG_ENTRIES = 5000;

const entries: ShapeEntry[] = [];
let lastSeq = 0;

/** Opaque shape handle; constant per process (offset servicability drives resets). */
export const notificationShapeHandle = `kaneo-shape-${createId()}`;

export function appendShapeChange({
  userId,
  op,
  id,
}: {
  userId: string;
  op: "insert" | "update";
  id: string;
}): void {
  lastSeq += 1;
  entries.push({ seq: lastSeq, userId, op, id });
  trim();
}

export function appendShapeDelete({
  userId,
  id,
}: {
  userId: string;
  id: string;
}): void {
  lastSeq += 1;
  entries.push({ seq: lastSeq, userId, op: "delete", id });
  trim();
}

function trim() {
  if (entries.length > MAX_LOG_ENTRIES) {
    entries.splice(0, entries.length - MAX_LOG_ENTRIES);
  }
}

export function shapeSnapshot(): { lastSeq: number } {
  return { lastSeq };
}

/**
 * Changes for one user after `seq`, plus whether that offset is still
 * servable. `false` means the client's offset predates the retained log (or
 * runs ahead of the head) and the client must refetch the whole shape.
 */
export function shapeChangesSince(
  seq: number,
  userId: string,
): {
  entries: ShapeEntry[];
  lastSeq: number;
  servicable: boolean;
} {
  if (!Number.isInteger(seq) || seq < 0 || seq > lastSeq) {
    return { entries: [], lastSeq, servicable: false };
  }
  const oldest = entries[0]?.seq ?? lastSeq + 1;
  if (seq < oldest - 1) {
    return { entries: [], lastSeq, servicable: false };
  }
  return {
    entries: entries.filter(
      (entry) => entry.seq > seq && entry.userId === userId,
    ),
    lastSeq,
    servicable: true,
  };
}
