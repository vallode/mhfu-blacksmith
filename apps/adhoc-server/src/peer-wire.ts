/**
 * What linked servers say to each other (peers.ts), as frames: a type byte, then the frame's own
 * bytes. How they get there, in order and through a dropped connection, is peer-session.ts's.
 *
 * CONTROL and PTP frames have to arrive. DATAGRAM and DELIVER frames carry players' PDP
 * datagrams, which may be lost, as on any network the game was made for.
 *
 * Each server numbers its own logins and relay sockets (`id`), and is the only one to say what
 * becomes of them. A PTP connection between two servers has the number the connecting end's
 * server gave it (`stream`); `ours` says whether that's the server that sends the frame.
 */

import type { HeldWeapon } from "./quest-log.js";
import type { PingFigures } from "./ping.js";

/** Raise this when a server of the version before couldn't make sense of what's sent: the two then don't link. */
export const WIRE_VERSION = 1;

export const CONTROL = 0;
export const PTP = 1;
export const DATAGRAM = 2;
export const DELIVER = 3;

/** A proven hunter, with what every server needs of its link (the home server alone has them all). */
export interface PeerHunter {
  id: string;
  discordName?: string;
  account?: string;
}

/** A login of any server's: its server, and its number there. */
export interface LoginRef {
  on: number;
  id: number;
  mac: string;
}

/** A quest a hunter is on: its ID, from their disc's PACT (pacts.ts), and its name if it's one of the server's own (events.ts). */
export interface QuestOn {
  id: number;
  name?: string;
}

export type PeerMessage =
  /** A player logged in; the rest is for one who was before the servers linked. */
  | {
      t: "login";
      id: number;
      mac: string;
      name: Uint8Array;
      product: string;
      ip: number;
      addr?: string;
      stamp: number;
      hunter?: PeerHunter;
      hallName?: Uint8Array;
      languages?: number;
      strangers?: string[];
      offsetHere?: boolean;
    }
  /** Newly added addresses of ended logins that shared this login's MAC (delta), from the login's own server. */
  | { t: "strangers"; id: number; strangers: string[]; offset?: number }
  | { t: "logout"; id: number; replaced?: boolean }
  /** Into a group; `already` for one who was in it before the servers linked, or linked again. */
  | { t: "join"; id: number; group: string; already?: boolean }
  | { t: "leave"; id: number }
  /** A PDP socket (or rival PDP socket kept off its port) or PTP listener opened, with what its ghost packets have said so far. */
  | {
      t: "socket";
      id: number;
      kind: "pdp" | "listen" | "rival";
      mac: string;
      port: number;
      addr?: string;
      stamp: number;
      /** When this address first took the port (inherited on same-address replacement, for Seats.stays). */
      since?: number;
      version?: 1 | 2;
      identity?: Uint8Array;
      offset?: number;
      /** Conn.says. */
      says?: { state: number; taker: string; group: string };
    }
  | { t: "gone"; id: number }
  /** A player's PPSSPP port offset (ports.ts), read or forgotten. */
  | { t: "offset"; mac: string; offset?: number; id?: number; here?: boolean }
  /** A PDP socket's Conn.says changed. */
  | { t: "says"; id: number; state: number; taker: string; group: string }
  /** A PDP socket's ghost version or identity changed. */
  | { t: "ghost"; id: number; version: 1 | 2; identity?: Uint8Array }
  /**
   * What a player's packets said of its hunter (hall.ts): a name, or the languages they speak
   * (languages.ts), or a state and its quest's taker; to a server just linked, also how many ms
   * ago it last left on a quest. Or the quest it's on (QuestOn): its server says the ID, and the
   * home the name of one of its own.
   */
  | ({
      t: "hall";
      name?: Uint8Array;
      state?: number;
      taker?: string;
      outFor?: number;
      quest?: QuestOn;
      weapon?: HeldWeapon;
      languages?: number;
    } & LoginRef)
  /**
   * A player's game is in its quest (hub/constants.ts, PLACES_MS), and has been for so many ms;
   * `rejoins`: its disc gets its hunter back into it (Conn.rejoins).
   */
  | ({ t: "hunting"; for?: number; rejoins?: boolean } & LoginRef)
  /** A player's round trip to its server (signal.ts). */
  | ({ t: "told"; ms: number } & LoginRef)
  /**
   * Asks for a player's round trip on the receiver's connections, as the kernel has it (ping.ts),
   * and the answer. Only to one that says it takes them (peer-session.ts, READS).
   */
  | { t: "measure"; mac: string }
  | { t: "measured"; mac: string; figures?: PingFigures }
  /** From a login's own server, to all: who it proved to be, or that it's nobody any more. */
  | { t: "hunter"; id: number; hunter?: PeerHunter }
  /** From the home server to a login's own (`id` is the receiver's): the same. */
  | { t: "proven"; id: number; hunter?: PeerHunter }
  /** A chat line from a login to its group. */
  | { t: "chat"; id: number; text: Uint8Array }
  /** A chat line from Server to a login of the receiver's. */
  | { t: "say"; id: number; text: Uint8Array }
  /** A PTP connect to a listener of the receiver's; the ports as the connecting PPSSPP numbers them. */
  | {
      t: "connect";
      stream: number;
      mac: string;
      port: number;
      dmac: string;
      dport: number;
      addr?: string;
    }
  /** ... accepted, from this port of the accepting player's. */
  | { t: "accepted"; stream: number; port: number }
  /** ... over, from either end; for one not accepted yet, by the listener's server: there's no listener. */
  | { t: "close"; stream: number; ours: boolean };

export type PeerFrame =
  | { type: typeof CONTROL; message: PeerMessage }
  | { type: typeof PTP; stream: number; ours: boolean; data: Uint8Array }
  /** A datagram from socket `from` (the sender's), to a player, a broadcast, the hub or the beacon. */
  | { type: typeof DATAGRAM; from: number; dmac: number; dport: number; payload: Uint8Array }
  /** A datagram straight into socket `to` (the receiver's), as from this MAC and port. */
  | {
      type: typeof DELIVER;
      to: number;
      mac: Uint8Array;
      port: number;
      payload: Uint8Array;
    };

/** Whether a frame has to arrive (peer-session.ts keeps it until it has). */
export function isReliable(type: number): boolean {
  return type === CONTROL || type === PTP;
}

const PTP_HEADER = 6;
const DATAGRAM_HEADER = 13;
const DELIVER_HEADER = 13;

/** Bytes in the JSON: `{"$": base64}`. */
function pack(this: unknown, key: string, value: unknown): unknown {
  // A Buffer has been through its own toJSON by now, so what it was is looked up.
  const was = (this as Record<string, unknown>)[key];
  return was instanceof Uint8Array
    ? { $: Buffer.from(was.buffer, was.byteOffset, was.byteLength).toString("base64") }
    : value;
}

function unpack(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("$" in value)) return value;
  const bytes = Buffer.from((value as { $: string }).$, "base64");
  // A view of the decoded bytes, as a plain Uint8Array, without copying them again.
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function encodeFrame(frame: PeerFrame): Uint8Array {
  switch (frame.type) {
    case CONTROL: {
      const text = JSON.stringify(frame.message, pack);
      const out = Buffer.allocUnsafe(1 + Buffer.byteLength(text));
      out[0] = CONTROL;
      out.write(text, 1);
      return out;
    }
    case PTP: {
      const out = Buffer.allocUnsafe(PTP_HEADER + frame.data.length);
      out[0] = PTP;
      out[1] = frame.ours ? 1 : 0;
      out.writeUInt32LE(frame.stream, 2);
      out.set(frame.data, PTP_HEADER);
      return out;
    }
    case DATAGRAM: {
      const out = Buffer.allocUnsafe(DATAGRAM_HEADER + frame.payload.length);
      out[0] = DATAGRAM;
      out.writeUInt32LE(frame.from, 1);
      out.writeUIntBE(frame.dmac, 5, 6);
      out.writeUInt16LE(frame.dport, 11);
      out.set(frame.payload, DATAGRAM_HEADER);
      return out;
    }
    case DELIVER: {
      const out = Buffer.allocUnsafe(DELIVER_HEADER + frame.payload.length);
      out[0] = DELIVER;
      out.writeUInt32LE(frame.to, 1);
      out.fill(0, 5, 11);
      out.set(frame.mac, 5);
      out.writeUInt16LE(frame.port, 11);
      out.set(frame.payload, DELIVER_HEADER);
      return out;
    }
  }
}

/** Reads a frame; throws at one that isn't. Its bytes are views of `bytes`. */
export function decodeFrame(bytes: Uint8Array): PeerFrame {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  switch (buf[0]) {
    case CONTROL: {
      const message = JSON.parse(buf.toString("utf8", 1), unpack) as PeerMessage;
      if (typeof message?.t !== "string") throw new Error("a control frame with no message");
      return { type: CONTROL, message };
    }
    case PTP:
      if (buf.length < PTP_HEADER) throw new Error("a PTP frame cut short");
      return {
        type: PTP,
        ours: buf[1] === 1,
        stream: buf.readUInt32LE(2),
        data: bytes.subarray(PTP_HEADER),
      };
    case DATAGRAM:
      if (buf.length < DATAGRAM_HEADER) throw new Error("a datagram frame cut short");
      return {
        type: DATAGRAM,
        from: buf.readUInt32LE(1),
        dmac: buf.readUIntBE(5, 6),
        dport: buf.readUInt16LE(11),
        payload: bytes.subarray(DATAGRAM_HEADER),
      };
    case DELIVER:
      if (buf.length < DELIVER_HEADER) throw new Error("a deliver frame cut short");
      return {
        type: DELIVER,
        to: buf.readUInt32LE(1),
        mac: bytes.subarray(5, 11),
        port: buf.readUInt16LE(11),
        payload: bytes.subarray(DELIVER_HEADER),
      };
    default:
      throw new Error(`frame type ${buf[0]}`);
  }
}
