/**
 * Signal bars with a party near, far, unsteady and silent: what each game has
 * for its own way to the server and for the way to every partner, against what
 * the weather and the ocean put there. `--servers 2 --apart 242` is Singapore
 * to Miami.
 */
import type { Member } from "./member.js";
import type { Party } from "./party.js";
import type { PartyTest } from "./tests.js";

/** blob/signal-bars.c's. */
const NONE = 0xffff;
const UNSTEADY = 0x8000;
const LATE_MOST = 3;
const ENTRY = 8;
const MEMBERS = 15;

/** Over what the network takes: a frame on each of the two games, and the server's and this machine's own. */
const OVER = 110;

interface Seen {
  ms: number;
  unsteady: boolean;
}

/** Each hunter's way as `m`'s game draws it, by their name; undefined for none. */
async function bars(party: Party, m: Member): Promise<Map<string, Seen | undefined>> {
  const at = (name: string) => m.variable(`signal-bars.c ${name}`);
  const rtt = await m.psp.u32(at("rtt"));
  const late = (await m.psp.u32(at("late"))).toString(2).replaceAll("0", "").length;
  const count = Math.min(await m.psp.u32(at("nmembers")), MEMBERS);
  const list = await m.psp.read(at("members"), MEMBERS * ENTRY);
  const seen = new Map<string, Seen | undefined>();
  seen.set(m.name, rtt === NONE ? undefined : { ms: rtt, unsteady: late >= LATE_MOST });
  for (const other of party.members) {
    if (other === m) continue;
    const mac = await other.psp.read(other.variable("net-share.c rf_net_own_mac"), 6);
    for (let k = 0; k < count; k++) {
      if (!mac.equals(list.subarray(k * ENTRY, k * ENTRY + 6))) continue;
      const told = list.readUInt16LE(k * ENTRY + 6);
      if (told !== NONE && rtt !== NONE)
        seen.set(other.name, { ms: (told & ~UNSTEADY) + rtt, unsteady: told >= UNSTEADY });
    }
  }
  return seen;
}

export const signalBars: PartyTest = {
  name: "signal-bars",
  what: "the bars on every plate with a party near, far, unsteady and silent",
  sameDiscs: true,
  async run(party) {
    await party.gather();
    await party.hunt();
    const { servers = 1, apart = 0 } = party.options;
    const last = party.members.at(-1)!;
    const wrong: string[] = [];
    const scene = async (name: string, legs: (m: Member) => number, wobble = 0) => {
      for (const m of party.members) party.lags(m, legs(m), m === last ? wobble : 0);
      await party.wait(20); // the last 16 PINGs are all of this weather
      for (const m of party.members) {
        const seen = await bars(party, m);
        for (const other of party.members) {
          const is = seen.get(other.name);
          party.log(`${name}: ${m.name} has ${other.name} at ${JSON.stringify(is)}`);
          const sea = servers > 1 && party.serverOf(m) !== party.serverOf(other) ? apart : 0;
          const way = legs(m) + (other === m ? 0 : legs(other) + sea);
          const shaky = wobble > 0 && other === last;
          if (!is) wrong.push(`${name}: ${m.name} has nothing for ${other.name}`);
          else if (is.unsteady !== shaky)
            wrong.push(`${name}: ${m.name} has ${other.name} ${shaky ? "steady" : "unsteady"}`);
          else if (!wobble && (is.ms < way - 5 || is.ms > way + OVER))
            wrong.push(`${name}: ${m.name} has ${other.name} at ${is.ms} ms, not ${way}`);
        }
      }
      await party.pictures(name);
    };
    /** Singapore's players and Miami's, as two real ones were on 2 January 2027. */
    const close = (m: Member) => (party.serverOf(m) ? 86 : 33);
    await scene("close", close);
    await scene("middling", () => 110);
    await scene("unsteady", close, 500);
    party.lags(last, close(last));
    party.stalls(last);
    await party.wait(9);
    for (const m of party.members) {
      const is = (await bars(party, m)).get(last.name);
      party.log(`silent: ${m.name} has ${last.name} at ${JSON.stringify(is)}`);
      if (is) wrong.push(`silent: ${m.name} still has ${last.name} at ${is.ms} ms`);
    }
    await party.pictures("silent");
    if (wrong.length) throw new Error(`${wrong.join("; ")}.`);
  },
};
