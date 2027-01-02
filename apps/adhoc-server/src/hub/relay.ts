import { ghostKind, OPAQUE, V1, STATE, readGhost } from "../ghost.js";
import { HALL_PORT, isHallMove, isRosterAsk, rejoinPacket } from "../hall.js";
import { readLanguages } from "../languages.js";
import { isPact } from "../pacts.js";
import { gamePort } from "../ports.js";
import {
  INIT_SIZE,
  macKey,
  macNumber,
  INIT_PTP_LISTEN,
  INIT_PDP,
  INIT_PDP_UNRELIABLE,
  INIT_PTP_CONNECT,
  INIT_PTP_ACCEPT,
  PDP_HEADER,
  PDP_BLOCK_MAX,
  HUB_NUMBER,
  BROADCAST_NUMBER,
  HUB_GROUP,
} from "../protocol.js";
import { isQuestPacket } from "../quest-log.js";
import { isPing } from "../signal.js";
import { isLinkAsk } from "./beacon.js";
import { withoutDatagrams, initType, initPort, isPdp, EMPTY, pdpSize } from "./bytes.js";
import { Conn, macKeyAt, who, ownAddress } from "./conn.js";
import {
  IN_USE,
  DEFAULT_LIMITS,
  PDP_PACKETS,
  PDP_BYTES,
  PDP_ADDRESS_SHARE,
  MAX_BROADCAST_CHARGE,
  BEACON_NUMBER,
  PLACE_SIZE,
  PLACE_PORT,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { decrement } from "./maps.js";
import { full, fill } from "./rate.js";

/**
 * PDP sockets one player (MAC) may have held past the init limit for a
 * login that hasn't come (Relay.hold); a newer one takes the oldest's place.
 * Under the relay sockets it may have logged in (DEFAULT_LIMITS.perMac).
 */
export const HELD_PER_MAC = 8;

/**
 * ... and one address, and everyone: past these, one isn't held but
 * dropped (a client names any MAC it likes). Enough for a carrier's NAT
 * with several players back from the background at once.
 */
export const HELD_PER_IP = 64;

export const HELD_MAX = 1000;

/** What a relay socket may have sent that nothing is reading yet: a PTP connect's bytes before its accept. */
export const PTP_EARLY_MAX = 64 * 1024;

/**
 * aemu_postoffice's relay protocol: a relay socket's init, the ones held for their player's login,
 * and the datagrams PDP sockets send.
 */
export class Relay {
  /** Relay sockets whose init came before their player's control login, by MAC. */
  waiting = new Map<string, Set<Conn>>();
  /** Relay sockets held past the init limit for their player's login (Relay.hold): their datagrams are let go. */
  held = new Set<Conn>();
  heldPerIp = new Map<string, number>();
  /** Players the datagram being handled has gone to, for what it costs its sender. */
  copies = 0;

  constructor(private readonly hub: HubCore) {}

  awaitInit(conn: Conn, ms: number): void {
    conn.initTimer = this.hub.setTimer(() => {
      conn.initTimer = undefined;
      if (conn.closed || conn.mode !== "init") return;
      if (!conn.waitingFor) this.hub.kick(conn, "no init");
      else this.hold(conn);
    }, ms);
  }

  /** Finds it again by the player it's `waitingFor`. */
  awaitLogin(conn: Conn): void {
    let sockets = this.waiting.get(conn.waitingFor!);
    if (!sockets) this.waiting.set(conn.waitingFor!, (sockets = new Set()));
    sockets.add(conn);
  }

  /** Lets in the relay sockets that wait for this player's login; not another address's, which wait for its own. */
  letIn(mac: string): void {
    const waiting = this.waiting.get(mac);
    if (!waiting) return;
    for (const socket of [...waiting]) {
      if (!this.hub.sessions.loginFrom(mac, socket.addrKey)) continue;
      waiting.delete(socket);
      if (!waiting.size && this.waiting.get(mac) === waiting) this.waiting.delete(mac);
      socket.waitingFor = undefined;
      this.unhold(socket);
      if (!socket.closed) this.po(socket);
    }
  }

  po(conn: Conn): void {
    if (conn.mode === "init") {
      if (conn.inbuf.length < INIT_SIZE) return;
      // As the stock relay's strict mode, only a player the control server has logged in; but
      // the stock relay waits for a login that is on its way, and so do we, within the init limit.
      const wanted = macKey(conn.inbuf, 4);
      // One from an address that isn't the player's (relaysFor), such as that of another who shared the
      // MAC and logged out, waits for a login of its own.
      if (!this.hub.sessions.loginFrom(wanted, conn.addrKey)) {
        if (this.held.has(conn)) {
          // Its datagrams reach nobody without a login, nor are they news by the time one comes.
          const kept = withoutDatagrams(conn.inbuf);
          if (!kept) return this.hub.kick(conn, "datagram too big");
          conn.inbuf = kept;
          return;
        }
        if (conn.inbuf.length > PTP_EARLY_MAX) return this.hub.kick(conn, "too much before login");
        if (conn.waitingFor) return;
        // A PDP socket PPSSPP opened again on the same port takes the place of a held one
        // before, which it has given up on; not one from another address, nor one still in
        // its init limit (a shared MAC: two PPSSPPs logging in at once).
        const type = initType(conn.inbuf);
        const port = initPort(conn.inbuf);
        if (isPdp(type))
          for (const old of this.waiting.get(wanted) ?? [])
            if (
              this.held.has(old) &&
              old.addrKey === conn.addrKey &&
              initType(old.inbuf) === type &&
              initPort(old.inbuf) === port
            )
              this.hub.kick(old, "replaced");
        conn.waitingFor = wanted;
        this.awaitLogin(conn);
        return;
      }
      const init = conn.inbuf.subarray(0, INIT_SIZE);
      conn.inbuf = conn.inbuf.subarray(INIT_SIZE);
      const view = new DataView(init.buffer, init.byteOffset, INIT_SIZE);
      const type = initType(init);
      this.hub.registry.setMac(conn, wanted);
      conn.port = initPort(init);
      conn.dmac = macKey(init, 14);
      conn.dport = view.getUint16(22, true);
      conn.dmacNum = macNumber(init, 14);
      if (conn.initTimer !== undefined) this.hub.clearTimer(conn.initTimer);
      conn.initTimer = undefined;
      const key = `${wanted}:${conn.port}`;
      const replaces = isPdp(type)
        ? this.hub.seats.pdps.get(conn.macNum)?.get(conn.port)
        : type === INIT_PTP_LISTEN
          ? this.hub.seats.listeners.get(key)
          : undefined;
      const kept =
        replaces !== undefined &&
        (replaces.server !== undefined
          ? this.hub.seats.stays(replaces, conn, true)
          : this.hub.seats.keeps(replaces, conn));
      if (kept && !isPdp(type)) return this.hub.kick(conn, IN_USE);
      // Opened again, as PPSSPP does with one it has given up on.
      if (isPdp(type))
        for (const old of [...(this.hub.seats.rivals.get(wanted) ?? [])])
          if (old.port === conn.port && old.addrKey === conn.addrKey)
            this.hub.kick(old, "replaced");
      const place = macKeyAt(conn);
      const sockets = (this.hub.registry.perMac.get(place) ?? 0) + 1;
      // One that takes the place of one the player already has needs no room.
      const instead = replaces !== undefined && !kept && replaces.addrKey === conn.addrKey;
      if (sockets > (this.hub.options.limits ?? DEFAULT_LIMITS).perMac && !instead)
        return this.hub.kick(conn, "too many sockets for one player");
      this.hub.registry.perMac.set(place, sockets);
      conn.counted = true;
      this.hub.registry.number(conn);
      // The first says PPSSPP's relay is on: without it no ghost or link packet reaches us.
      const ctl = this.hub.sessions.loginOf(conn);
      if (ctl) ctl.noRelay = false;
      this.hub.chat.relayHelped.delete(wanted);
      if (ctl && ctl.relaySockets++ === 0)
        this.hub.journal.logSession(
          ctl,
          () => `relay ${who(ctl)}: first socket, port ${conn.port}`,
        );
      this.hub.sessions.noteRelay(conn);
      switch (type) {
        case INIT_PDP:
        case INIT_PDP_UNRELIABLE:
          if (kept) this.hub.seats.rival(conn);
          else this.hub.seats.seat(conn);
          break;
        case INIT_PTP_LISTEN: {
          const old = this.hub.seats.listeners.get(key);
          conn.since = this.hub.seats.sinceOf(conn, old);
          this.hub.seats.replace(this.hub.seats.listeners, key, conn);
          conn.mode = "listen";
          this.hub.federation.tell({ t: "socket", ...this.hub.federation.socketOfConn(conn) });
          break;
        }
        case INIT_PTP_CONNECT:
          conn.mode = "connect";
          this.hub.ptp.ptpConnect(conn);
          if (conn.closed) return;
          break; // bytes sent with the init count against the early limit below
        case INIT_PTP_ACCEPT:
          this.hub.ptp.ptpAccept(conn);
          break;
        default:
          return this.hub.kick(conn, `bad init type ${type}`);
      }
    }
    if (conn.mode === "pdp" || conn.mode === "rival") this.pdp(conn);
    else if (conn.mode === "listen")
      conn.inbuf = EMPTY; // a listener has nothing to say
    else if (conn.mode === "connect" && conn.inbuf.length > PTP_EARLY_MAX)
      return this.hub.kick(conn, "too much before accept");
    else if (conn.mode === "ptp" && conn.peer && conn.inbuf.length) {
      // PTP data goes through as it came: the client frames its blocks.
      this.hub.outbox.queue(conn.peer, conn.inbuf);
      conn.inbuf = EMPTY;
    }
  }

  /**
   * A PDP socket whose player hasn't logged in by the init limit is held, not dropped,
   * for as long as it's open: PPSSPP opens a relay socket again only when one is
   * dropped, each time a blocking connect on the game's thread, and after its login is
   * lost (back from Android's background) it opens one at once; dropping that would make
   * the game stutter again and again until the disc joins again. A PTP one still goes.
   */
  private hold(conn: Conn): void {
    if (!isPdp(initType(conn.inbuf))) return this.hub.kick(conn, "not logged in");
    const key = conn.addrKey;
    const mine = [...this.waiting.get(conn.waitingFor!)!].filter((s) => this.held.has(s));
    if (mine.length >= HELD_PER_MAC) {
      // The oldest of the address with the most, so another's few don't push out the player's own.
      const at = new Map<string | undefined, Conn[]>();
      for (const s of mine) at.set(s.addrKey, [...(at.get(s.addrKey) ?? []), s]);
      const [most] = [...at.values()].sort((a, b) => b.length - a.length);
      this.hub.kick(most![0]!, "replaced");
    }
    const here = key === undefined ? 0 : (this.heldPerIp.get(key) ?? 0);
    if (here >= HELD_PER_IP || this.held.size >= HELD_MAX)
      return this.hub.kick(conn, "not logged in");
    this.held.add(conn);
    if (key !== undefined) this.heldPerIp.set(key, here + 1);
    this.po(conn); // lets go of what came before
  }

  unhold(conn: Conn): void {
    if (!this.held.delete(conn)) return;
    if (conn.addrKey !== undefined) decrement(this.heldPerIp, conn.addrKey);
  }

  private pdp(conn: Conn): void {
    const buf = conn.inbuf;
    let at = 0;
    const login = this.hub.sessions.loginOf(conn);
    const now = this.hub.now();
    const spend = login && ownAddress(conn, login) ? login : conn;
    const packets = (spend.pdpPackets ??= full(PDP_PACKETS, now));
    const bytes = (spend.pdpBytes ??= full(PDP_BYTES, now));
    const from = this.hub.throttle.ratesOf(conn);
    fill(packets, PDP_PACKETS, now);
    fill(bytes, PDP_BYTES, now);
    if (from) {
      fill(from.pdpPackets, PDP_PACKETS, now, PDP_ADDRESS_SHARE);
      fill(from.pdpBytes, PDP_BYTES, now, PDP_ADDRESS_SHARE);
    }
    /** Takes what a datagram cost, once it's known how many it went to. */
    const charge = (size: number) => {
      const copies = Math.max(1, this.copies);
      const charged = Math.min(copies, MAX_BROADCAST_CHARGE);
      this.copies = 0;
      packets.left -= charged;
      bytes.left -= charged * size;
      if (!from) return;
      from.pdpPackets.left -= copies;
      from.pdpBytes.left -= copies * size;
    };
    while (buf.length - at >= PDP_HEADER && !conn.closed) {
      const size = pdpSize(buf, at);
      if (size > PDP_BLOCK_MAX * 2) return this.hub.kick(conn, `datagram of ${size} bytes`);
      if (buf.length - at < PDP_HEADER + size) break;
      if (
        packets.left < 1 ||
        bytes.left < 1 ||
        (from && (from.pdpPackets.left < 1 || from.pdpBytes.left < 1))
      ) {
        at += PDP_HEADER + size;
        this.hub.totals.pdpIn++;
        this.hub.totals.pdpLimited++;
        continue;
      }
      const dmac = macNumber(buf, at);
      const dport = buf[at + 8]! | (buf[at + 9]! << 8);
      const payload = this.hub.identities.vouched(
        conn,
        buf.subarray(at + PDP_HEADER, at + PDP_HEADER + size),
      );
      at += PDP_HEADER + size;
      this.hub.totals.pdpIn++;
      this.copies = 0;
      this.datagramFrom(conn, login, dmac, dport, payload);
      charge(PDP_HEADER + size);
    }
    conn.inbuf = at === buf.length ? EMPTY : buf.subarray(at);
  }

  /** One datagram from a PDP socket of ours, `login` its player's (loginOf). */
  private datagramFrom(
    conn: Conn,
    login: Conn | undefined,
    dmac: number,
    dport: number,
    payload: Uint8Array,
  ): void {
    if (conn.mode === "rival") {
      if (dmac !== BEACON_NUMBER || !isLinkAsk(payload)) return;
      if (this.hub.federation.isHome) this.hub.beacon.toBeacon(conn, dport, payload);
      else this.hub.federation.forward(conn, dport, payload);
      return;
    }
    const voice = login && ownAddress(conn, login) ? login : undefined;
    // A hall's packets (hall.ts) say who its hunters are; a cheap look first, as most aren't.
    if (payload[5] === 0x10 && voice?.group && voice.group.hall >= 0)
      this.hub.halls.hallPacket(voice, payload);
    else if (payload[5] === 0x10 && !voice) this.hub.halls.carried(conn, payload);
    if (voice && payload.length === PLACE_SIZE && gamePort(dport, conn.offset ?? 0) === PLACE_PORT)
      this.hub.halls.placed(voice);
    // Said to the whole hall: by a copy to each peer, the beacon's among them, or as one broadcast.
    const languages = readLanguages(payload);
    if (languages !== undefined) {
      if (voice?.group && voice.group.hall >= 0) this.hub.halls.said(voice, languages);
      if (dmac === BEACON_NUMBER) return;
    }
    if (dmac === BEACON_NUMBER) {
      // The server's own: no player has the beacon's MAC. In a hall, the game's
      // packets came to it only to be read, above; linking still goes to the linker.
      const hall = login?.group?.hall ?? -1;
      if (hall >= 0 && gamePort(dport, conn.offset ?? 0) === HALL_PORT) return;
      // Its copy of what a hunter broadcasts to the hall; the link packets' count isn't for it.
      if (isHallMove(payload)) return;
      const rejoin = rejoinPacket(payload);
      if (rejoin === "able" && voice) this.hub.halls.canRejoin(voice);
      if (rejoin === "left" && voice) this.hub.halls.cantRejoin(voice);
      if (rejoin) return;
      if (isPact(payload)) this.hub.halls.onQuest(conn, payload);
      else if (isQuestPacket(payload)) this.hub.halls.onReport(conn, payload);
      // A ping is of this server, and every server knows who's in the halls; the rest is the home's.
      if (isPing(payload)) this.hub.beacon.ping(conn, dport, payload);
      else if (isRosterAsk(payload)) this.hub.beacon.rosterAsked(conn, dport, payload);
      else if (this.hub.federation.isHome) this.hub.beacon.toBeacon(conn, dport, payload);
      else this.hub.federation.forward(conn, dport, payload);
      return;
    }
    const kind = ghostKind(payload);
    // The hub is for v2 ghosts, and there in the village only. A released disc's broadcast sends it
    // a v1 copy too: the others have theirs. Anything else is no disc's.
    const toHub = dmac === HUB_NUMBER;
    if (toHub && kind === OPAQUE) return;
    // Where it is matters to interest, and to whether the player is away.
    const ghost = kind === V1 || kind === STATE ? readGhost(payload) : undefined;
    if (kind !== OPAQUE) this.hub.ghosts.heard(conn, payload, kind, ghost);
    if (dmac === BROADCAST_NUMBER) {
      this.hub.totals.pdpBroadcasts++;
      this.hub.ghosts.fanOut(conn, dport, payload, kind, ghost);
    } else if (toHub) {
      if (kind === V1 || login?.group?.text !== HUB_GROUP) return;
      this.hub.totals.pdpHub++;
      if (kind === STATE) this.hub.ghosts.alive(conn, dport);
      this.hub.ghosts.fanOut(conn, dport, payload, kind, ghost);
    } else {
      const target = this.hub.offsets.peerPdp(conn, dmac, dport, payload);
      if (!target || !this.hub.sessions.together(conn, target)) return;
      if (target.server !== undefined) {
        this.copies++;
        this.hub.federation.pass(target.server, conn, dmac, dport, payload);
      } else this.hub.ghosts.route(conn, target, payload, kind, ghost);
    }
  }
}
