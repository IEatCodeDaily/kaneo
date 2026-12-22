import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";

export type GetMilestoneRequest = InferRequestType<
  (typeof client)["milestone"]["board"][":boardId"][":id"]["$get"]
>["param"];

async function getMilestone({ boardId, id }: GetMilestoneRequest) {
  const response = await client.milestone.board[":boardId"][":id"].$get({
    param: {
      boardId,
      id,
    },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(error);
  }

  const data = await response.json();
  return data;
}

export default getMilestone;
