import { cleanup, render } from "@testing-library/react";
// the app's locale is initialised by importing it, as the app's entry does
import "./work-test-strings";
import { afterEach, describe, expect, it } from "vitest";
import { WorkHeader, WorkSection } from "./work-page";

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
