import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

// The root `items` prop is the incumbent's data model; the SDK ignores it
// while children render. Passing it keeps this suite green on BOTH trees, so
// the tests below are parity baselines unless labelled otherwise.
const items = [
  {
    type: "group",
    label: "Actions",
    items: [
      { value: "new-file", label: "New file" },
      { value: "new-folder", label: "New folder" },
    ],
  },
];

function setup(onRun?: (value: string) => void) {
  render(
    <Command items={items as never}>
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
}

// PARITY BASELINE: green on the incumbent wrapper first.
describe("command list parity", () => {
  it("renders group label and items through the wrapper", () => {
    setup();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("New file")).toBeInTheDocument();
    expect(screen.getByText("New folder")).toBeInTheDocument();
  });

  it("highlights the first item on mount (autoHighlight)", () => {
    setup();
    const first = screen
      .getByText("New file")
      .closest("[data-slot=command-item]");
    expect(first).toHaveAttribute("data-highlighted");
    const second = screen
      .getByText("New folder")
      .closest("[data-slot=command-item]");
    expect(second).not.toHaveAttribute("data-highlighted");
  });

  it("ArrowDown moves the highlight to the second item", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Search commands" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByText("New folder").closest("[data-slot=command-item]"),
    ).toHaveAttribute("data-highlighted");
    expect(
      screen.getByText("New file").closest("[data-slot=command-item]"),
    ).not.toHaveAttribute("data-highlighted");
  });

  it("Enter runs the highlighted item's onClick handler", () => {
    const onRun = vi.fn();
    setup(onRun);
    const input = screen.getByRole("textbox", { name: "Search commands" });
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

// SDK pins: markup items filter through the wrapper now. The incumbent's
// static list never filtered itself, so these fail there by design; the
// deltas live in the PR body.
describe("command behavior deltas (SDK)", () => {
  it("typing hides items that do not contain the query", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Search commands" });
    fireEvent.change(input, { target: { value: "folder" } });
    expect(screen.queryByText("New file")).toBeNull();
    expect(screen.getByText("New folder")).toBeInTheDocument();
  });

  it("filtering stays contains-based: a non-contiguous query matches nothing", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Search commands" });
    // "nwr" sits inside "New file" only letter-wise (fuzzy); contains keeps it out.
    fireEvent.change(input, { target: { value: "nwr" } });
    expect(screen.queryByText("New file")).toBeNull();
    expect(screen.queryByText("New folder")).toBeNull();
  });

  it("Escape clears the query", () => {
    setup();
    const input = screen.getByRole("textbox", { name: "Search commands" });
    fireEvent.change(input, { target: { value: "fold" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
  });
});
