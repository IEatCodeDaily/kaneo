import "@/test/no-animations";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FormEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { press } from "@/test/press";
import { Checkbox } from "./checkbox";

afterEach(cleanup);

// Base UI submits the form in a microtask after Enter; the SDK does it inside
// the keydown. One macrotask turn settles both.
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const preventSubmit = (event: FormEvent<HTMLFormElement>) =>
  event.preventDefault();

describe("Checkbox", () => {
  it("toggles from Space, a pointer click and its label, once each", () => {
    const onCheckedChange = vi.fn();
    render(
      <div>
        <label htmlFor="notify">Notify me</label>
        <Checkbox id="notify" onCheckedChange={onCheckedChange} />
      </div>,
    );
    const box = screen.getByRole("checkbox");
    box.focus();

    press(box, " ");
    expect(box).toHaveAttribute("aria-checked", "true");
    expect(onCheckedChange).toHaveBeenCalledTimes(1);

    fireEvent.click(box);
    expect(box).toHaveAttribute("aria-checked", "false");
    expect(onCheckedChange).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByText("Notify me"));
    expect(box).toHaveAttribute("aria-checked", "true");
    // Callers act on the plain boolean in the first argument.
    expect(onCheckedChange.mock.calls.map((call) => call[0])).toEqual([
      true,
      false,
      true,
    ]);
  });

  // DELTA PIN, not a parity test: red on the incumbent by design. Base UI passed
  // event details as a second argument, the SDK passes its own; the wrapper
  // drops it so a caller's handler receives exactly the boolean.
  it("SDK pin: onCheckedChange receives the plain boolean and no second argument", () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox aria-label="Row" onCheckedChange={onCheckedChange} />);
    const box = screen.getByRole("checkbox", { name: "Row" });

    fireEvent.click(box);
    fireEvent.click(box);

    expect(onCheckedChange.mock.calls).toEqual([[true], [false]]);
  });

  it("does not change from pointer, Space, Enter or its label while disabled", () => {
    const onCheckedChange = vi.fn();
    render(
      <div>
        <label htmlFor="locked">Locked</label>
        <Checkbox disabled id="locked" onCheckedChange={onCheckedChange} />
      </div>,
    );
    const box = screen.getByRole("checkbox");

    fireEvent.click(box);
    press(box, " ");
    press(box, "Enter");
    fireEvent.click(screen.getByText("Locked"));

    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(box).toHaveAttribute("aria-checked", "false");
    expect(box).toHaveAttribute("data-disabled");
    expect(box).toHaveAttribute("aria-disabled", "true");
  });

  it("Enter submits the surrounding form once and never toggles", async () => {
    const onSubmit = vi.fn(preventSubmit);
    const onCheckedChange = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <Checkbox aria-label="Agree" onCheckedChange={onCheckedChange} />
        <button type="submit">Save</button>
      </form>,
    );
    const box = screen.getByRole("checkbox", { name: "Agree" });
    box.focus();

    // Enter is a submit key on a checkbox, never an activate key.
    fireEvent.keyDown(box, { key: "Enter" });
    await settle();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(box).toHaveAttribute("aria-checked", "false");
  });

  it("shows the dash for an indeterminate checkbox and the check otherwise", () => {
    render(
      <div>
        <Checkbox aria-label="Some" checked={false} indeterminate />
        <Checkbox aria-label="All" checked />
        <Checkbox aria-label="None" checked={false} />
      </div>,
    );
    const dash = "M5.252 12h13.496";
    const iconOf = (name: string) =>
      screen
        .getByRole("checkbox", { name })
        .querySelector("[data-slot=checkbox-indicator] path")
        ?.getAttribute("d");

    const some = screen.getByRole("checkbox", { name: "Some" });
    expect(some).toHaveAttribute("aria-checked", "mixed");
    expect(some).toHaveAttribute("data-indeterminate");
    expect(iconOf("Some")).toBe(dash);
    expect(iconOf("All")).not.toBe(dash);
    expect(screen.getByRole("checkbox", { name: "All" })).toHaveAttribute(
      "data-checked",
    );
    expect(screen.getByRole("checkbox", { name: "None" })).toHaveAttribute(
      "data-unchecked",
    );
  });

  it("lets a caller's aria-checked win without drawing the dash (list view select-all)", () => {
    render(
      <Checkbox aria-label="Column" aria-checked="mixed" checked={false} />,
    );
    const box = screen.getByRole("checkbox", { name: "Column" });

    expect(box).toHaveAttribute("aria-checked", "mixed");
    expect(box).not.toHaveAttribute("data-indeterminate");
    expect(box).toHaveAttribute("data-unchecked");
  });

  it("follows a controlled value and reports the requested change", () => {
    const onCheckedChange = vi.fn();
    const { rerender } = render(
      <Checkbox
        aria-label="Row"
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );
    const box = screen.getByRole("checkbox", { name: "Row" });

    fireEvent.click(box);
    expect(onCheckedChange.mock.calls[0]?.[0]).toBe(true);
    expect(box).toHaveAttribute("aria-checked", "false");

    rerender(
      <Checkbox aria-label="Row" checked onCheckedChange={onCheckedChange} />,
    );
    expect(box).toHaveAttribute("aria-checked", "true");
  });

  it("submits its name and value once, only while checked", () => {
    let submitted: string[] = [];
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted = [...new FormData(event.currentTarget)].map(
            ([key, value]) => `${key}=${String(value)}`,
          );
        }}
      >
        <Checkbox aria-label="Agree" name="agree" value="yes" />
        <button type="submit">Save</button>
      </form>,
    );
    const save = screen.getByRole("button", { name: "Save" });

    fireEvent.click(save);
    expect(submitted).toEqual([]);

    fireEvent.click(screen.getByRole("checkbox", { name: "Agree" }));
    fireEvent.click(save);
    expect(submitted).toEqual(["agree=yes"]);
  });

  it("lets pointer-down reach a sortable ancestor", () => {
    const onPointerDown = vi.fn();
    render(
      <div onPointerDown={onPointerDown}>
        <Checkbox aria-label="Row" />
      </div>,
    );

    fireEvent.pointerDown(screen.getByRole("checkbox", { name: "Row" }));

    expect(onPointerDown).toHaveBeenCalledOnce();
  });
});
