import { cleanup, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { focused, press } from "@/test/press";
import { Separator } from "./separator";
import { Toggle } from "./toggle";
import { ToggleGroup } from "./toggle-group";

afterEach(cleanup);

function Themes({
  initial = "light",
  onValueChange = () => {},
}: {
  initial?: string;
  onValueChange?: (value: string[]) => void;
}) {
  const [value, setValue] = React.useState<string[]>([initial]);
  return (
    <ToggleGroup
      aria-label="Theme"
      onValueChange={(next) => {
        setValue(next);
        onValueChange(next);
      }}
      value={value}
    >
      <Toggle aria-label="Light" value="light">
        L
      </Toggle>
      <Separator orientation="vertical" />
      <Toggle aria-label="Dark" value="dark">
        D
      </Toggle>
      <Toggle aria-label="Auto" value="system">
        A
      </Toggle>
    </ToggleGroup>
  );
}

describe("ToggleGroup", () => {
  it("renders a named group of pressed-state buttons with the separator between them", async () => {
    render(<Themes />);

    const group = screen.getByRole("group", { name: "Theme" });
    expect(group).toHaveAttribute("data-slot", "toggle-group");
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const separator = group.querySelector("[data-slot=separator]");
    expect(separator).not.toBeNull();
    expect(separator?.previousElementSibling).toBe(
      screen.getByRole("button", { name: "Light" }),
    );
    expect(separator?.nextElementSibling).toBe(
      screen.getByRole("button", { name: "Dark" }),
    );
  });

  it("has one tab stop: the pressed item, even when it is not the first item", async () => {
    // Base UI gave the first item the tab stop; the SDK gives it to the pressed
    // one (the roving-tabindex convention). Start on "dark" so the two differ.
    render(<Themes initial="dark" />);

    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute(
      "tabindex",
      "-1",
    );
    expect(screen.getByRole("button", { name: "Auto" })).toHaveAttribute(
      "tabindex",
      "-1",
    );
  });

  it("moves focus with ArrowRight/ArrowLeft/Home/End across the separator without pressing", async () => {
    const onValueChange = vi.fn();
    render(<Themes onValueChange={onValueChange} />);
    const light = screen.getByRole("button", { name: "Light" });
    const dark = screen.getByRole("button", { name: "Dark" });
    const auto = screen.getByRole("button", { name: "Auto" });
    light.focus();

    press(light, "ArrowRight");
    await focused(dark);
    press(dark, "ArrowRight");
    await focused(auto);
    press(auto, "ArrowLeft");
    await focused(dark);
    press(dark, "End");
    await focused(auto);
    press(auto, "Home");
    await focused(light);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("presses the focused item on Enter and on Space and reports the new value", async () => {
    const onValueChange = vi.fn();
    render(<Themes onValueChange={onValueChange} />);
    const dark = screen.getByRole("button", { name: "Dark" });
    dark.focus();

    press(dark, "Enter");
    expect(onValueChange).toHaveBeenLastCalledWith(["dark"]);
    expect(dark).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    const auto = screen.getByRole("button", { name: "Auto" });
    auto.focus();
    press(auto, " ");
    expect(onValueChange).toHaveBeenLastCalledWith(["system"]);
  });
});
