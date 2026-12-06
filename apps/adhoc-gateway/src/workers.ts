/**
 * The few Cloudflare Workers types the gateway uses, written out rather than
 * pulling in @cloudflare/workers-types (as apps/discord-bot does).
 */

export interface CfWebSocket {
  send(data: ArrayBuffer | ArrayBufferView | string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

export interface DurableObjectState {
  acceptWebSocket(ws: CfWebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
}

export interface DurableObjectStub {
  fetch(request: Request): Promise<Response>;
}

export interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStub;
}

declare global {
  class WebSocketPair {
    0: CfWebSocket;
    1: CfWebSocket;
  }
  class WebSocketRequestResponsePair {
    constructor(request: string, response: string);
  }
}
