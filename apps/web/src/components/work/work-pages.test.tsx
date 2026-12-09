import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
// the app's locale is initialised by importing it, as the app's entry does
import "./work-test-strings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// S2 (KFL-423): the frozen "denied / error state with Retry" (spec section 3, the
// gap at work-pages.tsx:151-166): a failed read says so with Retry; an
// unresolved organization says so without it. No test named it at the pin.
// NOTE for the chair: LoadState is untouched by S2 (spec: "LoadState, queries and
// writes untouched"), so this pins today's behaviour and is expected GREEN on
// today's code (a characterization test, not a RED one); it goes red only if the
// restructure of the containers drops the state.
const { read, failing } = vi.hoisted(() => {
  const read = {
    status: 403,
    orgs: [] as { id: string; slug: string }[],
    isPending: false,
    fetches: 0,
  };
  const failing = () => {
    read.fetches += 1;
    return Promise.resolve({
      ok: false,
      status: read.status,
      json: () => Promise.resolve({}),
    });
  };
  return { read, failing };
});
vi.mock("@kaneo/libs", () => ({
  client: {
    initiative: Object.assign(
      { $get: failing, $post: vi.fn() },
      {
        digest: { $get: failing },
        resolve: { ":slug": { $get: failing } },
        ":id": { $get: failing, $patch: vi.fn() },
      },
    ),
  },
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useListOrganizations: () => ({
      data: read.orgs,
      isPending: read.isPending,
    }),
    useSession: () => ({ data: { user: { id: "u1" } } }),
  },
}));
vi.mock("@/hooks/use-organization-permission", () => ({
  useOrganizationPermission: () => ({
    canCreateProjects: () => true,
    canUpdateProjects: () => true,
  }),
}));
vi.mock("@/components/common/organization-layout", () => ({
  default: ({
    children,
    headerActions,
  }: {
    children: ReactNode;
    headerActions?: ReactNode;
  }) => (
    <div>
      <header>{headerActions}</header>
      <main>{children}</main>
    </div>
  ),
}));
vi.mock("@/components/user-avatar", () => ({ UserAvatar: () => null }));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}));

import { Digest, Initiative, Initiatives } from "./work-pages";

const draw = (page: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retryDelay: 0 } },
        })
      }
    >
      {page}
    </QueryClientProvider>,
  );

beforeEach(() => {
  read.status = 403;
  read.orgs = [{ id: "o1", slug: "acme" }];
  read.isPending = false;
  read.fetches = 0;
});
afterEach(cleanup);

describe("a Work page that cannot be read", () => {
  it.each([
    ["Initiatives", () => <Initiatives organizationSlug="acme" />],
    ["Digest", () => <Digest organizationSlug="acme" />],
    [
      "Initiative",
      () => <Initiative organizationSlug="acme" initiativeSlug="onboarding" />,
    ],
  ])(
    "%s: a failed read says so with Retry; an unresolved organization does not offer Retry",
    async (_name, page) => {
      const view = draw(page());
      // a failed read: the alert says so, and Retry asks again
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Work could not be loaded.");
      const retry = screen.getByRole("button", { name: "Retry" });
      const before = read.fetches;
      retry.click();
      await vi.waitFor(() => expect(read.fetches).toBeGreaterThan(before));
      view.unmount();

      // an organization that does not resolve: the same words, and nothing to retry
      read.orgs = [];
      draw(page());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Work could not be loaded.",
      );
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    },
  );

  it("a read that has not come back yet is a status, not an alert, and offers no Retry", () => {
    read.orgs = [];
    read.isPending = true;
    draw(<Digest organizationSlug="acme" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
