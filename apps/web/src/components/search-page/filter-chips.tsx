import type { TFunction } from "i18next";
import { Plus, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/components/ui/menu";
import { resolveLabelColor } from "@/constants/label-colors";
import useGetBoards from "@/hooks/queries/board/use-get-boards";
import useGetLabelsByOrganization from "@/hooks/queries/label/use-get-labels-by-organization";
import { useGetActiveOrganizationMembers } from "@/hooks/queries/organization-members/use-get-active-organization-members";
import {
  appendToken,
  DATE_TOKEN_NAMES,
  formatFilterToken,
  parseQueryTokens,
  updateTokenAt,
} from "./query-tokens";

/**
 * Filter chips under the search box (KFL-445). A chip mirrors one token in
 * the box text; every edit rewrites that token and nothing else — the text
 * stays the single source of truth, exactly like the mockup.
 */

type ValueOption = { value: string; label: string; color?: string };

/** The "+ Filter" menu order, after the approved mockup (state = `is`). */
const ADD_MENU: { name: string; labelKey: string }[] = [
  { name: "is", labelKey: "organization:search.filterState" },
  { name: "assignee", labelKey: "organization:search.filterAssignee" },
  { name: "priority", labelKey: "organization:search.filterPriority" },
  { name: "label", labelKey: "organization:search.filterLabel" },
  { name: "board", labelKey: "organization:search.filterBoard" },
  { name: "updated", labelKey: "organization:search.filterUpdated" },
  { name: "created", labelKey: "organization:search.filterCreated" },
];

const CHIP_NAME_KEYS: Record<string, string> = Object.fromEntries(
  ADD_MENU.map(({ name, labelKey }) => [name, labelKey]),
);
CHIP_NAME_KEYS.status = "organization:search.filterStatus";
CHIP_NAME_KEYS.type = "organization:search.filterType";

function useValueOptions(organizationId: string) {
  const { t } = useTranslation();
  const { data: boards } = useGetBoards({ organizationId });
  const { data: labels } = useGetLabelsByOrganization(organizationId);
  const { data: membersData } = useGetActiveOrganizationMembers(organizationId);
  return useMemo<Record<string, ValueOption[]>>(() => {
    const dateOptions = ["<1d", "<7d", "<30d", ">7d", ">30d"].map((value) => ({
      value,
      label: dateLabel(t, value),
    }));
    return {
      is: [
        { value: "open", label: t("organization:repos.stateFilter.open") },
        { value: "closed", label: t("organization:repos.stateFilter.closed") },
      ],
      priority: ["urgent", "high", "medium", "low", "no-priority"].map(
        (value) => ({ value, label: t(`tasks:priority.${value}`) }),
      ),
      assignee: [
        { value: "me", label: t("organization:search.valueMe") },
        { value: "none", label: t("organization:search.valueNone") },
        ...(membersData?.members ?? [])
          .map((member) => ({
            value: member.user?.name ?? "",
            label: member.user?.name ?? "",
          }))
          .filter((option) => option.value),
      ],
      board: (boards ?? []).map((board) => ({
        value: (board as { slug?: string }).slug ?? board.name,
        label: board.name,
      })),
      // Labels are stored per ticket: one row for each name.
      label: [
        ...new Map(
          (labels ?? []).map((label) => [
            label.name.toLowerCase(),
            {
              value: label.name,
              label: label.name,
              color: resolveLabelColor(label.color),
            },
          ]),
        ).values(),
      ],
      updated: dateOptions,
      created: dateOptions,
    };
  }, [t, boards, labels, membersData]);
}

function dateLabel(t: TFunction, value: string) {
  const days = Number.parseInt(value.slice(1), 10);
  return value.startsWith(">")
    ? t("organization:search.dateOlder", { days, count: days })
    : t("organization:search.dateWithin", { days, count: days });
}

/** The chip's value caption, after the mockup (dates read as a phrase). */
function valueCaption(t: TFunction, name: string, values: string[]) {
  if (DATE_TOKEN_NAMES.includes(name as "updated" | "created"))
    return dateLabel(t, values[0] ?? "");
  return values
    .map((value) =>
      value === "me"
        ? t("organization:search.valueMe")
        : value === "none"
          ? t("organization:search.valueNone")
          : value,
    )
    .join(", ");
}

function ValueMenuItems({
  name,
  values,
  options,
  onToggle,
  closeOnClick,
}: {
  name: string;
  values: string[];
  options: ValueOption[];
  onToggle: (value: string) => void;
  closeOnClick?: boolean;
}) {
  const isDate = DATE_TOKEN_NAMES.includes(name as "updated" | "created");
  if (isDate) {
    return (
      <MenuRadioGroup value={values[0] ?? ""}>
        {options.map((option) => (
          <MenuRadioItem
            key={option.value}
            onClick={() => onToggle(option.value)}
            value={option.value}
          >
            {option.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    );
  }
  return (
    <MenuGroup>
      {options.map((option) => (
        <MenuCheckboxItem
          checked={values.includes(option.value)}
          closeOnClick={closeOnClick}
          key={option.value}
          onCheckedChange={() => onToggle(option.value)}
        >
          {option.color && (
            <span
              aria-hidden="true"
              className="inline-block size-1.5 rounded-full"
              style={{ backgroundColor: option.color }}
            />
          )}
          {option.label}
        </MenuCheckboxItem>
      ))}
    </MenuGroup>
  );
}

/** Typed values the menu does not offer (`status:qa`) stay visible in it. */
function withTyped(options: ValueOption[], values: string[]): ValueOption[] {
  return [
    ...options,
    ...values
      .filter((value) => !options.some((option) => option.value === value))
      .map((value) => ({ value, label: value })),
  ];
}

export function FilterChips({
  query,
  organizationId,
  onCommit,
}: {
  query: string;
  organizationId: string;
  onCommit: (query: string) => void;
}) {
  const { t } = useTranslation();
  const options = useValueOptions(organizationId);
  const tokens = parseQueryTokens(query);
  const chips = tokens.filter(
    (token): token is Extract<(typeof tokens)[number], { kind: "filter" }> =>
      token.kind === "filter",
  );

  const toggleValue = (
    chip: Extract<(typeof tokens)[number], { kind: "filter" }>,
    value: string,
  ) => {
    const isDate = DATE_TOKEN_NAMES.includes(
      chip.name as "updated" | "created",
    );
    const values = isDate
      ? [value]
      : chip.values.includes(value)
        ? chip.values.filter((current) => current !== value)
        : [...chip.values, value];
    onCommit(
      values.length
        ? updateTokenAt(
            query,
            chip.index,
            formatFilterToken(chip.name, values, chip.negated),
          )
        : updateTokenAt(query, chip.index, null),
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.map((chip) => {
        const isDate = DATE_TOKEN_NAMES.includes(
          chip.name as "updated" | "created",
        );
        return (
          <span
            className="inline-flex h-6 items-stretch overflow-hidden rounded-md border border-border text-xs text-muted-foreground"
            data-testid={`filter-chip-${chip.index}`}
            key={`${chip.index}-${chip.name}`}
          >
            <span className="flex items-center px-1.5">
              {t(CHIP_NAME_KEYS[chip.name] ?? chip.name)}
            </span>
            {isDate ? (
              <span className="flex items-center border-l border-border px-1.5">
                {t("organization:search.opIn")}
              </span>
            ) : (
              <Button
                aria-label={t("organization:search.opToggle")}
                className="h-full rounded-none border-l border-border px-1.5"
                onClick={() =>
                  onCommit(
                    updateTokenAt(
                      query,
                      chip.index,
                      formatFilterToken(chip.name, chip.values, !chip.negated),
                    ),
                  )
                }
                size="xs"
                variant="ghost"
              >
                <span
                  className={
                    chip.negated ? "text-destructive-foreground" : undefined
                  }
                >
                  {chip.negated
                    ? t("organization:search.opIsNot")
                    : chip.values.length > 1
                      ? t(
                          // A ticket must carry every listed label.
                          chip.name === "label"
                            ? "organization:search.opIsAllOf"
                            : "organization:search.opIsAnyOf",
                        )
                      : t("organization:search.opIs")}
                </span>
              </Button>
            )}
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    className="h-full rounded-none border-l border-border px-1.5 font-medium text-foreground"
                    size="xs"
                    variant="ghost"
                  />
                }
              >
                {valueCaption(t, chip.name, chip.values)}
              </MenuTrigger>
              <MenuPopup align="start">
                <ValueMenuItems
                  name={chip.name}
                  onToggle={(value) => toggleValue(chip, value)}
                  options={withTyped(options[chip.name] ?? [], chip.values)}
                  values={chip.values}
                />
              </MenuPopup>
            </Menu>
            <Button
              aria-label={t("organization:search.removeFilter", {
                name: t(CHIP_NAME_KEYS[chip.name] ?? chip.name),
              })}
              className="h-full rounded-none border-l border-border px-1"
              onClick={() => onCommit(updateTokenAt(query, chip.index, null))}
              size="xs"
              variant="ghost"
            >
              <X />
            </Button>
          </span>
        );
      })}
      <Menu>
        <MenuTrigger render={<Button size="xs" variant="outline" />}>
          <Plus />
          {t("organization:search.addFilter")}
        </MenuTrigger>
        <MenuPopup align="start">
          <MenuGroup>
            {ADD_MENU.map(({ name, labelKey }) => (
              <DropdownMenuSub key={name}>
                <DropdownMenuSubTrigger>{t(labelKey)}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <ValueMenuItems
                    closeOnClick
                    name={name}
                    onToggle={(value) =>
                      onCommit(
                        appendToken(query, formatFilterToken(name, [value])),
                      )
                    }
                    options={options[name] ?? []}
                    values={[]}
                  />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}
