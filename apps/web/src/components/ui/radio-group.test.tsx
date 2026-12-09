import "@/test/no-animations";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FormEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { focused, press } from "@/test/press";
import { Radio, RadioGroup } from "./radio-group";

afterEach(cleanup);

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function Plans({
  onValueChange,
  disabledMiddle = false,
}: {
  onValueChange?: (value: string | null) => void;
  disabledMiddle?: boolean;
}) {
  return (
    <RadioGroup
      aria-label="Plan"
      defaultValue="a"
      name="plan"
      onValueChange={onValueChange}
    >
      <label htmlFor="plan-a">
        Alpha
        <Radio id="plan-a" value="a" />
      </label>
      <label htmlFor="plan-b">
        Beta
        <Radio disabled={disabledMiddle} id="plan-b" value="b" />
      </label>
      <label htmlFor="plan-c">
        Gamma
        <Radio id="plan-c" value="c" />
      </label>
    </RadioGroup>
  );
}

const checkedOf = (radios: HTMLElement[]) =>
  radios.map((radio) => radio.getAttribute("aria-checked"));

describe("RadioGroup", () => {
  it("is one tab stop on the checked radio, and arrows move and check", async () => {
    const onValueChange = vi.fn();
    render(<Plans onValueChange={onValueChange} />);
    const radios = screen.getAllByRole("radio");

    expect(radios.map((radio) => radio.getAttribute("tabindex"))).toEqual([
      "0",
      "-1",
      "-1",
    ]);
    radios[0].focus();

    fireEvent.keyDown(radios[0], { key: "ArrowDown" });
    await focused(radios[1]);
    expect(checkedOf(radios)).toEqual(["false", "true", "false"]);
    expect(onValueChange.mock.calls.map((call) => call[0])).toEqual(["b"]);

    fireEvent.keyDown(radios[1], { key: "ArrowRight" });
    await focused(radios[2]);
    fireEvent.keyDown(radios[2], { key: "ArrowDown" });
    await focused(radios[0]);
    expect(checkedOf(radios)).toEqual(["true", "false", "false"]);

    fireEvent.keyDown(radios[0], { key: "ArrowUp" });
    await focused(radios[2]);
    expect(checkedOf(radios)).toEqual(["false", "false", "true"]);
  });

  it("skips a disabled radio with the arrows", async () => {
    render(<Plans disabledMiddle />);
    const radios = screen.getAllByRole("radio");
    radios[0].focus();

    fireEvent.keyDown(radios[0], { key: "ArrowDown" });

    await focused(radios[2]);
    expect(checkedOf(radios)).toEqual(["false", "false", "true"]);
  });

  it("checks a radio from Space and from its label, once each", () => {
    const onValueChange = vi.fn();
    render(<Plans onValueChange={onValueChange} />);
    const radios = screen.getAllByRole("radio");

    radios[2].focus();
    press(radios[2], " ");
    expect(checkedOf(radios)).toEqual(["false", "false", "true"]);

    fireEvent.click(screen.getByText("Alpha"));
    expect(checkedOf(radios)).toEqual(["true", "false", "false"]);
    expect(onValueChange.mock.calls.map((call) => call[0])).toEqual(["c", "a"]);
  });

  it("Enter never checks a radio", async () => {
    const onValueChange = vi.fn();
    render(<Plans onValueChange={onValueChange} />);
    const radios = screen.getAllByRole("radio");

    radios[1].focus();
    fireEvent.keyDown(radios[1], { key: "Enter" });
    await settle();

    expect(onValueChange).not.toHaveBeenCalled();
    expect(checkedOf(radios)).toEqual(["true", "false", "false"]);
  });

  it("submits the checked value under its group name", () => {
    let submitted: string[] = [];
    render(
      <form
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          submitted = [...new FormData(event.currentTarget)].map(
            ([key, value]) => `${key}=${String(value)}`,
          );
        }}
      >
        <Plans />
        <button type="submit">Save</button>
      </form>,
    );

    fireEvent.click(screen.getByText("Gamma"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(submitted).toEqual(["plan=c"]);
  });

  it("renders the group and radio slots and the checked indicator", () => {
    const { container } = render(<Plans />);

    expect(screen.getByRole("radiogroup", { name: "Plan" })).toHaveAttribute(
      "data-slot",
      "radio-group",
    );
    const radios = screen.getAllByRole("radio");
    expect(radios[0]).toHaveAttribute("data-slot", "radio");
    expect(radios[0]).toHaveAttribute("data-checked");
    expect(radios[1]).toHaveAttribute("data-unchecked");
    const indicators = container.querySelectorAll(
      "[data-slot=radio-indicator]",
    );
    expect(indicators).toHaveLength(1);
    expect(radios[0].contains(indicators[0])).toBe(true);
  });
});
