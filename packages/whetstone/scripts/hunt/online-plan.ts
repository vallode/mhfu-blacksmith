/**
 * What the hunters of an online hunt do and what must then be true: a timeline
 * made from the seed alone, and the judgement of one look at everyone.
 */
import { seeded } from "./player.js";

export type Event = { at: number } & (
  | { do: "online" | "offline" | "drop" | "relaunch" | "stall" | "resume"; hunter: number }
  | { do: "server-stop" | "server-start" }
);

/** Seconds after the last change before everyone must see everyone. */
export const SETTLE = 20;
/** The same after a server restart: the disc's retries back off to a minute. */
export const SETTLE_SERVER = 90;
/** Seconds a hunter that left may still be counted: the disc counts a peer live for 10. */
export const GONE = 15;
/**
 * Seconds past the calm, so the looks that must catch a problem once everyone
 * has settled are not the hunt's last: a problem has to last PERSIST looks.
 */
export const MARGIN = 5;
/** The net's states by number, as the blob's enum names them (village-ghosts.c). */
const NET_STATES = [
  "NET_OFF",
  "NET_UP",
  "NET_SCAN",
  "NET_JOIN",
  "NET_ON",
  "NET_DOWN",
  "NET_SHUT",
  "NET_LOGIN",
];

/** A net state's name; a number the blob doesn't name says itself. */
export function netState(net: number): string {
  return NET_STATES[net] ?? `${net}`;
}

/**
 * Turns of trouble, each followed by a calm long enough to check in, with one
 * server restart about halfway. Hunters are numbered from 0. A turn or a
 * restart whose calm would run past the hunt's end is left out whole: no hunt
 * ends with a hunter still in trouble, or with a check it can no longer make.
 */
export function plan(seed: number, hunters: number, seconds: number): Event[] {
  const random = seeded(seed);
  const between = (low: number, high: number) => low + random() * (high - low);
  const events: Event[] = [];
  for (let hunter = 0; hunter < hunters; hunter++) {
    events.push({ at: between(1, 6), do: "online", hunter });
  }
  // One restart, its place drawn before the turns so they keep clear of it,
  // and only if all of it fits: the stop, the start, its settle and the
  // margin. A hunt of 300 s or more always has room for one about halfway.
  const down = between(3, 25);
  const restartAt = seconds * 0.4 + between(0, 20);
  const restarts = restartAt + down + SETTLE_SERVER + MARGIN <= seconds;
  let at = 40;
  let restarted = !restarts;
  while (at < seconds) {
    if (!restarted && at >= restartAt) {
      restarted = true;
      events.push(
        { at: restartAt, do: "server-stop" },
        { at: restartAt + down, do: "server-start" },
      );
      at = restartAt + down + SETTLE_SERVER + 20;
      continue;
    }
    // A turn is drawn whole and kept whole, with its calm after it: before the
    // restart, which would hide what the turn broke, or before the end.
    const turn: Event[] = [];
    let end = at;
    // Each hunter is in trouble at most once a turn; at least one of them is.
    const first = Math.floor(random() * hunters);
    for (let hunter = 0; hunter < hunters; hunter++) {
      if (hunter !== first && random() < 0.5) continue;
      const start = at + between(0, 10);
      const kind = random();
      if (kind < 0.25) {
        const back = start + between(3, 25);
        turn.push({ at: start, do: "offline", hunter }, { at: back, do: "online", hunter });
        end = Math.max(end, back);
      } else if (kind < 0.45) {
        // Off and on again while the net is still going down or coming up.
        let t = start;
        for (let i = 0; i < 1 + Math.floor(random() * 3); i++) {
          turn.push({ at: t, do: "offline", hunter });
          t += between(0.1, 3);
          turn.push({ at: t, do: "online", hunter });
          t += between(0.1, 6);
        }
        end = Math.max(end, t);
      } else if (kind < 0.75) {
        const back = start + between(1, 20);
        const on = back + between(1, 4);
        turn.push(
          { at: start, do: "drop", hunter },
          { at: back, do: "relaunch", hunter },
          { at: on, do: "online", hunter },
        );
        end = Math.max(end, on);
      } else {
        // Asleep: the connection stays open and nothing comes over it.
        const back = start + between(5, 45);
        turn.push({ at: start, do: "stall", hunter }, { at: back, do: "resume", hunter });
        end = Math.max(end, back);
      }
    }
    if (end + SETTLE + MARGIN > (restarted ? seconds : restartAt)) {
      // Left out whole. The restart, if it hasn't gone in yet, goes next;
      // once it has, or there is none, no later turn fits either.
      if (restarted) break;
      at = restartAt;
      continue;
    }
    events.push(...turn);
    at = end + SETTLE + 20;
  }
  return events.filter((e) => e.at < seconds).sort((a, b) => a.at - b.at);
}

export interface Seen {
  name: string;
  /** Running, not stalled, and set Online. */
  joined: boolean;
  /** When it last stopped being joined; null if it is, or never was. */
  goneSince: number | null;
  /** When it last started or woke. */
  backAt: number;
  /** The net's state and the names it counts as online, if it can be asked. */
  view: { net: number; netOn: boolean; names: string[] } | null;
}

/**
 * What's wrong in one look; empty when all is well. `settled`: nothing has
 * changed for long enough that everyone must be up to date. A hunter set
 * Online whose own net isn't up is the trouble itself, so it is told before
 * anyone who only fails to see them, whatever their order here.
 */
export function judge(hunters: Seen[], now: number, settled: boolean): [string, string][] {
  const wrong: [string, string][] = [];
  const stuck = new Set<string>();
  for (const me of hunters) {
    if (!settled || !me.joined || !me.view || me.view.netOn) continue;
    stuck.add(me.name);
    wrong.push([
      "offline",
      `${me.name} is set Online but its net state is ${netState(me.view.net)}`,
    ]);
  }
  for (const me of hunters) {
    if (!me.joined || !me.view) continue;
    const { view } = me;
    for (const other of hunters) {
      if (other === me || other.joined || other.goneSince === null) continue;
      if (
        Math.min(now - other.goneSince, now - me.backAt) >= GONE &&
        view.names.includes(other.name)
      ) {
        wrong.push([
          "stale-ghost",
          `${me.name} still counts ${other.name}, gone ${Math.round(now - other.goneSince)} s`,
        ]);
      }
    }
    if (!settled || !view.netOn) continue;
    const others = hunters.filter((h) => h !== me && h.joined).map((h) => h.name);
    const missing = others.filter((name) => !view.names.includes(name));
    // Missing only hunters whose own net is down says nothing new.
    if (missing.length && !missing.every((name) => stuck.has(name))) {
      wrong.push(["missing", `${me.name} doesn't see ${missing.join()}; it sees [${view.names}]`]);
    } else if (view.names.length > others.length) {
      wrong.push(["phantom", `${me.name} sees [${view.names}], with [${others}] online`]);
    }
  }
  return wrong;
}
