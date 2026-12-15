import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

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

vi.mock("../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

import { publishEvent } from "../events";
import { publishProjectTicketUpdates } from "./publish-project-ticket-updates";

describe("publishProjectTicketUpdates parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("fans project.updated out to every scoped project", async () => {
    state.set(
      fakeDb({
        select: [
          { projectId: "p1", organizationId: "o1" },
          { projectId: "p2", organizationId: "o2" },
        ],
      }),
    );
    await publishProjectTicketUpdates("t1");
    expect(publishEvent).toHaveBeenCalledTimes(2);
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o2",
      projectId: "p2",
    });
  });

  it("publishes nothing when no project scopes the task", async () => {
    state.set(fakeDb({ select: [] }));
    await publishProjectTicketUpdates("t1");
    expect(publishEvent).not.toHaveBeenCalled();
  });
});
