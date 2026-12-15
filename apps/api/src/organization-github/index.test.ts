import { HTTPException } from "hono/http-exception";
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

const getGithubApp = vi.hoisted(() => vi.fn(() => null as unknown));

vi.mock("../plugins/github/utils/github-app", () => ({ getGithubApp }));

import { runRoute } from "../effect/route";
import { listInstallationRepositoriesEffect } from "./index";

const failureOf = (effect: Parameters<typeof runRoute>[0]) =>
  runRoute(effect).then(
    () => null,
    (error: unknown) => error,
  );

describe("GET /repositories octokit failure face (review F2)", () => {
  beforeEach(() => {
    state.set(fakeDb({ selectQueue: [[{ installationId: 42 }]] }));
    getGithubApp.mockReturnValue(null);
  });

  it("surfaces as HTTPException 500 with the message as plain text", async () => {
    getGithubApp.mockReturnValue({
      getInstallationOctokit: vi.fn(async () => {
        throw new Error("octokit boom");
      }),
    });
    const error = await failureOf(listInstallationRepositoriesEffect("org-1"));
    expect(error).toBeInstanceOf(HTTPException);
    const httpError = error as InstanceType<typeof HTTPException>;
    expect(httpError.status).toBe(500);
    expect(httpError.message).toBe("octokit boom");
    // Declared delta: the body is the plain-text message, NOT the
    // pre-migration JSON envelope {"message":"Internal Server Error",...}.
    expect(await httpError.getResponse().text()).toBe("octokit boom");
  });
});
