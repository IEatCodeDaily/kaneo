import { cleanup, fireEvent, render, within } from "@testing-library/react";
import type { FormEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Switch } from "./switch";

afterEach(cleanup);

function preventAndRecord(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
}

describe("Switch", () => {
  it("toggles on Enter without submitting its settings form, including key repeat", () => {
    const onSubmit = vi.fn(preventAndRecord);
    const { container } = render(
      <form onSubmit={onSubmit}>
        <label htmlFor="task-created">Task created</label>
        <Switch id="task-created" />
        <button type="submit">Save</button>
      </form>,
    );
    const control = within(container).getByRole("switch", {
      name: "Task created",
    });

    control.focus();
    fireEvent.keyDown(control, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(control).toHaveAttribute("aria-checked", "true");

    fireEvent.keyDown(control, { key: "Enter", repeat: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(control).toHaveAttribute("aria-checked", "false");
  });

  it("toggles once for a Space press", () => {
    const onCheckedChange = vi.fn();
    const { container } = render(
      <Switch aria-label="Updates" onCheckedChange={onCheckedChange} />,
    );
    const control = within(container).getByRole("switch", { name: "Updates" });

    control.focus();
    fireEvent.keyDown(control, { key: " " });
    fireEvent.keyUp(control, { key: " " });
    if (control instanceof HTMLButtonElement) {
      fireEvent.click(control);
    }

    expect(control).toHaveAttribute("aria-checked", "true");
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange.mock.calls[0]?.[0]).toBe(true);
  });

  it("toggles exactly once from a pointer click and once from its label", () => {
    const onCheckedChange = vi.fn();
    const { container } = render(
      <div>
        <label htmlFor="updates-enabled">Updates</label>
        <Switch id="updates-enabled" onCheckedChange={onCheckedChange} />
      </div>,
    );
    const control = within(container).getByRole("switch", { name: "Updates" });
    const label = within(container).getByText("Updates");

    fireEvent.click(control);
    expect(control).toHaveAttribute("aria-checked", "true");
    expect(onCheckedChange).toHaveBeenCalledTimes(1);

    fireEvent.click(label);
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(onCheckedChange).toHaveBeenCalledTimes(2);
    expect(onCheckedChange.mock.calls[1]?.[0]).toBe(false);
  });

  it("does not change from pointer, keyboard or label activation while disabled", () => {
    const onCheckedChange = vi.fn();
    const { container } = render(
      <div>
        <label htmlFor="security-alerts">Security alerts</label>
        <Switch
          disabled
          id="security-alerts"
          onCheckedChange={onCheckedChange}
        />
      </div>,
    );
    const control = within(container).getByRole("switch", {
      name: "Security alerts",
    });
    const label = within(container).getByText("Security alerts");

    expect(control).toHaveAttribute("data-disabled");
    fireEvent.click(control);
    fireEvent.keyDown(control, { key: "Enter" });
    fireEvent.keyDown(control, { key: " " });
    fireEvent.keyUp(control, { key: " " });
    fireEvent.click(label);

    expect(control).toHaveAttribute("aria-checked", "false");
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it("submits exactly one value from one input when Save is pressed", () => {
    const submitted: FormDataEntryValue[][] = [];
    const onSubmit = vi.fn((event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitted.push(
        ...new FormData(event.currentTarget)
          .getAll("updates")
          .map((value) => [value]),
      );
    });
    const { container } = render(
      <form onSubmit={onSubmit}>
        <label htmlFor="updates-enabled">Updates</label>
        <Switch
          defaultChecked
          id="updates-enabled"
          name="updates"
          value="yes"
        />
        <button type="submit">Save</button>
      </form>,
    );

    expect(container.querySelectorAll('input[name="updates"]')).toHaveLength(1);
    fireEvent.click(within(container).getByRole("button", { name: "Save" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submitted).toEqual([["yes"]]);
  });

  it("preserves the controlled state contract and styling hooks", () => {
    const onCheckedChange = vi.fn();
    const { container, rerender } = render(
      <Switch
        aria-label="Updates"
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );
    const control = within(container).getByRole("switch", { name: "Updates" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control).toHaveAttribute("data-unchecked");

    fireEvent.click(control);
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange.mock.calls[0]?.[0]).toBe(true);
    expect(control).toHaveAttribute("aria-checked", "false");

    rerender(<Switch aria-label="Updates" checked disabled />);
    expect(control).toHaveAttribute("aria-checked", "true");
    expect(control).toHaveAttribute("data-checked");
    expect(control).toHaveAttribute("data-disabled");
    expect(
      container.querySelector('[data-slot="switch-thumb"]'),
    ).toHaveAttribute("data-checked");
  });
});
