import { beforeEach, describe, expect, it } from "vitest";
import {
  appendShapeChange,
  notificationShapeHandle,
  parseShapeOffset,
  resetShapeLogForTests,
  shapeChangesSince,
  shapeHead,
} from "../../../apps/api/src/notification/shape-log";

/**
 * The shape log's offset contract (KFL-433 review round):
 *  - offsets are opaque strings "<boot epoch>:<seq>" the client echoes back
 *    verbatim, so a stale client can never be mistaken for a current one,
 *  - an offset minted by a previous boot is unservable REGARDLESS of its seq
 *    against the new head (restart divergence fails closed),
 *  - legacy/foreign offset formats fail closed too.
 */

const USER = "user-1";

beforeEach(() => {
  resetShapeLogForTests();
});

describe("shape offset encoding", () => {
  it("encodes the boot epoch and seq into the served offset", () => {
    appendShapeChange({ userId: USER, op: "insert", id: "a" });
    appendShapeChange({ userId: USER, op: "update", id: "a" });

    const head = shapeHead();
    const parsed = parseShapeOffset(head);
    expect(parsed).not.toBeNull();
    expect(parsed?.seq).toBe(2);
    expect(parsed?.epoch).toBeGreaterThan(0);
    // The epoch is stable within a boot: every served offset shares it.
    appendShapeChange({ userId: USER, op: "update", id: "a" });
    expect(parseShapeOffset(shapeHead())?.epoch).toBe(parsed?.epoch);
  });

  it("fails closed on offsets it did not mint", () => {
    // Legacy numeric offsets from before the epoch encoding, negative
    // numbers, garbage: none of them may decode to a servable position.
    expect(parseShapeOffset("123")).toBeNull();
    expect(parseShapeOffset("-1")).toBeNull();
    expect(parseShapeOffset("12:34:56")).toBeNull();
    expect(parseShapeOffset("")).toBeNull();
  });
});

describe("boot-scoped offsets", () => {
  it("serves changes after a seq within the same boot", () => {
    appendShapeChange({ userId: USER, op: "insert", id: "a" });
    const head = shapeHead();
    const { epoch, seq } = parseShapeOffset(head) as {
      epoch: number;
      seq: number;
    };

    appendShapeChange({ userId: USER, op: "update", id: "a" });
    const result = shapeChangesSince(epoch, seq, USER);
    expect(result.servicable).toBe(true);
    expect(result.entries.map((entry) => entry.id)).toEqual(["a"]);
  });

  it("rejects a previous boot's offset even when the new head passed its seq", () => {
    appendShapeChange({ userId: USER, op: "insert", id: "a" });
    const previousBoot = parseShapeOffset(shapeHead()) as {
      epoch: number;
      seq: number;
    };

    // Simulated reboot: the log empties, seq restarts, and the new head
    // grows past the stale offset's seq.
    resetShapeLogForTests();
    appendShapeChange({ userId: USER, op: "insert", id: "b" });
    appendShapeChange({ userId: USER, op: "insert", id: "c" });

    const result = shapeChangesSince(
      previousBoot.epoch,
      previousBoot.seq,
      USER,
    );
    expect(result.servicable).toBe(false);
    expect(result.entries).toHaveLength(0);
  });

  it("rejects an epoch the process never minted", () => {
    const result = shapeChangesSince(999999999, 0, USER);
    expect(result.servicable).toBe(false);
  });

  it("mints a fresh handle on reset", () => {
    const before = notificationShapeHandle();
    appendShapeChange({ userId: USER, op: "insert", id: "a" });
    resetShapeLogForTests();
    expect(notificationShapeHandle()).not.toBe(before);
    const { seq } = parseShapeOffset(shapeHead()) as { seq: number };
    expect(seq).toBe(0);
  });
});
