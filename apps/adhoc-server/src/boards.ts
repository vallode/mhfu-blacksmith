/**
 * Mossie's API for leaderboards (stats.ts), signed as api.ts's is
 * and served beside it:
 *
 *   POST /leaderboard   {discordId, stat, period}  → {stat, period, hunters, top, you, public}
 *   POST /stats         {discordId, target?}       → {public, hunters: [{name, week, all}]} | {hidden: true}
 *   POST /stats/public  {discordId, public}        → {public}
 *
 * Every linked account's names show (`public`) unless it hid them with
 * /stats/public {public: false}. A hidden account is on the board in its
 * place, by rank and value, with no name or ID, and its /stats is
 * {hidden: true} to anyone else. `you` is the caller's own hunters, named,
 * since they're the caller's.
 */

import { type ApiReply, isId, parseJsonObject } from "./api.js";
import type { LinkStore } from "./link.js";
import {
  DAY_MS,
  PERIODS,
  STATS,
  type OwnedValue,
  type Period,
  type Stat,
  type StatsStore,
  firstDay,
} from "./stats.js";

export const BOARD_PATHS = new Set(["/leaderboard", "/stats", "/stats/public"]);
/** Places shown on a board. */
export const TOP = 10;

export interface BoardEntry {
  rank: number;
  value: number;
  /** The hunter's save name and Discord account: left out for an account that hid them. */
  name?: string;
  discordId?: string;
}

/** A board with each hunter's link, those no longer linked left out: one query when both are in one file. */
function ownedBoard(stats: StatsStore, links: LinkStore, stat: Stat, from: number): OwnedValue[] {
  const joined = links.db === stats.db ? stats.ownedBoard(stat, from) : undefined;
  if (joined) return joined;
  const shown = new Map<string, boolean>();
  return stats.board(stat, from).flatMap(({ hunter, value }) => {
    const row = links.get(hunter);
    if (!row) return [];
    const { discordId, saveName } = row;
    const isPublic = shown.get(discordId) ?? stats.isPublic(discordId);
    shown.set(discordId, isPublic);
    return [{ hunter, value, discordId, saveName, isPublic }];
  });
}

/** A request that has passed api.ts's `verify`. */
export function handleBoards(
  stats: StatsStore,
  links: LinkStore,
  path: string,
  body: string,
  now: number,
): ApiReply {
  const input = parseJsonObject(body);
  if (!input) return { status: 400, json: { error: "not JSON" } };
  if (!isId(input.discordId)) return { status: 400, json: { error: "discordId" } };
  const caller = input.discordId;
  const today = Math.floor(now / DAY_MS);
  switch (path) {
    case "/leaderboard": {
      if (!STATS.includes(input.stat as Stat)) return { status: 400, json: { error: "stat" } };
      const period = (input.period ?? "week") as Period;
      if (!PERIODS.includes(period)) return { status: 400, json: { error: "period" } };
      const stat = input.stat as Stat;
      // Competition ranking: equal values share a place.
      const ranked: (OwnedValue & { rank: number })[] = [];
      for (const r of ownedBoard(stats, links, stat, firstDay(period, today))) {
        const prev = ranked.at(-1);
        const rank = prev && prev.value === r.value ? prev.rank : ranked.length + 1;
        ranked.push({ ...r, rank });
      }
      const top = ranked
        .slice(0, TOP)
        .map(({ rank, value, saveName, discordId, isPublic }): BoardEntry =>
          isPublic ? { rank, value, name: saveName, discordId } : { rank, value },
        );
      const you = links.byDiscord(caller).map((h) => {
        const at = ranked.find((r) => r.hunter === h.id);
        return { name: h.saveName, rank: at?.rank ?? null, value: at?.value ?? 0 };
      });
      return {
        status: 200,
        json: { stat, period, hunters: ranked.length, top, you, public: stats.isPublic(caller) },
      };
    }
    case "/stats": {
      const target = input.target === undefined ? caller : input.target;
      if (!isId(target)) return { status: 400, json: { error: "target" } };
      const isPublic = stats.isPublic(target);
      if (target !== caller && !isPublic) return { status: 200, json: { hidden: true } };
      const hunters = links.byDiscord(target).map((h) => ({
        name: h.saveName,
        week: stats.summary(h.id, firstDay("week", today)),
        all: stats.summary(h.id, 0),
      }));
      return { status: 200, json: { public: isPublic, hunters } };
    }
    case "/stats/public": {
      if (typeof input.public !== "boolean") return { status: 400, json: { error: "public" } };
      stats.setPublic(caller, input.public, now);
      return { status: 200, json: { public: input.public } };
    }
    default:
      return { status: 404 };
  }
}
