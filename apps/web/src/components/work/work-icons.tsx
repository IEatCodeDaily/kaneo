import type { SVGProps } from "react";

export type IconProps = SVGProps<SVGSVGElement> & {
  /**
   * The icon's accessible name. With it the icon is an image that assistive
   * technology names once; the visible word beside it is then marked decorative.
   */
  label?: string;
};

// One status grammar: an icon in its tone colour, then the word. The shapes are
// the approved set's: a dashed ring for what has not begun or was not reported
// on, a half-filled ring for what is underway, a filled disc with a tick for
// what is done or on track, a crossed ring for what was cancelled or is off
// track, a ring with a mark for what needs attention, a clock for a stale update.
const shape = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** Not begun, archived, or nothing reported. */
export function RingDashedIcon({ label, ...props }: IconProps) {
  return (
    <svg
      {...shape}
      data-icon="dashed"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <circle cx="8" cy="8" r="5.5" strokeDasharray="2.5 2.2" />
    </svg>
  );
}

/** Underway. */
export function RingHalfIcon({ label, ...props }: IconProps) {
  return (
    <svg
      {...shape}
      data-icon="half"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Done, or on track. */
export function DiscTickIcon({ label, ...props }: IconProps) {
  return (
    <svg
      {...shape}
      data-icon="tick"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <circle cx="8" cy="8" r="5.5" fill="currentColor" stroke="none" />
      <path d="M5.2 8.3l1.9 1.8 3.7-4.1" className="stroke-background" />
    </svg>
  );
}

/** Cancelled, or off track. */
export function RingCrossIcon({ label, ...props }: IconProps) {
  return (
    <svg
      {...shape}
      data-icon="cross"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" />
    </svg>
  );
}

/** At risk. */
export function RingAlertIcon({ label, ...props }: IconProps) {
  return (
    <svg
      {...shape}
      data-icon="alert"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.8v3.8M8 11.1v.1" />
    </svg>
  );
}

/** A stale update. */
export function RingClockIcon({ label, ...props }: IconProps) {
  return (
    <svg
      {...shape}
      data-icon="clock"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...props}
    >
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.5V8l2.3 1.5" />
    </svg>
  );
}
