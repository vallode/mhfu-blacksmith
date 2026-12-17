/**
 * Soullink on an online quest (packages/whetstone/blob/pact-soul.c, talking
 * through pact-vote.c): the hunters on the quest share one health, kept here.
 *
 * Each disc sends SOUL, its own hunter's changes to their health since the
 * pact was sealed, as a running sum in shares of FULL (a hit takes its share
 * of that hunter's most health off, a heal adds it), from its pact socket.
 * The sum's growth since the last SOUL is added to the whole, which is at
 * most FULL. When the whole runs out, it's that hunter's faint: their count
 * of faints goes up, and the whole is full again. A SOUL also says the
 * hunter's faints as the disc counts them, the game's own among them (a hit
 * past the health shown): a count ahead of the server's is a faint too, and
 * the server's catches up to it, so one faint is never counted twice. Each
 * SOUL_STATE says the whole, how much of the hunter's sum it has counted
 * (the disc shows the rest on top of it, until it's counted), and that
 * hunter's faints.
 *
 * A quest's Soullink is known by its vote's seed, which every disc on it
 * has and no other quest shares; a hall keeps up to MAX_LINKS quests' at
 * once (two parties, or a disc still on the last quest), the least lately
 * heard from going first, until the hall's group is gone. A hunter's first
 * SOUL to a link (a server restarted mid-quest) sets where its sum and
 * faints start, rather than counting them.
 *
 * Little endian, after link.ts's 8-byte header:
 *
 *   SOUL         game    seed u32, sum s32, version u8, 0, faints u16
 *   SOUL_STATE   server  seed u32, whole s32, counted s32, faints u16, 0 [2]
 */

import { HEADER, LINK_MAGIC } from "./link.js";

export const SOUL = 19;
export const SOUL_STATE = 20;
export const SOUL_VERSION = 1;
export const SOUL_SIZE = HEADER + 12;
export const SOUL_STATE_SIZE = HEADER + 16;
/** The whole health, as the blob's RF_SOUL_FULL. */
export const FULL = 0x10000;
/** Hunters on one quest at most: a hall room holds six. */
export const MAX_SOULS = 8;
/** Quests' links kept in one hall. */
export const MAX_LINKS = 4;

/** A SOUL, read. */
export interface SoulAsk {
  seed: number;
  sum: number;
  faints: number;
}

/** What `ask` says to send: each packet to its MAC. */
export interface SoulAnswer {
  to: { mac: string; packet: Uint8Array }[];
}

interface Soul {
  sum: number;
  faints: number;
}

interface Link {
  seed: number;
  /** When it was last heard from, in asks to the hall: the least lately goes first. */
  heard: number;
  whole: number;
  souls: Map<string, Soul>;
}

/** What Souls.handOver gives. */
export interface SoulsState {
  halls: Map<string, { asks: number; links: Map<number, Link> }>;
}

/** Whether a packet to the beacon is a SOUL (a cheap look, before reading it). */
export function isSoul(payload: Uint8Array): boolean {
  return (
    payload.length >= HEADER &&
    payload[4] === SOUL &&
    new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(0, true) ===
      LINK_MAGIC
  );
}

/** A SOUL's body, or undefined if it isn't one. */
export function readSoul(payload: Uint8Array): SoulAsk | undefined {
  if (payload.length < SOUL_SIZE || !isSoul(payload)) return undefined;
  if (payload[HEADER + 8] !== SOUL_VERSION) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  return {
    seed: view.getUint32(HEADER, true),
    sum: view.getInt32(HEADER + 4, true),
    faints: view.getUint16(HEADER + 10, true),
  };
}

/** Whether faint count `a` is past `b`, as 16-bit counts that wrap. */
function ahead(a: number, b: number): boolean {
  const d = (a - b) & 0xffff;
  return d > 0 && d < 0x8000;
}

export class Souls {
  private readonly halls: SoulsState["halls"] = new Map();

  /** The quests' shared health, for the process that takes over (handover.ts); `takeOver` goes on with it. */
  handOver(): SoulsState {
    return { halls: this.halls };
  }

  takeOver({ halls }: SoulsState): void {
    for (const [group, hall] of halls) this.halls.set(group, hall);
  }

  /** Quests kept, for the tests and stats. */
  get size(): number {
    let n = 0;
    for (const hall of this.halls.values()) n += hall.links.size;
    return n;
  }

  /**
   * A SOUL from `from` in the hall `group`: the state back to it, and to
   * every hunter of the quest when the whole changed.
   */
  ask(group: string, from: string, ask: SoulAsk): SoulAnswer | undefined {
    // A quest's seed is never 0 (pacts.ts).
    if (!ask.seed) return undefined;
    let hall = this.halls.get(group);
    if (!hall) {
      hall = { asks: 0, links: new Map() };
      this.halls.set(group, hall);
    }
    let link = hall.links.get(ask.seed);
    if (!link) {
      if (hall.links.size >= MAX_LINKS) {
        let oldest: Link | undefined;
        for (const l of hall.links.values()) if (!oldest || l.heard < oldest.heard) oldest = l;
        hall.links.delete(oldest!.seed);
      }
      link = { seed: ask.seed, heard: 0, whole: FULL, souls: new Map() };
      hall.links.set(ask.seed, link);
    }
    link.heard = ++hall.asks;
    let soul = link.souls.get(from);
    let changed = false;
    if (!soul) {
      if (link.souls.size >= MAX_SOULS) return undefined;
      // Where this hunter starts: nothing of it counted till it changes.
      soul = { sum: ask.sum, faints: ask.faints };
      link.souls.set(from, soul);
    } else if (ahead(ask.faints, soul.faints)) {
      // The disc's faint (the game's own) the server hadn't counted: the whole ran out, and its sum with it.
      soul.faints = ask.faints;
      soul.sum = ask.sum;
      link.whole = FULL;
      changed = true;
    } else {
      const change = ask.sum - soul.sum;
      soul.sum = ask.sum;
      if (change) {
        changed = true;
        link.whole = Math.min(FULL, link.whole + change);
        if (link.whole <= 0) {
          soul.faints = (soul.faints + 1) & 0xffff;
          link.whole = FULL;
        }
      }
    }
    const macs = changed ? [...link.souls.keys()] : [from];
    return {
      to: macs.map((mac) => ({ mac, packet: this.packet(link, link.souls.get(mac)!) })),
    };
  }

  /** The hall's group is gone: its quests with it. */
  forget(group: string): void {
    this.halls.delete(group);
  }

  private packet(link: Link, soul: Soul): Uint8Array {
    const out = new Uint8Array(SOUL_STATE_SIZE);
    const view = new DataView(out.buffer);
    view.setUint32(0, LINK_MAGIC, true);
    out[4] = SOUL_STATE;
    view.setUint32(HEADER, link.seed, true);
    view.setInt32(HEADER + 4, link.whole, true);
    view.setInt32(HEADER + 8, soul.sum | 0, true);
    view.setUint16(HEADER + 12, soul.faints, true);
    return out;
  }
}
