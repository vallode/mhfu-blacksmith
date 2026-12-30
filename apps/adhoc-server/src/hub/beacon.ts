import { isEventsPacket, EVENTS_PER_SECOND } from "../events.js";
import { nicknameName, readsRoster, ROSTER_ASKS_PER_SECOND, rosterPackets } from "../hall.js";
import { HUNT } from "../hunts.js";
import { LINK_MAGIC, HELLO, PROOF, ENTER } from "../link.js";
import { isMarksAsk, MARKS_ASK_GAP_MS, askedMacs, macHex } from "../marks.js";
import { isPact, readPact } from "../pacts.js";
import { BEACON_BSSID, gameKey, HUB_GROUP } from "../protocol.js";
import { isQuestPacket } from "../quest-log.js";
import { isReleaseAsk } from "../releases.js";
import { PINGS_PER_SECOND, readPing, type Told, toldNow, pingsPacket } from "../signal.js";
import { isSoul, readSoul } from "../souls.js";
import { type Group, Conn, who } from "./conn.js";
import {
  PACTS_PER_SECOND,
  SOULS_PER_SECOND,
  HUNTS_PER_SECOND,
  LINKS_PER_SECOND,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { questTaker } from "./halls.js";

/** Where a player in a group last sent a PACT or SOUL from: of those on a shared MAC, one that has. */
export function pactSocketOf(group: Group, mac: string): Conn["pactSocket"] {
  for (const m of group.members) if (m.mac === mac && m.pactSocket) return m.pactSocket;
  return undefined;
}

/** A packet by which a player proves or links their hunter (link.ts). */
export function isLinkAsk(payload: Uint8Array): boolean {
  if (payload.length < 5) return false;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  const type = payload[4];
  return view.getUint32(0, true) === LINK_MAGIC && [HELLO, PROOF, ENTER].includes(type!);
}

/**
 * What a player sends the server itself, by way of the beacon: linking, marks, pacts, Soullink,
 * event quests, release notices and pings.
 */
export class Beacon {
  constructor(private readonly hub: HubCore) {}

  /** What a player sent the server itself, but pings and a hall's packets; at the home server, of any server's players. */
  toBeacon(conn: Conn, dport: number, payload: Uint8Array): void {
    // Told apart by what they hold, not their port: a player's offset may not be known yet. With no
    // event quests on the hub, types 13 and 15 are the linker's like any other.
    if (this.hub.options.events && isEventsPacket(payload)) this.eventQuests(conn, dport, payload);
    else if (this.hub.options.releases && isReleaseAsk(payload)) this.release(conn, dport, payload);
    else if (isPact(payload)) this.pact(conn, dport, payload);
    else if (isSoul(payload)) this.soul(conn, dport, payload);
    else if (isQuestPacket(payload)) this.quest(conn, payload);
    else if (this.hub.options.linker) this.link(conn, dport, payload);
  }

  /** What a disc in a hall says of its quest (quest-log.ts): only for the log. */
  private quest(conn: Conn, payload: Uint8Array): void {
    const ctl = this.hub.sessions.voiceOf(conn);
    if (!ctl?.group || ctl.group.hall < 0 || this.hub.sessions.users.get(ctl.mac!) !== ctl) return;
    this.hub.options.quests?.packet(ctl.mac!, who(ctl), ctl.group.text, payload);
  }

  /**
   * An event quest packet (events.ts): answered from the beacon, at most
   * EVENTS_PER_SECOND asked a second a player (its login, by MAC), however
   * many PDP connections it has.
   */
  private eventQuests(conn: Conn, port: number, payload: Uint8Array): void {
    const events = this.hub.options.events;
    if (!events || conn.closed) return;
    const who = this.hub.sessions.voiceOf(conn) ?? conn;
    const second = Math.floor(this.hub.now() / 1000);
    if (who.eventsSecond !== second) {
      who.eventsSecond = second;
      who.eventsAsked = 0;
    }
    // Every packet counts, answered or not: each costs a lookup.
    if (who.eventsAsked! >= EVENTS_PER_SECOND) return;
    who.eventsAsked!++;
    const reply = events.answer(payload);
    if (!reply) return;
    this.hub.outbox.datagram(BEACON_BSSID, port, conn, reply);
  }

  /**
   * A RELEASE_ASK (releases.ts): answered from the beacon when a newer
   * Whetstone is out, once a second a player at most (the disc asks a few
   * times as Online comes on).
   */
  private release(conn: Conn, port: number, payload: Uint8Array): void {
    if (conn.closed) return;
    const who = this.hub.sessions.voiceOf(conn) ?? conn;
    const now = this.hub.now();
    if (who.releaseAt !== undefined && now - who.releaseAt < 1000) return;
    who.releaseAt = now;
    const reply = this.hub.options.releases!.answer(payload);
    if (reply) this.hub.outbox.datagram(BEACON_BSSID, port, conn, reply);
  }

  /**
   * A PACT from a player's pact socket (pacts.ts): in a hall, the vote's
   * state back to it, and to every voter when it changed.
   */
  private pact(conn: Conn, port: number, payload: Uint8Array): void {
    const pacts = this.hub.options.pacts;
    const ctl = this.hub.sessions.voiceOf(conn);
    const group = ctl?.group;
    const ask = readPact(payload);
    if (!pacts || !ctl || !group || group.hall < 0 || !ask) return;
    const second = Math.floor(this.hub.now() / 1000);
    if (ctl.pactsSecond !== second) {
      ctl.pactsSecond = second;
      ctl.pactsAsked = 0;
    }
    if (ctl.pactsAsked! >= PACTS_PER_SECOND) return;
    ctl.pactsAsked!++;
    ctl.pactSocket = { conn, port };
    const members = [...group.members].map((m) => ({
      mac: m.mac!,
      state: m.hallState,
      name: m.hallName ?? nicknameName(this.hub.identities.nickname(m)),
    }));
    const answer = pacts.ask(group.key, members, ctl.mac!, ask, questTaker(group.members));
    if (!answer) return;
    if (answer.news) {
      const names = new Map([...group.members].map((m) => [m.mac!, who(m)]));
      const news = answer.news.replace(/\b[0-9a-f]{12}\b/g, (mac) => names.get(mac) ?? mac);
      this.hub.options.log?.(`pact ${group.text} quest ${ask.quest}: ${news}`);
    }
    for (const mac of answer.to) {
      const socket = pactSocketOf(group, mac);
      if (socket && !socket.conn.closed)
        this.hub.outbox.datagram(BEACON_BSSID, socket.port, socket.conn, answer.packet);
    }
  }

  /**
   * A SOUL from a player's pact socket (souls.ts): in a hall, the shared
   * health back to it, and to every hunter on the quest when it changed.
   */
  private soul(conn: Conn, port: number, payload: Uint8Array): void {
    const souls = this.hub.options.souls;
    const ctl = this.hub.sessions.voiceOf(conn);
    const group = ctl?.group;
    const ask = readSoul(payload);
    if (!souls || !ctl || !group || group.hall < 0 || !ask) return;
    const second = Math.floor(this.hub.now() / 1000);
    if (ctl.soulsSecond !== second) {
      ctl.soulsSecond = second;
      ctl.soulsAsked = 0;
    }
    if (ctl.soulsAsked! >= SOULS_PER_SECOND) return;
    ctl.soulsAsked!++;
    ctl.pactSocket = { conn, port };
    const answer = souls.ask(group.key, ctl.mac!, ask);
    if (!answer) return;
    for (const { mac, packet } of answer.to) {
      const socket = pactSocketOf(group, mac);
      if (socket && !socket.conn.closed)
        this.hub.outbox.datagram(BEACON_BSSID, socket.port, socket.conn, packet);
    }
  }

  /**
   * A PING from a player's signal socket (signal.ts): its round trip kept,
   * and PINGS back at once, with its hall's other members' round trips and
   * how many hunters the halls have.
   */
  ping(conn: Conn, port: number, payload: Uint8Array): void {
    const ctl = this.hub.sessions.loginOf(conn);
    if (!ctl || conn.closed) return;
    const voice = this.hub.sessions.voiceOf(conn);
    const asker = voice ?? conn;
    const now = this.hub.now();
    const second = Math.floor(now / 1000);
    if (asker.pingSecond !== second) {
      asker.pingSecond = second;
      asker.pingsAsked = 0;
    }
    if (asker.pingsAsked! >= PINGS_PER_SECOND) return;
    asker.pingsAsked!++;
    const { stamp, ms } = readPing(payload);
    if (voice && ms !== undefined) {
      ctl.told = { ms, at: now };
      if ((ctl.group?.hall ?? -1) >= 0)
        this.hub.federation.tell({ t: "told", ...this.hub.sessions.loginRef(ctl), ms });
    }
    const members: Told[] = [];
    const group = ctl.group;
    if (group && group.hall >= 0) {
      for (const m of group.members) {
        if (m === ctl || !m.told || !m.macRaw) continue;
        // To another server's hunter it's also the way between the two.
        const between = m.server === undefined ? 0 : (this.hub.options.peers?.rtt(m.server) ?? 0);
        const ms = toldNow({ ...m.told, ms: m.told.ms + Math.round(between) }, now);
        members.push({ mac: m.macRaw, ms });
      }
    }
    this.hub.outbox.datagram(
      BEACON_BSSID,
      port,
      conn,
      pingsPacket(stamp, members, this.hub.halls.inHalls(ctl)),
    );
    // Now, not with the next write batch: the disc times the answer.
    this.hub.outbox.flush(conn);
  }

  /** A ROSTER_ASK (hall.ts): who's in the halls, to a disc in one, which can't scan for it. */
  rosterAsked(conn: Conn, port: number, payload: Uint8Array): void {
    const ctl = this.hub.sessions.loginOf(conn);
    if (!ctl || conn.closed || (ctl.group?.hall ?? -1) < 0 || !readsRoster(ctl.product!)) return;
    const asker = this.hub.sessions.voiceOf(conn) ?? conn;
    const second = Math.floor(this.hub.now() / 1000);
    if (asker.rosterSecond !== second) {
      asker.rosterSecond = second;
      asker.rostersAsked = 0;
    }
    if (asker.rostersAsked! >= ROSTER_ASKS_PER_SECOND) return;
    asker.rostersAsked!++;
    const { hunters, parties } = this.hub.halls.roster(gameKey(ctl.product!));
    for (const part of rosterPackets(payload, [...hunters, ...parties]))
      this.hub.outbox.datagram(BEACON_BSSID, port, conn, part);
  }

  /** A link packet from a player's PDP socket: link.ts answers from the beacon. */
  private link(conn: Conn, port: number, payload: Uint8Array): void {
    const ctl = this.hub.sessions.loginOf(conn);
    if (isMarksAsk(payload)) {
      // The marks of the group's members asked about (all of a hall's, with no body), their
      // proven hunters looked up; in the village, only those named; nothing elsewhere.
      const group = ctl?.group;
      // At most one answer a MARKS_ASK_GAP_MS a connection: each looks its members up.
      const now = this.hub.now();
      if (conn.marksAt !== undefined && now - conn.marksAt < MARKS_ASK_GAP_MS) return;
      const asked = askedMacs(payload);
      if (asked === null || !this.hub.options.marks || !group || conn.closed) return;
      if (group.hall < 0 && !(group.text === HUB_GROUP && asked?.size)) return;
      conn.marksAt = now;
      const members = [];
      for (const m of group.members) {
        if (!asked || asked.has(macHex(m.macRaw!)))
          members.push({ mac: m.macRaw!, hunter: m.hunter });
      }
      this.hub.outbox.datagram(BEACON_BSSID, port, conn, this.hub.options.marks.packet(members));
      return;
    }
    const voice = this.hub.sessions.voiceOf(conn);
    if (this.tooManyLinks(voice ?? conn, payload[4] === HUNT)) return;
    const answer = this.hub.options.linker!.packet(
      { mac: conn.macRaw!, addr: conn.addr, hunter: (voice ?? conn).hunter },
      payload,
    );
    for (const reply of answer.replies) {
      if (!conn.closed) this.hub.outbox.datagram(BEACON_BSSID, port, conn, reply);
    }
    if (!answer.hunter || !ctl) return;
    if (!voice) {
      // From another address than the login's. The proof is this socket's, and the login's only
      // while nothing says who that is: a carrier may give each connection its own address, and
      // then none ever comes from the login's.
      conn.hunter = answer.hunter;
      this.hub.identities.proofs++;
      const known = ctl.hunter ?? this.hub.identities.vouchedHunter(ctl);
      if (ctl.relayHere || (known !== undefined && known !== answer.hunter)) return;
    }
    this.hub.identities.prove(ctl, answer.hunter);
    // An older login on the same MAC is still open with another hunter: two PPSSPPs that share
    // a MAC, which the relay can't tell apart (the newer one takes the other's packets).
    for (const other of this.hub.sessions.logins.get(ctl.mac!) ?? []) {
      if (other === ctl) continue;
      if (!other.hunter || other.hunter === answer.hunter) continue;
      this.hub.chat.sayShared(other);
      this.hub.chat.sayShared(ctl);
    }
  }

  /** Counts a link packet against its player's LINKS_PER_SECOND, or HUNTS_PER_SECOND; whether it's past it. */
  private tooManyLinks(login: Conn, hunt: boolean): boolean {
    const second = Math.floor(this.hub.now() / 1000);
    if (login.linksSecond !== second) {
      login.linksSecond = second;
      login.linksAsked = 0;
      login.huntsAsked = 0;
    }
    if (hunt) return ++login.huntsAsked! > HUNTS_PER_SECOND;
    return ++login.linksAsked! > LINKS_PER_SECOND;
  }
}
