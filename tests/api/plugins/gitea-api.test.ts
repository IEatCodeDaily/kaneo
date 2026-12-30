import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/utils/assert-public-destination", () => ({
  assertPublicDestination: vi.fn(),
}));

import {
  createGiteaClient,
  giteaFetch,
  verifyGiteaToken,
} from "../../../apps/api/src/plugins/gitea/utils/gitea-api";

const mockFetch = vi.fn();
const base = "https://gitea.example";
const client = createGiteaClient({ baseUrl: base, accessToken: "secret" });

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("giteaFetch", () => {
  it("sends the token and accepts a path without a leading slash", async () => {
    mockFetch.mockResolvedValue(new Response('{"id":1}'));
    await expect(giteaFetch(base, "secret", "user")).resolves.toEqual({
      id: 1,
    });
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${base}/api/v1/user`);
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("authorization")).toBe("token secret");
  });

  it.each([
    [302, null, "REDIRECT"],
    [500, "broken", "HTTP_ERROR"],
    [200, "not json", "INVALID_JSON"],
  ])("maps HTTP %i with body %j to %s", async (status, body, kind) => {
    mockFetch.mockResolvedValue(new Response(body, { status }));
    await expect(giteaFetch(base, "secret", "/user")).rejects.toMatchObject({
      name: "GiteaApiError",
      status,
      kind,
    });
  });

  it("gives up after ten seconds, and tells that from a caller's abort", async () => {
    const hang = (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        const stop = () =>
          reject(Object.assign(new Error("stopped"), { name: "AbortError" }));
        if (init.signal?.aborted) stop();
        init.signal?.addEventListener("abort", stop);
      });
    mockFetch.mockImplementation(hang);

    vi.useFakeTimers();
    const slow = expect(
      giteaFetch(base, "secret", "/user"),
    ).rejects.toMatchObject({ kind: "TIMEOUT", status: 408 });
    await vi.advanceTimersByTimeAsync(10_000);
    await slow;

    await expect(
      giteaFetch(base, "secret", "/user", { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
    const controller = new AbortController();
    const cancelled = expect(
      giteaFetch(base, "secret", "/user", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await cancelled;
  });

  it("passes network failures on unchanged", async () => {
    const failure = new Error("connection refused");
    mockFetch.mockRejectedValue(failure);
    await expect(giteaFetch(base, "secret", "/user")).rejects.toBe(failure);
  });
});

describe("Gitea client", () => {
  const calls: Array<[string, () => Promise<unknown>]> = [
    ["getRepo", () => client.getRepo("o", "r")],
    ["listUserRepos", () => client.listUserRepos()],
    ["createIssue", () => client.createIssue("o", "r", { title: "T" })],
    ["updateIssue", () => client.updateIssue("o", "r", 1, {})],
    ["listIssueComments", () => client.listIssueComments("o", "r", 1, 1, 50)],
    ["createIssueComment", () => client.createIssueComment("o", "r", 1, "hi")],
    ["listLabels", () => client.listLabels("o", "r")],
    ["createLabel", () => client.createLabel("o", "r", "bug", "#ff0000")],
    ["getIssue", () => client.getIssue("o", "r", 1)],
    ["listIssues", () => client.listIssues("o", "r", 1, "all")],
    ["listPulls", () => client.listPulls("o", "r", 1)],
    ["verifyGiteaToken", () => verifyGiteaToken(base, "secret")],
  ];

  it.each(calls)(
    "%s returns the answer and refuses an empty one",
    async (_name, call) => {
      mockFetch.mockResolvedValueOnce(new Response('{"id":7}'));
      await expect(call()).resolves.toEqual({ id: 7 });
      mockFetch.mockResolvedValueOnce(new Response(""));
      await expect(call()).rejects.toMatchObject({ kind: "EMPTY_RESPONSE" });
    },
  );

  it("adds labels fifty at a time and skips an empty list", async () => {
    mockFetch.mockImplementation(async () => new Response("[]"));
    await client.addLabelsToIssue("o", "r", 1, []);
    expect(mockFetch).not.toHaveBeenCalled();
    await client.addLabelsToIssue(
      "o",
      "r",
      1,
      Array.from({ length: 51 }, (_, i) => i),
    );
    expect(
      mockFetch.mock.calls.map(
        ([, init]) => JSON.parse(init.body).labels.length,
      ),
    ).toEqual([50, 1]);
  });
});
