import { wireText } from "../effect/http/wire";
import {
  addConnection,
  addUserConnection,
  removeConnection,
  removeUserConnection,
} from ".";
import { authorizeBoardSocket, authorizeUserSocket } from "./authorize";

/*
  Bun socket face for C1b: the same upgrade flow as the Hono websocket routes
  in index.ts, with the hub's socket narrowed to what it actually calls
  (send), so both Hono's WSContext and Bun's ServerWebSocket fit.
*/
type Socket = { send(data: string): unknown };
type SocketData = { open(ws: Socket): void; close(): void };

export const websocket: Bun.WebSocketHandler<SocketData> = {
  open: (ws) => ws.data.open(ws),
  close: (ws) => ws.data.close(),
  message() {}, // the hub never answers pings with data
};

/*
  Handles GET /api/ws/user and GET /api/ws/:boardId. Returns the upgraded
  request as an empty Response, or undefined when the caller should answer
  with the next response (a plain GET, which is what Bun fails to upgrade).
  Throws HTTPException on authorization failures, like the Hono routes.
*/
export async function upgradeSocket(
  request: Request,
  id: string,
  server?: Bun.Server<unknown>,
): Promise<Response | undefined> {
  if (!server) return wireText("WebSocket upgrade needs the Bun runtime", 426);
  if (id === "user") {
    const userId = await authorizeUserSocket(request);
    let connection: ReturnType<typeof addUserConnection> | null = null;
    const upgraded = server.upgrade(request, {
      data: {
        open(ws: Socket) {
          connection = addUserConnection(userId, ws);
        },
        close() {
          if (connection) removeUserConnection(userId, connection);
        },
      },
    });
    if (upgraded) return new Response(null);
  }
  const boardId = id;
  const { userId, initiatorId } = await authorizeBoardSocket(request, boardId);
  let connection: ReturnType<typeof addConnection> | null = null;
  const upgraded = server.upgrade(request, {
    data: {
      open(ws: Socket) {
        connection = addConnection(boardId, ws, userId, initiatorId);
      },
      close() {
        if (connection) removeConnection(boardId, connection);
      },
    },
  });
  if (upgraded) return new Response(null);
  return undefined;
}
