import { Link } from "@tanstack/react-router";
import { detailRoute, projectRoute } from "./work-routes";

type WorkLinkProps = {
  kind: "initiative" | "project" | "milestone";
  name: string;
  slug: string | null;
  projectName?: string | null;
  organizationSlug: string;
};

/** A digest row's link. A milestone opens its project and names it: a milestone has no page of its own. */
export function WorkLink({
  kind,
  name,
  slug,
  projectName,
  organizationSlug,
}: WorkLinkProps) {
  const target =
    kind === "initiative"
      ? { to: detailRoute, params: { organizationSlug, initiativeSlug: slug } }
      : { to: projectRoute, params: { organizationSlug, projectSlug: slug } };
  return (
    <>
      {slug ? (
        <Link
          className="break-words text-sm font-medium hover:underline"
          {...target}
        >
          {name}
        </Link>
      ) : (
        <span className="break-words text-sm font-medium">{name}</span>
      )}
      {kind === "milestone" && projectName && (
        <span className="text-sm text-muted-foreground"> · {projectName}</span>
      )}
    </>
  );
}
