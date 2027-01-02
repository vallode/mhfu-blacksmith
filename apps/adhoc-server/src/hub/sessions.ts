import { HOME } from "../peers.js";
import { SENDING_PORT, gamePort } from "../ports.js";
import { gameKey } from "../protocol.js";
import { Conn, macKeyAt, nearby, ownAddress, type Group, who } from "./conn.js";
import { HOUR_MS, MAX_STRANGERS } from "./constants.js";
import type { HubCore } from "./core.js";
import { remember } from "./maps.js";
import type { Link } from "./options.js";

/**
 * A login on a MAC whose older login has said nothing for this long takes
 * its place: the same PPSSPP back (PPSSPP pings every 2 s), not another
 * that shares the MAC.
 */
export const STALE_LOGIN_MS = 10_000;

/** Logins kept a MAC, for ClientStats.loginsHour (dashboard.ts shows this many as "20+"). */
export const LOGINS_KEPT = 20;

/**
 * Whether a login that ended was cut off: the connection was lost, went silent or was replaced, or
 * closed with its player still in a group. A game leaves its group first, and it logs out and in
 * again all the time: between the village and a hall, for the list of halls, and after a quest.
 */
export function wasCutOff(reason: string, inGroup: boolean): boolean {
  if (reason === "closed by the player") return inGroup;
  return /^(connection |silent |logged in again)/.test(reason);
}

/**
 * The logins open on each MAC, and which of them a relay socket is relayed and speaks for. Two
 * PPSSPPs can share a MAC, so the two are told apart by address.
 */
export class Sessions {
  users = new Map<string, Conn>();
  /** Every login open on each MAC, this server's and the others', in the order they came. */
  logins = new Map<string, Set<Conn>>();
  nextIp = 1;
  /** Each MAC's latest logins (hub clock), the newest LOGINS_KEPT. */
  loginsOf = new Map<string, number[]>();
  /** Likewise, when its logins here were cut off (wasCutOff), for spotting a connection that keeps dropping. */
  dropsOf = new Map<string, number[]>();

  constructor(private readonly hub: HubCore) {}

  /** Whether a newer login is open on a login's MAC, here or on another server. */
  outdated(conn: Conn): boolean {
    for (const other of this.logins.get(conn.mac!) ?? [])
      if (other !== conn && this.hub.registry.newer(other, conn)) return true;
    return false;
  }

  /**
   * Whether a login's player has a relay socket, one from before this login too, or has had one in
   * it. Not that of another player who shares the MAC.
   */
  hasRelay(conn: Conn): boolean {
    if (conn.relaySockets > 0 || this.hub.registry.perMac.has(macKeyAt(conn))) return true;
    for (const po of this.hub.seats.pdps.get(conn.macNum)?.values() ?? [])
      if (this.loginsOfSocket(po).includes(conn)) return true;
    return false;
  }

  /**
   * A new login's elders on its MAC: those of this server that have gone quiet are the same
   * PPSSPP's, and go. Whether any other is left.
   */
  displace(conn: Conn): boolean {
    let shared = false;
    for (const other of [...(this.logins.get(conn.mac!) ?? [])]) {
      if (other === conn) continue;
      if (other.server === undefined && this.stale(other)) this.hub.kick(other, "logged in again");
      else shared = true;
    }
    return shared;
  }

  /** The last 24 bits of a made-up address: linked servers each have a range, the home's the largest. */
  hostPart(n: number): number {
    const { self } = this.hub.options.peers ?? {};
    if (self === undefined) return n & 0xffffff;
    return self === HOME ? n & 0x7fffff : ((0x80 + self) << 16) | (n & 0xffff);
  }

  /** Whether a login has said nothing for so long that its PPSSPP is likely gone. */
  stale(conn: Conn): boolean {
    return this.hub.now() - conn.heardAt >= STALE_LOGIN_MS;
  }

  noteLogin(mac: string): void {
    this.noteTime(this.loginsOf, mac);
  }

  /** A login of this server's that ended, before it's out of its group. */
  noteEnd(conn: Conn, reason: string): void {
    if (wasCutOff(reason, conn.group !== undefined)) this.noteTime(this.dropsOf, conn.mac!);
  }

  private noteTime(timesOf: Map<string, number[]>, mac: string): void {
    const now = this.hub.now();
    const times = [...(timesOf.get(mac) ?? []), now].slice(-LOGINS_KEPT);
    remember(timesOf, mac, times, (t) => now - t[t.length - 1]! >= HOUR_MS);
  }

  /** How many of a MAC's times were in the last hour. */
  inLastHour(timesOf: Map<string, number[]>, mac: string): number {
    const now = this.hub.now();
    return (timesOf.get(mac) ?? []).filter((at) => now - at < HOUR_MS).length;
  }

  addLogin(conn: Conn): void {
    let logins = this.logins.get(conn.mac!);
    if (!logins) this.logins.set(conn.mac!, (logins = new Set()));
    logins.add(conn);
    conn.relayHere ||= this.hasRelayHere(conn);
  }

  removeLogin(conn: Conn): void {
    const logins = this.logins.get(conn.mac!);
    if (logins?.delete(conn) && !logins.size) this.logins.delete(conn.mac!);
  }

  /** Whether a login's player has a PDP socket open from the login's own address. */
  private hasRelayHere({ macNum, addrKey }: Conn): boolean {
    if (addrKey === undefined) return false;
    for (const po of this.hub.seats.pdps.get(macNum)?.values() ?? [])
      if (po.addrKey === addrKey) return true;
    return false;
  }

  /**
   * A relay socket taken in, noted on the logins of its address. Those from elsewhere stay, as a
   * carrier may give each connection its own, until one from the login's wants their port (keeps).
   */
  noteRelay(socket: Conn): void {
    if (socket.addrKey === undefined) return;
    for (const login of this.logins.get(socket.mac!) ?? [])
      if (login.addrKey === socket.addrKey) login.relayHere = true;
  }

  /** The logins on a relay socket's MAC from its own address. */
  loginsAt({ mac, addrKey }: Conn): Conn[] {
    return [...(this.logins.get(mac!) ?? [])].filter((l) => l.addrKey === addrKey);
  }

  /**
   * The login a relay socket's datagrams are relayed for: its MAC's, or on a shared MAC, for a
   * socket from another login's address (relaysFor), the newest from there. None for one from where
   * a login that ended was. What it says of its player is another matter (voiceOf).
   */
  loginOf(socket: Conn): Conn | undefined {
    return socket.mac === undefined ? undefined : this.loginFrom(socket.mac, socket.addrKey);
  }

  loginFrom(mac: string, addrKey: string | undefined): Conn | undefined {
    const login = this.users.get(mac);
    if (!login || this.relaysFor(addrKey, login)) return login;
    let own: Conn | undefined;
    for (const conn of this.logins.get(mac) ?? [])
      if (conn.addrKey === addrKey && (!own || this.hub.registry.newer(conn, own))) own = conn;
    return own;
  }

  /**
   * The login a relay socket speaks for: whose hunter, hall, quest, pact and link are as it says.
   * loginOf's, if the socket is from the login's own address; one from elsewhere may be anyone who
   * knows the MAC, so it only has its datagrams relayed.
   */
  voiceOf(socket: Conn): Conn | undefined {
    const login = this.loginOf(socket);
    return login && ownAddress(socket, login) ? login : undefined;
  }

  /**
   * The login a relay socket speaks for in its party's pact vote, and in the Soullink that may come
   * of it: voiceOf's, or from what may be a carrier's other address for the same player, one near
   * the login's. Left unheard, their party votes without them, and they have no pacts.
   *
   * Not with another login on the MAC, nor while the login's own address has one of `ports` open,
   * the game ports such packets are sent from. Someone else there who knows the MAC may still say it
   * while those are closed, so it's only for the vote: a neighbour can spoil a party's pacts so, its
   * Soullink's shared health among them, and not put anyone off their quest or out of their hall.
   */
  voteVoiceOf(socket: Conn, ports: readonly number[]): Conn | undefined {
    const voice = this.voiceOf(socket);
    if (voice) return voice;
    const login = this.loginOf(socket);
    if (!login || !this.maybeCarriers(socket, login)) return undefined;
    for (const po of this.hub.seats.pdps.get(login.macNum)?.values() ?? [])
      if (ownAddress(po, login) && ports.includes(gamePort(po.port, login.offset ?? 0)))
        return undefined;
    return login;
  }

  /** Whether a relay socket may be a login's player's by a carrier's other address: near, with no other login on the MAC. */
  maybeCarriers(socket: Conn, login: Conn): boolean {
    return nearby(socket, login) && this.logins.get(login.mac!)?.size === 1;
  }

  /**
   * What the pact vote goes by for a login in a hall, of its hunter's state and who took the quest:
   * as its player's socket at a carrier's other address says (voteVoiceOf), if there is one.
   *
   * Kept on the socket, so it's gone with it. One just reopened says it again within 2 seconds, as does
   * one still open as its player comes back to the same hall: until then it's 0, or as it was.
   */
  inVote(login: Conn): { state: number; hallTaker?: string } {
    let from: Conn | undefined;
    for (const po of this.hub.seats.pdps.get(login.macNum)?.values() ?? [])
      if (
        po.says &&
        po.says.group === login.group?.key &&
        !ownAddress(po, login) &&
        this.voteVoiceOf(po, [SENDING_PORT]) === login
      )
        if (!from || this.hub.registry.newer(po, from)) from = po;
    return from?.says
      ? { state: from.says.state, hallTaker: from.says.taker }
      : { state: login.hallState, hallTaker: login.hallTaker };
  }

  /**
   * Whether a relay socket from an address may be this login's player's: from the login's own it is,
   * and with two players at one address there's no telling. From another login's on the MAC, open
   * or ended (Conn.strangers), it isn't. From any other it may be: a carrier may give each
   * connection its own address.
   */
  private relaysFor(addrKey: string | undefined, login: Conn): boolean {
    if (addrKey === undefined || addrKey === login.addrKey) return true;
    if (login.strangers?.has(addrKey)) return false;
    for (const other of this.logins.get(login.mac!) ?? [])
      if (other !== login && other.addrKey === addrKey) return false;
    return true;
  }

  /**
   * The logins a relay socket may be of: loginOf's, and on a shared MAC the others at its address,
   * which nothing tells apart.
   */
  private loginsOfSocket(socket: Conn): Conn[] {
    const login = this.loginOf(socket);
    const all = this.logins.get(socket.mac!);
    if (!login || !all || all.size < 2) return login ? [login] : [];
    return [...all].filter((l) => l === login || l.addrKey === socket.addrKey);
  }

  /** Whether a relay socket's player is in this group. */
  isIn(socket: Conn, group: Group): boolean {
    if (this.loginOf(socket)?.group === group) return true;
    return this.loginsOfSocket(socket).some((l) => l.group === group);
  }

  /**
   * Whether two relay sockets' players may send each other anything: they're in one group, and so
   * one game. Two with no group are too, if of one game: some may send with none joined.
   */
  together(from: Conn, to: Conn): boolean {
    const [a, b] = [this.loginOf(from), this.loginOf(to)];
    if (!a || !b) return false;
    if (a.group && a.group === b.group) return true;
    const place = (l: Conn) => l.group?.key ?? gameKey(l.product!);
    const places = new Set(this.loginsOfSocket(from).map(place));
    return this.loginsOfSocket(to).some((l) => places.has(place(l)));
  }

  /**
   * A MAC's newest login ended: the MAC goes back to the newest one still open, if any, one
   * that's alive before one gone silent. Two PPSSPPs can share a MAC (every second window's
   * is 00:02:02:02:02:02, every third's 00:03:03:03:03:03), and without this the one still
   * playing would be let open no more relay sockets: a quest it departs on would never load.
   *
   * The ended login's relay sockets aren't the other player's. Those from its address go, and
   * later ones wait for its own login (Conn.strangers). With both at one address there's no
   * telling, so those opened since it logged in go once silent (Conn.unsure).
   */
  handBack(ended: Conn, cutOff = false): void {
    const mac = ended.mac!;
    this.users.delete(mac);
    const left = this.newestLogin(mac);
    if (!left) return;
    this.users.set(mac, left);
    if (cutOff) return;
    this.hub.journal.logSession(
      left,
      () =>
        `shared MAC ${who(left)}: back to ${this.hub.registry.newer(left, ended) ? "another" : "an older"} login, ` +
        `from ${left.addr ?? "?"}`,
    );
    const apart = ended.addrKey !== undefined && ended.addrKey !== left.addrKey;
    // Own server replicates; if the ended login was ours, also block reopened sockets locally until it replies.
    if (apart && (left.server === undefined || ended.server === undefined))
      this.addStrangers(left, ended);
    for (const socket of this.hub.registry.relaysOf(mac)) {
      // One may have gone with another, as the other end of its PTP connection.
      if (socket.closed || socket.addrKey !== ended.addrKey) continue;
      if (apart) this.hub.kick(socket, "its login ended");
      else if (socket.mode !== "ptp" && socket.openedAt >= ended.openedAt) socket.unsure = true;
    }
  }

  /**
   * An older login on a MAC ended: its relay sockets go with it. When it ended because it went
   * stale and was replaced by a newer login (`replaced`, STALE_LOGIN_MS), it's the same player back
   * from another carrier address — don't mark its address a stranger, and keep sockets opened since
   * the newer login. Otherwise its address becomes a stranger and all its relay sockets go.
   */
  leaveBehind(ended: Conn, replaced = false): void {
    const mac = ended.mac!;
    const newest = this.users.get(mac);
    if (ended.addrKey === undefined || this.loginsAt(ended).length) return;
    if (replaced) {
      if (!newest) return;
      for (const po of this.hub.registry.relaysOf(mac))
        if (po.addrKey === ended.addrKey && po.stamp < newest.stamp)
          this.hub.kick(po, "its login ended");
      return;
    }
    for (const other of this.logins.get(mac) ?? [])
      if (other.server === undefined || ended.server === undefined) this.addStrangers(other, ended);
    for (const po of this.hub.registry.relaysOf(mac))
      if (po.addrKey === ended.addrKey) this.hub.kick(po, "its login ended");
  }

  /** Remembers a stranger address on `login`, capped at MAX_STRANGERS; whether it was newly added. */
  rememberStranger(login: Conn, addrKey: string): boolean {
    if (addrKey === login.addrKey) return false;
    const set = (login.strangers ??= new Set());
    const fresh = !set.has(addrKey);
    set.delete(addrKey);
    set.add(addrKey);
    while (set.size > MAX_STRANGERS) set.delete(set.values().next().value!);
    return fresh;
  }

  /** Records an ended login's address (and strangers) on a login and, if local, sends only the new ones. */
  private addStrangers(login: Conn, ended: Conn): void {
    if (ended.addrKey === undefined || ended.addrKey === login.addrKey) return;
    const added: string[] = [];
    for (const addrKey of [...(ended.strangers ?? []), ended.addrKey])
      if (this.rememberStranger(login, addrKey)) added.push(addrKey);
    if (login.server === undefined && added.length)
      this.hub.federation.tell({
        t: "strangers",
        id: login.id,
        strangers: added,
        offset: login.offset,
      });
  }

  /**
   * The newest login open on a MAC that isn't stale, or of only stale ones the last heard. Linked
   * to other servers simply the newest, as every server has to say the same.
   */
  private newestLogin(mac: string): Conn | undefined {
    let best: Conn | undefined;
    const logins = this.logins.get(mac) ?? [];
    if (this.hub.options.peers) {
      for (const conn of logins) if (!best || this.hub.registry.newer(conn, best)) best = conn;
      return best;
    }
    // In the order they came.
    for (const conn of logins) {
      if (conn.server !== undefined) continue;
      if (!best || !this.stale(conn) || (this.stale(best) && conn.heardAt >= best.heardAt))
        best = conn;
    }
    return best;
  }

  /** A login as every server knows it, and its MAC, as a restarted server's numbers start again. */
  loginRef(conn: Conn) {
    return { on: conn.server ?? this.hub.options.peers?.self ?? HOME, id: conn.id, mac: conn.mac! };
  }

  /** ... and the login: not simply its MAC's, which may be a newer one on the way elsewhere. */
  loginAt(ref: { on: number; id: number; mac: string }): Conn | undefined {
    const conn =
      ref.on === this.hub.options.peers?.self
        ? this.hub.registry.own(ref.id, "ctl")
        : this.hub.federation.peers.get(ref.on)?.conns.get(ref.id);
    return conn?.kind === "ctl" && conn.mac === ref.mac ? conn : undefined;
  }

  /** Everyone logged in on this server. */
  ownUsers(): [mac: string, conn: Conn][] {
    return [...this.users].filter(([, conn]) => conn.server === undefined);
  }

  /** A login's connection and its player's PDP relay sockets. */
  linksOf(conn: Conn): Link[] {
    return [
      conn.link,
      ...[...(this.hub.seats.pdps.get(conn.macNum)?.values() ?? [])].map((r) => r.link),
    ];
  }
}
