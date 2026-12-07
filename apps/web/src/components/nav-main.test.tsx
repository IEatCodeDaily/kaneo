import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const setRecentPageLimit = vi.fn();
const navigate = vi.fn();
let recentOpen = false;
const setRecentOpen = vi.fn((open: boolean) => {
  recentOpen = open;
});
const recentPageLimit = 5;
// the counts the two badges read; the S1 pill test moves them between one and two digits
const counts = vi.hoisted(() => ({
  unread: 1,
  tasks: [{ id: "1" }] as { id: string }[],
  flags: [] as { taskId: string; resolvedAt: string | null }[],
}));
let mockRecentPages: {
  pathname: string;
  label: string;
  openedAt: number;
  detail?: string;
}[] = [];
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: "/dashboard/organization/acme/inbox" }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
mockRecentPages = [
  {
    pathname: "/dashboard/organization/acme/board/delivery",
    label: "Delivery",
    openedAt: Date.now() - 60_000,
  },
  {
    pathname: "/dashboard/organization/acme/projects/launch",
    label: "Launch",
    openedAt: Date.now() - 3_600_000,
  },
  {
    pathname: "/dashboard/organization/acme/repo/api/code",
    label: "Code",
    openedAt: Date.now() - 86_400_000,
  },
];
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1", slug: "acme" } }),
}));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: (selector: (state: unknown) => unknown) =>
    selector({
      setRecentPageLimit,
      recentOpen,
      setRecentOpen,
      recentPageLimit,
      recentPages: mockRecentPages,
    }),
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "u-1" } }),
}));
vi.mock(
  "@/hooks/queries/notification/use-get-unread-notification-count",
  () => ({
    default: () => ({ data: { count: counts.unread } }),
  }),
);
vi.mock("@/hooks/queries/task/use-get-my-tasks", () => ({
  default: () => ({ data: counts.tasks }),
}));
vi.mock("@/hooks/queries/flag/use-get-my-flags", () => ({
  default: () => ({ data: counts.flags }),
}));
vi.mock("@/components/ui/context-menu", () => ({
  ContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ContextMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  ContextMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ContextMenuGroup: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ContextMenuItem: ({ children }: { children: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
  ContextMenuLabel: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ContextMenuRadioGroup: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ContextMenuRadioItem: ({ children }: { children: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
  ContextMenuSeparator: () => <hr />,
}));
vi.mock("@/components/recent-pages-dialog", () => ({
  RecentPagesDialog: () => null,
}));
vi.mock("@/lib/recent-page", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/recent-page")>()),
}));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarGroup: ({ children }: { children: React.ReactNode }) => (
    <section>{children}</section>
  ),
  SidebarGroupContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  SidebarMenu: ({ children }: { children: React.ReactNode }) => (
    <ul>{children}</ul>
  ),
  SidebarMenuItem: ({ children }: { children: React.ReactNode }) => (
    <li>{children}</li>
  ),
  SidebarMenuButton: ({
    children,
    onClick,
    className,
    tooltip,
    ...props
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    className?: string;
    tooltip?: string;
    "aria-label"?: string;
    "aria-expanded"?: boolean;
  }) => (
    <button
      type="button"
      className={className}
      aria-label={props["aria-label"] ?? tooltip}
      aria-expanded={props["aria-expanded"]}
      onClick={onClick}
    >
      {children}
    </button>
  ),
  SidebarMenuSub: ({ children }: { children: React.ReactNode }) => (
    <ul>{children}</ul>
  ),
  SidebarMenuSubItem: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => <li className={className}>{children}</li>,
  SidebarMenuSubButton: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => (
    <button type="button" className={className}>
      {children}
    </button>
  ),
}));

import { NavMain } from "./nav-main";

afterEach(() => {
  recentOpen = false;
  setRecentOpen.mockClear();
  cleanup();
  navigate.mockClear();
  counts.unread = 1;
  counts.tasks = [{ id: "1" }];
  counts.flags = [];
});
mockRecentPages = [
  {
    pathname: "/dashboard/organization/acme/board/delivery",
    label: "Delivery",
    openedAt: Date.now() - 60_000,
  },
  {
    pathname: "/dashboard/organization/acme/projects/launch",
    label: "Launch",
    openedAt: Date.now() - 3_600_000,
  },
  {
    pathname: "/dashboard/organization/acme/repo/api/code",
    label: "Code",
    openedAt: Date.now() - 86_400_000,
  },
];
describe("NavMain compact personal group", () => {
  it("renders Inbox, My Tickets, and expandable Recent in one group", () => {
    const view = render(<NavMain />);
    expect(
      screen.getByRole("button", { name: "navigation:sidebar.inbox" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "navigation:sidebar.myTasks" }),
    ).toBeInTheDocument();
    const recent = screen.getByRole("button", {
      name: "navigation:sidebar.recent",
    });
    expect(recent).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(recent);
    view.rerender(<NavMain />);
    expect(
      screen.getByRole("button", { name: /Delivery/ }),
    ).toBeInTheDocument();
  });
  it("uses the shell's 32px rows and separate count and chevron columns", () => {
    render(<NavMain />);
    expect(
      screen.getByRole("button", { name: "navigation:sidebar.inbox" }),
    ).toHaveAttribute("data-sidebar", "menu-button"); // S1: a base row, size default (ui/sidebar.tsx pins 32px), 44px on the phone
    expect(
      screen.getByRole("button", { name: "navigation:sidebar.inbox" }),
    ).toHaveAttribute("data-size", "default");
    expect(screen.getByTestId("inbox-count-column")).toHaveAttribute(
      "data-slot",
      "nav-trailing",
    );
    expect(screen.getByTestId("inbox-count-column").className).toContain(
      "shrink-0",
    );
    expect(screen.getByTestId("inbox-unread-badge")).toBeInTheDocument();
    expect(screen.getByTestId("recent-chevron-column").className).toContain(
      "w-4",
    );
    // The Recent count bubble was deliberately removed: the chevron plus the
    // expandable list already communicate content, and the number competed
    // with the Inbox unread count for attention.
    expect(screen.queryByTestId("recent-count-badge")).not.toBeInTheDocument();
  });
  it("renders compact Recent rows with relative open times", () => {
    const view = render(<NavMain />);
    fireEvent.click(
      screen.getByRole("button", { name: "navigation:sidebar.recent" }),
    );
    view.rerender(<NavMain />);
    const delivery = screen.getByRole("button", { name: /Delivery/ });
    expect(delivery.className).toContain("h-6");
    expect(delivery.className).toContain("text-xs");
    expect(delivery).toHaveTextContent("1m");
  });

  it("offers persisted Recent limits from two through ten", () => {
    render(<NavMain />);
    for (const limit of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      expect(
        screen.getByRole("button", { name: String(limit) }),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByText("navigation:sidebar.recentShowLatest"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("navigation:sidebar.recentViewAll"),
    ).toBeInTheDocument();
  });

  it("keeps the Recent header visible when history is empty", () => {
    mockRecentPages = [];
    const view = render(<NavMain />);
    expect(
      screen.getByRole("button", { name: "navigation:sidebar.recent" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "navigation:sidebar.recent" }),
    );
    view.rerender(<NavMain />);
    expect(
      screen.getByText("navigation:sidebar.recentEmpty"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delivery/ })).toBeNull();
  });
});

// S1 (KFL-422): the Inbox and My Tickets counts are outlined pills, 18px tall
// and at least 24px wide for one digit or two (candidates/W3/kit.css:95,
// home.html:80-81; docs/ui-design-language.md:53-54); fails today because
// Badge size="count" is a filled 16px bubble (ui/badge.tsx:18-19, 26) and
// variant="attention" a solid amber fill (ui/badge.tsx:27).
describe("NavMain count pills (S1, KFL-422)", () => {
  // an edge is a non-transparent border or an inset hairline, whichever the
  // outline is drawn with; a fill is any bg-* but transparent
  const outlined = (cls: string) =>
    /(?:^|\s)border-(?!transparent)[\w(-]/.test(cls) ||
    /shadow-\[inset/.test(cls);
  const filled = (cls: string) => /(?:^|\s)bg-(?!transparent)[\w(-]/.test(cls);
  const pill = (testId: string) => {
    const cls = screen.getByTestId(testId).className;
    expect(cls).toContain("h-4.5"); // 18px
    expect(cls).toContain("min-w-6"); // 24px, one digit or two
    expect(cls).toContain("rounded-full");
    expect(outlined(cls)).toBe(true);
    expect(filled(cls)).toBe(false);
  };
  it("Inbox and My Tickets counts are outlined pills", () => {
    const view = render(<NavMain />);
    // one digit each
    pill("inbox-unread-badge");
    pill("my-tasks-count-badge");
    // two digits each, and a flag for the attention pill
    counts.unread = 11;
    counts.tasks = Array.from({ length: 12 }, (_, i) => ({ id: `t-${i}` }));
    counts.flags = [
      { taskId: "f-1", resolvedAt: null },
      { taskId: "f-2", resolvedAt: null },
    ];
    view.rerender(<NavMain />);
    pill("inbox-unread-badge");
    pill("my-tasks-count-badge");
    pill("my-tasks-flagged-badge");
  });
});
