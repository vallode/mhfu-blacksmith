import { hallIndex, readsRoster } from "../hall.js";
import {
  NICKNAME_LEN,
  gameKey,
  GROUP_LEN,
  groupBssid,
  HUB_GROUP,
  connectPacket,
  HUB_NAME,
  HUB_MAC,
  HUB_IP,
  WHETSTONE_PRODUCT,
  BEACON_BSSID,
  bssidPacket,
  disconnectPacket,
} from "../protocol.js";
import { ENCODER } from "./bytes.js";
import { type Group, Conn, who } from "./conn.js";
import { MAX_GROUP_PER_ADDRESS, LINK_GROUP } from "./constants.js";
import type { HubCore } from "./core.js";
import { increment, decrement } from "./maps.js";

/** The beacon's address as a peer: TEST-NET-1, which no player has and nothing answers. */
export const BEACON_IP = 0xc0000201;

/** In PPSSPP's chat as "Guild Joined". */
export const BEACON_NAME = new Uint8Array(NICKNAME_LEN).map((_, i) => "Guild".charCodeAt(i) || 0);

/**
 * The groups players are in, and joining and leaving them.
 */
export class Groups {
  groups = new Map<string, Group>();

  constructor(private readonly hub: HubCore) {}

  /** Whether a group has all the players of a login's address it may (MAX_GROUP_PER_ADDRESS). */
  crowded(conn: Conn, text: string): boolean {
    if (conn.addrKey === undefined) return false;
    let here = 0;
    for (const m of this.groups.get(`${gameKey(conn.product!)}/${text}`)?.members ?? [])
      if (m.addrKey === conn.addrKey) here++;
    return here >= MAX_GROUP_PER_ADDRESS;
  }

  /** Puts a login in a group; `already` if it was there before its server linked with this one. */
  join(conn: Conn, text: string, already = false): void {
    const game = gameKey(conn.product!);
    const key = `${game}/${text}`;
    let group = this.groups.get(key);
    if (!group) {
      const name = new Uint8Array(GROUP_LEN);
      name.set(ENCODER.encode(text).subarray(0, GROUP_LEN));
      group = {
        key,
        game,
        name,
        text,
        bssid: groupBssid(key),
        members: new Set(),
        hall: hallIndex(text),
      };
      this.groups.set(key, group);
    }
    const village = group.text === HUB_GROUP;
    // The hub first, as if it was there before anyone; it never leaves.
    if (village) this.hub.outbox.queue(conn, connectPacket(HUB_NAME, HUB_MAC, HUB_IP));
    // PPSSPP's chat says "<name> Joined" for each peer it's told of, so in the village nobody is
    // told of those already there. A disc that reads the roster sends only to the hub and the
    // beacon there, and PPSSPP's relay mode takes datagrams from anyone. An older disc sends to each peer.
    const quiet = (to: Conn) => village && readsRoster(to.product!);
    for (const peer of group.members) {
      if (!already || !quiet(peer))
        this.hub.outbox.queue(
          peer,
          connectPacket(this.hub.identities.nickname(conn), conn.macRaw!, conn.ip),
        );
      if (!quiet(conn))
        this.hub.outbox.queue(
          conn,
          connectPacket(this.hub.identities.nickname(peer), peer.macRaw!, peer.ip),
        );
    }
    // The beacon, for any packet to it (link.ts, releases.ts and the rest) to reach it.
    if (text === LINK_GROUP && WHETSTONE_PRODUCT.test(conn.product!))
      this.hub.outbox.queue(conn, connectPacket(BEACON_NAME, BEACON_BSSID, BEACON_IP));
    // And in a hall, for its hall packets: only to a disc that hides it from the game.
    if (group.hall >= 0 && readsRoster(conn.product!))
      this.hub.outbox.queue(conn, connectPacket(BEACON_NAME, BEACON_BSSID, BEACON_IP));
    conn.scanOwed = false; // it has gone on without it
    conn.hallState = 0;
    group.members.add(conn);
    if (group.hall >= 0) increment(this.hub.halls.hallHunters, game);
    this.hub.halls.rosters.delete(game);
    conn.group = group;
    if (village) this.hub.offsets.reoffset(conn); // the ghosts' socket may be open already: it's known as theirs now
    conn.groupAt = this.hub.now();
    if (conn.server === undefined)
      this.hub.journal.logSession(
        conn,
        () => `join ${who(conn)} ${text} (${group.members.size} in it)`,
      );
    this.hub.outbox.queue(conn, bssidPacket(group.bssid));
    if (conn.server === undefined)
      this.hub.federation.tell({ t: "join", id: conn.id, group: text });
  }

  leave(conn: Conn): void {
    const group = conn.group;
    if (!group) return;
    group.members.delete(conn);
    if (group.hall >= 0) decrement(this.hub.halls.hallHunters, group.game);
    this.hub.halls.rosters.delete(group.game);
    // Not by an older login on its MAC, nor as the link to its server is lost, where it plays on.
    const cutOff = conn.server !== undefined && !this.hub.federation.peers.has(conn.server);
    if (group.hall >= 0 && this.hub.sessions.users.get(conn.mac!) === conn && !cutOff)
      this.hub.options.quests?.end(conn.mac!);
    conn.group = undefined;
    // Out on a quest too: one whose connection drops doesn't come back to its hall or its quest.
    conn.hallState = 0;
    conn.hallTaker = undefined;
    conn.outAt = undefined;
    conn.quest = undefined;
    conn.lastQuest = undefined;
    conn.places = undefined;
    conn.huntingAt = undefined;
    conn.pactSocket = undefined;
    for (const peer of group.members) this.hub.outbox.queue(peer, disconnectPacket(conn.ip));
    if (group.members.size === 0) {
      this.groups.delete(group.key);
      this.hub.options.pacts?.forget(group.key);
      this.hub.options.souls?.forget(group.key);
    }
  }
}
