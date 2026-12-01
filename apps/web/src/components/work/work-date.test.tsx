import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WorkDate } from "./work-date";
import "./work-test-strings";

afterEach(cleanup);

// 26 November 2026, 14:00 local
const now = new Date(2026, 10, 26, 14);

describe("WorkDate", () => {
  it("a future target reads the date and the days to it", () => {
    render(<WorkDate date="2026-12-31" now={now} />);
    expect(screen.getByText("Dec 31")).toBeInTheDocument();
    expect(screen.getByText("in 35 days")).toBeInTheDocument();
  });

  it("one day out reads one day, not days", () => {
    render(<WorkDate date="2026-11-27" now={now} />);
    expect(screen.getByText("in 1 day")).toBeInTheDocument();
  });

  it("open work past its target is red, with the days overdue", () => {
    render(<WorkDate date="2026-11-20" now={now} />);
    expect(screen.getByText("Nov 20")).toHaveClass("text-tone-red");
    expect(screen.getByText("6 days overdue")).toHaveClass("text-tone-red");
  });

  it("a target of today reads Today", () => {
    render(<WorkDate date="2026-11-26" now={now} />);
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Nov 26")).toBeInTheDocument();
  });

  it("a finished item shows its date alone, never in red", () => {
    const { container } = render(<WorkDate date="2026-11-20" done now={now} />);
    expect(screen.getByText("Nov 20")).toBeInTheDocument();
    expect(container.querySelector(".text-tone-red")).toBeNull();
    expect(screen.queryByText(/overdue/)).toBeNull();
  });

  it("no target date is a dash", () => {
    const { container } = render(<WorkDate date={null} now={now} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("the full date is there for hover and for assistive technology", () => {
    render(<WorkDate date="2026-12-31" now={now} />);
    expect(screen.getByTitle("2026-12-31")).toBeInTheDocument();
  });
});
