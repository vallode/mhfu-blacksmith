/**
 * Names nobody else may go by online: the team's (TEAM_ACCOUNTS' `name=id`
 * entries) and the server's own. A hunter using one shows to the others as
 * "Hunter" until it proves (link.ts) that it's linked to the name's account.
 *
 * It covers every name the server passes on: the PPSSPP nickname (chat, peer
 * lists), the hunter's name in the village's, the hall's, a
 * quest's and the hunt statistics' packets, and the
 * Discord name a chat line is tagged with, which its owner picks freely.
 *
 * A name matches whole, in any case, spacing and punctuation, and with the
 * usual lookalikes (VaIlode, Va11ode, a Cyrillic а). Longer names that only
 * hold one don't, so nobody is renamed for sharing a few letters.
 */

import { NAME_CHARS, HALL_NAME_AT, hallNamed, isGamePacket } from "./hall.js";
import { ghostKind, ghostName, IDENTITY, V1 } from "./ghost.js";
import { macHex } from "./marks.js";
import { NICKNAME_LEN } from "./protocol.js";

/** What everyone else sees in a protected name's place. */
export const STAND_IN = "Hunter";
/** The names the server, its hub and beacon, and the bot go by: nobody's. */
const OURS = ["Server", "Whetstone", "Pokke", "Guild", "Mossie"];

/** Letters drawn like another, each to the one it's compared as; i, l and 1 are all one. */
const LOOKALIKES: Record<string, string> = {
  ...{ "0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s" },
  ...{ i: "l", "|": "l", "!": "l", ı: "l" },
  // Greek (lower case, and λ for Λ), then Cyrillic.
  ...{ α: "a", λ: "a", ν: "v", ο: "o", ι: "l", κ: "k", ε: "e", ρ: "p", χ: "x", υ: "u", τ: "t" },
  ...{ а: "a", е: "e", о: "o", р: "p", с: "c", х: "x", у: "y", к: "k", ѕ: "s", і: "l", ԁ: "d" },
  ...{ һ: "h", ӏ: "l", ѵ: "v", м: "m", т: "t", в: "b", н: "h", г: "r" },
};

/** What foldName makes of each ASCII character, by its code: NFKD leaves these as they are. */
const ASCII_FOLDS = Array.from({ length: 0x80 }, (_, code) => fold(String.fromCharCode(code)));

/** A name as it's compared: lower case, lookalikes as one, nothing but letters and digits. */
export function foldName(name: string): string {
  let out = "";
  for (let k = 0; k < name.length; k++) {
    const code = name.charCodeAt(k);
    if (code >= 0x80) return fold(name);
    out += ASCII_FOLDS[code];
  }
  return out;
}

function fold(name: string): string {
  let out = "";
  for (const c of name.normalize("NFKD").toLowerCase()) out += LOOKALIKES[c] ?? c;
  return out.replace(/[^\p{L}\p{N}]/gu, "");
}

export class Names {
  /** Each protected name, folded, and the accounts that may use it (none: nobody). */
  private readonly owners = new Map<string, Set<string>>();

  constructor(team: Iterable<{ name?: string; discordId: string }> = []) {
    for (const name of OURS) this.owners.set(foldName(name), new Set());
    for (const { name, discordId } of team) {
      if (!name) continue;
      const key = foldName(name);
      const owners = this.owners.get(key) ?? new Set();
      this.owners.set(key, owners.add(discordId));
    }
  }

  /** Whether this account (undefined: not proven) may go by the name. */
  allows(name: string, discordId: string | undefined): boolean {
    const owners = this.owners.get(foldName(name));
    return !owners || (discordId !== undefined && owners.has(discordId));
  }
}

const NICKNAME = new Uint8Array(NICKNAME_LEN);
new TextEncoder().encodeInto(STAND_IN, NICKNAME);
/** STAND_IN as a login's nickname. */
export const STAND_IN_NICKNAME: Uint8Array = NICKNAME;

/** A name in a packet: where it is, and whose, by MAC, when that isn't the packet's sender. */
interface NameAt {
  text: string;
  at: number;
  chars: number;
  mac?: string;
}

/**
 * The quest's packets with whole hunter records, as a hunter takes a quest and
 * the party leaves on it: 0x66, theirs to the host and the host's of them, or
 * itself, to the rest, and 0x67, the host's of everyone. A record starts
 * 00 00 00 12, then the name (UTF-16, 8 characters), and has its hunter's MAC
 * just before, or zeros for the sender's own. What follows the name starts 19
 * bytes into it: change that, and a host's guests get a communication error.
 * (Seen in PPSSPP, EU.)
 */
const RECORDS = new Set([0x66, 0x67]);
/** Whetstone's hunt statistics, 'HST1' and 'HST2' (packages/whetstone/blob/hunt-stats.c), and their name. */
const STATS_MAGICS = new Set([0x31545348, 0x32545348]);
const STATS_NAME_AT = 16;

/** UTF-16 up to its first 0, or character below `least`. */
function textAt(p: Uint8Array, at: number, chars: number, least = 1): string {
  let out = "";
  for (let k = at; k < at + 2 * chars && k + 1 < p.length; k += 2) {
    const c = p[k]! | (p[k + 1]! << 8);
    if (c < least) break;
    out += String.fromCharCode(c);
  }
  return out;
}

/** The hunters' names a packet gives. */
function namesIn(payload: Uint8Array): NameAt[] {
  const kind = ghostKind(payload);
  if (kind === V1 || kind === IDENTITY) {
    // Only what a disc reads of it, up to a control character: an identity's last word is the languages its player speaks.
    const at = ghostName(payload, kind).byteOffset - payload.byteOffset;
    return [{ text: textAt(payload, at, NAME_CHARS, 0x20), at, chars: NAME_CHARS }];
  }
  if (hallNamed(payload))
    return [
      { text: textAt(payload, HALL_NAME_AT, NAME_CHARS), at: HALL_NAME_AT, chars: NAME_CHARS },
    ];
  if (isGamePacket(payload) && RECORDS.has(payload[6]!)) return recordNames(payload);
  if (payload.length >= STATS_NAME_AT + 2 * NAME_CHARS) {
    const magic = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true);
    if (STATS_MAGICS.has(magic))
      return [
        { text: textAt(payload, STATS_NAME_AT, NAME_CHARS), at: STATS_NAME_AT, chars: NAME_CHARS },
      ];
  }
  return [];
}

function recordNames(p: Uint8Array): NameAt[] {
  const out: NameAt[] = [];
  // From the header's end: room for a MAC and the mark before each name.
  for (let at = 34; at + 2 * NAME_CHARS <= p.length; at++) {
    if (p[at - 1] !== 0x12 || p[at - 2] || p[at - 3] || p[at - 4]) continue;
    const text = textAt(p, at, NAME_CHARS);
    if (!text) continue;
    const mac = macHex(p.subarray(at - 10, at - 4));
    out.push({ text, at, chars: NAME_CHARS, mac: /^0+$/.test(mac) ? undefined : mac });
  }
  return out;
}

/**
 * The packet as the others may have it: itself, or a copy with STAND_IN for
 * each name `allowed` says no to, for its sender or the hunter with `mac`.
 */
export function vouched(
  payload: Uint8Array,
  allowed: (name: string, mac?: string) => boolean,
): Uint8Array {
  let out = payload;
  for (const { text, at, chars, mac } of namesIn(payload)) {
    if (allowed(text, mac)) continue;
    if (out === payload) out = new Uint8Array(payload); // a Buffer's slice() would be a view
    for (let k = 0; k < chars; k++) {
      out[at + 2 * k] = k < STAND_IN.length ? STAND_IN.charCodeAt(k) : 0;
      out[at + 2 * k + 1] = 0;
    }
  }
  return out;
}

/**
 * A chat line from someone with no tag, which mustn't look as if it had one:
 * the server's tags are a [name] in front, so a bracket that opens it is a
 * round one.
 */
export function untagged(text: Uint8Array): Uint8Array {
  let at = 0;
  while (text[at] === 0x20) at++;
  if (text[at] !== 0x5b) return text;
  const out = new Uint8Array(text);
  out[at] = 0x28;
  const close = out.indexOf(0x5d, at);
  if (close >= 0) out[close] = 0x29;
  return out;
}
