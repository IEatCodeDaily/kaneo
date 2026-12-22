import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { runRoute } from "../effect/route";
import { listLinkedIdentitiesEffect } from "./controllers/list-identities";

const accountAuthentication = new Hono<{
  Variables: { userId: string };
}>().get(
  "/identities",
  describeRoute({
    operationId: "listLinkedAuthenticationIdentities",
    tags: ["Account"],
    description:
      "List linked sign-in identities without exposing credentials or tokens.",
    responses: { 200: { description: "Linked sign-in identities" } },
  }),
  async (c) => {
    const result = await runRoute(listLinkedIdentitiesEffect(c.get("userId")));
    return c.json(result);
  },
);

export default accountAuthentication;
