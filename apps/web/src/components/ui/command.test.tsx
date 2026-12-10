import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

// The incumbent's list wrapper renders through the (SDK) scroll area, which
// reads a ResizeObserver tick on mount; jsdom never fires one.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      callback: (entries: unknown[]) => void;
      constructor(callback: (entries: unknown[]) => void) {
        this.callback = callback;
      }
      observe(target: Element) {
        queueMicrotask(() =>
          this.callback([
            {
              borderBoxSize: [{ inlineSize: 0, blockSize: 0 }],
              contentRect: {
                bottom: 0,
                height: 0,
                left: 0,
                right: 0,
                top: 0,
                width: 0,
                x: 0,
                y: 0,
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

// PARITY BASELINES: green on the incumbent wrapper and on the SDK wrapper.
describe("command list parity", () => {
  it("renders group label and items through the wrapper", () => {
    setup();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("New file")).toBeInTheDocument();
    expect(screen.getByText("New folder")).toBeInTheDocument();
  });

  it("a pointer press runs the item's onClick handler", () => {
    const onRun = vi.fn();
    setup(onRun);
    fireEvent.click(screen.getByText("New folder"));
    expect(onRun).toHaveBeenCalledOnce();
    expect(onRun).toHaveBeenCalledWith("new-folder");
  });
});

// SDK pins: behaviour that differs from the incumbent by design. They are red
// on the incumbent tree (receipt: /tmp/w6-baseline.log on the runner) and
// green here; the deltas live in the PR body.
describe("command SDK pins", () => {
  // Delta: the SDK's Escape clears the search first (the incumbent kept the
  // text and only closed).
  it("Escape clears the query", () => {
    const input = setup();
    fireEvent.change(input, { target: { value: "fold" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
  });

  // PARITY (green on the incumbent run too): highlight follows focus; the
  // wrapper's input autofocuses in the app, so the mounted palette
  // highlights the first command.
  it("highlight: the first item highlights once the field takes focus", async () => {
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

  it("highlight: ArrowDown moves it to the second item", async () => {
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

  it("Enter runs the highlighted item's bridged onClick handler", async () => {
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

  it("typing hides non-matching markup items (hidden attribute)", () => {
    const input = setup();
    fireEvent.change(input, { target: { value: "folder" } });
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
});
