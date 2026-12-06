/**
 * The gateway on Cloudflare: a Worker that sends each WebSocket to the
 * Durable Object for its game, and the Durable Object, which runs a Hub
 * (hub.ts) over the WebSockets it holds.
 *
 *   GET /v1/ctl?game=ULES01213    the PRO ad hoc control stream
 *   GET /v1/po?game=ULES01213     one aemu_postoffice stream (a PDP socket,
 *                                 a PTP listener or a PTP connection)
 *   GET /v1/stats?game=ULES01213  the object's counters, as JSON
 *
 * The object uses the WebSocket Hibernation API: with nothing to do it is
 * evicted from memory and not billed for time, and each WebSocket's
 * attachment (what the hub saved of it) rebuilds the hub when a message
 * wakes it. A text "ping" gets "pong" without waking it (the fork's PPSSPP
 * sends its control stream's keepalive that way).
 */

import { Hub, type Link, type Saved } from "./hub.js";
import { gameKey } from "./protocol.js";
import type { CfWebSocket, DurableObjectNamespace, DurableObjectState } from "./workers.js";

export interface Env {
  GATEWAY: DurableObjectNamespace;
  /** Batch what each connection is sent for this many ms; "0" sends each at once. */
  FLUSH_MS?: string;
  /** Village ghost interest: full rate from the nearest N peers ("0" or unset: off). */
  INTEREST_NEAREST?: string;
  /** ... and a packet every this many ms from the others. */
  INTEREST_FAR_MS?: string;
}

const ABOUT = `Whetstone's ad hoc gateway: PRO ad hoc + aemu_postoffice over WebSockets.
In a PPSSPP build with the WebSocket transport, set the ad hoc server to ws://<this host>.
`;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const route = /^\/v1\/(ctl|po|stats)$/.exec(url.pathname);
    if (!route) return new Response(ABOUT, { status: url.pathname === "/" ? 200 : 404 });
    const game = gameKey(url.searchParams.get("game") ?? "");
    const stub = env.GATEWAY.get(env.GATEWAY.idFromName(game));
    return stub.fetch(request);
  },
};

export class Gateway {
  private readonly hub: Hub;
  private readonly links = new WeakMap<CfWebSocket, Link>();

  constructor(
    private readonly state: DurableObjectState,
    env: Env,
  ) {
    const nearest = Number(env.INTEREST_NEAREST ?? 0);
    this.hub = new Hub({
      flushMs: Number(env.FLUSH_MS ?? 16),
      interest:
        nearest > 0 ? { nearest, farEveryMs: Number(env.INTEREST_FAR_MS ?? 500) } : undefined,
    });
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    for (const ws of state.getWebSockets()) {
      const saved = ws.deserializeAttachment() as Saved | null;
      if (saved) this.hub.restore(this.link(ws), saved);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const kind = new URL(request.url).pathname.slice(4);
    if (kind === "stats") return Response.json(this.hub.stats());
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const [client, server] = Object.values(new WebSocketPair()) as [CfWebSocket, CfWebSocket];
    this.state.acceptWebSocket(server, [kind]);
    this.hub.open(kind as "ctl" | "po", this.link(server));
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  webSocketMessage(ws: CfWebSocket, message: ArrayBuffer | string): void {
    if (typeof message === "string") return; // a keepalive the auto-response didn't take
    this.hub.data(this.link(ws), new Uint8Array(message));
  }

  webSocketClose(ws: CfWebSocket, code: number, reason: string): void {
    this.hub.closed(this.link(ws));
    try {
      ws.close(code === 1005 ? 1000 : code, reason);
    } catch {
      // Already closed.
    }
  }

  webSocketError(ws: CfWebSocket): void {
    this.hub.closed(this.link(ws));
  }

  private link(ws: CfWebSocket): Link {
    let link = this.links.get(ws);
    if (!link) {
      link = {
        send: (data) => ws.send(data),
        close: (code, reason) => ws.close(code, reason),
        save: (state) => ws.serializeAttachment(state),
      };
      this.links.set(ws, link);
    }
    return link;
  }
}
