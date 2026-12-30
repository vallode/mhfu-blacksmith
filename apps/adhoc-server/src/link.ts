/**
 * Linking Whetstone hunters to Discord accounts (docs/account-linking.md).
 *
 * Discord asks for a link (`start`, from the bot through api.ts) and gets a
 * sequence of eight PSP buttons to show the player. The player presses them in
 * the game, which sends them to the server in an ENTER packet; a match links
 * that game's hunter to the account that asked. The game gets a random key
 * to keep in its save, and from then on proves it holds it each time it goes
 * online (HELLO, CHALLENGE, PROOF), without sending it again.
 *
 * The game talks to the server through PDP datagrams sent to the beacon's
 * MAC from the village ghosts' socket (LINK_PORT, plus the player's PPSSPP
 * port offset on the relay); the hub hands those to `packet` instead of relaying them,
 * and sends what it returns back as datagrams from the beacon. Nothing here
 * knows about sockets.
 *
 * Packets: little endian, an 8-byte header (the magic 'LNK1', a type byte,
 * three zero bytes), then by type:
 *
 *   HELLO      game    hunter ID [16] (zero if none), save name u16[10]
 *   CHALLENGE  server  nonce [16]
 *   PROOF      game    hunter ID [16], SipHash-2-4(key, nonce ‖ sender MAC) [8]
 *   KNOWN      server  Discord name, ASCII [32]
 *   FORGET     server  hunter ID [16]: unlinked, the game drops its key
 *   ENTER      game    buttons [8] (discs before eight: [6], 0 [2]), hunter ID [16] (zero if none), save name u16[10]
 *   LINKED     server  hunter ID [16], key [16], Discord name, ASCII [32]
 *   WRONG      server  tries left [1] (0: wait), 0 [3]
 *
 * ENTER's hunter ID is the one the save has had so far, which the new link
 * replaces, stats and all. IDs aren't secret, so it's taken only from a player
 * that proved to be that hunter this session, or for a hunter of the very
 * account that asked for the link; any other is passed over, and the save is
 * linked as one that had none.
 *
 * Other types (hunts.ts's HUNT) go to `LinkerOptions.other`; marks.ts's
 * MARKS_ASK is the hub's, which answers it with the hall's marks.
 *
 * The blob mirrors these in packages/whetstone/blob/link.c.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Account, PresenceStore } from "./live.js";
import type { MarkStore } from "./marks.js";
import { siphash24 } from "./siphash.js";

/** The port the game's link packets go to, on the beacon's MAC: the village ghosts' own. */
export const LINK_PORT = 20100;
export const LINK_MAGIC = 0x314b4e4c; // 'LNK1'
export const HEADER = 8;

export const HELLO = 1;
export const CHALLENGE = 2;
export const PROOF = 3;
export const KNOWN = 4;
export const FORGET = 5;
export const ENTER = 6;
export const LINKED = 7;
export const WRONG = 8;

export const ID_LEN = 16;
export const KEY_LEN = 16;
export const NONCE_LEN = 16;
export const TAG_LEN = 8;
/** The save's hunter name: UTF-16, as the game keeps it. */
export const NAME_CHARS = 10;
/** A Discord name as the game can print it. */
export const DISCORD_NAME_LEN = 32;

export const HELLO_SIZE = HEADER + ID_LEN + NAME_CHARS * 2;
export const PROOF_SIZE = HEADER + ID_LEN + TAG_LEN;
export const ENTER_SIZE = HEADER + 8 + ID_LEN + NAME_CHARS * 2;

/**
 * The buttons by the number the game sends: the face buttons, then the d-pad
 * clockwise from up. The game takes any of them; a sequence is made of the
 * d-pad's (DPAD_FIRST on), which look the same in Discord and in game, with
 * PSP or Xbox button icons alike.
 *
 * A sequence is eight, 4^8 = 65,536 of them. A disc from before that takes six and sends them at the
 * sixth, so the first six alone link too (4^6 = 4096), and no two waiting sequences begin alike.
 * Those entries are counted apart (ALL_TRIES): whoever uses them up locks out old discs only.
 */
export const BUTTONS = ["△", "○", "×", "□", "↑", "→", "↓", "←"] as const;
export const DPAD_FIRST = 4;
/** The buttons that tell waiting sequences apart, and all an older disc enters. */
export const SEQUENCE_LEN = 6;
/** The ones after those. */
export const REST_LEN = 2;

/** How long a sequence waits to be entered. */
export const SEQUENCE_MS = 10 * 60 * 1000;
/**
 * Wrong entries allowed per player (senderKey) and per address (an IPv6 address's
 * /64, addressKey) in TRIES_MS, and from everyone together: the player picks
 * the MAC and addresses are cheap, so ALL_TRIES is what bounds a guesser.
 * Past it every entry gets WRONG, right or not, until the window ends.
 */
export const TRIES = 5;
export const ALL_TRIES = 50;
/** ... and of entries of all eight buttons, which are as hard to guess right in this many. */
export const ALL_LONG_TRIES = ALL_TRIES * 4 ** REST_LEN;
export const TRIES_MS = 10 * 60 * 1000;
/** Sequences waiting at once; past it /link is refused (start gives undefined). */
export const MAX_WAITING = 512;
/**
 * A game sends an entered sequence again every 2 s while it waits for the
 * answer (packages/whetstone/blob/link.c, RESEND_EVERY): the same wrong
 * sequence from the same player within this long is that copy, answered as
 * the first was, and costs no try.
 */
export const RESENT_MS = 15 * 1000;
/** How long a challenge waits for its proof. */
export const CHALLENGE_MS = 30 * 1000;
/** Challenges waiting at once; past it the oldest goes, and its game's next HELLO gets another. */
export const MAX_CHALLENGES = 4096;
/**
 * Hunters linked to one account: as many as Discord's menu for /unlink can list. Past it a
 * link that would add one is refused; one that replaces a hunter of the account isn't.
 */
export const MAX_HUNTERS_PER_ACCOUNT = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface HunterRow {
  /** The hunter's ID, hex. */
  id: string;
  key: Uint8Array;
  discordId: string;
  /** The save's hunter name when it was linked. */
  saveName: string;
  /** Discord's display name when it was linked, as the game prints it. */
  discordName: string;
  /** When it was linked, ms. */
  linkedAt: number;
  /** The day it was last seen online (days since 1970). */
  lastSeen: number;
}

/** Where links are kept: store.ts's SQLite file, or memory in the tests. */
export interface LinkStore {
  get(id: string): HunterRow | undefined;
  put(row: HunterRow): void;
  delete(id: string): boolean;
  byDiscord(discordId: string): HunterRow[];
  seen(id: string, day: number): void;
  /**
   * Forgets what an account chose beside its links (live roles, live.ts),
   * once it has no hunter left. Not part of delete: a relink deletes the old
   * row before it puts the new one, and must keep the account's choices.
   */
  forgetAccount?(discordId: string): void;
  /**
   * Runs `work`, whose changes are all kept or, if it throws, none. A store
   * without it (memory) just has `work` run. Not to be nested, nor `work` to
   * start one of stats.ts's, which is on the same file.
   */
  transaction?<T>(work: () => T): T;
  /** Calls `changed` with each account whose hunters change from here on (put, delete). */
  watch?(changed: (discordId: string) => void): void;
  /** The file it's kept in: with stats.ts's in the same one, boards.ts joins the two. */
  readonly db?: DatabaseSync;
}

/** Entries a cache of hunters or accounts holds at most. */
export const REMEMBERED = 4096;

/** Keeps a value in a cache, in place of its oldest entry when it's full. */
export function remember<K, V>(cache: Map<K, V>, key: K, value: V): void {
  if (cache.size >= REMEMBERED && !cache.has(key)) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
}

export class MemoryStore implements LinkStore, PresenceStore, MarkStore {
  readonly rows = new Map<string, HunterRow>();
  /** Each account's marks, and the one it chose to show (marks.ts). */
  readonly given = new Map<string, Set<number>>();
  readonly choices = new Map<string, number>();
  /** Accounts that turned live roles off (live.ts); on is the default. */
  readonly hidden = new Set<string>();
  private readonly watchers = new Set<(discordId: string) => void>();
  watch(changed: (discordId: string) => void) {
    this.watchers.add(changed);
  }
  private changed(discordId: string) {
    for (const watcher of this.watchers) watcher(discordId);
  }
  get(id: string) {
    return this.rows.get(id);
  }
  put(row: HunterRow) {
    const was = this.rows.get(row.id)?.discordId;
    this.rows.set(row.id, row);
    if (was !== undefined && was !== row.discordId) this.changed(was);
    this.changed(row.discordId);
  }
  delete(id: string) {
    const was = this.rows.get(id);
    if (!was) return false;
    this.rows.delete(id);
    this.changed(was.discordId);
    return true;
  }
  byDiscord(discordId: string) {
    return [...this.rows.values()].filter((r) => r.discordId === discordId);
  }
  seen(id: string, day: number) {
    const row = this.rows.get(id);
    if (row) row.lastSeen = day;
  }
  accounts(): Account[] {
    const since = new Map<string, number>();
    for (const r of this.rows.values())
      since.set(r.discordId, Math.min(since.get(r.discordId) ?? Infinity, r.linkedAt));
    return [...since].map(([discordId, at]) => ({ discordId, since: at }));
  }
  presence(discordId: string) {
    return !this.hidden.has(discordId);
  }
  forgetAccount(discordId: string) {
    this.hidden.delete(discordId);
  }
  setPresence(discordId: string, on: boolean) {
    if (on) this.hidden.delete(discordId);
    else this.hidden.add(discordId);
  }
  marks(discordId: string) {
    return [...(this.given.get(discordId) ?? [])].sort((a, b) => a - b);
  }
  give(discordId: string, mark: number) {
    this.given.set(discordId, new Set(this.given.get(discordId)).add(mark));
    this.changed(discordId);
  }
  chosen(discordId: string) {
    return this.choices.get(discordId);
  }
  choose(discordId: string, mark: number) {
    this.choices.set(discordId, mark);
    this.changed(discordId);
  }
}

/** A link Discord asked for, waiting for its buttons. */
export interface Waiting {
  discordId: string;
  discordName: string;
  /** The buttons after the first six, as a key; undefined from a release that had only six. */
  rest?: string;
  /** The interaction's token: the server edits the bot's reply with it. */
  token: string;
  expiresAt: number;
}

/** Who sent a packet: the player's MAC and the address it came from. */
export interface Sender {
  mac: Uint8Array;
  addr?: string;
  /** The hunter this player proved to be earlier this session, hex. */
  hunter?: string;
}

export interface Answer {
  /** Packets to send back, each from the beacon. */
  replies: Uint8Array[];
  /** The hunter this player is now known to be, hex, if this packet proved or linked it. */
  hunter?: string;
}

export interface LinkerOptions {
  store: LinkStore;
  now?: () => number;
  random?: (n: number) => Uint8Array;
  /** A link was made: tell Discord (server.ts edits the bot's reply). */
  linked?: (waiting: Waiting, row: HunterRow) => void;
  /** A packet of a type the linker doesn't speak (hunts.ts's HUNT). */
  other?: (from: Sender, payload: Uint8Array) => Answer;
  /**
   * A hunter's link was replaced by a new one (`to`, a new ID: relinked or
   * moved to another account), or removed (`to` undefined: unlinked), for
   * what's kept by hunter ID elsewhere (stats.ts).
   */
  replaced?: (from: string, to: string | undefined) => void;
  /** A line for the server's log: each link asked for, entered or left to expire, and each proof. */
  log?: (line: string) => void;
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const isZero = (bytes: Uint8Array) => bytes.every((b) => b === 0);
/** Whether two secrets are the same, in a time that doesn't say where they differ. */
const sameSecret = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

/** Used when a Discord name has no ASCII characters the game's font can print. */
export const FALLBACK_NAME = "your account";

/** A Discord name as the game's font can print it: ASCII, at most 31 characters. */
export function printableName(name: string): string {
  const ascii = name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/[~]/g, "") // the game's HUD codes start with ~
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DISCORD_NAME_LEN - 1);
  return ascii || FALLBACK_NAME;
}

/** The save's hunter name in a packet: UTF-16 up to its first 0. */
function saveNameAt(bytes: Uint8Array, at: number): string {
  let s = "";
  for (let k = 0; k < NAME_CHARS; k++) {
    const c = (bytes[at + 2 * k] ?? 0) | ((bytes[at + 2 * k + 1] ?? 0) << 8);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

/** A link packet of `size` bytes: its header written, the body zero. */
export function packet(type: number, size: number): { out: Uint8Array; view: DataView } {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, LINK_MAGIC, true);
  out[4] = type;
  return { out, view };
}

function ascii(out: Uint8Array, at: number, text: string): void {
  for (let k = 0; k < Math.min(text.length, DISCORD_NAME_LEN - 1); k++)
    out[at + k] = text.charCodeAt(k);
}

/** The buttons as a key for the waiting map. */
const sequenceKey = (buttons: ArrayLike<number>) => Array.from(buttons).join("");

/**
 * What the per-address limit counts an address as: an IPv4 address itself
 * (IPv4-mapped too), an IPv6 address by its /64, which one subscriber holds.
 */
export function addressKey(addr: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  if (v4) return v4[1]!;
  if (!addr.includes(":")) return addr;
  const [head = "", tail] = addr.split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [
          ...left,
          ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"),
          ...right,
        ];
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(":")}::/64`;
}

/**
 * A player as the linker tells them apart: the MAC, and the address it came from if known.
 * A MAC isn't secret, so a stranger's packets on it must not touch what's kept for its owner.
 */
function senderKey(from: Sender): string {
  const mac = hex(from.mac);
  return from.addr ? `${mac}@${addressKey(from.addr)}` : mac;
}

/** What Linker.handOver gives: what isn't in the store. */
export interface LinkerState {
  waiting: Map<string, Waiting>;
  waitingFor: Map<string, string>;
  /** Absent from a state read back from disk (state-file.ts). */
  challenges?: Map<string, { id: string; nonce: Uint8Array; at: number }>;
  wrong: Map<string, { count: number; since: number }>;
  /** Absent from a release before it, as is `lastWrong`. */
  entered?: Map<string, Entered>;
  lastWrong?: Map<string, LastWrong>;
}

/** A player's last wrong entry, for its copies (RESENT_MS). */
interface LastWrong {
  key: string;
  at: number;
  left: number;
}

/**
 * A sequence that made a link, kept for the rest of its time: the same game
 * entering it again (its LINKED lost, or late past the game's wait) is sent
 * the same LINKED, not a WRONG that costs it a try.
 */
interface Entered {
  /** The player that entered it, MAC hex. */
  mac: string;
  /** The buttons it was entered as, all of them. */
  all?: string;
  /** The hunter it made, hex. */
  id: string;
  key: Uint8Array;
  linked: Uint8Array;
  expiresAt: number;
}

/** The wrong-entry counts of everyone together, by whether all eight buttons were entered. */
const ALL = "all";
const ALL_LONG = "all long";

export class Linker {
  private readonly store: LinkStore;
  private readonly now: () => number;
  private readonly random: (n: number) => Uint8Array;
  /** Waiting links by their buttons, and each account's one. */
  private waiting = new Map<string, Waiting>();
  private waitingFor = new Map<string, string>();
  /** Challenges sent, by player (senderKey), the oldest first. */
  private challenges = new Map<string, { id: string; nonce: Uint8Array; at: number }>();
  /** Wrong entries by player (senderKey) and by address. */
  private wrong = new Map<string, { count: number; since: number }>();
  /** Sequences that made a link, by their buttons (Entered). */
  private entered = new Map<string, Entered>();
  /** Each player's last wrong entry, by senderKey. */
  private lastWrong = new Map<string, LastWrong>();

  constructor(private readonly options: LinkerOptions) {
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.random = options.random ?? ((n) => new Uint8Array(randomBytes(n)));
  }

  /**
   * The links waiting for their buttons, challenges and wrong tries, for the process that
   * takes over (handover.ts); `takeOver` goes on with them.
   */
  handOver(): LinkerState {
    const { waiting, waitingFor, challenges, wrong, entered, lastWrong } = this;
    return { waiting, waitingFor, challenges, wrong, entered, lastWrong };
  }

  takeOver(state: LinkerState): void {
    this.waiting = state.waiting;
    this.waitingFor = state.waitingFor;
    this.challenges = state.challenges ?? new Map();
    this.wrong = state.wrong;
    this.entered = state.entered ?? new Map();
    this.lastWrong = state.lastWrong ?? new Map();
  }

  /**
   * Discord asks to link: a new sequence for the account, in place of any it
   * was waiting on. No two waiting sequences are the same. Undefined when
   * MAX_WAITING are already waiting.
   */
  start(
    discordId: string,
    discordName: string,
    token: string,
  ): { buttons: number[]; expiresAt: number } | undefined {
    this.expire();
    const old = this.waitingFor.get(discordId);
    if (old !== undefined) {
      this.waiting.delete(old);
      this.waitingFor.delete(discordId);
    }
    if (this.waiting.size >= MAX_WAITING) {
      this.options.log?.(`link for ${quoted(discordName)} refused: ${MAX_WAITING} already waiting`);
      return undefined;
    }
    let buttons: number[];
    do {
      buttons = Array.from(this.random(SEQUENCE_LEN), (b) => DPAD_FIRST + (b & 3));
    } while (this.waiting.has(sequenceKey(buttons)));
    const expiresAt = this.now() + SEQUENCE_MS;
    const key = sequenceKey(buttons);
    const last = Array.from(this.random(REST_LEN), (b) => DPAD_FIRST + (b & 3));
    this.waiting.set(key, {
      discordId,
      discordName: printableName(discordName),
      rest: sequenceKey(last),
      token,
      expiresAt,
    });
    this.waitingFor.set(discordId, key);
    this.options.log?.(
      `link asked by ${quoted(discordName)}` +
        (old !== undefined ? " (in place of their last)" : ""),
    );
    return { buttons: [...buttons, ...last], expiresAt };
  }

  /** The account's hunters. */
  hunters(discordId: string): HunterRow[] {
    return this.store.byDiscord(discordId);
  }

  /** The Discord name a hunter was linked under, if still linked. */
  discordName(id: string): string | undefined {
    return this.store.get(id)?.discordName;
  }

  /** The account a hunter is linked to, if still linked. */
  accountOf(id: string): string | undefined {
    return this.store.get(id)?.discordId;
  }

  /** Unlinks one of the account's hunters; false if it isn't theirs. */
  unlink(discordId: string, id: string): boolean {
    const row = this.store.get(id);
    if (!row || row.discordId !== discordId) return false;
    const removed = this.store.delete(id);
    if (removed) this.options.replaced?.(id, undefined);
    this.forgetIfEmpty(discordId);
    return removed;
  }

  /** An account with no hunter left forgets its choices (LinkStore.forgetAccount). */
  private forgetIfEmpty(discordId: string): void {
    if (!this.store.byDiscord(discordId).length) this.store.forgetAccount?.(discordId);
  }

  /** A packet a game sent to the beacon: what to answer, if anything. */
  packet(from: Sender, payload: Uint8Array): Answer {
    if (payload.length < HEADER) return { replies: [] };
    const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
    if (view.getUint32(0, true) !== LINK_MAGIC) return { replies: [] };
    switch (payload[4]) {
      case HELLO:
        return payload.length >= HELLO_SIZE ? this.hello(from, payload) : { replies: [] };
      case PROOF:
        return payload.length >= PROOF_SIZE ? this.proof(from, payload) : { replies: [] };
      case ENTER:
        return payload.length >= ENTER_SIZE ? this.enter(from, payload) : { replies: [] };
      default:
        return this.options.other?.(from, payload) ?? { replies: [] };
    }
  }

  private hello(from: Sender, payload: Uint8Array): Answer {
    const idBytes = payload.subarray(HEADER, HEADER + ID_LEN);
    if (isZero(idBytes)) return { replies: [] };
    const id = hex(idBytes);
    if (!this.store.get(id)) {
      this.options.log?.(
        `hello ${hex(from.mac)}: hunter ${id.slice(0, 8)} isn't linked, sent FORGET`,
      );
      return { replies: [this.forget(idBytes)] };
    }
    const nonce = this.random(NONCE_LEN);
    this.challenge(senderKey(from), id, nonce);
    const { out } = packet(CHALLENGE, HEADER + NONCE_LEN);
    out.set(nonce, HEADER);
    return { replies: [out] };
  }

  /** Notes a challenge sent, the last of `challenges`, dropping those past their time or MAX_CHALLENGES. */
  private challenge(who: string, id: string, nonce: Uint8Array): void {
    const now = this.now();
    this.challenges.delete(who);
    for (const [other, c] of this.challenges) {
      if (now - c.at <= CHALLENGE_MS && this.challenges.size < MAX_CHALLENGES) break;
      this.challenges.delete(other);
    }
    this.challenges.set(who, { id, nonce, at: now });
  }

  private proof(from: Sender, payload: Uint8Array): Answer {
    const who = hex(from.mac);
    const sender = senderKey(from);
    const challenge = this.challenges.get(sender);
    this.challenges.delete(sender);
    const id = hex(payload.subarray(HEADER, HEADER + ID_LEN));
    const failed = (why: string): Answer => {
      this.options.log?.(`proof ${who}: ${why}`);
      return { replies: [] };
    };
    if (!challenge) return failed("no challenge sent");
    if (challenge.id !== id) return failed("for another hunter than its hello");
    if (this.now() - challenge.at > CHALLENGE_MS) return failed("too late");
    const row = this.store.get(id);
    if (!row) return failed(`hunter ${id.slice(0, 8)} isn't linked`);
    const message = new Uint8Array(NONCE_LEN + 6);
    message.set(challenge.nonce);
    message.set(from.mac, NONCE_LEN);
    const want = siphash24(row.key, message);
    const got = payload.subarray(HEADER + ID_LEN, HEADER + ID_LEN + TAG_LEN);
    if (!sameSecret(want, got)) return failed("wrong key (a shared MAC?)");
    // A day is all that's kept: a write for its first proof only.
    const today = Math.floor(this.now() / DAY_MS);
    if (row.lastSeen !== today) this.store.seen(id, today);
    this.options.log?.(`proof ${who}: hunter ${id.slice(0, 8)}, ${quoted(row.discordName)}`);
    const { out } = packet(KNOWN, HEADER + DISCORD_NAME_LEN);
    ascii(out, HEADER, row.discordName);
    return { replies: [out], hunter: id };
  }

  private enter(from: Sender, payload: Uint8Array): Answer {
    this.expire();
    const now = this.now();
    const sender = senderKey(from);
    const all = payload.subarray(HEADER, HEADER + SEQUENCE_LEN + REST_LEN);
    const rest = all.subarray(SEQUENCE_LEN);
    // Zero is △, which no sequence has: a disc that takes only six.
    const short = isZero(rest);
    const keys = [
      short ? ALL : ALL_LONG,
      `mac:${sender}`,
      ...(from.addr ? [`addr:${addressKey(from.addr)}`] : []),
    ];
    const left = Math.min(...keys.map((k) => this.triesLeft(k, now)));
    const buttons = all.subarray(0, SEQUENCE_LEN);
    const key = sequenceKey(buttons);
    const whole = sequenceKey(all);
    const asked = all.every((b) => b < 8) ? this.waiting.get(key) : undefined;
    const waiting = asked && (short || asked.rest === sequenceKey(rest)) ? asked : undefined;
    const mac = hex(from.mac);
    const again = waiting ? undefined : this.entered.get(key);
    // While the link it made stands: unlinked or relinked since, it's a sequence like any other.
    const made =
      again?.mac === mac && (again.all ?? whole) === whole ? this.store.get(again.id) : undefined;
    if (again && made && sameSecret(made.key, again.key)) {
      this.options.log?.(`enter ${mac}: entered again, sent its LINKED again`);
      return { replies: [again.linked], hunter: again.id };
    }
    if (left <= 0) {
      this.options.log?.(`enter ${mac}: locked out, too many wrong tries`);
      return { replies: [this.wrongPacket(0)] };
    }
    if (!waiting) {
      const copy = this.lastWrong.get(sender);
      if (copy?.key === whole && now - copy.at < RESENT_MS)
        return { replies: [this.wrongPacket(copy.left)] };
      this.lastWrong.set(sender, { key: whole, at: now, left: left - 1 });
      this.options.log?.(
        `enter ${mac}: no link waits for that sequence (${left - 1} tries left)` +
          (all.every((b) => b < 8) ? "" : ", bad buttons"),
      );
      for (const k of keys) {
        const w = this.wrong.get(k);
        if (w && now - w.since < TRIES_MS) w.count++;
        else this.wrong.set(k, { count: 1, since: now });
      }
      return { replies: [this.wrongPacket(left - 1)] };
    }
    const saveName = saveNameAt(payload, HEADER + 8 + ID_LEN);
    const owned = this.store.byDiscord(waiting.discordId);
    // The hunter it was (a linked hunter moving to this account), if it's the player's to
    // give up: proven this session, or this account's. Else it may be anyone's, and stays.
    const wasBytes = payload.subarray(HEADER + 8, HEADER + 8 + ID_LEN);
    const was = isZero(wasBytes) ? undefined : this.store.get(hex(wasBytes));
    const moves = was && (from.hunter === was.id || was.discordId === waiting.discordId);
    if (was && !moves)
      this.options.log?.(`enter ${mac}: hunter ${was.id.slice(0, 8)} isn't proven, left as it is`);
    // And this account's old link of a save with the same name (a link that wasn't saved).
    const old = new Set(moves ? [was.id] : []);
    for (const row of owned) if (row.saveName === saveName) old.add(row.id);
    if (owned.length >= MAX_HUNTERS_PER_ACCOUNT && !owned.some((row) => old.has(row.id))) {
      // The sequence waits on, for when they've unlinked one, and no try is spent: it was right.
      this.options.log?.(
        `enter ${mac}: refused, ${quoted(waiting.discordName)} has ${owned.length} hunters`,
      );
      return { replies: [this.wrongPacket(0)] };
    }
    const idBytes = this.random(ID_LEN);
    const keyBytes = this.random(KEY_LEN);
    const row: HunterRow = {
      id: hex(idBytes),
      key: keyBytes,
      discordId: waiting.discordId,
      saveName,
      discordName: waiting.discordName,
      linkedAt: now,
      lastSeen: Math.floor(now / DAY_MS),
    };
    // Together, so a failure between them can't lose the old link without making the new one.
    const swap = () => {
      const gone = [...old].filter((id) => this.store.delete(id));
      this.store.put(row);
      return gone;
    };
    const replaced = this.store.transaction ? this.store.transaction(swap) : swap();
    // Only now, so the sequence can be entered again if that failed.
    this.waiting.delete(key);
    this.waitingFor.delete(waiting.discordId);
    // A hunter that moved here may have been its old account's last.
    if (moves && was.discordId !== waiting.discordId) this.forgetIfEmpty(was.discordId);
    for (const id of replaced) this.options.replaced?.(id, row.id);
    this.options.linked?.(waiting, row);
    this.options.log?.(
      `enter ${mac}: linked ${quoted(saveName)} to ${quoted(waiting.discordName)}` +
        (replaced.length ? `, replacing ${replaced.length}` : ""),
    );
    const { out } = packet(LINKED, HEADER + ID_LEN + KEY_LEN + DISCORD_NAME_LEN);
    out.set(idBytes, HEADER);
    out.set(keyBytes, HEADER + ID_LEN);
    ascii(out, HEADER + ID_LEN + KEY_LEN, row.discordName);
    this.entered.set(key, {
      mac,
      all: whole,
      id: row.id,
      key: keyBytes,
      linked: out,
      expiresAt: waiting.expiresAt,
    });
    return { replies: [out], hunter: row.id };
  }

  private triesLeft(key: string, now: number): number {
    const tries = key === ALL ? ALL_TRIES : key === ALL_LONG ? ALL_LONG_TRIES : TRIES;
    const w = this.wrong.get(key);
    if (!w || now - w.since >= TRIES_MS) return tries;
    return tries - w.count;
  }

  private wrongPacket(left: number): Uint8Array {
    const { out } = packet(WRONG, HEADER + 4);
    out[HEADER] = Math.max(0, left);
    return out;
  }

  private forget(idBytes: Uint8Array): Uint8Array {
    const { out } = packet(FORGET, HEADER + ID_LEN);
    out.set(idBytes, HEADER);
    return out;
  }

  /** Drops waiting links, challenges and wrong counts that are past their time. */
  private expire(): void {
    const now = this.now();
    for (const [key, w] of this.waiting) {
      if (w.expiresAt <= now) {
        this.options.log?.(`link for ${quoted(w.discordName)} expired, never entered`);
        this.waiting.delete(key);
        if (this.waitingFor.get(w.discordId) === key) this.waitingFor.delete(w.discordId);
      }
    }
    for (const [who, c] of this.challenges)
      if (now - c.at > CHALLENGE_MS) this.challenges.delete(who);
    for (const [key, w] of this.wrong) if (now - w.since >= TRIES_MS) this.wrong.delete(key);
    for (const [key, e] of this.entered) if (e.expiresAt <= now) this.entered.delete(key);
    for (const [who, w] of this.lastWrong) if (now - w.at >= RESENT_MS) this.lastWrong.delete(who);
  }
}

/** A name for the log, quoted, with control characters made safe. */
function quoted(text: string): string {
  return `"${text.replace(/[\x00-\x1f"\\]/g, "?")}"`;
}
