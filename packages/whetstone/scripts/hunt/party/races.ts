/**
 * Races between one hunter leaving and another joining, in the village: a
 * random hunt found only by luck that a join whose group's only member leaves
 * mid-dialog sticks in NET_SHUT behind PPSSPP's error dialog until circle is
 * pressed (blob/village-ghosts.c). Joins with no dialog have come since; the
 * dialog is what one that fails goes on to. Each case starts with Anna online alone
 * and Bobby off, switches Bobby on, and the moment his net reaches the
 * case's state does the action; the join must still come up, both reach net 4
 * and count each other. Two hunters, never a hall: the ghosts' own net
 * (rf_ghost_box) is the whole world, so the judge is never asked.
 *
 * A case that fails is recorded, not thrown, so the rest still run: circle
 * clears whatever dialog Bobby is behind, both go back offline for the next,
 * and one error at the end names every failed case with the net states seen.
 * Only a hunter that can't be put back offline stops the test.
 */
import { findBox, readBox, WANT, type Box } from "../online-ghosts.js";
import { TICK } from "./clock.js";
import type { Member } from "./member.js";
import type { PartyTest } from "./tests.js";

/** rf_ghost_box's net states, blob/village-ghosts.c's enum, as readBox reads them. */
const NET = { OFF: 0, UP: 1, SCAN: 2, JOIN: 3, ON: 4, DOWN: 5, SHUT: 6, LOGIN: 7 } as const;
/** rf_ghost_box's net, the word `Box.net` comes from. */
const NET_AT = 0x24;
const NET_NAMES: readonly string[] = ["off", "up", "scan", "join", "on", "down", "shut", "login"];

/** The net state's name, for logs and failures: "?" for one the blob doesn't have. */
export function netName(net: number): string {
  return NET_NAMES[net] ?? "?";
}

/** village-ghosts.c's own bounds, emulated seconds at its 30 frames a second:
 *  the blob drops a step past one, so a case past these has failed, not slowed. */
const GIVE_UP = 1800 / 30; // a step: the bring-up, or the way down (GIVE_UP)
const SCAN_WAIT = 600 / 30; // the scan before a join (SCAN_WAIT)
const JOIN_WAIT = 600 / 30; // a join's dialog, which ends in 1.5 s to 2.5 s (JOIN_WAIT)
const RETRY_FIRST = 150 / 30; // a failed try's wait before the next (RETRY_FIRST)
const TELL_EVERY = 120 / 30; // between a hunter's identities: its name and gear

/** Bobby's join reaching the case's state: a retry wait if his last try failed,
 *  the bring-up, and the scan before the join. */
const TO_STATE = RETRY_FIRST + GIVE_UP + SCAN_WAIT;
/** Both, once set Online, reaching net 4: the blob's whole path, and a retry wait. */
const TO_ON = RETRY_FIRST + GIVE_UP + SCAN_WAIT + JOIN_WAIT;
/** Each counting the other once both are at net 4: a hunter's name goes out
 *  with its first state and at least every TELL_EVERY after, so twice that
 *  lets one identity go missing. */
const TO_COUNT = 2 * TELL_EVERY;
/** A hunter put back offline: the blob's own bound for the way down; past it,
 *  a dialog is stuck, not slow. */
const TO_OFFLINE = GIVE_UP;
/** How long the away action keeps Anna offline: Bobby, already in the case's
 *  state, has only the join's end left, which takes 1.5 s to 2.5 s. */
const A_AWAY = 30;

/** What one hunter does to the other the moment Bobby's join reaches the state. */
type Action = "away" | "blink-b" | "blink-a";
interface Race {
  /** Bobby's net state the action waits for. */
  state: number;
  action: Action;
}
const CASES: Race[] = [
  { state: NET.SCAN, action: "away" },
  { state: NET.SCAN, action: "blink-b" },
  { state: NET.SCAN, action: "blink-a" },
  { state: NET.JOIN, action: "away" },
  { state: NET.JOIN, action: "blink-b" },
  { state: NET.JOIN, action: "blink-a" },
];
/** The label each action gets in its case's name. */
const ACTION_LABELS: Record<Action, string> = {
  away: "Anna away 30 s",
  "blink-b": "Bobby off and on",
  "blink-a": "Anna off and on",
};
/** The case's name, as the failure names it: the state raced at, and what was done. */
const caseName = (race: Race) => `net ${netName(race.state)}, ${ACTION_LABELS[race.action]}`;

/** Whether `after` shows the peer `name` talking: a slot with that name whose
 *  seq moved since `before`. A peer just arrived counts, its slot having been
 *  empty; one that's gone doesn't. */
export function heardSince(before: Box, after: Box, name: string): boolean {
  return after.peers.some((peer, k) => peer.name === name && before.peers[k]!.seq !== peer.seq);
}

/** One case's outcome, for the error at the end. */
export interface RaceResult {
  /** "net join, Anna away 30 s". */
  name: string;
  /** What went wrong; null when the case passed. */
  wrong: string | null;
  /** Each hunter's net states, in the order they were seen. */
  nets: [string, number[]][];
}

/** The error naming every failed case with the net states seen, or null if none did. */
export function raceFailure(results: RaceResult[]): Error | null {
  const failed = results.filter((r) => r.wrong !== null);
  if (!failed.length) return null;
  const lines = failed.map((r) => {
    const nets = r.nets
      .map(([who, states]) => `${who} ${states.map(netName).join(",")}`)
      .join("; ");
    return `${r.name}: ${r.wrong} (${nets})`;
  });
  return new Error(`${failed.length} of ${results.length} cases failed:\n  ${lines.join("\n  ")}`);
}

export const joinRace: PartyTest = {
  name: "join-race",
  what: "one hunter leaving the group at the exact moment another joins it, in each join state: the join must still come up",
  hunters: 2,
  async run(party) {
    const [a, b] = party.members;
    if (!a || !b) throw new Error("join-race needs two hunters.");
    const box = new Map<Member, number>();
    for (const m of party.members) box.set(m, await findBox(m.psp));
    const results: RaceResult[] = [];
    // One script, on Bobby's side: Anna's game runs along, and everything done
    // to her is a write.
    await party.each(async () => {
      /** Each hunter's net states this case, in the order they changed. */
      let trail = new Map<Member, number[]>(party.members.map((m) => [m, []]));
      const netOf = async (m: Member): Promise<number> => {
        const net = await m.psp.u32(box.get(m)! + NET_AT);
        const states = trail.get(m)!;
        if (states.at(-1) !== net) states.push(net);
        return net;
      };
      /** Waits for `test`, a look a tick; false once `seconds` ran out. */
      const untilOr = async (what: string, test: () => Promise<boolean>, seconds: number) => {
        const end = party.now + seconds;
        while (!(await test())) {
          if (party.now >= end) {
            b.log(`no ${what} in ${seconds} s`);
            return false;
          }
          await b.wait(TICK);
        }
        return true;
      };
      /** Switches the Online row by writing its `want`, as online.ts does: the
       *  row's own reset of its retry wait doesn't happen, which the limits allow for. */
      const setWant = async (m: Member, on: boolean) => {
        const data = Buffer.alloc(4);
        data.writeUInt32LE(on ? 1 : 0);
        await m.psp.write(box.get(m)! + WANT, data);
      };
      /** One hunter back to net 0. A dialog holding the net in NET_SHUT is
       *  pressed out with circle, and what follows sets Online again by
       *  itself, so the write waits until the net is past it. */
      const offline = async (m: Member) => {
        const end = party.now + TO_OFFLINE;
        let wrote = false;
        for (;;) {
          const net = await netOf(m);
          if (net === NET.SHUT) {
            await m.press("circle", 0);
            wrote = false;
          } else if (!wrote) {
            await setWant(m, false);
            wrote = true;
          }
          if (net === NET.OFF && wrote) return;
          if (party.now >= end)
            throw new Error(`${m.name} can't be put back to net 0: net ${netName(net)}`);
          await m.wait(TICK);
        }
      };

      // Whatever the games booted with, both start offline.
      await offline(a);
      await offline(b);

      for (const race of CASES) {
        const result: RaceResult = { name: caseName(race), wrong: null, nets: [] };
        results.push(result);
        trail = new Map<Member, number[]>(party.members.map((m) => [m, []]));

        // Every case starts with Anna online alone and Bobby off.
        await setWant(a, true);
        if (
          !(await untilOr(`${a.name} online alone`, async () => (await netOf(a)) === NET.ON, TO_ON))
        )
          result.wrong = `${a.name} never came online alone`;
        if (!result.wrong) {
          // Bobby's joins after his first skip the scan, unless he's lost the group's entry.
          if (race.state === NET.SCAN)
            await b.psp.write(b.variable("village-ghosts.c group_known"), Buffer.alloc(4));
          await setWant(b, true);
          // Bobby's net is watched every tick, and the action lands the
          // moment it reaches the state: the games stand still between ticks.
          if (
            !(await untilOr(
              `${b.name} at net ${netName(race.state)}`,
              async () => (await netOf(b)) === race.state,
              TO_STATE,
            ))
          )
            result.wrong = `${b.name}'s join never reached net ${netName(race.state)}`;
        }
        if (!result.wrong) {
          b.log(`racing at net ${netName(race.state)}: ${ACTION_LABELS[race.action]}`);
          if (race.action === "away") {
            await setWant(a, false);
            // Anna stays off the whole window, in which Bobby must come up by himself.
            const end = party.now + A_AWAY;
            let up = false;
            while (party.now < end) {
              if ((await netOf(b)) === NET.ON) up = true;
              await b.wait(TICK);
            }
            if (up) await setWant(a, true);
            else result.wrong = `${b.name} never reached net 4 by himself`;
          } else {
            const who = race.action === "blink-b" ? b : a;
            await setWant(who, false);
            await b.wait(1);
            await setWant(who, true);
          }
        }
        if (!result.wrong) {
          const both = await untilOr(
            "both online",
            async () => (await netOf(a)) === NET.ON && (await netOf(b)) === NET.ON,
            TO_ON,
          );
          if (!both) result.wrong = "never both online again";
        }
        if (!result.wrong) {
          // Each must count the other: a peer slot with the other's name, its seq moving.
          const before = [await readBox(a.psp, box.get(a)!), await readBox(b.psp, box.get(b)!)];
          const counted = await untilOr(
            "each other counted",
            async () => {
              const now = [await readBox(a.psp, box.get(a)!), await readBox(b.psp, box.get(b)!)];
              return (
                heardSince(before[0]!, now[0]!, b.name) && heardSince(before[1]!, now[1]!, a.name)
              );
            },
            TO_COUNT,
          );
          if (!counted) result.wrong = "they never counted each other";
        }
        // Whatever happened, both go back offline for the next case; a
        // failed one may have left Bobby behind a dialog, so circle first.
        if (result.wrong) await b.press("circle", 0);
        await offline(a);
        await offline(b);
        result.nets = [
          [a.name, trail.get(a)!],
          [b.name, trail.get(b)!],
        ];
        party.log(`${result.name}: ${result.wrong ?? "ok"}`);
      }
    }, [b]);
    const failure = raceFailure(results);
    if (failure) throw failure;
    party.log("join-race: every case came up and counted");
  },
};
