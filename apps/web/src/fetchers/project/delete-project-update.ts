import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";
export type DeleteProjectUpdateRequest = InferRequestType<
  (typeof client)["project"][":id"]["updates"][":updateId"]["$delete"]
>["param"];
export default async function deleteProjectUpdate({
  id,
  updateId,
}: DeleteProjectUpdateRequest) {
  const response = await client.project[":id"].updates[":updateId"].$delete({
    param: { id, updateId },
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
