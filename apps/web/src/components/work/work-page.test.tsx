import { cleanup, render, screen } from "@testing-library/react";
// the app's locale is initialised by importing it, as the app's entry does
import "./work-test-strings";
import { afterEach, describe, expect, it } from "vitest";
import { WorkHeader, WorkSection, WorkVerdict } from "./work-page";

afterEach(cleanup);

describe("WorkHeader", () => {
  it("gives its actions a row of their own on a phone, and the title the whole width", () => {
    const { container } = render(
      <WorkHeader
        title="Initiatives"
        description="Set the outcome, then connect the Projects that deliver it."
        actions={<span data-testid="act">New initiative</span>}
      />,
    );
    const header = container.querySelector('[data-slot="work-header"]');
    // one column until `sm`, two from there: the stylesheet decides, the DOM is the same
    expect(header?.className).toMatch(/(^|\s)flex-col(\s|$)/);
    expect(header?.className).toMatch(/(^|\s)sm:flex-row(\s|$)/);
    const actions = header?.lastElementChild;
    expect(
      actions?.contains(container.querySelector('[data-testid="act"]')),
    ).toBe(true);
    // the row wraps instead of squeezing the title beside it
    expect(actions?.className).toMatch(/(^|\s)flex-wrap(\s|$)/);
    expect(actions?.className ?? "").not.toMatch(/(^|\s)shrink-0(\s|$)/);
  });

  // S2 (KFL-423): the page title is 20px in the heading face (candidates/W3/kit.css:42);
  // fails today because the h1 is `text-2xl font-semibold tracking-tight` (work-page.tsx:32)
  it("the title is 20px in the heading face", () => {
    render(<WorkHeader title="Initiatives" />);
    const title = screen.getByRole("heading", { level: 1 });
    expect(title).toHaveClass("text-xl", "font-heading");
    expect(title).not.toHaveClass("text-2xl");
  });

  it("draws no actions box when there is nothing to do here", () => {
    const { container } = render(<WorkHeader title="Digest" />);
    const header = container.querySelector('[data-slot="work-header"]');
    expect(header?.children).toHaveLength(1);
  });
});

describe("WorkSection", () => {
  it("names the list and counts it; no count is no number", () => {
    const { container, rerender } = render(
      <WorkSection title="Needs attention" count={7} />,
    );
    const bar = () => container.querySelector('[data-slot="work-section"]');
    expect(bar()?.textContent).toBe("Needs attention7");
    rerender(<WorkSection title="Recent updates" />);
    expect(bar()?.textContent).toBe("Recent updates");
  });
});

describe("WorkVerdict", () => {
  // S2 (KFL-423): the verdict line (spec W6, kit.css:162-170): the state, then the
  // date, owner and health in ONE wrapping group whose separators are clipped;
  // fails today because WorkVerdict does not exist (work-page.tsx has only
  // WorkHeader, WorkProperty and WorkSection)
  it("keeps the date, owner and health in one wrapping group with clipped separators", () => {
    const { container } = render(
      <WorkVerdict
        status={<span data-testid="state">Active</span>}
        date={<span data-testid="date">Dec 31 · in 35 days</span>}
        owner={<span data-testid="owner">Ayu Saraswati</span>}
        health={<span data-testid="health">At risk</span>}
      />,
    );
    const line = container.querySelector('[data-slot="work-verdict"]');
    const group = container.querySelector('[data-slot="work-verdict-group"]');
    expect(line).toBeTruthy();
    expect(group).toBeTruthy();
    // the three travel together inside the group; the state stands before it
    for (const id of ["date", "owner", "health"]) {
      expect(group?.contains(screen.getByTestId(id))).toBe(true);
    }
    expect(group?.contains(screen.getByTestId("state"))).toBe(false);
    expect(line?.contains(screen.getByTestId("state"))).toBe(true);
    // wraps, and a separator that would start or end a line is cut off by the box
    expect(line?.className).toMatch(/(^|\s)flex-wrap(\s|$)/);
    expect(line?.className).toMatch(/(^|\s)overflow-hidden(\s|$)/);
    expect(group?.className).toMatch(/(^|\s)flex-wrap(\s|$)/);
  });

  it("leaves out what it is not given, and draws no empty separator", () => {
    const { container } = render(
      <WorkVerdict status={<span>Planned</span>} date={null} owner={null} />,
    );
    expect(
      container.querySelector('[data-slot="work-verdict-group"]'),
    ).toBeNull();
  });
});
