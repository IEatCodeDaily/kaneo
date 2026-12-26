import type { ReactNode } from "react";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/cn";
import { useUserPreferencesStore } from "@/store/user-preferences";

/** The store lists what was switched from its default, open or closed. */
export function useNavDisclosure(id: string, closedByDefault = false) {
  const open = useUserPreferencesStore(
    (state) => state.closedNavSections.includes(id) === closedByDefault,
  );
  const toggle = useUserPreferencesStore((state) => state.toggleNavSection);
  return { open, toggle: () => toggle(id) };
}

export function NavCaret({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={cn("size-2 fill-current stroke-none", !open && "-rotate-90")}
      viewBox="0 0 8 8"
    >
      <path d="M1 2h6L4 6.5z" />
    </svg>
  );
}

/** A titled group in the Home panel that opens and closes, and stays that way. */
export function NavSection({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  const { open, toggle } = useNavDisclosure(id);
  return (
    <SidebarGroup className="px-2 py-0">
      <SidebarMenuButton
        aria-expanded={open}
        className="mb-1 w-fit gap-1.5 md:h-6 md:!text-xs"
        onClick={toggle}
      >
        <span>{label}</span>
        <NavCaret open={open} />
      </SidebarMenuButton>
      {open && <SidebarGroupContent>{children}</SidebarGroupContent>}
    </SidebarGroup>
  );
}
