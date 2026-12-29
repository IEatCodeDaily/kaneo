import { Skeleton } from "@/components/ui/skeleton";

/**
 * Shape of the four columns the skeleton draws (#111).
 *
 * Card counts taper the way a real board does — a fuller backlog on the left,
 * a couple of finished items on the right. A uniform grid reads as "widget that
 * hasn't loaded"; an uneven one reads as "your board, arriving".
 *
 * `title` drives how many title lines a card gets and how far each one runs, so
 * no two cards are the same height. The widths are fixed rather than random: a
 * skeleton that reshuffles on every render would flicker through the repeated
 * placeholder-data renders this component sits behind on a board switch.
 */
type CardShape = {
  /** Small muted ticket reference (KFL-30) above the title on a real card. */
  ref: string;
  /** One entry per wrapped title line. */
  title: string[];
  /** Labels under the title; empty for cards that stand in for unlabelled tasks. */
  labels: string[];
};

type ColumnShape = {
  key: string;
  /** Header name bar — real column names are not all the same length. */
  nameWidth: string;
  cards: CardShape[];
};

const columnShapes: ColumnShape[] = [
  {
    key: "todo",
    nameWidth: "w-14",
    cards: [
      {
        ref: "w-10",
        title: ["w-full", "w-4/5"],
        labels: ["w-14", "w-10"],
      },
      { ref: "w-10", title: ["w-11/12"], labels: ["w-16"] },
      {
        ref: "w-10",
        title: ["w-full", "w-3/5"],
        labels: [],
      },
      { ref: "w-10", title: ["w-5/6"], labels: ["w-12"] },
    ],
  },
  {
    key: "in-progress",
    nameWidth: "w-24",
    cards: [
      {
        ref: "w-10",
        title: ["w-full", "w-2/3"],
        labels: ["w-12", "w-16"],
      },
      {
        ref: "w-10",
        title: ["w-4/5"],
        labels: ["w-14"],
      },
      { ref: "w-10", title: ["w-full", "w-3/4"], labels: [] },
    ],
  },
  {
    key: "in-review",
    nameWidth: "w-20",
    cards: [
      {
        ref: "w-10",
        title: ["w-11/12", "w-1/2"],
        labels: ["w-16"],
      },
      { ref: "w-10", title: ["w-3/4"], labels: [] },
    ],
  },
  {
    key: "done",
    nameWidth: "w-12",
    cards: [
      {
        ref: "w-10",
        title: ["w-5/6"],
        labels: ["w-12"],
      },
      { ref: "w-10", title: ["w-full", "w-2/5"], labels: [] },
    ],
  },
];

type Bar = { id: string; width: string };

/**
 * Pre-resolves every bar to a stable id once, at module load.
 *
 * The shapes above are a fixed literal, so positional ids are stable for the
 * life of the process — but computing them here rather than inline keeps index
 * values out of JSX `key` props entirely.
 */
const skeletonColumns = columnShapes.map((column) => ({
  key: column.key,
  nameWidth: column.nameWidth,
  cards: column.cards.map((card, cardIndex) => {
    const cardId = `${column.key}-card-${cardIndex}`;
    const bars = (widths: string[], kind: string): Bar[] =>
      widths.map((width, i) => ({ id: `${cardId}-${kind}-${i}`, width }));

    return {
      id: cardId,
      ref: card.ref,
      title: bars(card.title, "title"),
      labels: bars(card.labels, "label"),
    };
  }),
}));

/**
 * Kanban-shaped loading placeholder.
 *
 * Shared between the board route (initial load) and BoardLayout, which swaps it
 * in the moment a board switch is clicked — the outgoing route is still mounted
 * at that point, so without this the previous board's cards sit under the new
 * board's name for the whole render.
 *
 * Because it stands in for the board mid-navigation, it has to occupy the space
 * the board is about to: the outer scroller, the column track widths and the
 * column/card chrome all mirror `KanbanBoard` → `Column` → `TaskCard`.
 */
export function BoardSkeleton() {
  return (
    <output
      data-testid="board-skeleton"
      aria-label="Loading board"
      aria-busy="true"
      className="flex h-full w-full flex-col"
    >
      {/* Mirrors KanbanBoard's scroller so columns sit at the x offsets the
          real ones will. */}
      <div className="min-h-0 flex-1 overflow-x-auto [-webkit-overflow-scrolling:touch]">
        <div className="flex h-full min-w-max gap-3 px-4 pt-1 pb-4">
          {skeletonColumns.map((column) => (
            <div
              key={column.key}
              data-testid="board-skeleton-column"
              className="h-full w-75 shrink-0 sm:w-68"
            >
              {/* Column chrome from kanban-board/column/index.tsx. */}
              <div className="flex h-full min-h-0 w-full flex-col">
                <div
                  data-testid="board-skeleton-column-header"
                  className="flex h-9 shrink-0 items-center gap-2 pl-1"
                >
                  {/* status icon · name · count — the row ColumnHeader
                      renders. */}
                  <Skeleton className="size-4 rounded-full" />
                  <Skeleton
                    data-testid="board-skeleton-column-name"
                    className={`h-3 ${column.nameWidth} rounded-sm`}
                  />
                  <Skeleton
                    data-testid="board-skeleton-column-count"
                    className="h-3 w-3 rounded-sm"
                  />
                </div>

                <div className="min-h-0 flex-1 overflow-hidden">
                  <div className="flex flex-col gap-2">
                    {column.cards.map((card) => (
                      <div
                        key={card.id}
                        data-testid="board-skeleton-card"
                        className="rounded-lg border border-border bg-card p-3 dark:border-transparent dark:bg-secondary"
                      >
                        {/* priority · ticket id · assignee */}
                        <div className="flex items-center gap-2">
                          <Skeleton
                            data-testid="board-skeleton-card-priority"
                            className="size-3 rounded-sm"
                          />
                          <Skeleton
                            data-testid="board-skeleton-card-ref"
                            className={`h-3 ${card.ref} rounded-sm`}
                          />
                          <Skeleton
                            data-testid="board-skeleton-card-avatar"
                            className="ml-auto size-5 rounded-full"
                          />
                        </div>

                        <div className="mt-2 flex flex-col gap-1.5">
                          {card.title.map((line) => (
                            <Skeleton
                              key={line.id}
                              data-testid="board-skeleton-card-title-line"
                              className={`h-3 ${line.width} rounded-sm`}
                            />
                          ))}
                        </div>

                        {card.labels.length > 0 && (
                          <div className="mt-2 flex items-center gap-3">
                            {card.labels.map((label) => (
                              <Skeleton
                                key={label.id}
                                data-testid="board-skeleton-card-label"
                                className={`h-3 ${label.width} rounded-sm`}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </output>
  );
}
