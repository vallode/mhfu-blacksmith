/**
 * Mossie's API for linking (link.ts), on the status port beside
 * /status. Every request is signed with a secret the bot and the server
 * share (`LINK_SECRET`): the header
 *
 *   X-Link-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>\n<METHOD>\n<path>\n<body>")>
 *
 * refused when it doesn't match or is more than MAX_SKEW_S off. The secret
 * never crosses the wire, so this holds over plain HTTP; what's sent can be
 * read on the way, which is a Discord ID, a display name, an interaction
 * token that lasts 15 minutes and the buttons. A `/link` request is answered
 * once (its Discord token is unique per click): the server remembers each
 * signature while it would still verify (`Replays`), unless it failed with a
 * 5xx. What it remembers goes with the process.
 *
 *   POST /link    {discordId, discordName, token}  → {buttons, expiresAt}
 *   POST /unlink  {discordId, hunterId}            → {removed}
 *   POST /hunters {discordId}                      → {hunters: [{id, name, linkedAt, lastSeen}]}
 *   POST /marks   {discordId, show?}               → {linked, marks, shown, changed?}
 *
 * /marks (marks.ts): the account's marks and the one its hunters show; with
 * `show`, a mark it has, or 0 for none, to show from now on (`changed` false
 * when it doesn't have that mark).
 *
 * and live.ts's /linked, /online and /presence, for live roles, and
 * ping.ts's /ping, which server.ts answers itself as it waits on `ss`.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { Linker } from "./link.js";
import type { Marks } from "./marks.js";
import { LIVE_PATHS, handleLive, type Live } from "./live.js";

export const SIGNATURE_HEADER = "x-link-signature";
export const MAX_SKEW_S = 60;
/** The largest body the API reads. */
export const MAX_BODY = 4096;
/** The most signatures `Replays` remembers; past that the oldest goes. */
export const MAX_REPLAYS = 4096;

const SIGNATURE = /^t=(\d+),v1=([0-9a-f]{64})$/;
/** A Discord interaction token, as it goes into the webhook's path: nothing that leads elsewhere. */
const TOKEN = /^(?!\.{1,2}$)[A-Za-z0-9._=-]{1,1000}$/;

const OWN_PATHS = new Set(["/link", "/unlink", "/hunters", "/marks"]);
/** The paths `handleApi` answers. LIVE_PATHS is read when asked, so live.ts can import from here. */
export const API_PATHS = {
  has: (path: string): boolean => OWN_PATHS.has(path) || LIVE_PATHS.has(path),
};

export function sign(
  secret: string,
  t: number,
  method: string,
  path: string,
  body: string,
): string {
  const mac = createHmac("sha256", secret)
    .update(`${t}\n${method}\n${path}\n${body}`)
    .digest("hex");
  return `t=${t},v1=${mac}`;
}

export function verify(
  secret: string,
  header: string | undefined,
  method: string,
  path: string,
  body: string,
  nowS: number,
): boolean {
  const m = SIGNATURE.exec(header ?? "");
  if (!m) return false;
  const t = Number(m[1]);
  if (Math.abs(nowS - t) > MAX_SKEW_S) return false;
  const want = Buffer.from(sign(secret, t, method, path, body).slice(-64), "hex");
  return timingSafeEqual(want, Buffer.from(m[2]!, "hex"));
}

/**
 * The signatures already answered, so a request read on the way can't be sent
 * again within the skew `verify` allows: at most 2 * MAX_SKEW_S. Only ones
 * that have passed `verify` belong here.
 */
export class Replays {
  /** Each MAC, and the last second its request still verifies. */
  private readonly seen = new Map<string, number>();

  constructor(private readonly max = MAX_REPLAYS) {}

  get size(): number {
    return this.seen.size;
  }

  /** Remembers `header`'s signature; false if it's remembered already, or isn't one. */
  take(header: string, nowS: number): boolean {
    const m = SIGNATURE.exec(header);
    if (!m) return false;
    for (const [mac, last] of this.seen) if (last < nowS) this.seen.delete(mac);
    if (this.seen.has(m[2]!)) return false;
    if (this.seen.size >= this.max) this.seen.delete(this.seen.keys().next().value!);
    this.seen.set(m[2]!, Number(m[1]) + MAX_SKEW_S);
    return true;
  }

  /** Lets `header` be sent again: its request failed. */
  forget(header: string): void {
    const m = SIGNATURE.exec(header);
    if (m) this.seen.delete(m[2]!);
  }
}

export interface ApiReply {
  status: number;
  json?: unknown;
}

/** A Discord ID. */
export const isId = (v: unknown): v is string => typeof v === "string" && /^\d{1,24}$/.test(v);
const isText = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;

/** A request's body as JSON; undefined when it isn't, or isn't an object. */
export function parseJsonObject(body: string): Record<string, unknown> | undefined {
  try {
    const input = JSON.parse(body) as unknown;
    return input && typeof input === "object" ? (input as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** A request that has passed `verify`. */
export function handleApi(
  linker: Linker,
  path: string,
  body: string,
  live?: Live,
  marks?: Marks,
): ApiReply {
  const input = parseJsonObject(body);
  if (!input) return { status: 400, json: { error: "not JSON" } };
  if (LIVE_PATHS.has(path)) return live ? handleLive(live, path, input) : { status: 404 };
  if (!isId(input.discordId)) return { status: 400, json: { error: "discordId" } };
  switch (path) {
    case "/link": {
      if (!isText(input.discordName, 100)) return { status: 400, json: { error: "discordName" } };
      if (typeof input.token !== "string" || !TOKEN.test(input.token))
        return { status: 400, json: { error: "token" } };
      const started = linker.start(input.discordId, input.discordName, input.token);
      return started ? { status: 200, json: started } : { status: 503, json: { error: "busy" } };
    }
    case "/unlink": {
      if (typeof input.hunterId !== "string" || !/^[0-9a-f]{32}$/.test(input.hunterId))
        return { status: 400, json: { error: "hunterId" } };
      return { status: 200, json: { removed: linker.unlink(input.discordId, input.hunterId) } };
    }
    case "/hunters":
      return {
        status: 200,
        json: {
          hunters: linker.hunters(input.discordId).map((r) => ({
            id: r.id,
            name: r.saveName,
            linkedAt: r.linkedAt,
            lastSeen: r.lastSeen,
          })),
        },
      };
    case "/marks": {
      if (!marks) return { status: 404 };
      const show = input.show;
      if (
        show !== undefined &&
        !(Number.isInteger(show) && (show as number) >= 0 && (show as number) < 256)
      )
        return { status: 400, json: { error: "show" } };
      // The bot saw the Playtester role on them: before `show`, which may pick the mark it gives.
      if (input.playtester === true) marks.playtester(input.discordId);
      // A moderator rewarded their bug report.
      if (input.bugHunter === true) marks.bugHunter(input.discordId);
      const changed = show === undefined ? undefined : marks.show(input.discordId, show as number);
      return {
        status: 200,
        json: {
          linked: linker.hunters(input.discordId).length > 0,
          marks: marks.marksOf(input.discordId),
          shown: marks.shownBy(input.discordId),
          ...(changed === undefined ? {} : { changed }),
        },
      };
    }
    default:
      return { status: 404 };
  }
}
