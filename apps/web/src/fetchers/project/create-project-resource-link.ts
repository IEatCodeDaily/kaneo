import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";

export type CreateProjectResourceLinkRequest = InferRequestType<
  (typeof client)["project"][":id"]["resources"]["$post"]
>["json"] &
  InferRequestType<
    (typeof client)["project"][":id"]["resources"]["$post"]
  >["param"];

async function createProjectResourceLink({
  id,
  ...json
}: CreateProjectResourceLinkRequest) {
  const response = await client.project[":id"].resources.$post({
    param: { id },
    json,
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(error);
  }

  return response.json();
}

export default createProjectResourceLink;
