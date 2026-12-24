import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Loader2, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import OrganizationLayout from "@/components/common/organization-layout";
import PageTitle from "@/components/page-title";
import { FilterChips } from "@/components/search-page/filter-chips";
import { SaveSearchForm } from "@/components/search-page/save-search-form";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { resolveLabelColor } from "@/constants/label-colors";
import {
  type SearchPageTicket,
  searchTickets,
} from "@/fetchers/search/search-page";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useSavedSearches } from "@/hooks/queries/search/use-saved-searches";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { getAvatarTone } from "@/lib/avatar-tone";
import { getInitials } from "@/lib/get-initials";
import { getPriorityIcon } from "@/lib/priority";

/**
 * The search page (KFL-445). The query lives in the URL (`?q=`) so a search
 * can be linked and Back works: typing rewrites the current entry (replace),
 * discrete actions (chips, saved searches) push one. The text is the only
 * state — chips rewrite tokens in the box and nothing else.
 */
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/search",
)({
  component: SearchPage,
  validateSearch: (search: Record<string, unknown>): { q: string } => ({
    q: typeof search.q === "string" ? search.q : "",
  }),
});

function SearchPage() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const organizationId = organization?.id ?? "";
  const { q } = Route.useSearch();
  const navigate = useNavigate();
  const [input, setInput] = useState(q);
  const [saveOpen, setSaveOpen] = useState(false);

  // URL → box (saved-search rows, Back); box → URL while typing (replace).
  useEffect(() => setInput(q), [q]);
  const debounced = useDebouncedValue(input, 300);
  useEffect(() => {
    if (debounced !== q)
      navigate({ to: ".", search: { q: debounced }, replace: true });
  }, [debounced, q, navigate]);

  /** A discrete edit (chip, clear): one history entry. */
  const commit = (next: string) => {
    setInput(next);
    navigate({ to: ".", search: { q: next } });
  };

  const trimmed = q.trim();
  const { data, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey: ["search-page", organizationId, trimmed],
    queryFn: ({ signal }) => searchTickets(organizationId, trimmed, signal),
    enabled: Boolean(organizationId && trimmed),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const { data: savedSearches } = useSavedSearches(organizationId);

  const results = (data?.results ?? []).filter(
    (result) => result.type === "task",
  );
  const totalCount = data?.totalCount ?? results.length;
  const alreadySaved = (savedSearches ?? []).some(
    (search) => search.query.trim() === trimmed,
  );
  const showSpinner = Boolean(trimmed) && (isLoading || isFetching);

  const openTicket = (ticket: SearchPageTicket) => {
    if (!(ticket.boardSlug && ticket.taskNumber && organization?.slug)) return;
    navigate({
      to: "/dashboard/$organizationSlug/tickets/$ticketKey",
      params: {
        organizationSlug: organization.slug,
        ticketKey: `${ticket.boardSlug.toUpperCase()}-${ticket.taskNumber}`,
      },
    });
  };

  return (
    <>
      <PageTitle title={t("organization:search.pageTitle")} />
      <OrganizationLayout title={t("organization:search.pageTitle")}>
        <div className="flex h-full min-h-0 flex-col">
          <div className="border-b border-border p-3">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search
                  aria-hidden="true"
                  className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  aria-label={t("organization:search.boxAriaLabel")}
                  autoFocus
                  className="pl-9"
                  onChange={(event) => setInput(event.target.value)}
                  placeholder={t("organization:search.placeholder")}
                  spellCheck={false}
                  value={input}
                />
                {showSpinner && (
                  <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                )}
              </div>
              {input && (
                <Button
                  aria-label={t("organization:search.clearSearch")}
                  onClick={() => commit("")}
                  size="icon"
                  variant="ghost"
                >
                  <X />
                </Button>
              )}
              {trimmed && !alreadySaved && (
                <Popover onOpenChange={setSaveOpen} open={saveOpen}>
                  <PopoverTrigger
                    render={<Button size="sm" variant="default" />}
                  >
                    {t("organization:search.saveSearch")}
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-64" inset="panel">
                    <SaveSearchForm
                      onDone={() => setSaveOpen(false)}
                      organizationId={organizationId}
                      query={trimmed}
                    />
                  </PopoverContent>
                </Popover>
              )}
            </div>
            <div className="mt-2">
              <FilterChips
                onCommit={commit}
                organizationId={organizationId}
                query={q}
              />
            </div>
          </div>
          {trimmed && data && (
            <div className="flex h-8 items-center justify-between px-3 text-muted-foreground text-xs">
              <span data-testid="search-count">
                {results.length < totalCount
                  ? t("organization:search.resultsOverflow", {
                      shown: results.length,
                      count: totalCount,
                    })
                  : t("organization:search.resultsCount", {
                      count: results.length,
                    })}
              </span>
              <span>{t("organization:search.bestMatch")}</span>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!trimmed ? (
              <EmptyState
                description={t("organization:search.emptyDescription")}
                title={t("organization:search.emptyTitle")}
              />
            ) : isError ? (
              <div className="flex flex-col items-center gap-3 py-12">
                <p className="text-sm">{t("organization:search.errorTitle")}</p>
                <Button onClick={() => refetch()} size="sm" variant="outline">
                  {t("organization:search.retry")}
                </Button>
              </div>
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground text-sm">
                <Loader2 className="size-4 animate-spin" />
                {t("organization:search.loadingLabel")}
              </div>
            ) : results.length === 0 ? (
              <p className="px-3 py-8 text-center text-muted-foreground text-sm">
                {t("organization:search.noMatch")}
              </p>
            ) : (
              <ul data-testid="search-results">
                {results.map((ticket) => (
                  <li key={ticket.id}>
                    <button
                      className="flex w-full items-center gap-2 border-b border-border px-3 py-2 text-left hover:bg-accent"
                      onClick={() => openTicket(ticket)}
                      type="button"
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        {getPriorityIcon(ticket.priority ?? "")}
                      </span>
                      {ticket.boardSlug && ticket.taskNumber && (
                        <span className="w-14 shrink-0 truncate font-mono text-muted-foreground text-xs">
                          {ticket.boardSlug.toUpperCase()}-{ticket.taskNumber}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {ticket.title}
                      </span>
                      {ticket.labels && ticket.labels.length > 0 && (
                        <span className="hidden shrink-0 items-center gap-1 sm:flex">
                          {ticket.labels.map((label) => (
                            <Badge
                              className="gap-1 px-1.5 py-0 text-xs"
                              key={label.name}
                              variant="outline"
                            >
                              <span
                                aria-hidden="true"
                                className="inline-block size-1.5 rounded-full"
                                style={{
                                  backgroundColor: resolveLabelColor(
                                    label.color,
                                  ),
                                }}
                              />
                              <span className="max-w-20 truncate">
                                {label.name}
                              </span>
                            </Badge>
                          ))}
                        </span>
                      )}
                      {ticket.assignee && (
                        <Avatar
                          className={`size-5 shrink-0 ${getAvatarTone(ticket.assignee.id)}`}
                          title={ticket.assignee.name}
                        >
                          <AvatarImage
                            alt={ticket.assignee.name}
                            src={ticket.assignee.image ?? ""}
                          />
                          <AvatarFallback className="border border-border/30 bg-transparent font-medium text-xs">
                            {getInitials(ticket.assignee.name)}
                          </AvatarFallback>
                        </Avatar>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </OrganizationLayout>
    </>
  );
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center">
      <Search aria-hidden="true" className="size-8 text-muted-foreground" />
      <p className="font-medium text-sm">{title}</p>
      <p className="max-w-96 text-muted-foreground text-sm">{description}</p>
    </div>
  );
}
