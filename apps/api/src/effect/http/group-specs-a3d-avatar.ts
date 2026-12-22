import * as v from "valibot";
import { deleteAvatarEffect } from "../../user/controllers/delete-avatar";
import { saveAvatarEffect } from "../../user/controllers/save-avatar";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";

/**
 * F2-final wave A3d spec (KFL-438): user avatar (2 routes, user-scoped - no
 * org middleware). The cores take the userId straight off the authn.
 */
export const avatarSpec: GroupSpec = {
  id: "user-avatar",
  prefix: "/api/user",
  endpoints: [
    checked<"PUT", "/user/avatar">()({
      id: "saveAvatar",
      method: "PUT",
      path: "/avatar",
      bodySchema: v.object({
        contentType: v.string(),
        data: v.string(),
      }),
      orgSources: [],
      orgAccess: false,
      core: ({ body, userId }) =>
        saveAvatarEffect({
          userId,
          contentType: body.contentType as string,
          data: body.data as string,
        }),
    }),
    checked<"DELETE", "/user/avatar">()({
      id: "deleteAvatar",
      method: "DELETE",
      path: "/avatar",
      orgSources: [],
      orgAccess: false,
      core: ({ userId }) => deleteAvatarEffect(userId),
    }),
  ],
};
