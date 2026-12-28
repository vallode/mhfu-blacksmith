/**
 * Online play as one instance sees it, read from the blob's rf_ghost_box
 * (blob/village-ghosts.c). Who counts as online comes from the blob's static
 * `live[]`, the same array the Online row's "In the village" counts; nothing
 * names its address, so it's found by what it has to look like while peers
 * are being heard.
 */
import { AT } from "./layout.js";
import type { Psp } from "./psp.js";

const PEERS = 63;
const PEER = 0x2c;
const PEER_SIZE = 0x20;
const NAMES = 0x80c;
const NAME_SIZE = 0x14;
export const WANT = 0x28;
export const NET_ON = 4;
/** `live[]` starts here on each packet and loses one a frame. */
const LIVE = 300;
/** Where the players table holds the local hunter's name: SAVE + SAVE_FILE. */
export const NAME_AT = AT.save + 0x4a0;
/** How far from the box the blob's statics are looked for. */
const AROUND = 0x200000;
/** The end of the memory the debugger reads. */
const RAM_END = 0x0a000000;

export interface Box {
  net: number;
  want: number;
  /** Each peer slot's sequence number and name, as last written. */
  peers: { seq: number; name: string }[];
}

export async function findBox(psp: Psp): Promise<number> {
  const PIECE = 0x100000;
  for (let at = 0x08800000; at < RAM_END; at += PIECE) {
    const memory = await psp.read(at, PIECE);
    for (let i = memory.indexOf("GHST"); i >= 0; i = memory.indexOf("GHST", i + 1)) {
      if (i % 4 || i + 0x2c > memory.length) continue;
      if (memory.readUInt32LE(i + 0x24) <= 6 && memory.readUInt32LE(i + WANT) <= 1) return at + i;
    }
  }
  throw new Error("No rf_ghost_box in memory: is online play on this disc?");
}

export async function readBox(psp: Psp, at: number): Promise<Box> {
  const raw = await psp.read(at, NAMES + PEERS * NAME_SIZE);
  const name = (k: number) =>
    raw
      .toString("utf16le", NAMES + k * NAME_SIZE, NAMES + (k + 1) * NAME_SIZE)
      .replace(/\0.*$/s, "");
  return {
    net: raw.readUInt32LE(0x24),
    want: raw.readUInt32LE(WANT),
    peers: Array.from({ length: PEERS }, (_, k) => ({
      seq: raw.readUInt32LE(PEER + k * PEER_SIZE),
      name: name(k),
    })),
  };
}

/** The address of `live[]`, narrowed over several looks. */
export class LiveFinder {
  address: number | null = null;
  private candidates: Map<number, Set<string>> | null = null;
  private looks = 0;

  /** `slots`: the peer slots heard from just now, which are all that may count. */
  async look(psp: Psp, box: number, slots: ReadonlySet<number>): Promise<void> {
    if (this.address !== null || !slots.size) return;
    const from = box - AROUND;
    const memory = await psp.read(from, Math.min(2 * AROUND, RAM_END - from));
    const fits = (at: number) => {
      for (let k = 0; k < PEERS; k++) {
        const value = memory.readUInt16LE(at - from + 2 * k);
        if (slots.has(k) ? value < LIVE - 40 || value > LIVE : value !== 0) return false;
      }
      return true;
    };
    const seen = (at: number) =>
      [...slots].map((k) => memory.readUInt16LE(at - from + 2 * k)).join();
    if (!this.candidates) {
      this.candidates = new Map();
      for (let at = from; at <= from + memory.length - 2 * PEERS; at += 2) {
        if (fits(at)) this.candidates.set(at, new Set([seen(at)]));
      }
    } else {
      for (const [at, values] of this.candidates) {
        if (fits(at)) values.add(seen(at));
        else this.candidates.delete(at);
      }
    }
    if (!this.candidates.size) this.candidates = null;
    else if (++this.looks >= 6) {
      // Constants that happen to fit never move; a countdown does.
      const moving = [...this.candidates].filter(([, values]) => values.size > 1);
      if (moving.length === 1) this.address = moving[0]![0];
    }
  }

  /** The slots the game counts as online. Needs `address`. */
  async slots(psp: Psp): Promise<number[]> {
    const raw = await psp.read(this.address!, 2 * PEERS);
    return Array.from({ length: PEERS }, (_, k) => k).filter((k) => raw.readUInt16LE(2 * k) > 0);
  }
}
