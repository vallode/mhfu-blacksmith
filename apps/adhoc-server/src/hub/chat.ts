import { FALLBACK_NAME } from "../link.js";
import { untagged } from "../names.js";
import { chatPacket } from "../protocol.js";
import { chatText, ENCODER, utf8Prefix } from "./bytes.js";
import { Conn } from "./conn.js";
import { SERVER_NAME } from "./constants.js";
import type { HubCore } from "./core.js";
import { remember } from "./maps.js";

/** Told to each of two players whose PPSSPPs share a MAC, once they're both linked or want one port. */
export const SHARED_MAC = chatText("Another PPSSPP here has your MAC: change it in Networking");

/** ... and each login once in this long. */
export const SHARED_MAC_EVERY_MS = 60 * 60 * 1000;

/** Formats `[<tag>] <raw>` into a 64-byte NUL-terminated chat message, keeping `[<tag>] ` intact. */
export function taggedChatMessage(raw: Uint8Array, tag: string): Uint8Array {
  const out = new Uint8Array(64);
  const prefix = ENCODER.encode(`[${tag}] `);
  const max = 63;
  if (prefix.length >= max) {
    const inner = utf8Prefix(ENCODER.encode(tag), max - 2);
    out[0] = 0x5b; // '['
    out.set(inner, 1);
    out[1 + inner.length] = 0x5d; // ']'
    return out;
  }
  const kept = utf8Prefix(raw, max - prefix.length);
  out.set(prefix);
  out.set(kept, prefix.length);
  return out;
}

/**
 * Chat: players' lines to their group, and the server's own to a player.
 */
export class Chat {
  /** When each player (MAC) was last welcomed, for `welcome`. */
  welcomed = new Map<string, number>();
  /** When each player (MAC) was last told their relay is off, for `relayHelp`. */
  relayHelped = new Map<string, number>();

  constructor(private readonly hub: HubCore) {}

  /** A login's chat line to the others in its group, this server's. */
  toGroup(conn: Conn, message: Uint8Array): void {
    for (const peer of conn.group?.members ?? [])
      if (peer !== conn)
        this.hub.outbox.queue(peer, chatPacket(message, this.hub.identities.nickname(conn)));
  }

  /** Chat payload for `conn`: `[<discord>] <text>` when proven and named, else `<text>`. */
  chatMessage(conn: Conn, raw: Uint8Array): Uint8Array {
    const discord = conn.hunter ? this.hub.identities.hunterOf(conn.hunter).discordName : undefined;
    // The display name is whatever its owner called themselves as they linked.
    if (discord && discord !== FALLBACK_NAME && this.hub.identities.mayUse(conn, discord))
      return taggedChatMessage(raw, discord);
    const out = new Uint8Array(64);
    out.set(untagged(raw));
    return out;
  }

  /** A chat line from Server. */
  say(conn: Conn, text: Uint8Array): void {
    if (conn.server === undefined) this.hub.outbox.queue(conn, chatPacket(text, SERVER_NAME));
    else this.hub.federation.tellOne(conn.server, { t: "say", id: conn.id, text });
  }

  /** A chat line from Server, once `everyMs` a player at most; `told` has when each last had it. */
  chatOnce(conn: Conn, text: string, told: Map<string, number>, everyMs: number): void {
    const now = this.hub.now();
    const last = told.get(conn.mac!);
    if (last !== undefined && now - last < everyMs) return;
    remember(told, conn.mac!, now, (at) => now - at >= everyMs);
    this.say(conn, chatText(text));
  }

  /** Tells a player another has their MAC, once in SHARED_MAC_EVERY_MS a login. */
  sayShared(login: Conn): void {
    const now = this.hub.now();
    if (login.sharedAt !== undefined && now - login.sharedAt < SHARED_MAC_EVERY_MS) return;
    login.sharedAt = now;
    this.say(login, SHARED_MAC);
  }
}
