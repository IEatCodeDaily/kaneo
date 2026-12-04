import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDebouncedValue } from "./use-debounced-value";

describe("useDebouncedValue", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces quick changes and clears immediately", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ value }) => useDebouncedValue(value, 150),
      { initialProps: { value: "k" } },
    );

    expect(result.current).toBe("k");
    rerender({ value: "kf" });
    rerender({ value: "kfl" });
    expect(result.current).toBe("k");

    await act(() => vi.advanceTimersByTimeAsync(149));
    expect(result.current).toBe("k");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(result.current).toBe("kfl");

    rerender({ value: "" });
    expect(result.current).toBe("");
  });
});
