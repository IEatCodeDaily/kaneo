import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";
export type CreateProjectUpdateRequest = InferRequestType<
  (typeof client)["project"][":id"]["updates"]["$post"]
>["json"] & { id: string };
export default async function createProjectUpdate({
  id,
  ...json
}: CreateProjectUpdateRequest) {
  const response = await client.project[":id"].updates.$post({
    param: { id },
    json,
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
