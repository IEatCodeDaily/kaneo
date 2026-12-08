import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import {
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressTrack,
  ProgressValue,
} from "./progress";

afterEach(cleanup);

it("fills the default track with a determinate, accessible reading", () => {
  const view = (value: number) => (
    <Progress
      aria-label="Board completion"
      className="w-16 h-2"
      value={value}
    />
  );
  const { rerender } = render(view(37));
  const bar = screen.getByRole("progressbar", { name: "Board completion" });
  const track = bar.querySelector('[data-slot="progress-track"]');
  const fill = track?.querySelector('[data-slot="progress-indicator"]');

  expect(bar).toHaveClass("w-16", "h-2");
  expect(bar).toHaveAttribute("aria-valuemin", "0");
  expect(bar).toHaveAttribute("aria-valuemax", "100");
  expect(bar).toHaveAttribute("aria-valuenow", "37");
  expect(bar).toHaveAttribute("aria-valuetext", "37%");
  expect(track).toHaveClass("h-1.5", "overflow-hidden");
  expect(fill).toHaveAttribute(
    "style",
    expect.stringContaining("height: inherit"),
  );
  expect(fill).toHaveStyle({ width: "37%" });

  rerender(view(100));
  expect(bar).toHaveAttribute("data-complete");
  expect(bar).toHaveAttribute("aria-valuenow", "100");
  expect(fill).toHaveStyle({ width: "100%" });
});

it("preserves custom slots and announces indeterminate progress without a numeric value", () => {
  const view = (value: number | null) => (
    <Progress value={value}>
      <ProgressLabel>Uploading</ProgressLabel>
      <ProgressValue />
      <ProgressTrack>
        <ProgressIndicator />
      </ProgressTrack>
    </Progress>
  );
  const { rerender } = render(view(50));
  const bar = screen.getByRole("progressbar", { name: "Uploading" });
  const value = screen.getByText("50%");
  expect(value).toHaveAttribute("aria-hidden", "true");
  expect(bar.querySelectorAll('[data-slot="progress-track"]')).toHaveLength(1);

  rerender(view(null));
  expect(bar).toHaveAccessibleName("Uploading");
  expect(bar).toHaveAttribute("data-indeterminate");
  expect(bar).not.toHaveAttribute("aria-valuenow");
  expect(bar).toHaveAttribute("aria-valuetext", "indeterminate progress");
  expect(value).toBeEmptyDOMElement();
});

it("preserves value formatting and the spoken text on a custom range", () => {
  render(
    <Progress
      getAriaValueText={(formatted) => `${formatted} of 20`}
      locale="en-US"
      max={20}
      min={10}
      value={15}
    >
      <ProgressLabel>Files copied</ProgressLabel>
      <ProgressValue>{(formatted) => `Copied ${formatted}`}</ProgressValue>
      <ProgressTrack>
        <ProgressIndicator />
      </ProgressTrack>
    </Progress>,
  );
  const bar = screen.getByRole("progressbar", { name: "Files copied" });
  expect(bar).toHaveAttribute("aria-valuemin", "10");
  expect(bar).toHaveAttribute("aria-valuemax", "20");
  expect(bar).toHaveAttribute("aria-valuenow", "15");
  expect(bar).toHaveAttribute("aria-valuetext", "15% of 20");
  expect(screen.getByText("Copied 15%")).toHaveAttribute("aria-hidden", "true");
  expect(bar.querySelector('[data-slot="progress-indicator"]')).toHaveStyle({
    width: "50%",
  });
});
