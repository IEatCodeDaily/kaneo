import { render, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Separator } from "./separator";

describe("Separator", () => {
  it("renders a horizontal separator", () => {
    const { container } = render(<Separator />);
    expect(within(container).getByRole("separator")).toHaveAttribute(
      "data-orientation",
      "horizontal",
    );
  });

  it("preserves the vertical styling hook and accessible orientation", () => {
    const { container } = render(<Separator orientation="vertical" />);
    const separator = within(container).getByRole("separator");
    expect(separator).toHaveAttribute("data-orientation", "vertical");
    expect(separator).toHaveAttribute("aria-orientation", "vertical");
  });

  it("keeps a hidden separator styled without announcing it", () => {
    const { container } = render(
      <Separator aria-hidden="true" orientation="vertical" />,
    );
    const view = within(container);
    expect(view.queryByRole("separator")).not.toBeInTheDocument();
    expect(view.getByRole("separator", { hidden: true })).toHaveAttribute(
      "data-orientation",
      "vertical",
    );
  });

  it("supports an explicitly decorative separator", () => {
    const { container } = render(
      <Separator decorative orientation="vertical" />,
    );
    const view = within(container);
    expect(view.queryByRole("separator")).not.toBeInTheDocument();
    expect(view.getByRole("none")).toHaveAttribute(
      "data-orientation",
      "vertical",
    );
  });
});
