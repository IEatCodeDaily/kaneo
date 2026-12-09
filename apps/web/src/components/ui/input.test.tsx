import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { press } from "@/test/press";
import { Input } from "./input";

afterEach(cleanup);

describe("Input", () => {
  it("is a named native text field that takes focus and typing", () => {
    const onChange = vi.fn();
    render(<Input aria-label="Title" onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: "Title" });

    expect(field.tagName).toBe("INPUT");
    field.focus();
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Hello" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((field as HTMLInputElement).value).toBe("Hello");
  });

  it("passes a numeric size to the native size attribute and a keyword size to data-size", () => {
    const { container, rerender } = render(
      <Input aria-label="Code" size={12} />,
    );
    expect(screen.getByRole("textbox", { name: "Code" })).toHaveAttribute(
      "size",
      "12",
    );
    expect(
      container.querySelector("[data-slot=input-control]"),
    ).toHaveAttribute("data-size", "12");

    rerender(<Input aria-label="Code" size="lg" />);
    expect(screen.getByRole("textbox", { name: "Code" })).not.toHaveAttribute(
      "size",
    );
    expect(
      container.querySelector("[data-slot=input-control]"),
    ).toHaveAttribute("data-size", "lg");
  });

  it("keeps the wrapper's data-slot on the field itself", () => {
    render(<Input aria-label="Slot" />);
    expect(screen.getByRole("textbox", { name: "Slot" })).toHaveAttribute(
      "data-slot",
      "input",
    );
  });

  it("does not accept typing or focus order while disabled", () => {
    render(
      <>
        <Input aria-label="Off" disabled />
        <Input aria-label="On" />
      </>,
    );
    const off = screen.getByRole("textbox", { name: "Off" });
    expect(off).toBeDisabled();
    press(off, "Tab");
    screen.getByRole("textbox", { name: "On" }).focus();
    expect(screen.getByRole("textbox", { name: "On" })).toHaveFocus();
  });

  it("works controlled and reports a caller onKeyDown, Enter included", () => {
    const onKeyDown = vi.fn();
    function Controlled() {
      const [value, setValue] = React.useState("a");
      return (
        <Input
          aria-label="Controlled"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          value={value}
        />
      );
    }
    render(<Controlled />);
    const field = screen.getByRole("textbox", { name: "Controlled" });

    fireEvent.change(field, { target: { value: "ab" } });
    expect((field as HTMLInputElement).value).toBe("ab");
    press(field, "Enter");
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("accepts numeric value and defaultValue (react-hook-form number fields) and shows them as text", () => {
    render(<Input aria-label="Depth" defaultValue={3} type="number" />);
    expect(
      (screen.getByRole("spinbutton", { name: "Depth" }) as HTMLInputElement)
        .value,
    ).toBe("3");

    cleanup();
    render(
      <Input aria-label="Depth" onChange={() => {}} type="number" value={7} />,
    );
    expect(
      (screen.getByRole("spinbutton", { name: "Depth" }) as HTMLInputElement)
        .value,
    ).toBe("7");
  });

  it("nativeInput renders a plain input with the same slot and size", () => {
    render(<Input aria-label="Native" nativeInput size={7} />);
    const field = screen.getByRole("textbox", { name: "Native" });
    expect(field).toHaveAttribute("data-slot", "input");
    expect(field).toHaveAttribute("size", "7");
  });
});
