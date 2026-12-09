import "@/test/no-animations";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "./number-field";

afterEach(cleanup);

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// The notification settings reminder lead time, as the app uses it.
function LeadTime({
  disabled = false,
  onValueChange,
}: {
  disabled?: boolean;
  onValueChange?: (value: number | null) => void;
}) {
  const [value, setValue] = React.useState<number | null>(2);
  return (
    <div>
      <label htmlFor="lead">Lead time</label>
      <NumberField
        disabled={disabled}
        id="lead"
        max={30}
        min={1}
        onValueChange={(next: number | null) => {
          onValueChange?.(next);
          setValue(next);
        }}
        step={1}
        value={value}
      >
        <NumberFieldGroup>
          <NumberFieldDecrement />
          <NumberFieldInput />
          <NumberFieldIncrement />
        </NumberFieldGroup>
      </NumberField>
      <output data-testid="state">{String(value)}</output>
    </div>
  );
}

const input = () => screen.getByLabelText("Lead time") as HTMLInputElement;
const stateText = () => screen.getByTestId("state").textContent;

describe("NumberField", () => {
  it("puts the caller's id on the input so its label reaches it", () => {
    render(<LeadTime />);

    expect(input().tagName).toBe("INPUT");
    expect(input().id).toBe("lead");
    expect(input().value).toBe("2");
    expect(input()).toHaveAttribute("aria-roledescription", "Number field");
  });

  it("types a number and commits it on blur", async () => {
    render(<LeadTime />);

    fireEvent.change(input(), { target: { value: "7" } });
    fireEvent.blur(input());
    await settle();

    expect(stateText()).toBe("7");
    expect(input().value).toBe("7");
  });

  it("clamps a typed value above the maximum to it once committed", async () => {
    render(<LeadTime />);

    fireEvent.change(input(), { target: { value: "99" } });
    fireEvent.blur(input());
    await settle();

    expect(stateText()).toBe("30");
    expect(input().value).toBe("30");
  });

  it("commits typed text on Enter as well", async () => {
    render(<LeadTime />);
    input().focus();

    fireEvent.change(input(), { target: { value: "12" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    await settle();

    expect(stateText()).toBe("12");
    expect(input().value).toBe("12");
  });

  it("returns text that is not a number to the last value on blur", async () => {
    render(<LeadTime />);

    fireEvent.change(input(), { target: { value: "abc" } });
    fireEvent.blur(input());
    await settle();

    expect(stateText()).toBe("2");
    expect(input().value).toBe("2");
  });

  it("reports a cleared field as null (the save button blocks on it)", () => {
    const onValueChange = vi.fn();
    render(<LeadTime onValueChange={onValueChange} />);

    fireEvent.change(input(), { target: { value: "" } });

    expect(onValueChange).toHaveBeenLastCalledWith(null);
    expect(stateText()).toBe("null");
  });

  it("steps with the arrow keys, by ten with Shift, and with its buttons", async () => {
    render(<LeadTime />);
    input().focus();

    fireEvent.keyDown(input(), { key: "ArrowUp" });
    fireEvent.keyUp(input(), { key: "ArrowUp" });
    expect(stateText()).toBe("3");

    fireEvent.keyDown(input(), { key: "ArrowDown", shiftKey: true });
    fireEvent.keyUp(input(), { key: "ArrowDown", shiftKey: true });
    expect(stateText()).toBe("1");

    const [decrement, increment] = screen.getAllByRole("button", {
      hidden: true,
    });
    fireEvent.click(increment);
    await settle();
    expect(stateText()).toBe("2");
    expect(decrement.getAttribute("aria-label")).toBe("Decrease");
    expect(increment.getAttribute("aria-label")).toBe("Increase");
  });

  it("keeps the step buttons out of the tab order and disables the one at its bound", async () => {
    render(<LeadTime />);
    const [decrement, increment] = screen.getAllByRole("button", {
      hidden: true,
    });
    expect(decrement).toHaveAttribute("tabindex", "-1");
    expect(increment).toHaveAttribute("tabindex", "-1");

    fireEvent.change(input(), { target: { value: "1" } });
    fireEvent.blur(input());
    await settle();

    expect(decrement).toBeDisabled();
    expect(decrement).toHaveAttribute("data-disabled");
    expect(decrement).toHaveAttribute("data-at-bound");
    expect(increment).not.toBeDisabled();
    expect(increment).not.toHaveAttribute("data-at-bound");
    fireEvent.click(decrement);
    expect(stateText()).toBe("1");
  });

  it("disables the input and the step buttons with the field", () => {
    render(<LeadTime disabled />);

    expect(input()).toBeDisabled();
    for (const button of screen.getAllByRole("button", { hidden: true })) {
      expect(button).toBeDisabled();
    }
  });

  it("formats the value with the number format it is given", () => {
    render(
      <NumberField defaultValue={1234.5} format={{ minimumFractionDigits: 1 }}>
        <NumberFieldGroup>
          <NumberFieldInput aria-label="Amount" />
        </NumberFieldGroup>
      </NumberField>,
    );

    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toMatch(
      /^1[,.\s]?234[.,]5$/,
    );
  });

  it("hands its size to the parts' size selectors", () => {
    const { container } = render(
      <NumberField defaultValue={1} size="lg">
        <NumberFieldGroup>
          <NumberFieldInput aria-label="Amount" />
        </NumberFieldGroup>
      </NumberField>,
    );

    expect(container.querySelector("[data-size=lg]")).not.toBeNull();
  });
});
