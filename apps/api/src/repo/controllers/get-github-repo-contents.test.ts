import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: (...args: unknown[]) =>
    Effect.runPromise(mocks.getGitHubRepoClient(...args)),
  getGitHubRepoClientEffect: mocks.getGitHubRepoClient,
}));

const client = (octokit: unknown) =>
  Effect.succeed({ repo: { owner: "acme", name: "app" }, octokit });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getGitHubRepoContents parity", () => {
  it("maps a directory listing sorted dirs-first", async () => {
    const getContent = vi.fn().mockResolvedValue({
      data: [
        { name: "z.ts", path: "z.ts", type: "file", size: 1, sha: "s1" },
        { name: "dir", path: "dir", type: "dir", size: 0, sha: "s2" },
      ],
    });
    mocks.getGitHubRepoClient.mockReturnValue(
      client({ rest: { repos: { getContent } } }),
    );

    const { getGitHubRepoContents } = await import(
      "./get-github-repo-contents"
    );
    const result = await getGitHubRepoContents({ repoId: "r1", path: "" });
    expect(result.type).toBe("directory");
    expect(result.entries.map((e) => e.name)).toEqual(["dir", "z.ts"]);
    expect(result.file).toBeNull();
    expect(result.ref).toBeNull();
  });

  it("decodes a UTF-8 file and flags binary content", async () => {
    const getContent = vi
      .fn()
      .mockImplementation(({ path }: { path: string }) =>
        Promise.resolve(
          path === "b.bin"
            ? {
                data: {
                  name: "b.bin",
                  path: "b.bin",
                  type: "file",
                  size: 2,
                  sha: "s3",
                  content: Buffer.from([1, 0]).toString("base64"),
                },
              }
            : {
                data: {
                  name: "r.md",
                  path: "r.md",
                  type: "file",
                  size: 2,
                  sha: "s4",
                  content: Buffer.from("hi").toString("base64"),
                },
              },
        ),
      );
    mocks.getGitHubRepoClient.mockReturnValue(
      client({ rest: { repos: { getContent } } }),
    );

    const { getGitHubRepoContents } = await import(
      "./get-github-repo-contents"
    );
    const text = await getGitHubRepoContents({ repoId: "r1", path: "r.md" });
    expect(text.type).toBe("file");
    expect(text.file?.content).toBe("hi");
    expect(text.file?.isBinary).toBe(false);

    const binary = await getGitHubRepoContents({ repoId: "r1", path: "b.bin" });
    expect(binary.file?.content).toBeNull();
    expect(binary.file?.isBinary).toBe(true);
  });

  it("413s on files above the display cap", async () => {
    const getContent = vi.fn().mockResolvedValue({
      data: {
        name: "big.bin",
        path: "big.bin",
        type: "file",
        size: 1_000_001,
        sha: "s5",
        content: "",
      },
    });
    mocks.getGitHubRepoClient.mockReturnValue(
      client({ rest: { repos: { getContent } } }),
    );

    const { getGitHubRepoContents } = await import(
      "./get-github-repo-contents"
    );
    const error = await getGitHubRepoContents({
      repoId: "r1",
      path: "big.bin",
    }).then(
      () => null,
      (e: {
        status?: number;
        constructor?: { status?: number };
        message?: string;
      }) => e,
    );
    expect(error?.status ?? error?.constructor?.status).toBe(413);
    expect(error?.message).toBe(
      "Files larger than 1000000 bytes cannot be displayed",
    );
  });
});
