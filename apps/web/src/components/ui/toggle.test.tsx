import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { press } from "@/test/press";
import { Toggle } from "./toggle";

afterEach(cleanup);

describe("Toggle", () => {
  it("is a named native button that is not pressed until activated", () => {
    render(<Toggle aria-label="Bold">B</Toggle>);
    const toggle = screen.getByRole("button", { name: "Bold" });

    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).not.toHaveAttribute("data-pressed");
    expect(toggle).toHaveAttribute("data-slot", "toggle");
  });

  it("presses on Enter and on Space, once each, and marks data-pressed", () => {
    const onPressedChange = vi.fn();
    render(
      <Toggle aria-label="Bold" onPressedChange={onPressedChange}>
        B
      </Toggle>,
    );
    const toggle = screen.getByRole("button", { name: "Bold" });
    toggle.focus();

    press(toggle, "Enter");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveAttribute("data-pressed");
    expect(onPressedChange).toHaveBeenCalledTimes(1);

    press(toggle, " ");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).not.toHaveAttribute("data-pressed");
    expect(onPressedChange).toHaveBeenCalledTimes(2);
  });

  it("ignores Enter and Space while disabled", () => {
    const onPressedChange = vi.fn();
    render(
      <Toggle aria-label="Bold" disabled onPressedChange={onPressedChange}>
        B
      </Toggle>,
    );
    const toggle = screen.getByRole("button", { name: "Bold" });

    press(toggle, "Enter");
    press(toggle, " ");

    expect(onPressedChange).not.toHaveBeenCalled();
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });
});
