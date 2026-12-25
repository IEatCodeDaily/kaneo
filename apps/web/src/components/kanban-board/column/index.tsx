import { useRef } from "react";
import type { BoardWithTasks } from "@/types/board";
import { ColumnDropzone } from "./column-dropzone";
import { ColumnHeader } from "./column-header";

type ColumnProps = {
  column: BoardWithTasks["columns"][number];
  disableDragDrop?: boolean;
};

function Column({ column, disableDragDrop = false }: ColumnProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div className="group relative flex h-full min-h-0 w-full flex-col">
      <ColumnHeader column={column} />
      <div
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [-webkit-overflow-scrolling:touch]"
        ref={scrollRef}
      >
        <ColumnDropzone
          column={column}
          disableDragDrop={disableDragDrop}
          scrollElementRef={scrollRef}
        />
      </div>
    </div>
  );
}

export default Column;
