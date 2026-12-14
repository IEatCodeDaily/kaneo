import { describe, expect, it, vi } from "vitest";
import { expectEffectFailure, fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import {
  assertValidPriority,
  assertValidPriorityEffect,
  assertValidTaskStatus,
  assertValidTaskStatusEffect,
  coercePriority,
  coerceStatus,
  getBoardStatuses,
  getBoardStatusesEffect,
  isStatusClosed,
  isStatusClosedEffect,
  resolveStatusByType,
  resolveStatusByTypeEffect,
} from "./validate-task-fields";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const rows = [
  {
    id: "c1",
    slug: "to-do",
    statusType: "unstarted",
    position: 0,
    isFinal: false,
  },
  {
    id: "c2",
    slug: "in-progress",
    statusType: "started",
    position: 0,
    isFinal: false,
  },
  {
    id: "c3",
    slug: "done",
    statusType: "completed",
    position: 0,
    isFinal: true,
  },
];

describe("validate-task-fields parity", () => {
  it("getBoardStatuses returns taxonomy-ordered rows (Promise boundary)", async () => {
    state.set(fakeDb({ select: [rows[2], rows[0], rows[1]] }));
    expect((await getBoardStatuses("b1")).map((row) => row.slug)).toEqual([
      "to-do",
      "in-progress",
      "done",
    ]);
  });

  it("assertValidTaskStatus accepts a board slug and rejects others", async () => {
    state.set(fakeDb({ select: rows }));
    await expect(assertValidTaskStatus("done", "b1")).resolves.toBeUndefined();
    const error = await failureOf(() => assertValidTaskStatus("nope", "b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      'Invalid status "nope". Valid statuses for this board: to-do, in-progress, done',
    );
  });

  it("assertValidTaskStatusEffect fails with TaskValidationError", async () => {
    state.set(fakeDb({ select: rows }));
    const error = await expectEffectFailure(
      assertValidTaskStatusEffect("nope", "b1"),
      "TaskValidationError",
    );
    expect(error.message).toContain('Invalid status "nope"');
  });

  it("resolveStatusByType picks the seeded slug for its type", async () => {
    state.set(fakeDb({ select: rows }));
    expect(await resolveStatusByType("b1", "completed")).toBe("done");
    expect(await resolveStatusByType("b1", "canceled")).toBeUndefined();
  });

  it("isStatusClosed reads is_final, not a slug list", async () => {
    state.set(fakeDb({ select: [{ isFinal: true }] }));
    expect(await isStatusClosed("b1", "won't-fix")).toBe(true);
    state.set(fakeDb({ select: [] }));
    expect(await isStatusClosed("b1", "anything")).toBe(false);
  });

  it("assertValidPriority keeps both faces in agreement", async () => {
    expect(() => assertValidPriority("low")).not.toThrow();
    const syncError = (() => {
      try {
        assertValidPriority("bogus");
        return null;
      } catch (e) {
        return e as { status?: number; message?: string };
      }
    })();
    expect(syncError?.status).toBe(400);
    expect(syncError?.message).toBe(
      'Invalid priority "bogus". Valid values: no-priority, low, medium, high, urgent',
    );
    const effectError = await expectEffectFailure(
      assertValidPriorityEffect("bogus"),
      "TaskValidationError",
    );
    expect(effectError.message).toBe(syncError?.message);
  });

  it("coerce helpers map unknown values with warnings", () => {
    expect(coerceStatus("done", ["done"], "to-do")).toEqual({ status: "done" });
    expect(coerceStatus("weird", ["done"], "to-do")).toEqual({
      status: "to-do",
      warning: 'Unknown status "weird" mapped to "to-do"',
    });
    expect(coercePriority("urgent")).toEqual({ priority: "urgent" });
    expect(coercePriority("mega")).toEqual({
      priority: "no-priority",
      warning: 'Unknown priority "mega" mapped to "no-priority"',
    });
  });
});
