import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { StatusDot } from "./work-icons";
import { healthTone, reasonTone, statusTone, type Tone } from "./work-state";
import { ticketTone } from "./work-tickets";

// Written out in full, never built from parts: a tone is chosen at run time and
// the stylesheet only holds the names it could see in the source.
const TONE_TEXT: Record<Tone, string> = {
  gray: "text-tone-gray",
  blue: "text-tone-blue",
  green: "text-tone-green",
  amber: "text-tone-amber",
  red: "text-tone-red",
};

export const toneText = (tone: Tone) => TONE_TEXT[tone];

/**
 * The one status grammar: a dot in its tone, then the word. A status keeps its
 * word plain; health and a digest reason wear the tone on the word as well,
 * as in the approved set.
 */
function StatusWord({
  tone,
  word,
  tonedWord = false,
  iconOnly = false,
  className,
}: {
  tone: Tone;
  word: string;
  tonedWord?: boolean;
  /** The dot alone, where there is no room for the word. It still says it. */
  iconOnly?: boolean;
  className?: string;
}) {
  return (
    <span
      data-slot="work-status"
      className={cn(
        "inline-flex min-w-0 items-center gap-1 whitespace-nowrap",
        className,
      )}
    >
      <StatusDot label={word} className={toneText(tone)} />
      {/* the dot carries the name; the visible word must not say it a second time */}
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

/** A status in the one grammar. Each kind has its own words for the same dot. */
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
  return (
    <StatusWord
      tone={
        kind === "ticket" && !archived
          ? ticketTone(status)
          : statusTone(status, archived)
      }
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
  /** The dot alone, where there is no room for the word. */
  iconOnly?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <StatusWord
      tone={healthTone(health)}
      word={health ? t(`work:${health}`) : t("work:no-update")}
      tonedWord
      iconOnly={iconOnly}
      className={className}
    />
  );
}

/** Why the digest lists something: the alarm's tone on its dot and on its word. */
export function WorkReason({
  reason,
  className,
}: {
  reason: string;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <StatusWord
      tone={reasonTone(reason)}
      word={t(`work:${reason}`)}
      tonedWord
      className={className}
    />
  );
}
