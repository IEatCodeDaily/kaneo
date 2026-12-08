import {
  cloneElement,
  Fragment,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

export type HeaderPathItem = {
  label: string;
  /** The link up to that item. Absent on the open page, which is not a link. */
  link?: ReactElement<{ children?: ReactNode }>;
};

/**
 * The open item's path in the page header: Work (the list, `work:context`), then the
 * names of the open item and its parents, cut at what is open. Every name above the
 * open item is a link up; the last name is the open page. Set in the 13px chrome
 * face (KFL-422).
 *
 * Below `sm` the bar has no room for a path. A path of three or more shows one
 * ellipsis in place of the names above the open item, and a path of two shows
 * the open item alone, so the open name is never cut.
 */
export function HeaderPath({ path }: { path: HeaderPathItem[] }) {
  if (path.length === 0) return null;
  const open = path.length - 1;
  // keys come from the names: a name that repeats in one path gets a number, never the array index
  const seen = new Map<string, number>();
  const keys = path.map(({ label }) => {
    const count = seen.get(label) ?? 0;
    seen.set(label, count + 1);
    return count ? `${label}#${count}` : label;
  });
  return (
    <Breadcrumb className="flex h-8 min-w-0 shrink items-center gap-1 overflow-hidden text-ui">
      <BreadcrumbList className="flex-nowrap">
        {path.map((item, index) => {
          const isOpen = index === open;
          return (
            <Fragment key={keys[index]}>
              {isOpen && path.length > 2 && (
                <BreadcrumbItem className="sm:hidden">
                  <BreadcrumbEllipsis />
                </BreadcrumbItem>
              )}
              {index > 0 && (
                <BreadcrumbSeparator
                  // KFL-422: on the phone the path reads "Work › … <open item>": the first
                  // separator always shows, the rest only from sm; the ellipsis stands where
                  // the middle names were, before the open item's own separator
                  className={
                    index === 1
                      ? undefined
                      : isOpen && path.length > 2
                        ? undefined
                        : "hidden sm:block"
                  }
                />
              )}
              {isOpen ? (
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage
                    className="block truncate text-ui font-normal"
                    title={item.label}
                  >
                    {item.label}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              ) : (
                item.link && (
                  <BreadcrumbItem
                    className={
                      index === 0
                        ? "inline-flex min-w-0"
                        : "hidden min-w-0 sm:inline-flex" // KFL-422: the first crumb (Work) shows on the phone too
                    }
                  >
                    <BreadcrumbLink
                      render={cloneElement(
                        item.link,
                        undefined,
                        <span className="block truncate text-ui font-normal text-muted-foreground">
                          {item.label}
                        </span>,
                      )}
                    />
                  </BreadcrumbItem>
                )
              )}
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
