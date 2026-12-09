import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { press } from "@/test/press";
import { Textarea } from "./textarea";

afterEach(cleanup);

describe("Textarea", () => {
  it("is a named native textarea that keeps its native attributes and slot", () => {
    render(
      <Textarea
        aria-label="Notes"
        maxLength={40}
        placeholder="Notes"
        rows={3}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Notes" });

    expect(field.tagName).toBe("TEXTAREA");
    expect(field).toHaveAttribute("data-slot", "textarea");
    expect(field).toHaveAttribute("rows", "3");
    expect(field).toHaveAttribute("maxlength", "40");
    expect(field.className).toContain("field-sizing-content");
  });

  it("calls the caller's onChange and onKeyDown, with Enter reaching the textarea as a new line", () => {
    const onChange = vi.fn();
    const onKeyDown = vi.fn();
    function Controlled() {
      const [value, setValue] = React.useState("");
      return (
        <Textarea
          aria-label="Body"
          onChange={(event) => {
            onChange();
            setValue(event.target.value);
          }}
          onKeyDown={onKeyDown}
          value={value}
        />
      );
    }
    render(<Controlled />);
    const field = screen.getByRole("textbox", { name: "Body" });

    fireEvent.change(field, { target: { value: "line one" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((field as HTMLTextAreaElement).value).toBe("line one");

    press(field, "Enter");
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown.mock.calls[0]?.[0].defaultPrevented).toBe(false);
  });

  it("does not submit a surrounding form on Enter", () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Textarea aria-label="Reply" />
        <button type="submit">Send</button>
      </form>,
    );
    press(screen.getByRole("textbox", { name: "Reply" }), "Enter");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("is not editable while disabled", () => {
    render(<Textarea aria-label="Closed" disabled />);
    expect(screen.getByRole("textbox", { name: "Closed" })).toBeDisabled();
  });
});
