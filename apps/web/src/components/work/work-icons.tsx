import { cn } from "@/lib/cn";

/**
 * The one status shape the approved set draws: an 8px dot in the tone, which
 * is also the image that says the word to a reader. The visible word beside it
 * is marked decorative, so the dot alone carries the name.
 */
export function StatusDot({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <span
      data-slot="work-status-dot"
      role="img"
      aria-label={label}
      className={cn("size-2 shrink-0 rounded-full bg-current", className)}
    />
  );
}
