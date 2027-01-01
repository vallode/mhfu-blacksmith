/** What the Hunters tab's list and the hunter's file both say of a player. */
import { duration, esc } from "./text.js";
import type { ClientStats } from "../hub.js";

export interface Trouble {
  kind: "crit" | "warn";
  text: string;
  title: string;
}

/**
 * Logins an hour that mark a connection that keeps dropping: a disc logs in again after each village
 * quest too, so fewer may be quests alone. And how many the hub counts at most (hub/sessions.ts's LOGINS_KEPT). */
const OFTEN = 6;
const LOGINS_KEPT = 20;

/** Another server's player has only the logins here until it says; one with only relay sockets has none to go by. */
function loginsOf(c: ClientStats): number | undefined {
  return c.logins && (c.server === undefined || c.heardAt !== undefined) ? c.loginsHour : undefined;
}

export function loginsText(c: ClientStats): string {
  const n = loginsOf(c);
  return n === undefined ? "\u2013" : n + (n >= LOGINS_KEPT ? "+" : "");
}

export function dropsOften(c: ClientStats): boolean {
  return (loginsOf(c) || 0) >= OFTEN;
}

/** What's wrong with a player, as far as the server can tell. */
export function troubles(c: ClientStats, at: number): Trouble[] {
  const out: Trouble[] = [];
  if (c.logins > 1)
    out.push({
      kind: "crit",
      text: "Shared MAC",
      title:
        c.logins +
        " logins are open on this MAC: two PPSSPPs share it (a copied config), so only the newest is reachable, or they have just moved to another server, or an old login hasn't closed yet.",
    });
  if (c.noRelay)
    out.push({
      kind: "crit",
      text: "No relay",
      title:
        "In a group but no relay socket: PPSSPP's relay is off (Settings, Networking), or the relay port is blocked, so no ghost, hall or link packet reaches the server.",
    });
  if (dropsOften(c))
    out.push({
      kind: "warn",
      text: "Drops out",
      title:
        loginsText(c) +
        " logins in the last hour: the connection keeps dropping (Wi-Fi, a phone sending PPSSPP to the background), or they play very short village quests, each of which is one more.",
    });
  // Not known of a player on another server that doesn't say.
  if (c.heardAt !== undefined && at - c.heardAt > 30000)
    out.push({
      kind: "warn",
      text: "Quiet " + Math.round((at - c.heardAt) / 1000) + " s",
      title:
        "Nothing heard from this player for " +
        duration(at - c.heardAt) +
        ": PPSSPP paused or frozen, or the connection is gone and the server hasn't been told.",
    });
  return out;
}

/** The player's name, and their hunter's in the game where PPSSPP's nickname (often left as "PPSSPP") isn't it. */
export function nameHtml(c: ClientStats): string {
  return (
    (c.name ? esc(c.name) : '<span class="sub">(relay only)</span>') +
    (c.character && c.character !== c.name
      ? ' <span class="as" title="Their hunter\'s name in the game">(' +
        esc(c.character) +
        ")</span>"
      : "")
  );
}

/** A ping as the game's signal bars show it (signal-bars.c). */
export function signal(ms: number | undefined): string {
  const lit = ms === undefined ? 0 : ms < 100 ? 3 : ms < 180 ? 2 : 1;
  const color =
    ms === undefined || ms < 180
      ? "--color-positive"
      : ms < 300
        ? "--color-gem-yellow"
        : "--color-negative";
  return (
    '<span class="signal" style="color:var(' +
    color +
    ')" aria-hidden="true">' +
    [1, 2, 3].map((k) => (k <= lit ? '<i class="lit"></i>' : "<i></i>")).join("") +
    "</span>"
  );
}
