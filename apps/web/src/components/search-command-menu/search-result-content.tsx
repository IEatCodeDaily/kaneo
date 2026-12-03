import {
  CircleDot,
  FileText,
  FolderGit2,
  FolderKanban,
  GitPullRequest,
  Hash,
  type LucideIcon,
  MessageSquare,
  Users,
  Zap,
} from "lucide-react";
import {
  Highlight,
  searchSnippet,
} from "@/components/command-palette/search-help";
import type { SearchResultItem } from "./index";

function getSearchResultIcon(type: string): LucideIcon {
  switch (type) {
    case "task":
      return Hash;
    case "board":
      return FolderKanban;
    case "organization":
      return Users;
    case "comment":
      return MessageSquare;
    case "activity":
      return Zap;
    case "repository":
      return FolderGit2;
    case "issue":
      return CircleDot;
    case "pull_request":
      return GitPullRequest;
    default:
      return FileText;
  }
}

function titleWithoutEmbeddedReference(title: string, reference?: string) {
  if (!reference) return title;
  const prefix = `${reference} `;
  if (!title.toLowerCase().startsWith(prefix.toLowerCase())) return title;
  const stripped = title.slice(reference.length).trim();
  return stripped || title;
}

function metadataFor(result: SearchResultItem) {
  const state = (result.status ?? result.state)?.replace(/[-_]/g, " ");
  return [result.context, result.userName, state].filter(Boolean).join(" · ");
}

export function SearchResultContent({
  result,
  query,
}: {
  result: SearchResultItem;
  query: string;
}) {
  const Icon = getSearchResultIcon(result.type);
  const reference =
    result.reference &&
    result.title.trim().toLowerCase() !== result.reference.trim().toLowerCase()
      ? result.reference
      : undefined;
  const title = titleWithoutEmbeddedReference(result.title, reference);
  const metadata = metadataFor(result);
  const snippet = result.content || result.description;

  return (
    <>
      <Icon
        className="mt-1 h-4 w-4 flex-shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {reference && (
            <span
              className="shrink-0 rounded-sm bg-muted px-1 font-mono text-muted-foreground text-xs"
              data-testid="search-result-reference"
            >
              {reference}
            </span>
          )}
          <div
            className="min-w-0 flex-1 truncate font-medium text-sm"
            data-testid="search-result-title"
          >
            <Highlight text={title} query={query} />
          </div>
        </div>
        {snippet && (
          <div
            className="mt-1 line-clamp-2 text-muted-foreground text-xs"
            data-testid="search-snippet"
          >
            <Highlight text={searchSnippet(snippet, query)} query={query} />
          </div>
        )}
        {metadata && (
          <div
            className="mt-1 truncate text-faint-foreground text-xs"
            data-testid="search-result-context"
          >
            {metadata}
          </div>
        )}
      </div>
    </>
  );
}
