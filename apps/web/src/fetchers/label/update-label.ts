import type { InferRequestType } from "@kaneo/libs";
import { client } from "@kaneo/libs";

export type UpdateLabelRequest = InferRequestType<
  (typeof client)["label"][":id"]["$put"]
>["json"] &
  InferRequestType<(typeof client)["label"][":id"]["$put"]>["param"];

async function updateLabel({ id, name, color }: UpdateLabelRequest) {
  const response = await client.label[":id"].$put({
    param: { id },
    json: { name, color },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(error);
  }

  const data = await response.json();
  return data;
}

export default updateLabel;
