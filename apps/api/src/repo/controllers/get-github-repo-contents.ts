import { Effect } from "effect";
import { RepoContentTooLargeError, RepoOperationError } from "../errors";
import { getGitHubRepoClientEffect } from "./manage-github-repo";

const MAX_FILE_SIZE = 1_000_000;

export type GitHubRepoContentEntry = {
  name: string;
  path: string;
  type: "file" | "dir" | "symlink" | "submodule";
  size: number;
  sha: string;
};

export type GitHubRepoContents = {
  path: string;
  ref: string | null;
  type: "directory" | "file" | "symlink" | "submodule";
  entries: GitHubRepoContentEntry[];
  file: {
    name: string;
    path: string;
    size: number;
    sha: string;
    content: string | null;
    isBinary: boolean;
  } | null;
};

function isBinary(buffer: Buffer) {
  return buffer.includes(0);
}

function toEntry(content: {
  name: string;
  path: string;
  type: string;
  size: number;
  sha: string;
}): GitHubRepoContentEntry {
  const type = ["file", "dir", "symlink", "submodule"].includes(content.type)
    ? (content.type as GitHubRepoContentEntry["type"])
    : "file";

  return {
    name: content.name,
    path: content.path,
    type,
    size: content.size,
    sha: content.sha,
  };
}

/** Read a GitHub repository directory or a single UTF-8 file through its installation. */
export const getGitHubRepoContentsEffect = Effect.fn(
  "repo.getGitHubRepoContents",
)(function* ({
  repoId,
  path,
  ref,
}: {
  repoId: string;
  path: string;
  ref?: string;
}) {
  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const response = yield* Effect.tryPromise({
    try: () =>
      octokit.rest.repos.getContent({
        owner: repo.owner,
        repo: repo.name,
        path,
        ...(ref ? { ref } : {}),
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });
  const { data } = response;

  if (Array.isArray(data)) {
    return {
      path,
      ref: ref ?? null,
      type: "directory" as const,
      entries: data.map(toEntry).sort((a, b) => {
        if (a.type === "dir" && b.type !== "dir") return -1;
        if (a.type !== "dir" && b.type === "dir") return 1;
        return a.name.localeCompare(b.name);
      }),
      file: null,
    };
  }

  const entry = toEntry(data);
  if (entry.type !== "file") {
    return {
      path,
      ref: ref ?? null,
      type: entry.type === "dir" ? ("directory" as const) : entry.type,
      entries: [],
      file: null,
    };
  }

  if (entry.size > MAX_FILE_SIZE) {
    return yield* new RepoContentTooLargeError({
      message: `Files larger than ${MAX_FILE_SIZE} bytes cannot be displayed`,
    });
  }

  const fileData = data as {
    content?: string;
  };
  const encoded = fileData.content?.replace(/\n/g, "") ?? "";
  const buffer = Buffer.from(encoded, "base64");
  return {
    path,
    ref: ref ?? null,
    type: "file" as const,
    entries: [],
    file: {
      ...entry,
      content: isBinary(buffer) ? null : buffer.toString("utf8"),
      isBinary: isBinary(buffer),
    },
  };
});

/** Promise boundary (same signature as before the migration). */
const getGitHubRepoContents = (args: {
  repoId: string;
  path: string;
  ref?: string;
}) => Effect.runPromise(getGitHubRepoContentsEffect(args));

export { getGitHubRepoContents };
export default getGitHubRepoContents;
