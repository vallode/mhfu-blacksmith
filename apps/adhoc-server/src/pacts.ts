/**
 * The Hunter's Pact on an online quest (packages/whetstone/blob/pact-vote.c):
 * the hunters on it are offered the same three pacts and vote on them, and
 * what's decided holds for all of them.
 *
 * Each disc draws its cards itself, from its own pool, so the server hands
 * them what has to be the same: one seed for the penalties' draw, and the
 * penalties that fit every hunter, each disc's own (its `kinds`, the
 * blob's NEEDS_* bits) anded together. What the cards pay is the host's: its
 * disc says (CARDS), and the states hand it to the rest as it came.
 *
 * The rule (`Rule`): for now the host decides, seeing the others' votes. The
 * host is the hunter who took the quest, as the hall's state packets say
 * (hall.ts), or else the first to ask. Their seal decides; when the vote's
 * time runs out, what they had taken then is decided.
 *
 * The disc sends PACT from a PDP socket of its own (PACT_PORT) to the beacon
 * every second while it waits for a decision, and at once when its votes
 * change; the hub answers each with PACT_STATE, and sends it to every voter
 * when anything changes. Nothing here keeps a timer: the discs' PACTs come
 * often enough for each step to be taken as the next one comes in; `sweep`
 * drops the rounds nobody asks about any more.
 *
 * Little endian, after link.ts's 8-byte header:
 *
 *   PACT         game    quest u16, flags u8 (ELIGIBLE, FRESH), version u8,
 *                        kinds u32, votes u8 (bits 0-2 the cards taken,
 *                        SEALED), departure u24 (the disc's own number
 *                        for this time out on the quest; 0 from a disc
 *                        before it), then from the vote's host, CARDS
 *   PACT_STATE   server  quest u16, phase u8 (GATHERING, VOTING, DECIDED, NONE),
 *                        voters u8, seed u32, kinds u32, left u16 (tenths of
 *                        a second the vote has left), taken u8 (DECIDED's
 *                        cards), host u8 (its place in the list, NO_HOST),
 *                        then per voter: MAC [6], votes u8, 0 u8, name
 *                        (UTF-16 [8], as the hall's roster has it: zeros
 *                        if not known), then CARDS once the host has
 *                        said them
 *   CARDS                what the three cards pay, 12 bytes each, the blob's
 *                        `struct rf_vote_card`: penalty u8, reward u8,
 *                        type u8, amount u8, ID u16, 0 u16, zenny u32. The
 *                        discs read and check them; here they're only bytes
 */

import { cardLabel, cardsIn } from "./labels.js";
import { HEADER, LINK_MAGIC } from "./link.js";

/** The port the disc sends from, on the beacon's MAC: event quests' is 20104. */
export const PACT_PORT = 20105;
export const PACT = 17;
export const PACT_STATE = 18;
export const PACT_VERSION = 1;

export const PACT_SIZE = HEADER + 12;
/** What the host's cards pay, after a PACT's body and a PACT_STATE's voters. */
export const CARDS_SIZE = 36;

/** PACT's flags: the hunter can have pacts on this quest; it has had no PACT_STATE for it yet. */
export const ELIGIBLE = 1;
export const FRESH = 2;
/** In a vote's byte: the hunter has sealed (bits 0-2 are the cards taken). */
export const SEALED = 0x80;
const CARDS = 7;

export const GATHERING = 0;
export const VOTING = 1;
export const DECIDED = 2;
/** Someone on the quest can't have pacts: nobody has them. */
export const NONE = 3;

export const NO_HOST = 0xff;
/**
 * In `kinds`: a penalty for two hunters or more (Soullink, souls.ts). A vote
 * opened with fewer keeps it out.
 */
export const PARTY = 4;

/** How long after the first PACT the vote waits for the rest of the party. */
export const GATHER_MS = 4000;
/** How long the vote is open. */
export const VOTE_MS = 20_000;
/** How long nobody asks (a disc asks about once a second) before a vote not decided has lost them all. */
export const LEFT_MS = 4000;
/** How long a decision is kept for a hunter who asks late (a slow load). */
export const KEEP_MS = 120_000;
/** Voters at most: a hall room holds six. */
export const MAX_VOTERS = 8;
const STATE_HEAD = 16;
const VOTER = 24;
const NAME_BYTES = 16;

/** How a vote is decided. */
export type Rule = "host";

/** A hunter in the hall's group, as the hub knows them. */
export interface PartyMember {
  mac: string;
  /** Its hall state (hall.ts): 3 a quest taken, 4 at the gate, 5 out on it; 0 unknown. */
  state: number;
  /** Its hunter's name, UTF-16 [8] (hall.ts's roster name), if known. */
  name?: Uint8Array;
}

/** A PACT, read. */
export interface PactAsk {
  quest: number;
  flags: number;
  kinds: number;
  votes: number;
  /** Which time out on the quest this is, the disc's own number; 0 if it doesn't say. */
  departure: number;
  /** What its three cards pay, if it says (the host does). */
  cards?: Uint8Array;
}

interface Voter {
  mac: string;
  kinds: number;
  eligible: boolean;
  votes: number;
}

interface Round {
  quest: number;
  phase: number;
  /** When the first PACT came (GATHERING), or the vote opened (VOTING), or it was decided. */
  at: number;
  voters: Voter[];
  seed: number;
  kinds: number;
  host: number;
  taken: number;
  /** Who was on the quest when the vote opened: voters, and members the hall's packets put on it. */
  party: Set<string>;
  /** Who has had a state of this round: a FRESH PACT from one of them is the next departure (a disc that doesn't number them). */
  answered: Set<string>;
  /** Each hunter's departure, as its PACTs to this round number it. */
  departures: Map<string, number>;
  /** When a PACT to this round last came (none in one an older server handed over). */
  heard?: number;
  /** What the host's cards pay (CARDS), once it has said; a host it passes on to goes on with them. */
  cards?: Uint8Array;
}

/** What Pacts.handOver gives. */
export interface PactsState {
  rounds: Map<string, Round>;
}

/** What `ask` says to send: a PACT_STATE to these MACs. */
export interface PactAnswer {
  to: string[];
  packet: Uint8Array;
  /** What it changed in the round, for the log; hunters by MAC. */
  news?: string;
}

export interface PactsOptions {
  rule?: Rule;
  now?: () => number;
  random?: () => number;
}

/** A PACT's body, or undefined if it isn't one. */
export function readPact(payload: Uint8Array): PactAsk | undefined {
  if (payload.length < PACT_SIZE) return undefined;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length);
  if (view.getUint32(0, true) !== LINK_MAGIC || payload[4] !== PACT) return undefined;
  if (payload[HEADER + 3] !== PACT_VERSION) return undefined;
  return {
    quest: view.getUint16(HEADER, true),
    flags: payload[HEADER + 2]!,
    kinds: view.getUint32(HEADER + 4, true),
    votes: payload[HEADER + 8]! & (CARDS | SEALED),
    departure: payload[HEADER + 9]! | (payload[HEADER + 10]! << 8) | (payload[HEADER + 11]! << 16),
    ...(payload.length >= PACT_SIZE + CARDS_SIZE && {
      cards: payload.slice(PACT_SIZE, PACT_SIZE + CARDS_SIZE),
    }),
  };
}

/** Whether a packet to the beacon is a PACT (a cheap look, before reading it). */
export function isPact(payload: Uint8Array): boolean {
  return (
    payload.length >= HEADER &&
    payload[4] === PACT &&
    new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(0, true) ===
      LINK_MAGIC
  );
}

export class Pacts {
  private readonly rounds = new Map<string, Round>();
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(private readonly options: PactsOptions = {}) {
    this.now = options.now ?? Date.now;
    this.random = options.random ?? (() => (Math.random() * 0x1_0000_0000) >>> 0);
  }

  /** The votes under way, for the process that takes over (handover.ts); `takeOver` goes on with them. */
  handOver(): PactsState {
    return { rounds: this.rounds };
  }

  takeOver({ rounds }: PactsState): void {
    for (const [group, round] of rounds)
      this.rounds.set(group, { ...round, departures: round.departures ?? new Map() });
  }

  /** Rounds kept, for the tests and stats. */
  get size(): number {
    return this.rounds.size;
  }

  /**
   * A PACT from `from` in the hall `group`, whose hunters are `members`;
   * `taker` is the MAC of the hunter who took the quest, if the hall's
   * packets said. What to send back, or nothing.
   */
  ask(
    group: string,
    members: PartyMember[],
    from: string,
    ask: PactAsk,
    taker?: string,
  ): PactAnswer | undefined {
    const now = this.now();
    let round = this.rounds.get(group);
    if (round && this.stale(round, ask, from, now)) round = undefined;
    if (!round) {
      round = {
        quest: ask.quest,
        phase: GATHERING,
        at: now,
        voters: [],
        seed: 0,
        kinds: 0,
        host: NO_HOST,
        taken: 0,
        party: new Set(),
        answered: new Set(),
        departures: new Map(),
      };
      this.rounds.set(group, round);
    }
    round.heard = now;
    const inGroup = new Set(members.map((m) => m.mac));
    const last = round.departures.get(from);
    if (ask.departure) round.departures.set(from, ask.departure);
    let changed = this.prune(round, inGroup);
    // Out again, maybe with other equipment: they keep their place, if they still fit the vote.
    const back = round.voters.find((v) => v.mac === from);
    if (
      back &&
      ask.flags & FRESH &&
      ask.departure &&
      last !== undefined &&
      last !== ask.departure
    ) {
      back.kinds = ask.kinds;
      back.eligible = (ask.flags & ELIGIBLE) !== 0;
      if (
        round.phase === VOTING &&
        (!back.eligible || (ask.kinds & round.kinds) >>> 0 !== round.kinds)
      )
        changed = this.prune(round, new Set([...inGroup].filter((mac) => mac !== from))) || changed;
    }
    const news: string[] = [];
    let voter = round.voters.find((v) => v.mac === from);
    if (!voter && round.phase === GATHERING && round.voters.length < MAX_VOTERS) {
      voter = { mac: from, kinds: ask.kinds, eligible: (ask.flags & ELIGIBLE) !== 0, votes: 0 };
      round.voters.push(voter);
      changed = true;
    }
    if (round.phase === GATHERING && this.gathered(round, members, now)) {
      const waited = ((now - round.at) / 1000).toFixed(1);
      this.open(round, members, taker, now);
      news.push(this.opened(round, waited));
      changed = true;
    }
    if (!voter && round.phase !== GATHERING && round.phase !== NONE) {
      // Late (a slow load): one who can't have pacts, or lacks what the dealt
      // penalties need, has none; the rest join an open vote, or see the decision.
      const fits = (ask.flags & ELIGIBLE) !== 0 && (ask.kinds & round.kinds) >>> 0 === round.kinds;
      if (!fits) {
        round.answered.add(from);
        return {
          to: [from],
          packet: this.packet(
            { ...round, phase: NONE, seed: 0, voters: [], cards: undefined },
            now,
            new Map(),
          ),
          ...(ask.flags & FRESH && {
            news: `none for ${from}, who came late and can't have these`,
          }),
        };
      }
      if (round.phase === VOTING && inGroup.has(from) && round.voters.length < MAX_VOTERS) {
        voter = { mac: from, kinds: ask.kinds, eligible: true, votes: 0 };
        round.voters.push(voter);
        round.party.add(from);
        if (round.host === NO_HOST) round.host = round.voters.length - 1;
        changed = true;
      }
    }
    if (voter && round.phase === VOTING && voter.votes !== ask.votes) {
      voter.votes = ask.votes;
      changed = true;
    }
    // Before the decision: the host's seal comes with the cards it seals.
    if (ask.cards && voter && round.phase === VOTING && round.voters[round.host] === voter) {
      if (!round.cards || !Buffer.from(ask.cards).equals(round.cards)) {
        round.cards = ask.cards;
        changed = true;
      }
    }
    if (round.phase === VOTING && this.decide(round, now)) {
      news.push(this.decided(round));
      changed = true;
    }
    const names = new Map(members.map((m) => [m.mac, m.name]));
    const packet = this.packet(round, now, names);
    const to = changed ? round.voters.map((v) => v.mac) : [];
    if (!to.includes(from)) to.push(from);
    for (const mac of to) round.answered.add(mac);
    return { to, packet, ...(news.length && { news: news.join("; ") }) };
  }

  /**
   * The hall's group is gone, but some of it may be back: a round decided is theirs still, for KEEP_MS. A vote
   * under way isn't, as whoever departs next from the hall would find its time up.
   */
  forgetVote(group: string): void {
    const phase = this.rounds.get(group)?.phase;
    if (phase === GATHERING || phase === VOTING) this.rounds.delete(group);
  }

  /** The hall's group is gone: its round with it. */
  forget(group: string): void {
    this.rounds.delete(group);
  }

  /**
   * Drops the rounds kept KEEP_MS, which a PACT would find stale anyway: those
   * of a hall nobody asks from again, which would wait for its group to empty
   * (server.ts, every second; before the state is saved, state-file.ts).
   */
  sweep(): void {
    const now = this.now();
    for (const [group, round] of this.rounds)
      if (now - round.at >= KEEP_MS) this.rounds.delete(group);
  }

  /**
   * Whether a round is over for this PACT: another quest, one kept too
   * long, or one asked about afresh by a hunter on another departure than its
   * last PACT to the round named: the party went out on the quest again. A
   * vote not decided is over only once nobody has asked for LEFT_MS (they all
   * lost the server during it), not while others are still in it. A decided one also by a disc that doesn't number them, from one who has had
   * its state, or by one who wasn't on the quest when it opened. A FRESH PACT from one
   * of the party on the same departure, or its first, is a slow load or an
   * answer lost on a slow link, which sees the decision.
   */
  private stale(round: Round, ask: PactAsk, from: string, now: number): boolean {
    if (round.quest !== ask.quest) return true;
    if (now - round.at >= KEEP_MS) return true;
    if ((ask.flags & FRESH) === 0) return false;
    const last = round.departures.get(from);
    const again = ask.departure !== 0 && last !== undefined && last !== ask.departure;
    // One not decided is the others' still, while any of them asks.
    if (round.phase !== DECIDED && round.phase !== NONE)
      return again && now - (round.heard ?? now) >= LEFT_MS;
    if (again) return true;
    if (!round.party.has(from)) return true;
    return !ask.departure && round.answered.has(from);
  }

  /** Voters who left the group, out; the host passes on. Whether anything changed. */
  private prune(round: Round, inGroup: Set<string>): boolean {
    if (round.phase !== GATHERING && round.phase !== VOTING) return false;
    const before = round.voters.length;
    const host = round.host === NO_HOST ? undefined : round.voters[round.host];
    round.voters = round.voters.filter((v) => inGroup.has(v.mac));
    if (round.voters.length === before) return false;
    if (round.phase === VOTING) {
      const at = host ? round.voters.indexOf(host) : -1;
      round.host = at >= 0 ? at : round.voters.length ? 0 : NO_HOST;
    }
    return true;
  }

  /**
   * Whether everyone on the quest has asked, or the wait is over. Those on
   * it are the members the hall's packets say took it or are out on it; if
   * the packets said nothing, every member.
   */
  private gathered(round: Round, members: PartyMember[], now: number): boolean {
    if (now - round.at >= GATHER_MS) return round.voters.length > 0;
    const out = members.filter((m) => m.state >= 3 && m.state <= 5);
    const party = out.length ? out : members;
    return party.every((m) => round.voters.some((v) => v.mac === m.mac));
  }

  private open(round: Round, members: PartyMember[], taker: string | undefined, now: number): void {
    round.at = now;
    const out = members.filter((m) => m.state >= 3 && m.state <= 5);
    round.party = new Set([...out.map((m) => m.mac), ...round.voters.map((v) => v.mac)]);
    if (round.voters.some((v) => !v.eligible)) {
      round.phase = NONE;
      return;
    }
    round.phase = VOTING;
    round.seed = this.random() >>> 0 || 1;
    round.kinds = round.voters.reduce((k, v) => k & v.kinds, 0xffffffff) >>> 0;
    if (round.voters.length < 2) round.kinds = (round.kinds & ~PARTY) >>> 0;
    const at = taker ? round.voters.findIndex((v) => v.mac === taker) : -1;
    round.host = at >= 0 ? at : 0;
  }

  /** How a vote opened, for the log: who's in it, and who on the quest it went without. */
  private opened(round: Round, waited: string): string {
    const voters = round.voters.map((v) => v.mac);
    if (round.phase === NONE) {
      const without = round.voters.filter((v) => !v.eligible).map((v) => v.mac);
      return `none, as ${without.join(", ")} can't have pacts`;
    }
    const missing = [...round.party].filter((mac) => !voters.includes(mac));
    return (
      `vote open after ${waited} s with ${voters.join(", ")}` +
      (missing.length ? `, without ${missing.join(", ")}` : "")
    );
  }

  /** What was decided, for the log: the cards taken and left, what they pay, and who voted for what. */
  private decided(round: Round): string {
    const { cards, taken } = round;
    const list = (mask: number) =>
      cardsIn(mask)
        .map((k) => (cards ? `${k + 1}: ${cardLabel(cards, k)}` : `${k + 1}`))
        .join("; ") || "none";
    const host = round.voters[round.host];
    const votes = round.voters.map(
      (v) =>
        `${v.mac} ${
          cardsIn(v.votes)
            .map((k) => k + 1)
            .join("+") || "none"
        }`,
    );
    return (
      `decided ${host && host.votes & SEALED ? "by the host's seal" : "as time ran out"}, ` +
      `${cardsIn(taken).length} taken (${list(taken)}), left (${list(CARDS & ~taken)})` +
      `${cards ? "" : ", the host didn't say what they pay"}; ` +
      `host ${host?.mac ?? "none"}, votes ${votes.join(", ")}`
    );
  }

  /** Decides the vote, by the rule, if it's time (with no host left, nothing taken). Whether it did. */
  private decide(round: Round, now: number): boolean {
    const host = round.voters[round.host];
    const late = now - round.at >= VOTE_MS;
    if (!late && !(host && host.votes & SEALED)) return false;
    round.taken = host ? host.votes & CARDS : 0;
    round.phase = DECIDED;
    round.at = now;
    return true;
  }

  private packet(
    round: Round,
    now: number,
    names: Map<string, Uint8Array | undefined>,
  ): Uint8Array {
    const n = round.voters.length;
    const out = new Uint8Array(HEADER + STATE_HEAD + n * VOTER + (round.cards ? CARDS_SIZE : 0));
    const view = new DataView(out.buffer);
    view.setUint32(0, LINK_MAGIC, true);
    out[4] = PACT_STATE;
    view.setUint16(HEADER, round.quest, true);
    out[HEADER + 2] = round.phase;
    out[HEADER + 3] = n;
    view.setUint32(HEADER + 4, round.seed, true);
    view.setUint32(HEADER + 8, round.kinds, true);
    const left = round.phase === VOTING ? Math.max(0, VOTE_MS - (now - round.at)) : 0;
    view.setUint16(HEADER + 12, Math.ceil(left / 100), true);
    out[HEADER + 14] = round.phase === DECIDED ? round.taken : 0;
    out[HEADER + 15] = round.phase === GATHERING ? NO_HOST : round.host;
    round.voters.forEach((v, k) => {
      const at = HEADER + STATE_HEAD + k * VOTER;
      for (let b = 0; b < 6; b++) out[at + b] = parseInt(v.mac.slice(b * 2, b * 2 + 2), 16);
      out[at + 6] = v.votes;
      const name = names.get(v.mac);
      if (name) out.set(name.subarray(0, NAME_BYTES), at + 8);
    });
    if (round.cards) out.set(round.cards, HEADER + STATE_HEAD + n * VOTER);
    return out;
  }
}
