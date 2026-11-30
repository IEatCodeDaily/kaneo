import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectTabs } from "./project-tabs";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({ "work:tabOverview": "Overview", "work:tickets": "Tickets" })[key] ??
      key,
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  // the real Link needs a router; an anchor that shows where it goes is what the test has to read
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params: Record<string, string>;
    children?: ReactNode;
  } & Record<string, unknown>) => (
    <a
      href={`${to}?${new URLSearchParams(params).toString()}`}
      {...(rest as Record<string, unknown>)}
    >
      {children}
    </a>
  ),
}));

afterEach(() => cleanup());

describe("ProjectTabs", () => {
  it("offers Overview and Tickets as links that keep the canonical slug, and marks the open one", () => {
    render(
      <ProjectTabs
        active="overview"
        organizationSlug="acme"
        projectSlug="growth"
        ticketCount={10}
      />,
    );
    const overview = screen.getByRole("tab", { name: "Overview" });
    const tickets = screen.getByRole("tab", { name: /Tickets/ });
    expect(overview).toHaveAttribute("aria-selected", "true");
    expect(tickets).toHaveAttribute("aria-selected", "false");
    // each goes where it says, with the project it was given
    expect(overview).toHaveAttribute(
      "href",
      "/dashboard/organization/$organizationSlug/projects/$projectSlug?organizationSlug=acme&projectSlug=growth",
    );
    expect(tickets).toHaveAttribute(
      "href",
      expect.stringContaining("/tickets?"),
    );
    expect(tickets).toHaveAttribute(
      "href",
      expect.stringContaining("projectSlug=growth"),
    );
    // the count is said beside the word
    expect(tickets).toHaveTextContent("Tickets10");
  });

  it("says no count when it was given none", () => {
    render(
      <ProjectTabs
        active="tickets"
        organizationSlug="acme"
        projectSlug="growth"
      />,
    );
    expect(screen.getByRole("tab", { name: "Tickets" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });
});
