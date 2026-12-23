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
 * Turns of trouble, each followed by a calm long enough to check in, with one
 * server restart about halfway. Hunters are numbered from 0.
 */
export function plan(seed: number, hunters: number, seconds: number): Event[] {
  const random = seeded(seed);
  const between = (low: number, high: number) => low + random() * (high - low);
  const events: Event[] = [];
  for (let hunter = 0; hunter < hunters; hunter++) {
    events.push({ at: between(1, 6), do: "online", hunter });
  }
  let at = 40;
  let restarted = false;
  while (at < seconds) {
    if (!restarted && at >= seconds * 0.4) {
      restarted = true;
      const down = between(3, 25);
      events.push({ at, do: "server-stop" }, { at: at + down, do: "server-start" });
      at += down + SETTLE_SERVER + 20;
      continue;
    }
    let end = at;
    // Each hunter is in trouble at most once a turn; at least one of them is.
    const first = Math.floor(random() * hunters);
    for (let hunter = 0; hunter < hunters; hunter++) {
      if (hunter !== first && random() < 0.5) continue;
      const start = at + between(0, 10);
      const kind = random();
      if (kind < 0.25) {
        const back = start + between(3, 25);
        events.push({ at: start, do: "offline", hunter }, { at: back, do: "online", hunter });
        end = Math.max(end, back);
      } else if (kind < 0.45) {
        // Off and on again while the net is still going down or coming up.
        let t = start;
        for (let i = 0; i < 1 + Math.floor(random() * 3); i++) {
          events.push({ at: t, do: "offline", hunter });
          t += between(0.1, 3);
          events.push({ at: t, do: "online", hunter });
          t += between(0.1, 6);
        }
        end = Math.max(end, t);
      } else if (kind < 0.75) {
        const back = start + between(1, 20);
        const on = back + between(1, 4);
        events.push(
          { at: start, do: "drop", hunter },
          { at: back, do: "relaunch", hunter },
          { at: on, do: "online", hunter },
        );
        end = Math.max(end, on);
      } else {
        // Asleep: the connection stays open and nothing comes over it.
        const back = start + between(5, 45);
        events.push({ at: start, do: "stall", hunter }, { at: back, do: "resume", hunter });
        end = Math.max(end, back);
      }
    }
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
 * changed for long enough that everyone must be up to date.
 */
export function judge(hunters: Seen[], now: number, settled: boolean): [string, string][] {
  const wrong: [string, string][] = [];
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
    if (!settled) continue;
    if (!view.netOn) {
      wrong.push(["offline", `${me.name} is set Online but its net state is ${view.net}`]);
      continue;
    }
    const others = hunters.filter((h) => h !== me && h.joined).map((h) => h.name);
    const missing = others.filter((name) => !view.names.includes(name));
    if (missing.length) {
      wrong.push(["missing", `${me.name} doesn't see ${missing.join()}; it sees [${view.names}]`]);
    } else if (view.names.length > others.length) {
      wrong.push(["phantom", `${me.name} sees [${view.names}], with [${others}] online`]);
    }
  }
  return wrong;
}
