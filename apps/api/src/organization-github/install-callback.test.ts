import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runRoute } from "../effect/route";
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

const getGithubApp = vi.hoisted(() => vi.fn(() => null as unknown));

vi.mock("../plugins/github/utils/github-app", () => ({ getGithubApp }));

// The acting user can reach installation 42 only.
vi.mock("./controllers/list-administered-installations", async () => {
  const { Effect } = await import("effect");
  return {
    listAdministeredInstallationsEffect: () => Effect.succeed([{ id: 42 }]),
  };
});

import {
  saveOrganizationInstallation,
  saveOrganizationInstallationEffect,
} from "./install-callback";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const fakeApp = (installation: unknown) => ({
  octokit: {
    rest: {
      apps: {
        getInstallation: vi.fn(async () => ({ data: installation })),
      },
    },
  },
});

describe("saveOrganizationInstallation parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
    getGithubApp.mockReturnValue(null);
  });

  it("503s with the exact message when the app is not configured", async () => {
    const error = await failureOf(() =>
      saveOrganizationInstallation("o-1", 42, "u-1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(503);
    expect(error?.message).toBe("GitHub App is not configured");
  });

  it("400s with the exact message when the installation has no account", async () => {
    getGithubApp.mockReturnValue(fakeApp({ account: null }));
    const error = await failureOf(() =>
      saveOrganizationInstallation("o-1", 42, "u-1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("GitHub installation has no account");
  });

  it("upserts the installation row and returns it", async () => {
    getGithubApp.mockReturnValue(
      fakeApp({
        account: {
          id: 7,
          login: "nevr",
          type: "Organization",
          avatar_url: "https://avatar",
        },
        repository_selection: "selected",
        permissions: { contents: "read" },
      }),
    );
    const saved = { id: "row-1" };
    state.set(fakeDb({ returningRows: [saved] }));
    expect(await saveOrganizationInstallation("o-1", 42, "u-1")).toEqual(saved);
  });

  it("surfaces an octokit rejection as a 500 plain-text face (declared delta, review F2)", async () => {
    const app = {
      octokit: {
        rest: {
          apps: {
            getInstallation: vi.fn(async () => {
              throw new Error("octokit down");
            }),
          },
        },
      },
    };
    getGithubApp.mockReturnValue(app);
    const error = await runRoute(
      saveOrganizationInstallationEffect("o-1", 42, "u-1"),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(HTTPException);
    const httpError = error as InstanceType<typeof HTTPException>;
    expect(httpError.status).toBe(500);
    // Declared delta: plain-text body, NOT the pre-migration JSON envelope.
    expect(await httpError.getResponse().text()).toBe("octokit down");
  });
});
