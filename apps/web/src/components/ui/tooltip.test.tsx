import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Tooltip, TooltipTrigger } from "./tooltip";

afterEach(cleanup);

// The wrapper owns the tooltip's open state and mirrors it as data-open on
// the trigger (the SDK trigger emits no state attribute; consumer CSS such
// as the data-table header fill pins data-open).
describe("Tooltip", () => {
  it("marks a controlled open trigger with data-open", () => {
    render(
      <Tooltip open>
        <TooltipTrigger>Header</TooltipTrigger>
      </Tooltip>,
    );
    expect(screen.getByText("Header")).toHaveAttribute("data-open");
  });

  it("leaves a closed trigger without data-open", () => {
    render(
      <Tooltip>
        <TooltipTrigger>Header</TooltipTrigger>
      </Tooltip>,
    );
    expect(screen.getByText("Header")).not.toHaveAttribute("data-open");
  });
});
