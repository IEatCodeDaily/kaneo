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
 * Offsets are opaque "<boot epoch>:<seq>" strings: a client resuming with an
 * offset minted by a previous boot (restart) or another process gets a 409
 * must-refetch even when its seq sits below the new head — restart divergence
 * fails closed instead of silently serving the new log from the old position.
 * The shape handle is re-minted per boot and validated on every request for
 * the same reason.
 *
 * ponytail: single-process in-memory log — a restart empties it, and the
 * boot-epoch check turns every stale offset into must-refetch (the Electric
 * reset path) so clients refetch the full shape. A Postgres-backed log is the
 * upgrade path if the shape endpoint ever has to survive restarts or run
 * multi-instance (which REDIS_URL deployments must not do — see the shape
 * route's 501 guard).
 */
const MAX_LOG_ENTRIES = 5000;

const entries: ShapeEntry[] = [];
let lastSeq = 0;
let bootEpoch = Date.now();
let handle = `kaneo-shape-${createId()}`;

/** Opaque shape handle; re-minted per boot. Validated on every shape request. */
export function notificationShapeHandle(): string {
  return handle;
}

/** Simulated reboot for tests: fresh log, seq, epoch and handle. */
export function resetShapeLogForTests(): void {
  entries.length = 0;
  lastSeq = 0;
  bootEpoch = Math.max(Date.now(), bootEpoch + 1);
  handle = `kaneo-shape-${createId()}`;
}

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

/** The wire offset the client echoes back verbatim. */
export function encodeShapeOffset(seq: number): string {
  return `${bootEpoch}:${seq}`;
}

/** Current head offset (epoch-encoded). */
export function shapeHead(): string {
  return encodeShapeOffset(lastSeq);
}

/**
 * Decodes an offset this process minted. Anything else — legacy numeric
 * offsets, foreign formats — fails closed: the client must refetch.
 */
export function parseShapeOffset(
  offset: string,
): { epoch: number; seq: number } | null {
  const match = /^(\d+):(\d+)$/.exec(offset);
  if (!match) return null;
  return { epoch: Number(match[1]), seq: Number(match[2]) };
}

/**
 * Changes for one user after `seq` within `epoch`, plus whether that offset
 * is still servable. `false` means the offset is from another boot, predates
 * the retained log, or runs ahead of the head — the client must refetch the
 * whole shape.
 */
export function shapeChangesSince(
  epoch: number,
  seq: number,
  userId: string,
): {
  entries: ShapeEntry[];
  lastSeq: number;
  servicable: boolean;
} {
  if (epoch !== bootEpoch) {
    return { entries: [], lastSeq, servicable: false };
  }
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
