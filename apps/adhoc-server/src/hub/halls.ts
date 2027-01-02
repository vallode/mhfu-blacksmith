import {
  HALLS,
  hallGroup,
  type RosterHunter,
  type RosterParty,
  nicknameName,
  countsEntries,
  rosterEntries,
  partyEntries,
  partyRoom,
  readHallPacket,
} from "../hall.js";
import { languageEntries, mostSpoken } from "../languages.js";
import { G_RANK, questName, questMonster, questStars, questPlace } from "../labels.js";
import { readPact } from "../pacts.js";
import { heldWeapon } from "../quest-log.js";
import { groupBssid, gameKey } from "../protocol.js";
import { ENCODER, sameBytes } from "./bytes.js";
import { Conn, type Group, type Hunt, who } from "./conn.js";
import {
  LOADING_MS,
  CTL_LOADING_IDLE_MS,
  VOUCH_MS,
  HALL_ROOM,
  LINK_GROUP,
  OUT,
  HALL_NEWS_PER_SECOND,
  PLACES_GAP_MS,
  PLACES_MS,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { takeUp } from "./groups.js";
import { allow } from "./per-second.js";

/**
 * A party's hunters leave within this of the one before: their games load the quest at once. A
 * taker back from one can't have the next loading as soon.
 */
export const LEFT_TOGETHER_MS = 30_000;

export type ScanEntry = [name: Uint8Array, bssid: Uint8Array];

/** What a scan says of the halls (Halls.roster). */
export type Roster = Record<"halls" | "hunters" | "parties" | "languages", ScanEntry[]>;

/** A game's roster as last made, and what it holds for (Halls.roster). */
export interface MadeRoster {
  roster: Roster;
  /** Identities.proofs then: a nickname in it may be a protected one. */
  proofs: number;
  /** It says the same from `from` to before `until` (hub clock), if nothing changes. */
  from: number;
  until: number;
}

/** A quest's rank on the public status page: low, high or G. */
export type ShownRank = 1 | 2 | 3;

/** A party out on a quest, as the public status page has it: no names. */
export interface ShownParty {
  hunters: number;
  /** Whole minutes since they left. */
  minutes: number;
  /** The quest's name, when known. */
  quest?: string;
  /** The game's number of the monster it's for. The rest are of the game's own quests alone. */
  monster?: number;
  /** 1-8, or 1-3 in G rank. */
  stars?: number;
  rank?: ShownRank;
  /** Its time limit in minutes. */
  limit?: number;
}

/** A hall on the public status page (Halls.shown). */
export interface ShownHall {
  out: ShownParty[];
  /** The rank of the last quest anyone in it came back from. */
  lastRank?: ShownRank;
  /** What they speak, the most spoken first, by the languages' numbers from 1 (languages.ts). */
  languages?: number[];
}

/** A Guild quest's rank by its stars (labels.ts's questStars): high from 6. */
function rankOf(stars: number | undefined): ShownRank | undefined {
  if (!stars) return undefined;
  return stars >= G_RANK ? 3 : stars >= 6 ? 2 : 1;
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
    const spoken: (number | undefined)[][] = [];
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
      const held = this.hub.groups.held(`${game}/${hallGroup(hall)}`);
      // With nobody there, only where it can't be walked into.
      const listedHeld = group || held.length >= HALL_ROOM ? held : [];
      for (const { hallName, nickname } of listedHeld)
        halls[hall]!.push({ name: hallName ?? nicknameName(nickname), state: OUT });
      parties.push(this.partiesOut([...(group?.members ?? [])]));
      spoken.push([...(group?.members ?? []), ...listedHeld].map((h) => h.languages));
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
      languages: languageEntries(spoken),
      // The counts first of all: a disc from before them has no room for them, and loses nothing else.
      parties: [
        ...countsEntries(halls),
        ...partyEntries(
          parties.map((out, hall) => (listed.has(hall) ? out : [])),
          partyRoom(roster.length, others.length),
        ),
      ],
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
        // One hunter still, whose last login isn't known to be dead yet: at the newer one's place.
        const last = party.hunters.findIndex(
          (other) => who(members[other]!) === who(members[slot]!),
        );
        if (last < 0) party.hunters.push(slot);
        else party.hunters[last] = Math.max(party.hunters[last]!, slot);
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

  /** The quest a login's hunter is out on, by name, or their party's; "" if none of them said which, undefined in the hall. */
  questOf(conn: Conn): string | undefined {
    if (!conn.group || conn.group.hall < 0 || conn.hallState !== OUT) return undefined;
    if (conn.quest) return conn.quest.name ?? questName(conn.quest.id) ?? "";
    const members = [...conn.group.members];
    const slot = members.indexOf(conn);
    return this.partiesOut(members).find((p) => p.hunters.includes(slot))?.quest ?? "";
  }

  /** What the public status page says of the halls with hunters in, by number from 0: every game's together. */
  shown(): Map<number, ShownHall> {
    const halls = new Map<number, ShownHall>();
    const backAt = new Map<number, number>();
    const spoken = new Map<number, (number | undefined)[]>();
    for (const { hall, members } of this.hub.groups.groups.values()) {
      if (hall < 0) continue;
      const shown = halls.get(hall) ?? { out: [] };
      halls.set(hall, shown);
      spoken.set(hall, [...(spoken.get(hall) ?? []), ...[...members].map((m) => m.languages)]);
      for (const party of this.partiesOut([...members])) {
        const { hunters, minutes, quest, monster, stars, limit } = party;
        shown.out.push({
          ...{ hunters: hunters.length, minutes, quest: quest || undefined, monster },
          ...{ stars: stars && stars & ~G_RANK, rank: rankOf(stars), limit },
        });
      }
      for (const { lastQuest } of members) {
        if (!lastQuest || lastQuest.at < (backAt.get(hall) ?? -Infinity)) continue;
        backAt.set(hall, lastQuest.at);
        // One from a file isn't the game's quest with its number.
        shown.lastRank =
          lastQuest.name === undefined ? rankOf(questStars(lastQuest.id)) : undefined;
      }
    }
    for (const [hall, shown] of halls) {
      const languages = mostSpoken(spoken.get(hall)!);
      if (languages.length) shown.languages = languages;
    }
    return halls;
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

  /** What a player's REPORT says they hunt with, for the dashboards: as with onQuest. */
  onReport(conn: Conn, payload: Uint8Array): void {
    const owner = this.hub.sessions.voiceOf(conn);
    const weapon = heldWeapon(payload);
    if (!owner?.group || owner.group.hall < 0 || !weapon || owner.weapon?.name === weapon.name)
      return;
    if (this.tooMuchNews(owner)) return;
    owner.weapon = weapon;
    this.hub.federation.tell({ t: "hall", ...this.hub.sessions.loginRef(owner), weapon });
  }

  /**
   * Counts one more thing new of a login's hunter, or of a socket that doesn't speak for one
   * (voiceOf); whether it's past HALL_NEWS_PER_SECOND.
   */
  tooMuchNews(conn: Conn): boolean {
    return !allow(conn, "news", HALL_NEWS_PER_SECOND, this.hub.now());
  }

  /** What a hunter in a hall says they speak (languages.ts), again every few seconds. */
  said(conn: Conn, languages: number): void {
    if (languages === (conn.languages ?? 0) || this.tooMuchNews(conn)) return;
    this.speaks(conn, languages);
    this.hub.federation.tell({ t: "hall", ...this.hub.sessions.loginRef(conn), languages });
  }

  /** The same, as its server has it. */
  speaks(conn: Conn, languages: number): void {
    conn.languages = languages;
    this.staleRoster(conn);
  }

  /** A hall packet from another address than the login's: its state is kept on the socket, for the pact vote. */
  carried(socket: Conn, payload: Uint8Array): void {
    const news = readHallPacket(payload);
    if (!news || "name" in news) return;
    const { sessions } = this.hub;
    const login = sessions.loginOf(socket);
    if (!login?.group || login.group.hall < 0 || !sessions.maybeCarriers(socket, login)) return;
    const group = login.group.key;
    const { says } = socket;
    if (news.state === says?.state && news.taker === says.taker && group === says.group) return;
    if (this.tooMuchNews(socket)) return;
    socket.says = { ...news, group };
    this.hub.federation.tell({ t: "says", id: socket.id, ...socket.says });
  }

  /** What a hall packet from a player's PDP socket says of its hunter. */
  hallPacket(conn: Conn, payload: Uint8Array): void {
    const news = readHallPacket(payload);
    if (!news) return;
    if ("name" in news) {
      if (sameBytes(conn.hallName, news.name)) return;
      if (this.tooMuchNews(conn)) return;
      this.hub.federation.tell({ t: "hall", ...this.hub.sessions.loginRef(conn), name: news.name });
    } else if (conn.onItIf || news.state !== conn.hallState || news.taker !== conn.hallTaker) {
      if (this.tooMuchNews(conn)) return;
      if (conn.onItIf) {
        // Another server may not have kept their quest.
        this.inHall(conn, news);
        for (const message of this.hub.federation.hallOf(conn)) this.hub.federation.tell(message);
        return;
      }
      this.hub.federation.tell({
        t: "hall",
        ...this.hub.sessions.loginRef(conn),
        state: news.state,
        taker: news.taker,
      });
    }
    this.inHall(conn, news);
  }

  /**
   * When a hunter whose disc now says they're out went. One who's in the hall first leaves now; one who
   * says so from the start is back on a quest that's under way, with nothing kept of it (AWAY_MS).
   */
  private wentOut(conn: Conn, taker: string): number {
    const now = this.hub.now();
    if (conn.hallState) return now;
    const party = [...conn.group!.members].filter(
      (m) => m !== conn && m.hallState === OUT && m.hallTaker === taker,
    );
    const outAt = Math.max(...party.map((m) => m.outAt ?? -Infinity));
    return now - outAt >= LOADING_MS && Number.isFinite(outAt) ? outAt : now;
  }

  /** What's known of a login's hunter in its hall, from its packets or its server. */
  inHall(
    conn: Conn,
    news: { name: Uint8Array } | { state: number; taker: string; outFor?: number },
  ): void {
    if ("name" in news) {
      if (sameBytes(conn.hallName, news.name)) return;
      conn.hallName = news.name;
      this.staleRoster(conn);
    } else {
      const was = conn.onItIf;
      conn.onItIf = undefined;
      const on = was && !this.onAnother(conn, was, news) ? was : undefined;
      // Home already, its disc says its languages itself, or has none to say.
      if (on) takeUp(conn, news.state === OUT ? on : { ...on, languages: undefined });
      else if (was) {
        // One never known is over in the log as it hears of this one.
        if (was.quest) {
          conn.lastQuest = { ...was.quest, at: this.hub.now() };
          this.endsQuest(conn, was.quest.id);
        }
      }
      if (was) this.staleRoster(conn);
      // Said again every 2 seconds, mostly the same.
      if (news.state === conn.hallState && news.taker === conn.hallTaker) return;
      this.staleRoster(conn);
      if (news.state === OUT && conn.hallState !== OUT)
        conn.outAt = was ? this.hub.now() : this.wentOut(conn, news.taker);
      // Back in the hall it isn't hunting, though it may be at the gate for the next quest.
      if (news.state !== conn.hallState) {
        conn.places = undefined;
        conn.huntingAt = undefined;
        // One just back in the group whose quest is over: its first word may be from the gate.
        if (news.state < AT_GATE || on) {
          if (conn.hallState === OUT && conn.quest)
            conn.lastQuest = { ...conn.quest, at: this.hub.now() };
          if (conn.hallState === OUT) this.endsQuest(conn);
          conn.quest = undefined;
          conn.weapon = undefined;
        }
      }
      conn.hallState = news.state;
      conn.hallTaker = news.taker;
    }
  }

  /** In the log, the one with this ID if it's given: it may know of the next already. Not another player's on the same MAC. */
  private endsQuest(conn: Conn, quest?: number): void {
    // Nor while their last login is on it, not known to be dead yet: it's over as that goes (Groups.leave).
    const last = [...conn.group!.members].some(
      (m) => m !== conn && m.hallState === OUT && who(m) === who(conn),
    );
    if (!last && this.hub.sessions.users.get(conn.mac!) === conn)
      this.hub.options.quests?.end(conn.mac!, quest);
  }

  /** Whether one back in the group is out on another quest than they left it on (Conn.onItIf). */
  private onAnother(
    conn: Conn,
    was: Hunt,
    { state, taker, outFor }: { state: number; taker: string; outFor?: number },
  ): boolean {
    if (state !== OUT) return false;
    if (taker !== was.hallTaker || (conn.quest && was.quest && conn.quest.id !== was.quest.id))
      return true;
    return (
      outFor !== undefined && this.hub.now() - outFor - (was.outAt ?? -Infinity) >= LEFT_TOGETHER_MS
    );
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

  /**
   * A hunter's disc says it's on a quest, and can get them back into it: their place in the hall is
   * held should they be lost (Groups.held). Its game says so once the whole party is in the quest.
   */
  canRejoin(conn: Conn): void {
    if (conn.hallState !== OUT || (conn.rejoins && conn.huntingAt !== undefined)) return;
    if (this.tooMuchNews(conn)) return;
    conn.rejoins = true;
    conn.huntingAt ??= this.hub.now();
    this.hub.federation.tell({
      t: "hunting",
      ...this.hub.sessions.loginRef(conn),
      rejoins: true,
    });
  }

  /** Its quest is over for it, though it isn't in the hall yet: no place is kept from now on. */
  cantRejoin(conn: Conn): void {
    if (!conn.rejoins || this.tooMuchNews(conn)) return; // it says so again
    conn.rejoins = false;
    this.hub.federation.tell({
      t: "hunting",
      ...this.hub.sessions.loginRef(conn),
      rejoins: false,
    });
  }

  /** The hunters in every Gathering Hall of a login's game, on any server. */
  inHalls(ctl: Conn): number {
    return this.hallHunters.get(ctl.group?.game ?? gameKey(ctl.product!)) ?? 0;
  }
}
