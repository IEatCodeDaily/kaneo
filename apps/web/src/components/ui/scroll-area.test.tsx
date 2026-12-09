import "@/test/no-animations";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollArea } from "./scroll-area";

// jsdom has no layout and no ResizeObserver. Both libraries read the viewport's
// scroll metrics when a resize/scroll tick arrives, so the test fakes the
// metrics and fires that tick by hand.
type Tick = (entries: unknown[], observer: unknown) => void;
let observers: Tick[] = [];
const metrics = {
  scrollHeight: 400,
  clientHeight: 100,
  scrollWidth: 100,
  clientWidth: 100,
};
const scrollbarEntry = {
  borderBoxSize: [{ inlineSize: 6, blockSize: 6 }],
  contentRect: { width: 6, height: 100 },
};

beforeEach(() => {
  observers = [];
  Object.assign(metrics, {
    scrollHeight: 400,
    clientHeight: 100,
    scrollWidth: 100,
    clientWidth: 100,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: Tick) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  for (const key of [
    "scrollHeight",
    "clientHeight",
    "scrollWidth",
    "clientWidth",
  ] as const) {
    vi.spyOn(HTMLElement.prototype, key, "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute("data-slot") === "scroll-area-viewport"
        ? metrics[key]
        : 0;
    });
  }
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function tick(viewport: HTMLElement) {
  act(() => {
    for (const callback of observers) callback([scrollbarEntry], undefined);
    fireEvent.scroll(viewport);
  });
}

function mount(className?: string) {
  const view = render(
    <ScrollArea className={className} data-testid="root">
      <p>Long list</p>
    </ScrollArea>,
  );
  const viewport = view.container.querySelector(
    "[data-slot=scroll-area-viewport]",
  ) as HTMLElement;
  return { ...view, viewport };
}

describe("ScrollArea", () => {
  it("puts the children in the viewport inside the root, with a vertical and a horizontal scrollbar", () => {
    metrics.scrollWidth = 400;
    const { container, viewport } = mount();
    tick(viewport);

    expect(viewport.parentElement).toBe(
      container.querySelector("[data-testid=root]"),
    );
    expect(viewport.querySelector("p")).toHaveTextContent("Long list");
    // The sidebar hides these through `**:data-[slot=scroll-area-scrollbar]`.
    const bars = [
      ...container.querySelectorAll("[data-slot=scroll-area-scrollbar]"),
    ];
    expect(bars.map((bar) => bar.getAttribute("data-orientation"))).toEqual([
      "vertical",
      "horizontal",
    ]);
    for (const bar of bars) {
      expect(bar.querySelector("[data-slot=scroll-area-thumb]")).not.toBeNull();
    }
  });

  it("marks the viewport data-has-overflow-y while the content is taller, and not otherwise", () => {
    metrics.scrollHeight = 100;
    const { viewport } = mount();
    tick(viewport);
    expect(viewport).not.toHaveAttribute("data-has-overflow-y");

    metrics.scrollHeight = 400;
    tick(viewport);
    expect(viewport).toHaveAttribute("data-has-overflow-y");
    expect(viewport).not.toHaveAttribute("data-has-overflow-x");

    metrics.scrollHeight = 100;
    tick(viewport);
    expect(viewport).not.toHaveAttribute("data-has-overflow-y");
  });

  it("marks the viewport data-has-overflow-x while the content is wider", () => {
    metrics.scrollHeight = 100;
    metrics.scrollWidth = 400;
    const { viewport } = mount();
    tick(viewport);

    expect(viewport).toHaveAttribute("data-has-overflow-x");
    expect(viewport).not.toHaveAttribute("data-has-overflow-y");
  });

  // DELTA PIN, not a parity test: red on the incumbent by design (Base UI has no
  // such variables). The SDK registers these non-inherited on the root.
  it("SDK pin: hands the root's overflow variables to the viewport only when it draws the fade", () => {
    const fade = render(
      <ScrollArea scrollFade>
        <p>Fading</p>
      </ScrollArea>,
    );
    const fadeViewport = fade.container.querySelector(
      "[data-slot=scroll-area-viewport]",
    );
    // The SDK registers these variables non-inherited on the root, so the
    // viewport that carries the mask has to take them back with `inherit`.
    for (const edge of ["x-start", "x-end", "y-start", "y-end"]) {
      expect(fadeViewport).toHaveClass(
        `[--scroll-area-overflow-${edge}:inherit]`,
      );
    }
    fade.unmount();

    const plain = mount();
    expect(plain.viewport.className).not.toContain("--scroll-area-overflow");
  });

  it("keeps a caller's className on the root and merges the base size classes", () => {
    const { container } = mount("max-h-40");
    const root = container.querySelector("[data-testid=root]");

    expect(root).toHaveClass("size-full", "min-h-0", "max-h-40");
  });
});
