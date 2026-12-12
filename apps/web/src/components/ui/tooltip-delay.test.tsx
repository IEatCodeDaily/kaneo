import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@ui-sdk/react/tooltip", () => ({
  Tooltip: ({
    children,
    closeDelay,
    delay,
  }: {
    children?: React.ReactNode;
    closeDelay?: number;
    delay?: number;
  }) => (
    <div
      data-close-delay={String(closeDelay)}
      data-delay={String(delay)}
      data-testid="tooltip-root-spy"
    >
      {children}
    </div>
  ),
  TooltipContent: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  TooltipTrigger: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

import {
  Tooltip,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

afterEach(() => cleanup());

describe("tooltip provider delay compatibility", () => {
  it("passes provider delay and closeDelay to an unconfigured root", () => {
    render(
      <TooltipProvider closeDelay={20} delay={0}>
        <Tooltip>
          <TooltipTrigger>trigger</TooltipTrigger>
        </Tooltip>
      </TooltipProvider>,
    );

    const root = screen.getByTestId("tooltip-root-spy");
    expect(root.getAttribute("data-delay")).toBe("0");
    expect(root.getAttribute("data-close-delay")).toBe("20");
  });

  it("lets explicit root delays win over the provider", () => {
    render(
      <TooltipProvider closeDelay={20} delay={0}>
        <Tooltip closeDelay={70} delay={120}>
          <TooltipTrigger>trigger</TooltipTrigger>
        </Tooltip>
      </TooltipProvider>,
    );

    const root = screen.getByTestId("tooltip-root-spy");
    expect(root.getAttribute("data-delay")).toBe("120");
    expect(root.getAttribute("data-close-delay")).toBe("70");
  });

  it("negative control: outside a provider nothing is invented", () => {
    render(
      <Tooltip>
        <TooltipTrigger>trigger</TooltipTrigger>
      </Tooltip>,
    );

    const root = screen.getByTestId("tooltip-root-spy");
    expect(root.getAttribute("data-delay")).toBe("undefined");
    expect(root.getAttribute("data-close-delay")).toBe("undefined");
  });
});
