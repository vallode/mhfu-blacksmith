/**
 * The two protocols PPSSPP speaks to an ad hoc server, as the server reads
 * and writes them. Both are byte streams over TCP, read in whatever pieces
 * they arrive.
 *
 * - The PRO ad hoc control protocol ("adhocctl", TCP 27312 on a stock
 *   server): log in with a MAC, nickname and product code, join a group, get
 *   told who else is in it. Layouts from PRO online's packets.h (ext/
 *   aemu_postoffice/adhocctl/packets_v1.h in PPSSPP), all packed, little
 *   endian.
 * - aemu_postoffice's relay protocol (TCP 27313): one stream per PDP socket,
 *   PTP listener and PTP connection, opened with a 24-byte init packet.
 *   Layouts from aemu_postoffice_packets.h.
 */

const DECODER = new TextDecoder();

export const OPCODE_PING = 0;
export const OPCODE_LOGIN = 1;
export const OPCODE_CONNECT = 2;
export const OPCODE_DISCONNECT = 3;
export const OPCODE_SCAN = 4;
export const OPCODE_SCAN_COMPLETE = 5;
export const OPCODE_CONNECT_BSSID = 6;
export const OPCODE_CHAT = 7;
/**
 * The server's own check of its ports (server/self-check.ts), as the first byte on either: sent back
 * to this machine alone, and the connection closed. PPSSPP begins neither with it.
 */
export const CHECK_BYTE = 0x7f;

export const NICKNAME_LEN = 128;
export const GROUP_LEN = 8;
export const PRODUCT_LEN = 9;

/** Client-to-server packet sizes, by opcode (the opcode byte included). */
export const CTL_C2S_SIZE: Record<number, number> = {
  [OPCODE_PING]: 1,
  [OPCODE_LOGIN]: 1 + 6 + NICKNAME_LEN + PRODUCT_LEN,
  [OPCODE_CONNECT]: 1 + GROUP_LEN,
  [OPCODE_DISCONNECT]: 1,
  [OPCODE_SCAN]: 1,
  [OPCODE_CHAT]: 1 + 64,
};

/** Server-to-client packet sizes, by opcode: what a client reads the stream with. */
export const CTL_S2C_SIZE: Record<number, number> = {
  [OPCODE_CONNECT]: 1 + NICKNAME_LEN + 6 + 4,
  [OPCODE_DISCONNECT]: 1 + 4,
  [OPCODE_SCAN]: 1 + GROUP_LEN + 6,
  [OPCODE_SCAN_COMPLETE]: 1,
  [OPCODE_CONNECT_BSSID]: 1 + 6,
  [OPCODE_CHAT]: 1 + 64 + NICKNAME_LEN,
};

export const INIT_PDP = 0;
export const INIT_PTP_LISTEN = 1;
export const INIT_PTP_CONNECT = 2;
export const INIT_PTP_ACCEPT = 3;
export const INIT_PDP_UNRELIABLE = 4;

/** init_type i32, src_addr[8], sport u16, dst_addr[8], dport u16. */
export const INIT_SIZE = 24;
/** addr[8], port u16, size u32: before each PDP datagram, both ways. */
export const PDP_HEADER = 14;
/** addr[8], port u16: a PTP connection request or its answer. */
export const PTP_CONNECT_SIZE = 10;

/** The largest PDP datagram the postoffice client sends. */
export const PDP_BLOCK_MAX = 10 * 1024;

export const BROADCAST = "ffffffffffff";
/** The broadcast MAC as macNumber gives it. */
export const BROADCAST_NUMBER = 0xffffffffffff;

/** A MAC as 12 lowercase hex digits, the server's key for it. */
export function macKey(bytes: Uint8Array, at = 0): string {
  let s = "";
  for (let k = 0; k < 6; k++) s += bytes[at + k]!.toString(16).padStart(2, "0");
  return s;
}

/** A MAC as a number (48 bits fit a double exactly), the relay's key for it. */
export function macNumber(bytes: Uint8Array, at = 0): number {
  const high = bytes[at]! * 0x100 + bytes[at + 1]!;
  const low =
    ((bytes[at + 2]! << 24) | (bytes[at + 3]! << 16) | (bytes[at + 4]! << 8) | bytes[at + 5]!) >>>
    0;
  return high * 0x100000000 + low;
}

export function macBytes(key: string): Uint8Array {
  const out = new Uint8Array(6);
  for (let k = 0; k < 6; k++) out[k] = parseInt(key.slice(k * 2, k * 2 + 2), 16);
  return out;
}

/** A fixed-length name field up to its first 0, as text (for logs and keys). */
export function fieldText(bytes: Uint8Array, at: number, len: number): string {
  let end = at;
  while (end < at + len && bytes[end] !== 0) end++;
  return DECODER.decode(bytes.subarray(at, end));
}

export function concat(parts: Uint8Array[], total?: number): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(total ?? parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * S2C CONNECT: a peer in the group (opcode, name[128], mac[6], ip). The IP
 * is in network order, as a stock server copies it from the socket; the
 * server's are made up (10.x.y.z), one per login, since in relay mode
 * PPSSPP only uses them to tell peers apart.
 */
export function connectPacket(name: Uint8Array, mac: Uint8Array, ip: number): Uint8Array {
  const out = new Uint8Array(1 + NICKNAME_LEN + 6 + 4);
  out[0] = OPCODE_CONNECT;
  out.set(name, 1);
  out.set(mac, 1 + NICKNAME_LEN);
  new DataView(out.buffer).setUint32(1 + NICKNAME_LEN + 6, ip, false);
  return out;
}

export function disconnectPacket(ip: number): Uint8Array {
  const out = new Uint8Array(5);
  out[0] = OPCODE_DISCONNECT;
  new DataView(out.buffer).setUint32(1, ip, false);
  return out;
}

export function bssidPacket(mac: Uint8Array): Uint8Array {
  const out = new Uint8Array(7);
  out[0] = OPCODE_CONNECT_BSSID;
  out.set(mac, 1);
  return out;
}

export function scanPacket(group: Uint8Array, bssid: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + GROUP_LEN + 6);
  out[0] = OPCODE_SCAN;
  out.set(group, 1);
  out.set(bssid, 1 + GROUP_LEN);
  return out;
}

export function chatPacket(message: Uint8Array, name: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + 64 + NICKNAME_LEN);
  out[0] = OPCODE_CHAT;
  out.set(message, 1);
  out.set(name, 1 + 64);
  return out;
}

/** The header the receiver of a PDP datagram reads: who sent it, from which port. */
export function pdpHeader(mac: Uint8Array, port: number, size: number): Uint8Array {
  const out = new Uint8Array(PDP_HEADER);
  out.set(mac, 0);
  const view = new DataView(out.buffer);
  view.setUint16(8, port, true);
  view.setUint32(10, size, true);
  return out;
}

export function ptpConnectPacket(mac: Uint8Array, port: number): Uint8Array {
  const out = new Uint8Array(PTP_CONNECT_SIZE);
  out.set(mac, 0);
  new DataView(out.buffer).setUint16(8, port, true);
  return out;
}

/**
 * A group's BSSID, the same each time the group is made (so a restart keeps it).
 * Never one that starts 06: those are the hall roster's (hall.ts), and any client may name a group.
 */
export function groupBssid(key: string): Uint8Array {
  let h = 0x811c9dc5;
  for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 0x01000193);
  const out = new Uint8Array(6);
  for (let k = 0; k < 6; k++) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    out[k] = h >>> 24;
  }
  out[0] = (out[0]! & 0xfc) | 0x02; // locally administered, unicast
  if (out[0] === 0x06) out[0] = 0x0a;
  return out;
}

/**
 * Product codes that play together, as a PRO server's crosslinks do: the
 * server keeps a game's groups apart from other games'. MHFU's EU and US discs and
 * MHP2G (the JP disc, and the FUC translation of it) are one game online.
 */
export const CROSSLINKS: Record<string, string> = {
  ULES01213: "MHFU",
  ULUS10391: "MHFU",
  ULJM05500: "MHFU",
  // Version 2 only adds the hall roster (hall.ts): it plays with version 1.
  WHST00002: "WHST00001",
};

/**
 * Whetstone's product codes, "WHST" and a version (`packages/whetstone/docs/online-play.md`):
 * each its own game, but for the versions CROSSLINKS joins.
 */
export const WHETSTONE_PRODUCT = /^WHST\d{5}$/;

/**
 * The group a Whetstone disc's scan ends with: the disc goes online only
 * where it's listed, so only on this server. Nobody can join it.
 */
export const BEACON = "WHTSTN01";
/** Its BSSID, which the disc checks too (`packages/whetstone/blob/beacon.h`): fixed, so a group of that name elsewhere doesn't pass. */
export const BEACON_BSSID = Uint8Array.of(0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8);

/**
 * The hub: a peer that isn't a player, announced to everyone in the village
 * group. A datagram sent to it goes to the rest of the sender's group, so a
 * newer disc sends each packet once instead of a copy per peer (as PPSSPP
 * sends a broadcast). Its MAC is locally administered ("WHST" in it); its IP
 * is one no login is given, in the made-up 10.x range the players have.
 */
export const HUB_GROUP = "POKKE";
export const HUB_MAC = Uint8Array.of(0x02, 0x57, 0x48, 0x53, 0x54, 0x00);
export const HUB = "025748535400";
export const HUB_NUMBER = macNumber(HUB_MAC);
/** In PPSSPP's chat as "Pokke Joined", which shows a name's first 8 letters. */
export const HUB_NAME = new Uint8Array(NICKNAME_LEN).map((_, i) => "Pokke".charCodeAt(i) || 0);
export const HUB_IP = 0x0afffffe;

export function gameKey(product: string): string {
  const code = product
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, PRODUCT_LEN);
  return CROSSLINKS[code] ?? (code || "default");
}
