import { readsRoster } from "../hall.js";
import {
  macKey,
  BEACON_BSSID,
  WHETSTONE_PRODUCT,
  CTL_C2S_SIZE,
  OPCODE_LOGIN,
  OPCODE_PING,
  NICKNAME_LEN,
  BROADCAST,
  HUB,
  OPCODE_CONNECT,
  GROUP_LEN,
  fieldText,
  BEACON,
  OPCODE_DISCONNECT,
  OPCODE_SCAN,
  OPCODE_CHAT,
  chatPacket,
  gameKey,
  scanPacket,
  groupBssid,
  OPCODE_SCAN_COMPLETE,
  HUB_IP,
} from "../protocol.js";
import { chatText, DECODER, ENCODER } from "./bytes.js";
import { Conn, who } from "./conn.js";
import {
  NO_RELAY_MS,
  LOGINS_PER_ADDRESS,
  JOINS,
  JOINS_PER_ADDRESS,
  SCANS_PER_SECOND,
  CHAT_BURST,
  SERVER_NAME,
  LINK_GROUP,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { take, full } from "./rate.js";

export const CHAT_REFILL_MS = 1000;

export const CHAT_SLOW_DOWN = chatText("You are sending messages too often, please slow down :)");

/** No player may log in as the beacon: discs take what comes from it as the server's. */
export const BEACON_MAC = macKey(BEACON_BSSID, 0);

/** How long a player who was welcomed isn't welcomed again. */
export const WELCOME_EVERY_MS = 24 * 60 * 60 * 1000;

/** How long a player who was told so (HubOptions.relayHelp) isn't told again; each hall or village is a login. */
export const RELAY_HELP_EVERY_MS = 60 * 60 * 1000;

/**
 * The PRO ad hoc control protocol: logins, groups, scans and chat.
 */
export class Control {
  constructor(private readonly hub: HubCore) {}

  /** Drops a login that holds up its party, and its relay sockets, which the others may wait on. */
  dropLoading(conn: Conn, quiet: number): void {
    const reason = `silent for ${Math.round(quiet / 1000)} s as its party loads a quest`;
    const relays = this.hub.registry.relaysOf(conn.mac!);
    this.hub.kick(conn, reason);
    // Unless the MAC went back to another login of a shared one, whose they may be.
    if (!this.hub.sessions.users.has(conn.mac!)) for (const po of relays) this.hub.kick(po, reason);
  }

  /**
   * A login in a group for NO_RELAY_MS with no relay socket: the player sees nobody and nobody
   * sees them, though PPSSPP shows them online. Logged once a login, and said to a Whetstone disc.
   */
  checkRelay(conn: Conn, now: number): void {
    if (conn.noRelay || now - conn.groupAt < NO_RELAY_MS || this.hub.sessions.hasRelay(conn))
      return;
    conn.noRelay = true;
    this.hub.options.log?.(
      `no relay ${who(conn)}: ${Math.round((now - conn.groupAt) / 1000)} s in ${conn.group!.text} ` +
        "with no relay socket: PPSSPP's relay is off, or the relay port is blocked",
    );
    if (!this.hub.options.relayHelp || !WHETSTONE_PRODUCT.test(conn.product!)) return;
    this.hub.chat.chatOnce(
      conn,
      this.hub.options.relayHelp,
      this.hub.chat.relayHelped,
      RELAY_HELP_EVERY_MS,
    );
  }

  ctl(conn: Conn): void {
    while (conn.inbuf.length && !conn.closed) {
      const op = conn.inbuf[0]!;
      const size = CTL_C2S_SIZE[op];
      if (size === undefined) return this.hub.kick(conn, `unknown opcode ${op}`);
      if (conn.inbuf.length < size) return;
      const packet = conn.inbuf.subarray(0, size);
      conn.inbuf = conn.inbuf.subarray(size);
      if (!conn.mac && op !== OPCODE_LOGIN) return this.hub.kick(conn, "not logged in");
      switch (op) {
        case OPCODE_PING:
          break;
        case OPCODE_LOGIN: {
          const mac = macKey(packet, 1);
          const name = packet.slice(1 + 6, 1 + 6 + NICKNAME_LEN);
          name[NICKNAME_LEN - 1] = 0;
          const product = DECODER.decode(packet.subarray(1 + 6 + NICKNAME_LEN));
          if (
            conn.mac ||
            !/^[A-Z0-9]{9}$/.test(product) ||
            mac === BROADCAST ||
            mac === HUB ||
            mac === BEACON_MAC ||
            mac === "000000000000" ||
            name[0] === 0
          ) {
            return this.hub.kick(conn, "bad login");
          }
          const from = this.hub.throttle.ratesOf(conn);
          if (from && !take(from.logins, LOGINS_PER_ADDRESS, this.hub.now()))
            return this.hub.kick(conn, "logging in too often");
          this.login(conn, mac, name, product);
          break;
        }
        case OPCODE_CONNECT: {
          const group = packet.subarray(1, 1 + GROUP_LEN);
          let k = 0;
          for (; k < GROUP_LEN && group[k] !== 0; k++) {
            const c = group[k]!;
            const ok =
              (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
            if (!ok) return this.hub.kick(conn, "bad group name");
          }
          if (conn.group) return this.hub.kick(conn, "already in a group");
          if (fieldText(packet, 1, GROUP_LEN) === BEACON)
            return this.hub.kick(conn, "the beacon isn't a group");
          // Not simply let go: the game would wait for its answer. A leave needs no count, as
          // only one that follows a join is told to anyone.
          const [now, from] = [this.hub.now(), this.hub.throttle.ratesOf(conn)];
          if (
            !take((conn.joins ??= full(JOINS, now)), JOINS, now) ||
            (from && !take(from.joins, JOINS_PER_ADDRESS, now))
          )
            return this.hub.kick(conn, "joining groups too often");
          if (this.hub.groups.crowded(conn, fieldText(packet, 1, GROUP_LEN)))
            return this.hub.kick(conn, "too many players from one address in the group");
          this.hub.groups.join(conn, fieldText(packet, 1, GROUP_LEN));
          break;
        }
        case OPCODE_DISCONNECT:
          // With no group, nothing to do, as aemu_postoffice. The PRO server drops the player,
          // whose PPSSPP then logs in again; games do leave twice.
          if (!conn.group) conn.strayLeaves++;
          else {
            conn.left = { group: conn.group.text, at: this.hub.now() };
            this.hub.groups.leave(conn);
            this.hub.federation.tell({ t: "leave", id: conn.id });
          }
          break;
        case OPCODE_SCAN: {
          if (conn.group) return this.hub.kick(conn, "scan in a group");
          conn.scans++;
          conn.scanAt = this.hub.now();
          const second = Math.floor(conn.scanAt / 1000);
          if (conn.scansSecond !== second) {
            conn.scansSecond = second;
            conn.scansAnswered = 0;
          }
          // Not dropped: a game may be waiting for the answer.
          if (conn.scansAnswered >= SCANS_PER_SECOND) conn.scanOwed = true;
          else {
            conn.scansAnswered++;
            this.scan(conn);
          }
          break;
        }
        case OPCODE_CHAT:
          {
            // A burst of CHAT_BURST, then one a second per client; one past
            // that is dropped and answered by a line from "Server" to the
            // sender, and costs nothing. No filter, no mute list.
            const now = this.hub.now();
            const refilled = Math.floor((now - conn.chatAt) / CHAT_REFILL_MS);
            if (refilled > 0) {
              conn.chatTokens = Math.min(CHAT_BURST, conn.chatTokens + refilled);
              conn.chatAt += refilled * CHAT_REFILL_MS;
            }
            if (conn.chatTokens === 0) {
              this.hub.outbox.queue(conn, chatPacket(CHAT_SLOW_DOWN, SERVER_NAME));
              break;
            }
            // A full bucket starts refilling from its first spend.
            if (conn.chatTokens === CHAT_BURST) conn.chatAt = now;
            conn.chatTokens--;
            if (!conn.group) break;
            // The text ends at its first NUL (the rest is zeroed) or at 63 bytes.
            const text = packet.subarray(1, 64);
            const end = text.indexOf(0);
            const message = this.hub.chat.chatMessage(conn, end < 0 ? text : text.subarray(0, end));
            this.hub.chat.toGroup(conn, message);
            this.hub.federation.tell({ t: "chat", id: conn.id, text: message });
          }
          break;
      }
    }
  }

  /** A scan's answer: the game's groups, what a Whetstone disc's has besides, and its end. */
  scan(conn: Conn): void {
    conn.scanOwed = false;
    const game = gameKey(conn.product!);
    const roster = readsRoster(conn.product!) ? this.hub.halls.roster(game) : undefined;
    // First, so last on the disc's list: what its buffer has no room for is these.
    for (const [name, bssid] of roster?.parties ?? [])
      this.hub.outbox.queue(conn, scanPacket(name, bssid));
    for (const group of this.hub.groups.groups.values()) {
      if (group.game === game && !(roster && group.hall >= 0))
        this.hub.outbox.queue(conn, scanPacket(group.name, group.bssid));
    }
    // The village's group is listed with nobody in it too: a disc that saw it listed joins
    // it with a dialog that rescans until it's listed again, for good if its last hunter
    // left meanwhile (PPSSPP's never closes by itself). Joining makes it.
    const village = `${game}/${LINK_GROUP}`;
    if (WHETSTONE_PRODUCT.test(conn.product!) && !this.hub.groups.groups.has(village))
      this.hub.outbox.queue(conn, scanPacket(ENCODER.encode(LINK_GROUP), groupBssid(village)));
    for (const [name, bssid] of [...(roster?.halls ?? []), ...(roster?.hunters ?? [])])
      this.hub.outbox.queue(conn, scanPacket(name, bssid));
    // Last, so it's first in the scan's list: PPSSPP puts each new group in front.
    if (WHETSTONE_PRODUCT.test(conn.product!))
      this.hub.outbox.queue(conn, scanPacket(ENCODER.encode(BEACON), BEACON_BSSID));
    this.hub.outbox.queue(conn, Uint8Array.of(OPCODE_SCAN_COMPLETE));
  }

  private login(conn: Conn, mac: string, name: Uint8Array, product: string): void {
    this.hub.registry.setMac(conn, mac);
    conn.name = name;
    conn.product = product;
    // Made up, 10.x.y.z: never the network's or broadcast address, nor the hub's.
    do conn.ip = 0x0a000000 | this.hub.sessions.hostPart(this.hub.sessions.nextIp++);
    while (conn.ip === HUB_IP || (conn.ip & 0xffffff) === 0 || (conn.ip & 0xffffff) === 0xffffff);
    this.hub.registry.number(conn);
    // A stock server keeps both and warns; the newer login is the one that's reachable. First,
    // so an older one that ends here has no MAC to hand back.
    this.hub.sessions.users.set(mac, conn);
    this.hub.sessions.addLogin(conn);
    this.hub.federation.tell({ t: "login", ...this.hub.federation.loginOfConn(conn) });
    const shared = this.hub.sessions.displace(conn);
    this.hub.totals.logins++;
    this.hub.sessions.noteLogin(mac);
    this.hub.options.days?.login(mac, fieldText(name, 0, NICKNAME_LEN));
    this.hub.journal.logSession(
      conn,
      () =>
        `login ${who(conn)} ${product} from ${conn.addr ?? "?"}` +
        (shared ? " (another login on this MAC is still open: a shared MAC?)" : ""),
    );
    if (this.hub.options.welcome && WHETSTONE_PRODUCT.test(product))
      this.hub.chat.chatOnce(
        conn,
        this.hub.options.welcome,
        this.hub.chat.welcomed,
        WELCOME_EVERY_MS,
      );
    this.hub.offsets.reoffset(conn);
    // Relay sockets that came first (PPSSPP may open them while its login is still on the way).
    this.hub.relay.letIn(mac);
    this.hub.seats.settlePorts(mac);
  }
}
