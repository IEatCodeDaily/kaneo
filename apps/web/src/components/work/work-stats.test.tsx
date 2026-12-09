// S2: deleted with work-stats.tsx
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WorkStat, WorkStats } from "./work-stats";

afterEach(cleanup);

describe("WorkStats", () => {
  it("gives a tile one segment per item, in that item's tone, named for hover", () => {
    const { container } = render(
      <WorkStats>
        <WorkStat
          label="Initiatives"
          value={9}
          caption="5 active"
          line={{
            kind: "segments",
            items: [
              { tone: "blue", title: "Faster customer onboarding" },
              { tone: "green", title: "Team workspace refresh" },
            ],
          }}
        />
      </WorkStats>,
    );
    const segments = container.querySelectorAll('[data-slot="stat-segment"]');
    expect(segments).toHaveLength(2);
    expect(segments[0]).toHaveClass("bg-tone-blue");
    expect(segments[1]).toHaveAttribute("title", "Team workspace refresh");
    expect(screen.getByText("Initiatives")).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
    expect(screen.getByText("5 active")).toBeInTheDocument();
  });

  it("a ratio draws one bar as wide as its percent", () => {
    const { container } = render(
      <WorkStat
        label="Tickets done"
        value="64%"
        caption="38 of 59"
        line={{ kind: "bar", percent: 64 }}
      />,
    );
    expect(container.querySelector('[data-slot="stat-bar-fill"]')).toHaveStyle({
      width: "64%",
    });
    expect(
      container.querySelectorAll('[data-slot="stat-segment"]'),
    ).toHaveLength(0);
  });

  it("a count that is bad news wears its tone", () => {
    render(
      <WorkStat
        label="At risk or off track"
        value={2}
        tone="amber"
        caption="of 5 active"
        line={{ kind: "bar", percent: 40 }}
      />,
    );
    expect(screen.getByText("2")).toHaveClass("text-tone-amber");
  });

  it("a caption wraps on a phone, and is only cut short from the small breakpoint", () => {
    render(
      <WorkStat
        label="Needs attention"
        value={7}
        caption="initiatives, projects, milestones"
        line={{ kind: "bar", percent: 100 }}
      />,
    );
    const caption = screen.getByText("initiatives, projects, milestones");
    expect(caption.className).toMatch(/(^|\s)sm:truncate(\s|$)/);
    expect(caption.className).not.toMatch(/(^|\s)truncate(\s|$)/);
  });
});
