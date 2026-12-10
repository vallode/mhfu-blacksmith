/**
 * The Discord bot's API for leaderboards (stats.ts), signed as api.ts's is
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

import type { ApiReply } from "./api.js";
import type { LinkStore } from "./link.js";
import {
  DAY_MS,
  PERIODS,
  STATS,
  type Period,
  type Stat,
  type StatsStore,
  firstDay,
} from "./stats.js";

export const BOARD_PATHS = new Set(["/leaderboard", "/stats", "/stats/public"]);
/** Places shown on a board. */
export const TOP = 10;

const isId = (v: unknown): v is string => typeof v === "string" && /^\d{1,24}$/.test(v);

export interface BoardEntry {
  rank: number;
  value: number;
  /** The hunter's save name and Discord account: left out for an account that hid them. */
  name?: string;
  discordId?: string;
}

/** A request that has passed api.ts's `verify`. */
export function handleBoards(
  stats: StatsStore,
  links: LinkStore,
  path: string,
  body: string,
  now: number,
): ApiReply {
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(body) as Record<string, unknown>;
    if (!input || typeof input !== "object") throw new Error();
  } catch {
    return { status: 400, json: { error: "not JSON" } };
  }
  if (!isId(input.discordId)) return { status: 400, json: { error: "discordId" } };
  const caller = input.discordId;
  const today = Math.floor(now / DAY_MS);
  switch (path) {
    case "/leaderboard": {
      if (!STATS.includes(input.stat as Stat)) return { status: 400, json: { error: "stat" } };
      const period = (input.period ?? "week") as Period;
      if (!PERIODS.includes(period)) return { status: 400, json: { error: "period" } };
      const stat = input.stat as Stat;
      const rows = stats.board(stat, firstDay(period, today));
      // Competition ranking: equal values share a place. Hunters no longer linked are left out.
      const ranked: (BoardEntry & { hunter: string; owner: string; save: string })[] = [];
      for (const r of rows) {
        const row = links.get(r.hunter);
        if (!row) continue;
        const prev = ranked.at(-1);
        const rank = prev && prev.value === r.value ? prev.rank : ranked.length + 1;
        ranked.push({
          rank,
          value: r.value,
          hunter: r.hunter,
          owner: row.discordId,
          save: row.saveName,
        });
      }
      const shown = new Map<string, boolean>();
      const isPublic = (id: string) => {
        if (!shown.has(id)) shown.set(id, stats.isPublic(id));
        return shown.get(id)!;
      };
      const top = ranked
        .slice(0, TOP)
        .map(({ rank, value, owner, save }) =>
          isPublic(owner) ? { rank, value, name: save, discordId: owner } : { rank, value },
        );
      const you = links.byDiscord(caller).map((h) => {
        const at = ranked.find((r) => r.hunter === h.id);
        return { name: h.saveName, rank: at?.rank ?? null, value: at?.value ?? 0 };
      });
      return {
        status: 200,
        json: { stat, period, hunters: ranked.length, top, you, public: isPublic(caller) },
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
