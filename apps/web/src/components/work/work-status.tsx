import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import {
  DiscTickIcon,
  type IconProps,
  RingAlertIcon,
  RingClockIcon,
  RingCrossIcon,
  RingDashedIcon,
  RingHalfIcon,
} from "./work-icons";
import { healthTone, reasonTone, statusTone, type Tone } from "./work-state";
import { type TicketStage, ticketStage, ticketTone } from "./work-tickets";

// Written out in full, never built from parts: a tone is chosen at run time and
// the stylesheet only holds the names it could see in the source.
const TONE_TEXT: Record<Tone, string> = {
  gray: "text-tone-gray",
  blue: "text-tone-blue",
  green: "text-tone-green",
  amber: "text-tone-amber",
  red: "text-tone-red",
};

const TONE_BG: Record<Tone, string> = {
  gray: "bg-tone-gray",
  blue: "bg-tone-blue",
  green: "bg-tone-green",
  amber: "bg-tone-amber",
  red: "bg-tone-red",
};

export const toneText = (tone: Tone) => TONE_TEXT[tone];
export const toneBg = (tone: Tone) => TONE_BG[tone];

type Shape = "dashed" | "half" | "tick" | "cross" | "alert" | "clock";
type Icon = ComponentType<IconProps>;

const SHAPES: Record<Shape, Icon> = {
  dashed: RingDashedIcon,
  half: RingHalfIcon,
  tick: DiscTickIcon,
  cross: RingCrossIcon,
  alert: RingAlertIcon,
  clock: RingClockIcon,
};

/**
 * The grammar itself: an icon in its tone, then the word. A status keeps its
 * word plain; health and a digest reason wear the tone on the word as well,
 * as in the approved set.
 */
function StatusWord({
  shape,
  tone,
  word,
  tonedWord = false,
  iconOnly = false,
  className,
}: {
  shape: Shape;
  tone: Tone;
  word: string;
  tonedWord?: boolean;
  /** The icon alone, where there is no room for the word. It still says it. */
  iconOnly?: boolean;
  className?: string;
}) {
  const ShapeIcon = SHAPES[shape];
  return (
    <span
      data-slot="work-status"
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap",
        className,
      )}
    >
      <ShapeIcon
        label={word}
        className={cn("size-4 shrink-0", toneText(tone))}
      />
      {/* the icon carries the name; the visible word must not say it a second time */}
      {!iconOnly && (
        <span
          className={cn("min-w-0 truncate", tonedWord && toneText(tone))}
          aria-hidden="true"
        >
          {word}
        </span>
      )}
    </span>
  );
}

function statusShape(status: string, archived: boolean): Shape {
  if (archived || status === "planned" || status === "not-started") {
    return "dashed";
  }
  if (status === "completed") return "tick";
  if (status === "canceled") return "cross";
  return "half";
}

/** A status in the one grammar. Each kind has its own words for the same shapes. */
export function WorkStatus({
  kind,
  status,
  archived = false,
  className,
}: {
  /** A ticket keeps its board's own words; the others have theirs. */
  kind: "initiative" | "project" | "milestone" | "ticket";
  status: string;
  archived?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  let word: string;
  if (archived) {
    word =
      kind === "initiative"
        ? t("work:archived")
        : t("projects:overview.archived");
  } else if (kind === "project") {
    word = t(`projects:lifecycle.${status}`);
  } else if (kind === "ticket") {
    // a ticket keeps its board's own words, a board's own status included
    word = t(`tasks:status.${status}`, { defaultValue: status });
  } else {
    // planned, active, completed, canceled for an initiative; in-progress and not-started for a milestone
    word = t(`work:${status}`);
  }
  const ticket = kind === "ticket" && !archived ? ticketStage(status) : null;
  const ticketShape: Record<TicketStage, Shape> = {
    "to-do": "dashed",
    doing: "half",
    done: "tick",
    stopped: "cross",
  };
  return (
    <StatusWord
      shape={ticket ? ticketShape[ticket] : statusShape(status, archived)}
      tone={ticket ? ticketTone(status) : statusTone(status, archived)}
      word={word}
      className={className}
    />
  );
}

/** The latest reported health. No report says so, in grey. */
export function WorkHealth({
  health,
  iconOnly = false,
  className,
}: {
  health: string | null | undefined;
  /** The icon alone, where there is no room for the word. */
  iconOnly?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const shape: Shape =
    health === "on-track"
      ? "tick"
      : health === "at-risk"
        ? "alert"
        : health === "off-track"
          ? "cross"
          : "dashed";
  return (
    <StatusWord
      shape={shape}
      tone={healthTone(health)}
      word={health ? t(`work:${health}`) : t("work:no-update")}
      tonedWord
      iconOnly={iconOnly}
      className={className}
    />
  );
}

/** Why the digest lists something: the alarm's tone on its icon and on its word. */
export function WorkReason({
  reason,
  className,
}: {
  reason: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const shape: Shape =
    reason === "overdue" || reason === "off-track"
      ? "cross"
      : reason === "at-risk"
        ? "alert"
        : reason === "due" || reason === "stale"
          ? "clock"
          : "dashed";
  return (
    <StatusWord
      shape={shape}
      tone={reasonTone(reason)}
      word={t(`work:${reason}`)}
      tonedWord
      className={className}
    />
  );
}
