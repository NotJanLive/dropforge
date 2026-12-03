import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import type { IncomingMessage, ServerResponse } from "http";
import type { Duplex } from "stream";
import type { RequestHandler } from "express";
import type { MinerStatus } from "../miner/constants.js";

interface ClientMeta {
  userId: number;
  ws: WebSocket;
}

type SessionRequest = IncomingMessage & { session?: { userId?: number } };

/** Only pages from this site may open the socket (blocks cross-site WebSocket hijacking). */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = req.headers["x-forwarded-host"] ?? req.headers.host;
    return new URL(origin).host === String(host).split(",")[0].trim();
  } catch {
    return false;
  }
}

function reject(socket: Duplex, status: string) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export class UiWebSocketHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientMeta>();
  private getStatus: (userId: number) => MinerStatus | null;

  constructor(
    server: Server,
    getStatus: (userId: number) => MinerStatus | null,
    sessionParser: RequestHandler
  ) {
    this.getStatus = getStatus;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });
    server.on("upgrade", (req: SessionRequest, socket: Duplex, head: Buffer) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path !== "/ws") {
        reject(socket, "404 Not Found");
        return;
      }
      if (!sameOrigin(req)) {
        reject(socket, "403 Forbidden");
        return;
      }
      // Reuse the login session: the socket only ever carries the signed-in user's data.
      sessionParser(req as never, {} as ServerResponse as never, () => {
        const userId = req.session?.userId;
        if (!userId) {
          reject(socket, "401 Unauthorized");
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, userId));
      });
    });
  }

  private sendSnapshot(ws: WebSocket, userId: number) {
    const status = this.getStatus(userId);
    if (!status) return;
    ws.send(JSON.stringify({ type: "miner_status", userId, status }));
  }

  private onConnection(ws: WebSocket, userId: number) {
    const meta: ClientMeta = { userId, ws };
    this.clients.add(meta);
    this.sendSnapshot(ws, userId);

    ws.on("close", () => this.clients.delete(meta));
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        // "subscribe" is accepted for older pages, but always for the session's own user.
        if (msg.type === "subscribe") this.sendSnapshot(ws, meta.userId);
      } catch {
        /* ignore */
      }
    });

    ws.send(JSON.stringify({ type: "connected", at: new Date().toISOString() }));
  }

  broadcastMinerStatus(userId: number, status: MinerStatus) {
    const payload = JSON.stringify({ type: "miner_status", userId, status });
    for (const client of this.clients) {
      if (client.ws.readyState === WebSocket.OPEN && client.userId === userId) {
        client.ws.send(payload);
      }
    }
  }

  broadcastAll(payload: Record<string, unknown>) {
    const data = JSON.stringify(payload);
    for (const client of this.clients) {
      if (client.ws.readyState === WebSocket.OPEN) client.ws.send(data);
    }
  }
}

export let uiHub: UiWebSocketHub;

export function initUiWebSocket(
  server: Server,
  getStatus: (userId: number) => MinerStatus | null,
  sessionParser: RequestHandler
) {
  uiHub = new UiWebSocketHub(server, getStatus, sessionParser);
  return uiHub;
}
