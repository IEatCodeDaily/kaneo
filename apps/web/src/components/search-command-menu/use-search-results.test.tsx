import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import useGlobalSearch from "@/hooks/queries/search/use-global-search";
import { useSearchResults } from "./index";

const mocks = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1", slug: "acme" } }),
}));

vi.mock("@/hooks/queries/search/use-global-search", () => ({
  default: vi.fn(() => ({ data: undefined, isFetching: false, error: null })),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe("useSearchResults", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("debounces the server query and exposes the pending keystroke state", async () => {
    vi.useFakeTimers();
    const useGlobalSearchMock = vi.mocked(useGlobalSearch);
    const { result, rerender } = renderHook(
      ({ query }) => useSearchResults(query),
      { initialProps: { query: "" } },
    );

    rerender({ query: "pre" });

    expect(result.current.isDebouncing).toBe(true);
    expect(useGlobalSearchMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "" }),
    );

    await act(() => vi.advanceTimersByTimeAsync(120));

    expect(result.current.isDebouncing).toBe(false);
    expect(useGlobalSearchMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "pre" }),
    );
  });

  it("opens organization results by their slug instead of their internal id", () => {
    const { result } = renderHook(() => useSearchResults(""));

    act(() =>
      result.current.openResult({
        id: "org-internal-id",
        type: "organization",
        title: "Acme",
        reference: "acme",
      }),
    );

    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/dashboard/organization/$organizationSlug",
      params: { organizationSlug: "acme" },
    });
  });
});
