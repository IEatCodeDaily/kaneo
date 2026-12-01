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

/** The grammar itself: an icon in its tone, then the word in plain text. */
function StatusWord({
  shape,
  tone,
  word,
  className,
}: {
  shape: Shape;
  tone: Tone;
  word: string;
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
      <span className="min-w-0 truncate" aria-hidden="true">
        {word}
      </span>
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
  kind: "initiative" | "project" | "milestone";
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
  } else {
    // planned, active, completed, canceled for an initiative; in-progress and not-started for a milestone
    word = t(`work:${status}`);
  }
  return (
    <StatusWord
      shape={statusShape(status, archived)}
      tone={statusTone(status, archived)}
      word={word}
      className={className}
    />
  );
}

/** The latest reported health. No report says so, in grey. */
export function WorkHealth({
  health,
  className,
}: {
  health: string | null | undefined;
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
      className={className}
    />
  );
}

/** Why the digest lists something: the alarm's tone on the alarm's icon. */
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
      className={className}
    />
  );
}
