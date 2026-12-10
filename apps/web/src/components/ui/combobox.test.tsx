import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
} from "./combobox";

afterEach(cleanup);

// Object items exactly like the two consumers use: {value, label} is the
// mapping the W6 plan requires; the object itself comes back on selection.
const boards = [
  { id: "b1", name: "Alpha board" },
  { id: "b2", name: "Beta board" },
];

function trigger() {
  return document.querySelector<HTMLButtonElement>(
    '[data-slot="combobox-trigger"]',
  ) as HTMLButtonElement;
}

function setup(onPick?: (board: { id: string; name: string } | null) => void) {
  render(
    <Combobox
      autoHighlight
      onValueChange={(board) => onPick?.(board)}
      value={null}
    >
      <ComboboxInput aria-label="Board" />
      <ComboboxPopup>
        <ComboboxEmpty>No boards found.</ComboboxEmpty>
        <ComboboxList>
          {boards.map((board) => (
            <ComboboxItem key={board.id} value={board}>
              {board.name}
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
    fireEvent.click(trigger());
    expect(screen.getByText("Alpha board")).toBeInTheDocument();
    expect(screen.getByText("Beta board")).toBeInTheDocument();
  });

  it("choosing an item returns the object and puts its label in the input", () => {
    const onPick = vi.fn();
    setup(onPick);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("Beta board"));
    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "b2", name: "Beta board" }),
    );
    expect(screen.getByRole("textbox", { name: "Board" })).toHaveValue(
      "Beta board",
    );
  });

  it("typing narrows the list, case-insensitively (contains)", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Board" });
    fireEvent.change(input, { target: { value: "ALPHA" } });
    expect(screen.getByText("Alpha board")).toBeInTheDocument();
    expect(screen.queryByText("Beta board")).toBeNull();
  });

  it("showClear resets the selection and the query", () => {
    const onPick = vi.fn();
    setup(onPick);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("Beta board"));
    const clear = document.querySelector<HTMLButtonElement>(
      '[data-slot="combobox-clear"]',
    );
    expect(clear).not.toBeNull();
    fireEvent.click(clear as HTMLButtonElement);
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("textbox", { name: "Board" })).toHaveValue("");
  });
});

// SDK pin: the contains filter must not degrade to fuzzy. A non-contiguous
// query matches nothing (the SDK's own default would match it).
describe("combobox behavior delta (SDK)", () => {
  it("a non-contiguous query matches nothing", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Board" });
    fireEvent.change(input, { target: { value: "Ard" } });
    // "Ard" is fuzzy-inside "Alpha board" (A..r.d) but not a substring.
    expect(screen.queryByText("Alpha board")).toBeNull();
    expect(screen.queryByText("Beta board")).toBeNull();
  });
});
