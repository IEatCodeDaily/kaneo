import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";

export type UpdateBoardRequest = InferRequestType<
  (typeof client)["board"][":id"]["$put"]
>["json"] &
  InferRequestType<(typeof client)["board"][":id"]["$put"]>["param"];

async function updateBoard({
  id,
  name,
  icon,
  slug,
  description,
  isPublic,
  subtaskDepthLimit,
  defaultAssigneeId,
  defaultAssigneeTeamId,
  ownerId,
  ownerTeamId,
}: UpdateBoardRequest) {
  const json: Record<string, unknown> = {
    name,
    icon,
    slug,
    description,
    isPublic,
  };
  if (subtaskDepthLimit !== undefined)
    json.subtaskDepthLimit = subtaskDepthLimit;
  if (defaultAssigneeId !== undefined)
    json.defaultAssigneeId = defaultAssigneeId;
  if (defaultAssigneeTeamId !== undefined)
    json.defaultAssigneeTeamId = defaultAssigneeTeamId;
  if (ownerId !== undefined) json.ownerId = ownerId;
  if (ownerTeamId !== undefined) json.ownerTeamId = ownerTeamId;

  const response = await client.board[":id"].$put({
    param: { id },
    json: json as UpdateBoardRequest extends { json: infer J } ? J : never,
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(error);
  }

  const data = await response.json();
  return data;
}

export default updateBoard;
