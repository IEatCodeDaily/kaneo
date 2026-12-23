import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";
export type ListProjectUpdatesRequest = InferRequestType<
  (typeof client)["project"][":id"]["updates"]["$get"]
>["param"];
export default async function listProjectUpdates({
  id,
}: ListProjectUpdatesRequest) {
  const response = await client.project[":id"].updates.$get({ param: { id } });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
