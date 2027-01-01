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
  macBytes,
} from "../protocol.js";
import { ENCODER } from "./bytes.js";
import { type Group, Conn, type Hunt, who } from "./conn.js";
import {
  AWAY_MS,
  HALL_ROOM,
  LINK_GROUP,
  LOADING_MS,
  MAX_GROUP_PER_ADDRESS,
  OUT,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { increment, decrement, remember } from "./maps.js";

/** The beacon's address as a peer: TEST-NET-1, which no player has and nothing answers. */
export const BEACON_IP = 0xc0000201;
/** And of the first hunter a full hall's place is held for (Groups.held). */
const HELD_IP = BEACON_IP + 1;

/** In PPSSPP's chat as "Guild Joined". */
export const BEACON_NAME = new Uint8Array(NICKNAME_LEN).map((_, i) => "Guild".charCodeAt(i) || 0);

/** What's known of a hunter out on a quest, whose disc says its name and languages in the hall alone. */
const huntOf = (hunt: Hunt): Hunt => {
  const { hallTaker, outAt, quest, weapon, lastQuest, huntingAt, hallName, languages } = hunt;
  return { hallTaker, outAt, quest, weapon, lastQuest, huntingAt, hallName, languages };
};
/** What's kept, with what its disc has said since. */
export const takeUp = (conn: Conn, hunt: Hunt) =>
  Object.assign(conn, hunt, {
    hallState: OUT,
    hallName: conn.hallName ?? hunt.hallName,
    languages: conn.languages ?? hunt.languages,
    quest: hunt.quest ?? conn.quest,
    weapon: conn.weapon ?? hunt.weapon,
    huntingAt: hunt.huntingAt ?? conn.huntingAt,
  });

const OFF_QUEST = {
  hallState: 0,
  ...{ hallTaker: undefined, outAt: undefined, quest: undefined, lastQuest: undefined },
  weapon: undefined,
  ...{ places: undefined, huntingAt: undefined, onItIf: undefined },
} satisfies Partial<Conn>;

/** ... kept while they're gone from their hall. */
export interface Away extends Hunt {
  /** Their hall's group (Group.key), and when they went. */
  group: string;
  at: number;
  mac: string;
  addrKey?: string;
  /** Their place in the hall is held for them (Groups.held), under this nickname. None in what an older release handed over. */
  rejoins?: boolean;
  nickname?: Uint8Array;
}

/**
 * The groups players are in, and joining and leaving them.
 */
export class Groups {
  groups = new Map<string, Group>();
  /** Those lost in the middle of a quest, for AWAY_MS: by MAC and name (who), as two players can share a MAC. */
  away = new Map<string, Away>();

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
    // A hall that's full with those it holds a place for: the disc counts its peers as it comes in,
    // and turns back. Where there's still room nobody is told, as the disc would wait to hear from them.
    // One who's back has theirs, their last login still there or not.
    const own = this.away.get(who(conn))?.group === key || !!this.lastLogin(conn, group);
    const held = group.hall >= 0 && !own ? this.held(key, conn) : [];
    const room = HALL_ROOM - group.members.size;
    if (room > 0 && held.length >= room)
      held.slice(0, room).forEach(({ mac, nickname }, k) => {
        this.hub.outbox.queue(conn, connectPacket(nickname, macBytes(mac), HELD_IP + k));
      });
    // The beacon, for any packet to it (link.ts, releases.ts and the rest) to reach it.
    if (text === LINK_GROUP && WHETSTONE_PRODUCT.test(conn.product!))
      this.hub.outbox.queue(conn, connectPacket(BEACON_NAME, BEACON_BSSID, BEACON_IP));
    // And in a hall, for its hall packets: only to a disc that hides it from the game.
    if (group.hall >= 0 && readsRoster(conn.product!))
      this.hub.outbox.queue(conn, connectPacket(BEACON_NAME, BEACON_BSSID, BEACON_IP));
    conn.scanOwed = false; // it has gone on without it
    conn.hallState = 0;
    this.welcomeBack(conn, group);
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
    if (conn.server === undefined) {
      this.hub.federation.tell({ t: "join", id: conn.id, group: text });
      // Not every server may have kept what's known of one who's back.
      if (conn.onItIf && conn.hallName)
        this.hub.federation.tell({
          t: "hall",
          ...this.hub.sessions.loginRef(conn),
          name: conn.hallName,
        });
    }
  }

  /** `itself`: its disc said so, as one does on its way back to the hall, or to join again. */
  leave(conn: Conn, itself = false): void {
    const group = conn.group;
    if (!group) return;
    if (conn.onItIf) takeUp(conn, conn.onItIf); // again, before its disc said a thing
    group.members.delete(conn);
    if (group.hall >= 0) decrement(this.hub.halls.hallHunters, group.game);
    this.hub.halls.rosters.delete(group.game);
    // Not by an older login on its MAC, nor as the link to its server is lost, where it may play on.
    const cutOff = conn.server !== undefined && !this.hub.federation.peers.has(conn.server);
    if (group.hall >= 0 && !cutOff) {
      const now = this.hub.sessions.users.get(conn.mac!);
      // A newer login of theirs that's in no group yet is on the way back to it.
      const newer = now !== conn && now?.group && who(now) === who(conn) ? now : undefined;
      if (newer && this.midHunt(conn)) {
        // That has the quest already, or will once its disc says so (welcomeBack): home, it's over.
        if (!newer.onItIf && newer.hallState !== OUT) this.hub.options.quests?.end(conn.mac!);
      } else if (this.midHunt(conn)) this.keep(conn, group.key, itself);
      // Nor as one that came and went while their last, on the quest, is there.
      else if (
        now === conn &&
        ![...group.members].some((m) => who(m) === who(conn) && this.midHunt(m))
      )
        this.hub.options.quests?.end(conn.mac!);
    } else if (cutOff && this.midHunt(conn) && this.hub.sessions.users.get(conn.mac!) === conn) {
      // Or it's down, and they come to another. They're on it only once their disc says so, or their server.
      this.putAway(conn, group.key);
      this.hub.options.quests?.lost(conn.mac!, who(conn), "was cut off with their server");
    }
    conn.group = undefined;
    Object.assign(conn, OFF_QUEST);
    conn.pactSocket = undefined;
    for (const peer of group.members) this.hub.outbox.queue(peer, disconnectPacket(conn.ip));
    if (group.members.size === 0) {
      this.groups.delete(group.key);
      this.forgetHunts(group.key);
    }
  }

  /**
   * In its quest, not on the way there: a party still loading goes without the one it lost, whose
   * game then has no quest to come back to. A disc that doesn't read the roster is left out, as it
   * wouldn't say it's in the hall with nobody there. Whether one has the rejoining isn't known:
   * without it they never come back, and their quest is over after AWAY_MS.
   */
  private midHunt(conn: Conn): boolean {
    if (conn.hallState !== OUT || !readsRoster(conn.product!)) return false;
    return conn.huntingAt !== undefined || this.hub.now() - (conn.outAt ?? -Infinity) >= LOADING_MS;
  }

  /** Every server does this for itself, of its own players and the others': one may come back to another. */
  private keep(conn: Conn, group: string, itself: boolean): void {
    this.putAway(conn, group);
    const how = itself ? "left the hall's group" : "lost their connection";
    this.hub.options.quests?.lost(conn.mac!, who(conn), how);
  }

  private putAway(conn: Conn, group: string): void {
    const was = {
      group,
      mac: conn.mac!,
      addrKey: conn.addrKey,
      at: this.hub.now(),
      rejoins: conn.rejoins,
      nickname: this.hub.identities.nickname(conn),
      ...huntOf(conn),
    };
    remember(this.away, who(conn), was, undefined, (name, oldest) => this.gone(name, oldest));
  }

  /**
   * One lost in the middle of a quest who joins the same hall again is on it still, once their disc
   * says it's out (Halls.inHall): it may be home, or out on another by then. Anywhere else their
   * quest is over. Their last login may still be there, not known to be dead yet. Another player on
   * the same MAC, who has another name, has no part in it.
   */
  private welcomeBack(conn: Conn, group: Group): void {
    const name = who(conn);
    const was = this.away.get(name);
    // Another's, with the same MAC (PPSSPP's extra windows) and nickname: theirs waits on.
    if (was && was.group !== group.key && was.addrKey !== conn.addrKey) return;
    this.away.delete(name);
    if (was && (was.group !== group.key || this.hub.now() - was.at >= AWAY_MS))
      this.gone(name, was);
    else if (was) {
      conn.onItIf = huntOf(was);
      conn.rejoins ||= was.rejoins; // its disc says so again only on the quest
      this.hub.options.quests?.back(conn.mac!, name);
    } else {
      const last = this.lastLogin(conn, group);
      if (last) conn.onItIf = huntOf(last);
      conn.rejoins ||= last?.rejoins;
    }
    conn.hallName ??= conn.onItIf?.hallName;
  }

  /** A hunter's other login in a hall, on the quest still and not known to be dead yet. */
  private lastLogin(conn: Conn, group: Group): Conn | undefined {
    if (group.hall < 0) return undefined;
    return [...group.members].filter((m) => who(m) === who(conn) && this.midHunt(m)).at(-1);
  }

  /**
   * The hunters a hall's place is held for, for AWAY_MS: lost in the middle of a quest with a disc
   * that gets them back into it. Without that they're home by the time they're back, as ever. Not
   * `but`'s own, nor one who's back as another login.
   */
  held(key: string, but?: Conn): (Away & { nickname: Uint8Array })[] {
    const there = new Set([...(this.groups.get(key)?.members ?? [])].map((m) => m.mac));
    if (but) there.add(but.mac);
    const held: (Away & { nickname: Uint8Array })[] = [];
    for (const was of this.away.values()) {
      const { group, rejoins, nickname, mac, at } = was;
      if (group !== key || !rejoins || !nickname || there.has(mac)) continue;
      if (this.hub.now() - at < AWAY_MS) held.push({ ...was, nickname });
    }
    return held;
  }

  /** Those lost who haven't come back in time (Hub.sweep). */
  sweepAway(now: number): void {
    for (const [name, was] of this.away) {
      if (now - was.at < AWAY_MS) continue;
      this.away.delete(name);
      this.gone(name, was);
    }
  }

  private gone(name: string, { mac, group }: Away): void {
    this.hub.halls.rosters.delete(group.slice(0, group.indexOf("/")));
    this.hub.options.quests?.gone(mac, name);
    if (!this.groups.has(group)) this.forgetHunts(group);
  }

  /** What's kept for a hall's hunts goes with its last hunter, but for one who may be back. */
  private forgetHunts(key: string): void {
    for (const { group } of this.away.values())
      if (group === key) return this.hub.options.pacts?.forgetVote(key);
    this.hub.options.pacts?.forget(key);
    this.hub.options.souls?.forget(key);
  }
}
