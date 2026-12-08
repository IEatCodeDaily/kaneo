import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HeaderPath } from "./header-path";

afterEach(cleanup);

// The open item's path: Context › initiative › project › milestone, cut at what is open.
// Every name above the open item is a link up; the last name is the open page.
const nav = () => screen.getByRole("navigation", { name: /breadcrumb/i });
const item = (label: string) => screen.getByText(label).closest("li");
// the page passes a link element per name; the component fills in the name as its content
const up = (label: string, href: string) => <a href={href}>{label}</a>;

describe("HeaderPath", () => {
  it("links every name above the open item and marks the last as the open page", () => {
    render(
      <HeaderPath
        path={[
          { label: "Context", link: up("Context", "/initiatives") },
          {
            label: "Faster customer onboarding",
            link: up("Faster customer onboarding", "/initiatives/onboarding"),
          },
          { label: "Installer pilot" },
        ]}
      />,
    );
    // The primitive marks the open page as a disabled link with aria-current; the names above it are the real links.
    const links = within(nav())
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") !== "page");
    expect(links.map((link) => link.textContent)).toEqual([
      "Context",
      "Faster customer onboarding",
    ]);
    expect(links[0]).toHaveAttribute("href", "/initiatives");
    expect(links[1]).toHaveAttribute("href", "/initiatives/onboarding");
    const open = within(nav()).getByText("Installer pilot");
    expect(open).toHaveAttribute("aria-current", "page");
    expect(open).toHaveAttribute("aria-disabled", "true");
    expect(open.closest("a")).toBeNull();
  });

  it("separates every neighbouring pair, and keeps the open item's separator", () => {
    render(
      <HeaderPath
        path={[
          { label: "Context", link: up("Context", "/") },
          { label: "Installer pilot", link: up("Installer pilot", "/p") },
          { label: "Signed Windows binaries" },
        ]}
      />,
    );
    const separators = [
      ...nav().querySelectorAll('[data-slot="breadcrumb-separator"]'),
    ];
    expect(separators).toHaveLength(2);
    // KFL-422: the first separator (after Work) shows on the phone too; the open item's always did
    expect(separators[0]).not.toHaveClass("hidden");
    expect(separators[1]).not.toHaveClass("hidden");
  });

  it("on a phone shows the first crumb, one ellipsis, then the open item when there are three or more names", () => {
    render(
      <HeaderPath
        path={[
          { label: "Context", link: up("Context", "/") },
          { label: "Installer pilot", link: up("Installer pilot", "/p") },
          { label: "Signed Windows binaries" },
        ]}
      />,
    );
    // KFL-422: the first crumb (Work) shows on the phone; the middle ones hide behind the ellipsis
    expect(item("Context")).not.toHaveClass("hidden");
    expect(item("Installer pilot")).toHaveClass("hidden", "sm:inline-flex");
    const ellipsis = nav().querySelector('[data-slot="breadcrumb-ellipsis"]');
    expect(ellipsis).not.toBeNull();
    // the item that carries the ellipsis is what disappears on desktop
    expect(ellipsis?.closest("li")).toHaveClass("sm:hidden");
    expect(item("Signed Windows binaries")).not.toHaveClass("hidden");
  });

  it("on a phone shows the first crumb, its separator and the open item when the path has two names, with no ellipsis", () => {
    render(
      <HeaderPath
        path={[
          { label: "Context", link: up("Context", "/") },
          { label: "Faster customer onboarding" },
        ]}
      />,
    );
    expect(item("Context")).not.toHaveClass("hidden"); // KFL-422: "Work › Initiatives" on the phone
    expect(nav().querySelector('[data-slot="breadcrumb-ellipsis"]')).toBeNull();
    expect(item("Faster customer onboarding")).not.toHaveClass("hidden");
    expect(
      nav().querySelector('[data-slot="breadcrumb-separator"]'),
    ).not.toHaveClass("hidden");
  });

  it("shows a one-name path as the open page alone", () => {
    render(<HeaderPath path={[{ label: "Initiatives" }]} />);
    expect(within(nav()).getByText("Initiatives")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      nav().querySelector('[data-slot="breadcrumb-separator"]'),
    ).toBeNull();
    expect(screen.getByText("Initiatives")).toHaveAttribute(
      "title",
      "Initiatives",
    );
  });

  it("renders nothing for an empty path", () => {
    const { container } = render(<HeaderPath path={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  // S1 (KFL-422): the crumbs sit in the 13px chrome face (spec S11,
  // candidates/W3/kit.css:107) on the bar, the links and the open page; fails
  // today because all three are `text-xs` (header-path.tsx:43, 64, 77). The
  // first crumb's word is the caller's (`work:context`), pinned in
  // work/project-view.test.tsx.
  it("sets the crumbs in the 13px chrome face", () => {
    render(
      <HeaderPath
        path={[
          { label: "Work", link: up("Work", "/initiatives") },
          { label: "Installer pilot" },
        ]}
      />,
    );
    const link = within(nav()).getByText("Work");
    const open = within(nav()).getByText("Installer pilot");
    for (const el of [nav(), link, open]) {
      expect(el.className).toContain("text-ui");
      expect(el.className).not.toContain("text-xs");
    }
  });
});
