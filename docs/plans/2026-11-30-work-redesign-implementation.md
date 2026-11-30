# Work redesign: implementation plan

Status: in progress, started 2026-11-30 · approved by the owner on the mockups (`full-r4`, 20 pages) · design source: the v5 mock set and its review sheet, kept outside the repository

## What was approved

The Work pages (Initiatives list, Digest, Initiative, Project) in an open, table-first composition on the product's own design tokens, and a true-black dark theme. The mock rules, copy and new strings are the contract; this plan only says how they reach the app.

Hierarchy is unchanged: Initiative › Project › Milestone, resources linked to Projects. "Context" is the umbrella term for that hierarchy.

## Slices, each its own pull request to `main`

| # | Slice | Branch | State |
|---|---|---|---|
| A | First Initiatives implementation, as found (never gated before) | `feat/initiatives-v1` | PR #117, all six CI checks green on its first run |
| B | True-black dark theme (default and the four dark presets) | `feat/work-redesign` | PR #118 (stacked on #117), CI green, waiting on the owner's look |
| C | Header path: Context › initiative › project › milestone | `feat/work-redesign` | in PR #118: component, and the list, digest and initiative pages pass their path |
| D | Initiative API: what the pages show | `feat/work-redesign` | in progress |
| E | Work pages: list, digest, initiative (overview, timeline, updates, archived) | `feat/work-redesign` | not started |
| F | Project page: header, stats, tickets by milestone, a milestone open | `feat/work-redesign` | not started |
| G | Real-app render states for every new page, design-lint baseline | `feat/work-redesign` | not started |

A is the owner's own work, copied byte for byte from an uncommitted checkout so it could be gated. B to G stack on it.

## Decisions taken while implementing

- **Header path.** `OrganizationLayout` takes an optional `path`. A page that passes one gets Context, then the names of the open item and its parents, cut at what is open; every name above is a link, the last is the open page. Pages that pass none keep "organization › title". On a phone a path of three or more shows one ellipsis in place of the names above the open item, and a path of two shows the open item alone: the bar leaves 218px there, so the open name is never cut. The rule is carried by the responsive classes the header already uses for its organization crumb.
- **A milestone is open** when the project's Tickets tab is scoped to it. The path then ends at the milestone's name.
- **Theme B values** are the 25 neutral tokens of the approved mock. The four dark presets share them and keep their own primary colour, its tints, tones and charts.
- **Status colours** stay the app's semantic tone tokens. The mock drew its own; components never choose palette colours.
- **What an initiative shows about its projects** comes from the loaders the Project page already uses (one pass over the visible ticket rows for every project, one milestone query), so the numbers cannot disagree between the two pages. The milestone lister was widened from one project to many; the one-project version is now a call into it.
- **The digest lists a milestone** when it is open and overdue or due within seven days. A milestone has no page of its own: the row opens its project and names it. The reason `due` is a new string ("Due soon").
- **A project's initiative** is returned with the project detail only when the viewer may see that initiative. It is the Project page's path.

## Each slice

Test first, and show the failing run in the pull request. Gates: biome, design lint (baseline only shrinks), unit, web typecheck and suite, integration, and the real-app render in dark and light, on desktop and a phone. Real renders are looked at before any pull request leaves draft. Before-and-after screenshots go into the pull request.

## Open

- No board card yet for this work.
- The mock set's tone colours differ from the app's tone tokens; the app's are used. If the owner wants the mock's, that is a token change of its own.
