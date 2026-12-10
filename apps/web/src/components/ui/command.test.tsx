import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@/test/no-animations";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";

afterEach(cleanup);

function setup(onRun?: (value: string) => void) {
  render(
    <Command>
      <CommandInput placeholder="Search" aria-label="Search commands" />
      <CommandList>
        <CommandGroup>
          <CommandGroupLabel>Actions</CommandGroupLabel>
          <CommandItem
            label="New file"
            onClick={() => onRun?.("new-file")}
            value="new-file"
          >
            New file
          </CommandItem>
          <CommandItem
            label="New folder"
            onClick={() => onRun?.("new-folder")}
            value="new-folder"
          >
            New folder
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>,
  );
  return screen.getByRole("combobox", { name: "Search commands" });
}

// PARITY BASELINE: green on the incumbent wrapper first.
describe("command list parity", () => {
  it("renders group label and items through the wrapper", () => {
    setup();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("New file")).toBeInTheDocument();
    expect(screen.getByText("New folder")).toBeInTheDocument();
  });

  // autoHighlight follows the field's focus (the wrapper's input autofocuses
  // in the app, so the mounted palette highlights the first command).
  it("highlights the first item once the field takes focus", async () => {
    const input = setup();
    const first = screen
      .getByText("New file")
      .closest("[data-slot=command-item]");
    const second = screen
      .getByText("New folder")
      .closest("[data-slot=command-item]");
    input.focus();
    await waitFor(() => expect(first).toHaveAttribute("data-highlighted"));
    expect(second).not.toHaveAttribute("data-highlighted");
  });

  it("ArrowDown moves the highlight to the second item", async () => {
    const input = setup();
    input.focus();
    await waitFor(() =>
      expect(
        screen.getByText("New file").closest("[data-slot=command-item]"),
      ).toHaveAttribute("data-highlighted"),
    );
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByText("New folder").closest("[data-slot=command-item]"),
    ).toHaveAttribute("data-highlighted");
    expect(
      screen.getByText("New file").closest("[data-slot=command-item]"),
    ).not.toHaveAttribute("data-highlighted");
  });

  it("Enter runs the highlighted item's onClick handler", async () => {
    const onRun = vi.fn();
    const input = setup(onRun);
    input.focus();
    await waitFor(() =>
      expect(
        screen.getByText("New file").closest("[data-slot=command-item]"),
      ).toHaveAttribute("data-highlighted"),
    );
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRun).toHaveBeenCalledOnce();
    expect(onRun).toHaveBeenCalledWith("new-file");
  });

  it("a pointer press runs the item's onClick handler", () => {
    const onRun = vi.fn();
    setup(onRun);
    fireEvent.click(screen.getByText("New folder"));
    expect(onRun).toHaveBeenCalledOnce();
    expect(onRun).toHaveBeenCalledWith("new-folder");
  });
});

// SDK pins: markup items filter through the wrapper now (hidden attribute —
// jsdom still matches text inside hidden nodes, so assert visibility). The
// incumbent's static list never filtered itself, so these fail there by
// design; the deltas live in the PR body.
describe("command behavior deltas (SDK)", () => {
  it("typing hides items that do not contain the query", () => {
    const input = setup();
    fireEvent.change(input, { target: { value: "folder" } });
    // The SDK hides filtered items with the hidden attribute (jsdom still
    // matches text inside them, so assert the attribute on the item itself).
    expect(
      screen.getByText("New file").closest("[data-slot=command-item]"),
    ).toHaveAttribute("hidden");
    expect(
      screen.getByText("New folder").closest("[data-slot=command-item]"),
    ).not.toHaveAttribute("hidden");
  });

  it("filtering stays contains-based: a non-contiguous query matches nothing", () => {
    const input = setup();
    // "nwr" sits inside "New folder" letter-wise (fuzzy); contains keeps both out.
    fireEvent.change(input, { target: { value: "nwr" } });
    expect(
      screen.getByText("New file").closest("[data-slot=command-item]"),
    ).toHaveAttribute("hidden");
    expect(
      screen.getByText("New folder").closest("[data-slot=command-item]"),
    ).toHaveAttribute("hidden");
  });

  it("Escape clears the query", () => {
    const input = setup();
    fireEvent.change(input, { target: { value: "fold" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
  });
});
