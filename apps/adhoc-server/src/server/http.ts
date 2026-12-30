/** What the server's HTTP ports share, and the limits of the one anyone can reach. */
import http from "node:http";
import type net from "node:net";
import type { Hub } from "../hub.js";
import { addressKey } from "../link.js";

/**
 * A request's body, up to `max` bytes; undefined past that. Rejects if the
 * request ends before its body is whole.
 */
export function readBody(req: http.IncomingMessage, max: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size > max) {
        resolve(undefined);
        // Hung up on, so it's never sent an answer: Mossie's requests are far smaller.
        req.destroy();
      } else parts.push(part);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
    req.on("close", () => {
      if (!req.complete) reject(new Error("closed before the whole request"));
    });
  });
}

/** The status port's limits, as anyone can reach it: a request's headers, then all of it, in. */
export const STATUS_HEADERS_MS = 3000;
export const STATUS_REQUEST_MS = 5000;
/** How often Node holds connections to those two (by itself, every 30 s). */
export const STATUS_CHECK_MS = 1000;
/** Connections to the status port at once: at STATUS_PER_IP each, 64 addresses' worth. */
export const STATUS_MAX = 512;
/** Connections from one address (`addressKey`) to the status port at once. */
export const STATUS_PER_IP = 8;
/** A refused signature is logged at most this often. */
export const REFUSED_LOG_MS = 60_000;

/** Destroys a connection to `server` past `max` open from its address. */
export function capPerAddress(server: net.Server, max: number): void {
  const open = new Map<string, number>();
  server.on("connection", (socket: net.Socket) => {
    const key = addressKey(socket.remoteAddress ?? "");
    const held = open.get(key) ?? 0;
    if (held >= max) {
      socket.destroy();
      return;
    }
    open.set(key, held + 1);
    socket.once("close", () => {
      const left = open.get(key)! - 1;
      if (left) open.set(key, left);
      else open.delete(key);
    });
  });
}

/**
 * `log` at most every `everyMs`, for lines a stranger can bring about; the
 * next one says how many were left out.
 */
export function sparingLog(
  log: (line: string) => void,
  everyMs: number,
  now: () => number = Date.now,
): (line: string) => void {
  let saidAt = -Infinity;
  let left = 0;
  return (line) => {
    const at = now();
    if (at - saidAt < everyMs) {
      left++;
      return;
    }
    log(left ? `${line} (${left} more refused since the last said)` : line);
    saidAt = at;
    left = 0;
  };
}

/**
 * An HTTP handler's throw (a bug, a SQLite write that fails) would end the
 * process, and every player's session: the request alone fails instead, a
 * 500, counted and logged as the hub's own (`Hub.failed`).
 */
export function guarded(hub: Hub, handler: http.RequestListener): http.RequestListener {
  return (req, res) => {
    try {
      handler(req, res);
    } catch (error) {
      hub.failed(error, undefined, `http ${req.url ?? "?"}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  };
}
