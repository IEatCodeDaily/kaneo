import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { MAX_AVATAR_BYTES } from "./avatar";
import { deleteAvatarEffect } from "./controllers/delete-avatar";
import { saveAvatarEffect } from "./controllers/save-avatar";

const httpErrorSchema = v.object({ message: v.string() });

const avatarResponseSchema = v.object({
  id: v.string(),
  url: v.string(),
  size: v.number(),
});

const user = new Hono<{
  Variables: {
    userId: string;
    userEmail: string;
  };
}>()
  .put(
    "/avatar",
    describeRoute({
      operationId: "uploadUserAvatar",
      tags: ["User"],
      description: `Store a base64 encoded avatar (PNG, JPEG, or WebP, up to ${Math.floor(MAX_AVATAR_BYTES / 1024)}KB) for the current user and return its public URL`,
      responses: {
        200: {
          description: "Avatar stored",
          content: {
            "application/json": { schema: resolver(avatarResponseSchema) },
          },
        },
        400: {
          description: "Validation error",
          content: {
            "application/json": { schema: resolver(httpErrorSchema) },
          },
        },
        401: {
          description: "Unauthorized",
          content: {
            "application/json": { schema: resolver(httpErrorSchema) },
          },
        },
      },
    }),
    validator(
      "json",
      v.object({
        contentType: v.string(),
        data: v.string(),
      }),
    ),
    async (c) => {
      const userId = c.get("userId");
      const { contentType, data } = c.req.valid("json");
      return c.json(
        await runRoute(
          saveAvatarEffect({ userId, contentType, data }),
        ),
      );
    },
  )
  .delete(
    "/avatar",
    describeRoute({
      operationId: "deleteUserAvatar",
      tags: ["User"],
      description: "Remove the uploaded avatar of the current user",
      responses: {
        200: {
          description: "Avatar removed",
          content: {
            "application/json": {
              schema: resolver(v.object({ deleted: v.boolean() })),
            },
          },
        },
        401: {
          description: "Unauthorized",
          content: {
            "application/json": { schema: resolver(httpErrorSchema) },
          },
        },
      },
    }),
    async (c) => {
      return c.json(await runRoute(deleteAvatarEffect(c.get("userId"))));
    },
  );

export default user;
