import { useTranslation } from "react-i18next";

/** Who owns a thing: their initials in a disc, then their name. No one says so. */
export function Owner({ name }: { name: string | null }) {
  const { t } = useTranslation();
  if (!name) {
    return <span className="text-muted-foreground">{t("work:none")}</span>;
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  return (
    <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--avatar-bg) text-xs font-semibold leading-none text-secondary-foreground">
        {initials}
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

/** The same initials alone, where a card has no room for the name: an update's avatar. */
export function OwnerAvatar({ name }: { name: string | null }) {
  const initials = (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  return (
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--avatar-bg) text-xs font-semibold leading-none text-secondary-foreground"
    >
      {initials || "·"}
    </span>
  );
}
