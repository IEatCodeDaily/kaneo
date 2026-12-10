import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/test/no-animations";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
} from "./combobox";

afterEach(cleanup);

// jsdom has no ResizeObserver; the popup positioning reads it when it opens.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      callback: (entries: unknown[]) => void;
      constructor(callback: (entries: unknown[]) => void) {
        this.callback = callback;
      }
      // The SDK positions/hides the popup on the observer tick and reads
      // entries[0]; jsdom never fires one, so schedule a synthetic entry.
      observe(target: Element) {
        queueMicrotask(() =>
          this.callback([
            {
              borderBoxSize: [{ inlineSize: 0, blockSize: 0 }],
              contentRect: {
                width: 0,
                height: 0,
                x: 0,
                y: 0,
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
              },
              target,
            },
          ]),
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The consumer contract after the wave: {value, label} records go in, the
// plain string value comes back on selection (repo-task-links and
// task-resources both keep string ids in their state).
const boards = [
  { value: "b1", label: "Alpha board" },
  { value: "b2", label: "Beta board" },
];

function trigger() {
  return document.querySelector<HTMLButtonElement>(
    '[data-slot="combobox-trigger"]',
  ) as HTMLButtonElement;
}

function setup(onPick?: (value: string | null) => void) {
  render(
    <Combobox onValueChange={(value) => onPick?.(value)} value={null}>
      <ComboboxInput aria-label="Board" showClear />
      <ComboboxPopup>
        <ComboboxEmpty>No boards found.</ComboboxEmpty>
        <ComboboxList>
          {boards.map((board) => (
            <ComboboxItem
              key={board.value}
              label={board.label}
              value={board.value}
            >
              {board.label}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>,
  );
}

// PARITY BASELINE: green on the incumbent wrapper first.
describe("combobox parity", () => {
  it("opens from the trigger and renders the items", () => {
    setup();
    // jsdom has no popover showing: the SDK's content part mounts with the
    // UA popover attribute stuck at display:none (jsdom#3721 family), so the
    // open proof here is presence + aria-expanded; visibility is proven in
    // the Chromium evidence runner.
    fireEvent.click(trigger());
    const input = screen.getByRole("combobox", { name: "Board" });
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Alpha board")).toBeInTheDocument();
    expect(screen.getByText("Beta board")).toBeInTheDocument();
  });

  it("choosing an item reports its value", () => {
    const onPick = vi.fn();
    setup(onPick);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("Beta board"));
    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick).toHaveBeenCalledWith("b2");
  });

  // SDK pin: the input shows the chosen item's LABEL. The incumbent filled
  // the input with the raw value string (its consumers bridged labels with
  // itemToStringLabel, which the SDK contract replaces).
  it("the selection label lands in the input", () => {
    setup();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("Beta board"));
    expect(screen.getByRole("combobox", { name: "Board" })).toHaveValue(
      "Beta board",
    );
  });

  it("typing narrows the list", () => {
    setup();
    const input = screen.getByRole("combobox", { name: "Board" });
    // Case that matches on both trees (the incumbent's filter was case-sensitive).
    fireEvent.change(input, { target: { value: "lpha" } });
    expect(screen.getByText("Alpha board")).toBeInTheDocument();
    // Not shown on either library: the SDK hides the item with the hidden
    // attribute, the incumbent unmounts it.
    const beta = screen.queryByText("Beta board");
    expect(
      beta === null ||
        beta.closest("[data-slot=combobox-item]")?.hasAttribute("hidden"),
    ).toBe(true);
  });

  // SDK pin (red on the incumbent: its Clear part mounts under different
  // rules); the consumers keep showClear off today.
  it("showClear empties the input", () => {
    const onPick = vi.fn();
    setup(onPick);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("Beta board"));
    const clear = document.querySelector<HTMLButtonElement>(
      '[data-slot="combobox-clear"]',
    );
    expect(clear).not.toBeNull();
    fireEvent.click(clear as HTMLButtonElement);
    // jsdom cannot reproduce the focus path the SDK's value-null notify
    // rides on, so this asserts the observable input reset; the value-null
    // notification is SDK-automated and shown in the Chromium evidence.
    expect(screen.getByRole("combobox", { name: "Board" })).toHaveValue("");
  });
});

// SDK pin: the contains filter must not degrade to fuzzy. "Abd" sits inside
// "Alpha board" letter-wise (A..b..d) but is not a substring, so a fuzzy
// default would keep the item and the wrapper's contains default hides it.
describe("combobox behavior delta (SDK)", () => {
  it("a non-contiguous query matches nothing", () => {
    setup();
    const input = screen.getByRole("combobox", { name: "Board" });
    fireEvent.change(input, { target: { value: "Abd" } });
    expect(
      screen.getByText("Alpha board").closest("[data-slot=combobox-item]"),
    ).toHaveAttribute("hidden");
    expect(
      screen.getByText("Beta board").closest("[data-slot=combobox-item]"),
    ).toHaveAttribute("hidden");
  });
});
