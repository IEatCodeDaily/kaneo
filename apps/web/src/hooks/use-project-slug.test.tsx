import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
}));

import { useCanonicalProjectSlug } from "./use-project-slug";

const OVERVIEW =
  "/dashboard/organization/$organizationSlug/projects/$projectSlug";
const TICKETS = `${OVERVIEW}/tickets`;

afterEach(() => navigate.mockClear());

/**
 * KFL-366: resolving an alias slug must replace the URL with the canonical slug
 * (`replace: true`), not push a new history entry, so the back button does not
 * bounce through the old alias. The page it lands on is the one being drawn.
 */
describe("useCanonicalProjectSlug", () => {
  it("replaces the address with the canonical slug when the resolver reports an alias", () => {
    renderHook(() =>
      useCanonicalProjectSlug(
        { slug: "canonical-slug" },
        true,
        "acme",
        OVERVIEW,
      ),
    );
    expect(navigate).toHaveBeenCalledWith({
      to: OVERVIEW,
      params: { organizationSlug: "acme", projectSlug: "canonical-slug" },
      replace: true,
    });
  });

  it("stays on the tickets page when that is the page being drawn", () => {
    renderHook(() =>
      useCanonicalProjectSlug(
        { slug: "canonical-slug" },
        true,
        "acme",
        TICKETS,
      ),
    );
    expect(navigate).toHaveBeenCalledWith({
      to: TICKETS,
      params: { organizationSlug: "acme", projectSlug: "canonical-slug" },
      replace: true,
    });
  });

  it("never navigates when the slug was already canonical", () => {
    renderHook(() =>
      useCanonicalProjectSlug(
        { slug: "canonical-slug" },
        false,
        "acme",
        OVERVIEW,
      ),
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it("waits for the project: nothing to redirect to before it is known", () => {
    renderHook(() => useCanonicalProjectSlug(null, true, "acme", OVERVIEW));
    expect(navigate).not.toHaveBeenCalled();
  });
});
