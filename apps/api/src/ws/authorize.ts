import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { getQueryParam } from "../effect/http/wire";
import { getResourcePrivilege, privilegeAllows } from "../resource-access";
import { authenticateRequest } from "../utils/authenticate-api-request";
import { validateOrganizationAccess } from "../utils/validate-organization-access";

export async function authorizeUserSocket(request: Request): Promise<string> {
  try {
    const result = await authenticateRequest(request);
    return result.userId;
  } catch (error) {
    if (error instanceof HTTPException) {
      // Never log cookie values. Presence and names establish whether the
      // browser's authenticated upgrade reached the API with cookies at all.
      const cookieNames = (request.headers.get("cookie") ?? "")
        .split(";")
        .map((part) => part.trim().split("=", 1)[0])
        .filter(Boolean);
      console.warn("WebSocket user auth rejected", {
        hasCookie: cookieNames.length > 0,
        cookieNames,
        origin: request.headers.get("origin") ?? null,
        host: request.headers.get("host") ?? null,
      });
      throw error;
    }
    console.error("API authentication failed:", error);
    throw new HTTPException(500, { message: "Internal Server Error" });
  }
}

export async function authorizeBoardSocket(
  request: Request,
  boardId: string,
): Promise<{ userId: string; initiatorId: string }> {
  let userId: string;
  try {
    userId = (await authenticateRequest(request)).userId;
  } catch (error) {
    if (error instanceof HTTPException) {
      throw error;
    }
    console.error("API authentication failed:", error);
    throw new HTTPException(500, { message: "Internal Server Error" });
  }

  if (boardId) {
    const [board] = await db
      .select({ organizationId: schema.boardTable.organizationId })
      .from(schema.boardTable)
      .where(eq(schema.boardTable.id, boardId))
      .limit(1);

    if (!board) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }

    await validateOrganizationAccess(userId, board.organizationId);
    const privilege = await getResourcePrivilege({
      organizationId: board.organizationId,
      resourceType: "board",
      resourceId: boardId,
      userId,
    });
    if (!privilegeAllows(privilege, "view")) {
      throw new HTTPException(404, { message: "Board not found" });
    }
  }

  const windowId = getQueryParam(request.url, "windowId");
  const initiatorId = windowId ? `${userId}:${windowId}` : userId;
  return { userId, initiatorId };
}
