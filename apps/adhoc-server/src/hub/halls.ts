import {
  HALLS,
  hallGroup,
  type RosterHunter,
  type RosterParty,
  nicknameName,
  rosterEntries,
  partyEntries,
  partyRoom,
  readHallPacket,
} from "../hall.js";
import { questName, questMonster, questStars, questPlace } from "../labels.js";
import { readPact } from "../pacts.js";
import { groupBssid, gameKey } from "../protocol.js";
import { ENCODER, sameBytes } from "./bytes.js";
import { Conn, type Group } from "./conn.js";
import {
  LOADING_MS,
  CTL_LOADING_IDLE_MS,
  VOUCH_MS,
  LINK_GROUP,
  OUT,
  HALL_NEWS_PER_SECOND,
  PLACES_GAP_MS,
  PLACES_MS,
} from "./constants.js";
import type { HubCore } from "./core.js";

/**
 * A party's hunters leave within this of the one before: their games load the quest at once. A
 * taker back from one can't have the next loading as soon.
 */
export const LEFT_TOGETHER_MS = 30_000;

export type ScanEntry = [name: Uint8Array, bssid: Uint8Array];

/** What a scan says of the halls (Halls.roster). */
export type Roster = Record<"halls" | "hunters" | "parties", ScanEntry[]>;

/** A game's roster as last made, and what it holds for (Halls.roster). */
export interface MadeRoster {
  roster: Roster;
  /** Identities.proofs then: a nickname in it may be a protected one. */
  proofs: number;
  /** It says the same from `from` to before `until` (hub clock), if nothing changes. */
  from: number;
  until: number;
}

/** The hall states (hall.ts) of a hunter at the gate, and out on a quest. */
export const AT_GATE = 4;

/** A state packet's taker with no quest taken. */
export const NOBODY = "000000000000";

/**
 * Who took the hall's quest, as most of its members' state packets say (each
 * names the taker): one member's packets can be lost or stale.
 */
export function questTaker(members: Iterable<{ hallTaker?: string }>): string | undefined {
  const counts = new Map<string, number>();
  for (const { hallTaker } of members) {
    if (hallTaker && hallTaker !== NOBODY) counts.set(hallTaker, (counts.get(hallTaker) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [mac, n] of counts) if (best === undefined || n > counts.get(best)!) best = mac;
  return best;
}

/**
 * The Gathering Halls (hall.ts): what's known of the hunters in them, the parties out on quests,
 * and the roster a scan lists of it all.
 */
export class Halls {
  /** Hunters in all of each game's Gathering Halls. */
  readonly hallHunters = new Map<string, number>();
  /** Each game's roster as last made; forgotten when what it's made from changes (staleRoster). */
  readonly rosters = new Map<string, MadeRoster>();

  constructor(private readonly hub: HubCore) {}

  /**
   * Whether a login that has gone quiet holds up others on their way into a quest: it's at the
   * gate or out with a party (the same hunter took their quest) that left LOADING_MS ago at
   * most and isn't in the quest yet, and none of its relay sockets has said anything either.
   */
  heldUp(conn: Conn, now: number): boolean {
    const group = conn.group;
    if (conn.kind !== "ctl" || !group || group.hall < 0 || conn.hallState < AT_GATE) return false;
    if (!conn.hallTaker || conn.hallTaker === NOBODY) return false;
    const party = [...group.members].filter(
      (m) => m.hallState >= AT_GATE && m.hallTaker === conn.hallTaker,
    );
    if (party.length < 2) return false;
    const outAt = Math.max(...party.map((m) => m.outAt ?? -Infinity));
    if (now - outAt >= LOADING_MS) return false;
    // Since it left: one lost or still out on this taker's last quest says nothing of this one.
    if (party.some((m) => m.huntingAt !== undefined && m.huntingAt > outAt)) return false;
    // What a relay socket on another server says isn't all heard here.
    for (const po of this.hub.seats.pdps.get(conn.macNum)?.values() ?? [])
      if (po.server !== undefined) return false;
    return this.hub.registry
      .relaysOf(conn.mac!)
      .every((po) => now - po.heardAt >= CTL_LOADING_IDLE_MS);
  }

  /**
   * A scan's hall roster (hall.ts): every hall, as if each was there, and who
   * is in each; and what the parties out are on. PPSSPP lists each new group
   * in front, so the disc reads them in any order.
   *
   * Kept until something it's made from changes: who's in the game's groups (join, leave), what's
   * known of a hunter in one (staleRoster), who's proven (proofs), or the minutes a party is out.
   */
  roster(game: string): Roster {
    const now = this.hub.now();
    const made = this.rosters.get(game);
    if (made && made.proofs === this.hub.identities.proofs && now >= made.from && now < made.until)
      return made.roster;
    const until = this.rosterEnds(game, now);
    const roster = this.makeRoster(game);
    this.rosters.set(game, { roster, proofs: this.hub.identities.proofs, from: now, until });
    return roster;
  }

  /** Something the roster says of a login's hunter has changed. */
  staleRoster(conn: Conn): void {
    if (conn.group) this.rosters.delete(conn.group.game);
  }

  /** When a game's roster made now is next out of date by the clock alone. */
  private rosterEnds(game: string, now: number): number {
    let until = Infinity;
    for (let hall = 0; hall < HALLS; hall++) {
      for (const member of this.hub.groups.groups.get(`${game}/${hallGroup(hall)}`)?.members ??
        []) {
        // A party's minutes are counted from one of its hunters' leaving.
        const { outAt } = member;
        if (outAt !== undefined)
          until = Math.min(until, outAt + (Math.floor((now - outAt) / 60_000) + 1) * 60_000);
        // A nickname that may be shown for an earlier login's proof only.
        if (
          !member.hallName &&
          !member.hunter &&
          this.hub.identities.vouchedHunter(member) !== undefined
        )
          until = Math.min(until, this.hub.identities.vouches.get(member.mac!)!.at + VOUCH_MS);
      }
    }
    return until;
  }

  makeRoster(game: string): Roster {
    const halls: RosterHunter[][] = Array.from({ length: HALLS }, () => []);
    const parties: RosterParty[][] = [];
    const groups: (Group | undefined)[] = [];
    for (let hall = 0; hall < HALLS; hall++) {
      const group = this.hub.groups.groups.get(`${game}/${hallGroup(hall)}`);
      groups.push(group);
      for (const member of group?.members ?? []) {
        halls[hall]!.push({
          name: member.hallName ?? nicknameName(this.hub.identities.nickname(member)),
          state: member.hallState,
        });
      }
      parties.push(this.partiesOut([...(group?.members ?? [])]));
    }
    const roster = rosterEntries(halls);
    // A hall the roster has no room for has nobody the disc could name.
    const listed = new Set(roster.map(([, bssid]) => bssid[1]));
    const others = [...this.hub.groups.groups.values()].filter(
      (g) => g.game === game && g.hall < 0 && g.text !== LINK_GROUP,
    );
    // The halls, then the roster, its header last: PPSSPP puts each new group
    // in front, so if the disc's buffer is short it loses the parties first,
    // then the other groups (both queued before these).
    const every = groups.map((group, hall): ScanEntry => {
      const text = hallGroup(hall);
      return [group?.name ?? ENCODER.encode(text), group?.bssid ?? groupBssid(`${game}/${text}`)];
    });
    return {
      halls: every,
      hunters: roster,
      parties: partyEntries(
        parties.map((out, hall) => (listed.has(hall) ? out : [])),
        partyRoom(roster.length, others.length),
      ),
    };
  }

  /**
   * A hall's hunters out on a quest, those of one taker who left together, longest out first:
   * which one, and for how long. A taker may be back early and out again with others while the
   * first ones still hunt.
   */
  private partiesOut(members: Conn[]): RosterParty[] {
    const parties: { taker: string; from: number; last: number; hunters: number[] }[] = [];
    const out = members.flatMap(({ hallState, hallTaker: taker, outAt }, slot) =>
      hallState === OUT && taker && taker !== NOBODY && outAt !== undefined
        ? [{ taker, outAt, slot }]
        : [],
    );
    for (const { taker, outAt, slot } of out.sort((a, b) => a.outAt - b.outAt)) {
      const party = parties.find((p) => p.taker === taker && outAt - p.last < LEFT_TOGETHER_MS);
      if (party) {
        party.hunters.push(slot);
        party.last = outAt;
      } else parties.push({ taker, from: outAt, last: outAt, hunters: [slot] });
    }
    return parties
      .map(({ taker, from, hunters }) => {
        const quest = hunters.map((slot) => members[slot]!.quest).find((on) => on !== undefined);
        const name = quest === undefined ? "" : (quest.name ?? questName(quest.id) ?? "");
        // A quest from a file is another hunt than the game's with its number.
        const own = quest?.name === undefined ? quest?.id : undefined;
        const monster = own === undefined ? undefined : questMonster(own);
        const stars = own === undefined ? undefined : questStars(own);
        const [map, limit] = (own === undefined ? undefined : questPlace(own)) ?? [];
        const minutes = Math.floor((this.hub.now() - from) / 60_000);
        // The taker may be back early, or gone.
        const poster = hunters.find((slot) => members[slot]!.mac === taker);
        return { hunters, minutes, quest: name, monster, stars, map, limit, poster };
      })
      .sort((a, b) => b.minutes - a.minutes);
  }

  /** The quest a player's PACT names, for the hall's roster: read at its own server, which tells the rest. */
  onQuest(conn: Conn, payload: Uint8Array): void {
    const owner = this.hub.sessions.voiceOf(conn);
    const ask = readPact(payload);
    if (!owner?.group || owner.group.hall < 0 || !ask || owner.quest?.id === ask.quest) return;
    if (this.tooMuchNews(owner)) return;
    owner.quest = { id: ask.quest, name: this.hub.options.events?.nameOf(ask.quest) };
    this.staleRoster(owner);
    this.hub.federation.tell({
      t: "hall",
      ...this.hub.sessions.loginRef(owner),
      quest: owner.quest,
    });
  }

  /**
   * Counts one more thing new of a login's hunter, or of a socket that doesn't speak for one
   * (voiceOf); whether it's past HALL_NEWS_PER_SECOND.
   */
  tooMuchNews(conn: Conn): boolean {
    const second = Math.floor(this.hub.now() / 1000);
    if (conn.hallSecond !== second) {
      conn.hallSecond = second;
      conn.hallNews = 0;
    }
    return ++conn.hallNews! > HALL_NEWS_PER_SECOND;
  }

  /** What a hall packet from a player's PDP socket says of its hunter. */
  hallPacket(conn: Conn, payload: Uint8Array): void {
    const news = readHallPacket(payload);
    if (!news) return;
    if ("name" in news) {
      if (sameBytes(conn.hallName, news.name)) return;
      if (this.tooMuchNews(conn)) return;
      this.hub.federation.tell({ t: "hall", ...this.hub.sessions.loginRef(conn), name: news.name });
    } else if (news.state !== conn.hallState || news.taker !== conn.hallTaker) {
      if (this.tooMuchNews(conn)) return;
      this.hub.federation.tell({
        t: "hall",
        ...this.hub.sessions.loginRef(conn),
        state: news.state,
        taker: news.taker,
      });
    }
    this.inHall(conn, news);
  }

  /** What's known of a login's hunter in its hall, from its packets or its server. */
  inHall(conn: Conn, news: { name: Uint8Array } | { state: number; taker: string }): void {
    if ("name" in news) {
      if (sameBytes(conn.hallName, news.name)) return;
      conn.hallName = news.name;
      this.staleRoster(conn);
    } else {
      // Said again every 2 seconds, mostly the same.
      if (news.state === conn.hallState && news.taker === conn.hallTaker) return;
      this.staleRoster(conn);
      if (news.state === OUT && conn.hallState !== OUT) conn.outAt = this.hub.now();
      // Back in the hall it isn't hunting, though it may be at the gate for the next quest.
      if (news.state !== conn.hallState) {
        conn.places = undefined;
        conn.huntingAt = undefined;
        if (news.state < AT_GATE) conn.quest = undefined;
      }
      conn.hallState = news.state;
      conn.hallTaker = news.taker;
    }
  }

  /** A hunter's place, from a game out on a quest (PLACES_MS). */
  placed(conn: Conn): void {
    if (conn.hallState !== OUT || conn.huntingAt !== undefined) return;
    const now = this.hub.now();
    if (!conn.places || now - conn.places.to > PLACES_GAP_MS) conn.places = { from: now, to: now };
    conn.places.to = now;
    if (now - conn.places.from < PLACES_MS) return;
    conn.huntingAt = now;
    this.hub.federation.tell({ t: "hunting", ...this.hub.sessions.loginRef(conn) });
  }

  /** The hunters in every Gathering Hall of a login's game, on any server. */
  inHalls(ctl: Conn): number {
    return this.hallHunters.get(ctl.group?.game ?? gameKey(ctl.product!)) ?? 0;
  }
}
