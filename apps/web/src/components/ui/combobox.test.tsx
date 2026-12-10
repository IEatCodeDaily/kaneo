import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    fireEvent.click(trigger());
    expect(screen.getByText("Alpha board")).toBeInTheDocument();
    expect(screen.getByText("Beta board")).toBeInTheDocument();
  });

  it("choosing an item returns its value and puts its label in the input", () => {
    const onPick = vi.fn();
    setup(onPick);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("Beta board"));
    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick).toHaveBeenCalledWith("b2");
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

// SDK pin: the contains filter must not degrade to fuzzy. "Abd" sits inside
// "Alpha board" letter-wise (A..b..d) but is not a substring, so a fuzzy
// default would keep the item and the wrapper's contains default hides it.
describe("combobox behavior delta (SDK)", () => {
  it("a non-contiguous query matches nothing", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Board" });
    fireEvent.change(input, { target: { value: "Abd" } });
    expect(screen.queryByText("Alpha board")).toBeNull();
    expect(screen.queryByText("Beta board")).toBeNull();
  });
});
