import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryBox } from "./use-query-box";

/** The URL is one string here; `setUrl` stands for a saved search or Back. */
const renderBox = (initial: string) => {
  const history: { q: string; replace: boolean }[] = [];
  const view = renderHook(() => {
    const [url, setUrl] = useState(initial);
    const box = useQueryBox(url, (q, replace) => {
      history.push({ q, replace });
      setUrl(q);
    });
    return { url, setUrl, ...box };
  });
  return { ...view, history };
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useQueryBox", () => {
  it("keeps a chip edit: the old text does not come back", () => {
    const { result, history } = renderBox("is:open");
    act(() => result.current.commit("is:open priority:high"));
    wait(1000);
    expect(result.current.url).toBe("is:open priority:high");
    expect(result.current.input).toBe("is:open priority:high");
    expect(history).toEqual([{ q: "is:open priority:high", replace: false }]);
  });

  it("follows a saved search or Back", () => {
    const { result, history } = renderBox("is:open");
    act(() => result.current.setUrl("label:bug"));
    wait(1000);
    expect(result.current.url).toBe("label:bug");
    expect(result.current.input).toBe("label:bug");
    expect(history).toEqual([]);
  });

  it("writes typing to the URL once, after a pause", () => {
    const { result, history } = renderBox("");
    act(() => result.current.type("pum"));
    wait(200);
    act(() => result.current.type("pump"));
    wait(299);
    expect(history).toEqual([]);
    wait(1);
    expect(history).toEqual([{ q: "pump", replace: true }]);
  });

  it("drops typing that was still waiting when a saved search opens", () => {
    const { result } = renderBox("");
    act(() => result.current.type("pump"));
    act(() => result.current.setUrl("label:bug"));
    wait(1000);
    expect(result.current.url).toBe("label:bug");
    expect(result.current.input).toBe("label:bug");
  });
});
