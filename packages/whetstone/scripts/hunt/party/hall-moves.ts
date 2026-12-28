/**
 * How late the others in a Gathering Hall see a hunter start, walk and stop,
 * and how evenly they see it walk. The games run freely, their hunters' places
 * read as they go, and the times are the wall clock's, as the network's are.
 * `--servers 2 --apart 174` puts the hunters an ocean apart.
 */
import * as game from "./game.js";
import { type Member, Stuck } from "./member.js";
import type { PartyTest } from "./tests.js";

/** The unit's x, y and z. */
const PLACE = 0x200;
/** Where the walks start, on the open floor, with the others out of the way; and the walks: to the right and back. */
const START = { x: 4860, y: 5, z: 4900 };
const ASIDE = { x: 4960, y: 5, z: 4700 };
const WALKS = 8;
const WALK_MS = 1700;
/** The last walks are runs, R held: shorter, for the room there is. */
const RUNS = 2;
const RUN_MS = 900;
/** The Poogie gets in the way now and then: such a walk is done again. */
const TRIES = 14;
/** From one walk's end to its film's: long enough for the slowest to stop. */
const AFTER_MS = 1900;
/** How far a hunter is from where it stood once it's on its way. */
const MOVED = 2;
/** Following later than this, and what the servers are apart, is the game's own 700 ms again. */
const LATE_MS = 400;
/** A hunter that hasn't moved for this long in mid walk has halted. */
const HALT_MS = 120;

interface Seen {
  at: number;
  x: number;
  z: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const far = (a: Seen, b: Seen) => Math.hypot(a.x - b.x, a.z - b.z);

interface Walk {
  start: number;
  stop: number;
  /** When it had gone each tenth of its way, the first and last fifth left out. */
  passes: number[];
  /** The furthest it was from anywhere the walker went. */
  off: number;
  /** The longest it stood still in mid walk, in ms. */
  halt: number;
}

/** What a film shows of a walk, the walker's own film being `real`. */
export function walkOf(film: readonly Seen[], real: readonly Seen[]): Walk {
  const last = film.at(-1)!;
  const start = film.find((s) => far(s, film[0]!) > MOVED);
  const stop = [...film].reverse().find((s) => far(s, last) > MOVED);
  if (!start || !stop) throw new Stuck("a hunter never moved");
  let gone = 0;
  let halt = 0;
  let stood = start;
  const ways = film.map((s, k) => {
    const step = k ? far(s, film[k - 1]!) : 0;
    gone += step;
    if (step > 0.1 && s.at > start.at && s.at <= stop.at) {
      halt = Math.max(halt, s.at - stood.at);
      stood = s;
    }
    return gone;
  });
  const passes = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map(
    (part) => film[ways.findIndex((w) => w >= part * gone)]!.at,
  );
  const off = Math.max(...film.map((s) => Math.min(...real.map((r) => far(s, r)))));
  return { start: start.at, stop: stop.at, passes, off, halt };
}

export const hallMoves: PartyTest = {
  name: "hall-moves",
  what: "how late the others in the hall see a hunter (--seed says which) start, walk and stop",
  hunters: 3,
  async run(party, check, seed) {
    await party.gather();
    const walker = party.members[(seed + party.members.length - 1) % party.members.length]!;
    const others = party.members.filter((m) => m !== walker);
    await party.each((m) =>
      m.stand(m === walker ? START : { ...ASIDE, x: ASIDE.x + m.index * 60 }),
    );
    await party.wait(3);
    const id = await walker.psp.read(game.HUNTER_ID, 8);
    const units = new Map<Member, number>();
    for (const m of party.members) units.set(m, await game.unitOf(m.psp, id));

    const late = { start: [] as number[], follow: [] as number[], stop: [] as number[] };
    /** Following, of the hunters who both play the disc tested (`--others` has the third on another). */
    const tested: number[] = [];
    const { others: older, servers = 1, apart = 0 } = party.options;
    const isTested = (m: Member) => !older || m.index < 2;
    const worst = { off: 0, halt: 0 };
    let halts = 0;
    let done = 0;
    for (let k = 0; done < WALKS; k++) {
      if (k === TRIES) throw new Stuck(`${walker.name} walked only ${done} times`);
      const runs = done >= WALKS - RUNS;
      const walkMs = runs ? RUN_MS : WALK_MS;
      const films = new Map<Member, Seen[]>(party.members.map((m) => [m, []]));
      let filming = true;
      const film = async (m: Member) => {
        const seen = films.get(m)!;
        while (filming) {
          const asked = performance.now();
          const raw = await m.psp.read(units.get(m)! + PLACE, 12);
          const at = (asked + performance.now()) / 2;
          seen.push({ at, x: raw.readFloatLE(0), z: raw.readFloatLE(8) });
          await sleep(4);
        }
      };
      const took = 500 + k * 37 + walkMs + AFTER_MS;
      await party.freely(took / 1000, async () => {
        const filmed = Promise.all(party.members.map(film));
        filmed.catch(() => {}); // told of below, once the walk is over
        try {
          await sleep(500 + k * 37); // not in step with what's sent every so often
          if (runs) await walker.psp.hold("rtrigger");
          await walker.psp.stick(done % 2 ? -1 : 1, 0);
          await sleep(walkMs);
          await walker.psp.stick(0, 0);
          if (runs) await walker.psp.hold();
          await sleep(AFTER_MS - 200);
        } finally {
          filming = false;
        }
        await filmed;
      });
      const own = films.get(walker!)!;
      const [from, to] = [own[0]!, own.at(-1)!];
      if (far(from, to) < 100) {
        party.log(`${walker.name} got only ${far(from, to).toFixed(0)} units: again`);
        const back = done % 2 ? { ...START, x: START.x + 230 } : START;
        await party.each((m) => (m === walker ? m.stand(back) : m.wait(0.3)));
        await party.wait(3);
        continue;
      }
      done++;
      const real = walkOf(own, own);
      const blind = Math.max(...own.slice(1).map((s, n) => s.at - own[n]!.at));
      const spot = (s: Seen) => `${Math.round(s.x)}, ${Math.round(s.z)}`;
      const way = [0.25, 0.4, 0.55].map((p) => spot(own[Math.floor(own.length * p)]!)).join("; ");
      party.log(
        `${runs ? "run" : "walk"} ${done}: from ${spot(from)} to ${spot(to)}, by ${way}; still for ${Math.round(real.halt)} ms in it, unseen for ${Math.round(blind)}`,
      );
      for (const m of others) {
        const seen = walkOf(films.get(m)!, own);
        const follow = mean(seen.passes.map((at, p) => at - real.passes[p]!));
        late.start.push(seen.start - real.start);
        late.follow.push(follow);
        if (isTested(walker) && isTested(m)) tested.push(follow);
        late.stop.push(seen.stop - real.stop);
        worst.off = Math.max(worst.off, seen.off);
        worst.halt = Math.max(worst.halt, seen.halt);
        if (seen.halt > HALT_MS) halts++;
        party.log(
          `${runs ? "run" : "walk"} ${done}, ${m.name}: start ${Math.round(seen.start - real.start)}, following ${Math.round(follow)}, stop ${Math.round(seen.stop - real.stop)} ms; ${seen.off.toFixed(1)} off the way, still for ${Math.round(seen.halt)} ms (${films.get(m)!.length} looks)`,
        );
      }
    }
    const said = (["start", "follow", "stop"] as const)
      .map((what) => {
        const v = [...late[what]].sort((a, b) => a - b);
        return `${what} ${Math.round(mean(v))} ms (${Math.round(v[0]!)} to ${Math.round(v.at(-1)!)})`;
      })
      .join(", ");
    const uneven = `at worst ${worst.off.toFixed(1)} off the way, still for ${Math.round(worst.halt)} ms in mid walk; ${halts} halts in ${late.stop.length} walks`;
    for (const line of [said, uneven]) {
      console.log(`  ${line}`);
      party.log(line);
    }
    const sea = servers > 1 ? apart / 2 : 0;
    if (tested.length && mean(tested) > LATE_MS + sea) throw new Stuck("they follow too late");
    await check("after the walks");
  },
};
