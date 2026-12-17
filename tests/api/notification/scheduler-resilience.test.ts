import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => {
  const db = {};
  return { default: db, getDatabase: () => db };
});
vi.mock("../../../apps/api/src/scheduler/board-webhook-reminders", () => ({
  checkBoardWebhookReminders: vi.fn(),
}));
vi.mock("../../../apps/api/src/scheduler/due-date-reminders", () => ({
  checkDueDateReminders: vi.fn(),
}));
vi.mock("../../../apps/api/src/scheduler/purge-trashed-tasks", () => ({
  purgeExpiredTrashedTasks: vi.fn(),
}));
vi.mock("../../../apps/api/src/scheduler/sync-stale-repos", () => ({
  syncStaleRepos: vi.fn(),
}));

import {
  scheduleJob,
  shutdownScheduler,
} from "../../../apps/api/src/scheduler";

// scheduleJob takes an Effect program; the plain fn still drives the tick
// semantics under test (the scheduler detaches it per run).
const jobProgram = (run: () => Promise<unknown>) =>
  Effect.tryPromise({ try: run, catch: (cause) => cause });

import { deferred } from "../../../apps/api/src/utils/deferred";

afterEach(async () => {
  await shutdownScheduler();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function useClock() {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "performance"],
  });
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
}

// A database blip inside a scheduled job used to escape croner's timer as an
// unhandled rejection and terminate the API process (kaneo.entelechia outage).
describe("scheduler job failures", () => {
  it("logs a failed tick and runs again on the next tick", async () => {
    useClock();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn().mockRejectedValueOnce(new Error("connection timeout"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      scheduleJob(
        "* * * * * *",
        "db-blip",
        jobProgram(() => run()),
      );
      await vi.advanceTimersByTimeAsync(999);
      expect(run).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1001);
      expect(run).toHaveBeenCalledTimes(2);
      expect(unhandled).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[Scheduler] db-blip failed",
        expect.objectContaining({ message: expect.stringMatching(/timeout/) }),
      );
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("stops future ticks but joins the underlying job at shutdown", async () => {
    useClock();
    const pending = deferred<void>();
    const run = vi.fn(() => pending.promise);
    scheduleJob(
      "* * * * * *",
      "admitted-job",
      jobProgram(() => run()),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(1);
    let stopped = false;
    const stopping = shutdownScheduler().then(() => {
      stopped = true;
    });
    try {
      await vi.advanceTimersByTimeAsync(3000);
      expect(stopped).toBe(false);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      pending.resolve();
      await stopping;
    }
    expect(stopped).toBe(true);
  });

  it("skips ticks while a job is running and stops scheduling on shutdown", async () => {
    useClock();
    const pending = deferred<void>();
    const run = vi.fn(() => pending.promise);
    scheduleJob(
      "* * * * * *",
      "slow-job",
      jobProgram(() => run()),
    );
    try {
      await vi.advanceTimersByTimeAsync(3000);
      expect(run).toHaveBeenCalledTimes(1);
      pending.resolve();
      await vi.advanceTimersByTimeAsync(1000);
      expect(run).toHaveBeenCalledTimes(2);
      await shutdownScheduler();
      await vi.advanceTimersByTimeAsync(3000);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      pending.resolve();
    }
  });
});
