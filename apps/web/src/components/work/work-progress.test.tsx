import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
// the app's locale is initialised by importing it, as the app's entry does; without it t() returns the key
import "./work-test-strings";
import { WorkCount, WorkProgress } from "./work-progress";

afterEach(cleanup);

const share = (completed: number, eligible: number) => ({
  completed,
  eligible,
  percent: eligible === 0 ? null : (completed / eligible) * 100,
});

describe("WorkProgress", () => {
  it("says the count, draws the bar as wide as the share, and the percent", () => {
    const { container } = render(<WorkProgress progress={share(3, 10)} />);
    expect(screen.getByText("3 of 10")).toBeInTheDocument();
    expect(screen.getByText("30%")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="progress-fill"]')).toHaveStyle({
      width: "30%",
    });
  });

  it("never prints 0 of 0: an empty scope is a dash", () => {
    const { container } = render(<WorkProgress progress={share(0, 0)} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(container.textContent).not.toContain("0 of 0");
    expect(container.querySelector('[data-slot="progress-fill"]')).toBeNull();
  });

  it("a finished share draws its bar muted", () => {
    const { container } = render(<WorkProgress progress={share(4, 4)} done />);
    expect(container.querySelector('[data-slot="progress-fill"]')).toHaveClass(
      "bg-foreground/40",
    );
  });
});

describe("WorkCount", () => {
  it("reads n of m with the percent beside it", () => {
    render(<WorkCount progress={share(1, 5)} />);
    expect(screen.getByText("1 of 5")).toBeInTheDocument();
    expect(screen.getByText("· 20%")).toBeInTheDocument();
  });

  it("an empty scope is a dash", () => {
    const { container } = render(<WorkCount progress={share(0, 0)} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(container.textContent).not.toContain("0 of 0");
  });
});
