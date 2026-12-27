import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const fetchers = vi.hoisted(() => ({
  boards: vi.fn(async () => []),
  repos: vi.fn(async () => []),
}));
vi.mock("@/fetchers/board/get-boards", () => ({ default: fetchers.boards }));
vi.mock("@/fetchers/repo/get-repos", () => ({ default: fetchers.repos }));

import queryClient from "@/query-client";
import useGetBoards from "./board/use-get-boards";
import useGetRepos from "./repo/use-get-repos";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

afterEach(() => {
  cleanup();
  queryClient.clear();
});

// With the app's own client: its defaults never fetch again on mount.
describe.each([
  ["boards", useGetBoards, fetchers.boards],
  ["repos", useGetRepos, fetchers.repos],
] as const)("the list of %s", (key, useList, fetcher) => {
  it("is fetched again only if it changed while it was closed", async () => {
    const open = () =>
      renderHook(() => useList({ organizationId: "org-1", teamId: "t-1" }), {
        wrapper,
      });
    const first = open();
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();
    open().unmount();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(() => queryClient.invalidateQueries({ queryKey: [key] }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    open();
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});
