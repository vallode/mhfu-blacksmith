/**
 * Small monster bodies stay longer (`monsterAi.smallBodies`): every slain
 * small monster can be carved for at least a minute. The game gives the
 * raptors, Hermitaur, Ceanataur and Remobra 10 seconds, and Cephalos,
 * Vespoids, Hornetaurs and Bullfango 30.
 *
 * What the game does (`game_task`, found statically on the EU, US and JP
 * overlays; EU addresses):
 *
 * - Each monster class has its own death actions. Once the death motion
 *   ends, they set the body's timer (`+0x414`, frames at 30 a second) and
 *   call `death` (EU 0x09AC93D8), which registers the body's carve spot.
 *   Some classes pick the time by the monster's emID (`+0x1E8`) or a
 *   virtual call, so a class's large monsters can get longer.
 * - Each frame after, the action counts the timer down while the spot has
 *   carves left (EU 0x09AC9558), and at 0 frees the spot (EU 0x09AC9608) and
 *   the body fades: carves not taken by then are lost.
 * - The times the game sets, and the code (`SITES`) that sets those under a
 *   minute:
 *   - Velociprey, Genprey, Ioprey, Giaprey (one class): 300, in four death
 *     actions (EU 0x09B0A910 and on).
 *   - Hermitaur, Ceanataur: 300, Daimyo Hermitaur and Shogun Ceanataur 1800,
 *     by emID (66, 73), in two actions (EU 0x09B253B8, 0x09B25704).
 *   - Remobra: 300 (EU 0x09B5A670).
 *   - Cephalos 900, Cephadrome 1800, by emID (8), in four actions (EU
 *     0x09AEFC84 and on).
 *   - Bullfango 900, Mosswine 2400, by emID (4), in two (EU 0x09AE2EC8,
 *     0x09AE3328).
 *   - Vespoid and Hornetaur 900, Vespoid Queen 2700, by emID (80), in one
 *     (EU 0x09B13CE4).
 *   - The Blangonga class (Blangos, Congas and their large ones): 1350 or
 *     1800, by a virtual call (vtable +0x54), in four (EU 0x09B3D460 and on).
 *   - Longer already: the dromes, Bulldrome and Apceros 1800; Kelbi,
 *     Anteka, Aptonoth, Popo and Shakalaka 2400.
 *
 * The patch writes 1800 into each of those short `li`s: the other branch of
 * each pick already sets 1800 or more. A class whose code doesn't match is
 * left as it is and named in the report. The carve spots are the game's own
 * 20 (EU 0x0886CC24 registers them); when all 20 are taken, a new one frees
 * the oldest, as in the game.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";

/** A minute, in frames: the shortest body time after the patch. */
export const MINUTE = 1800;

const JAL = 0x03;

export interface BodySite {
  /** Who it's for, as the report names them. */
  name: string;
  /** The code, word by word; null is a `jal`, any target. */
  words: readonly (number | null)[];
  /** The `li`s to raise to a minute, by their index in `words`. */
  timers: readonly number[];
  /** How many times the code is in `game_task`. */
  count: number;
}

export const SITES: readonly BodySite[] = [
  {
    // jal motion; move a3, zero; li v0, 300; sw v0, 0x414(s1); jal death; move a0, s1
    name: "raptors",
    words: [null, 0x00003821, 0x2402012c, 0xae220414, null, 0x02202021],
    timers: [2],
    count: 4,
  },
  {
    // beql a0, v1 (66); li v1, 300; li v1, 73; bnel a0, v1; li v1, 1800; li v1, 300
    name: "Hermitaur and Ceanataur",
    words: [0x50830005, 0x2403012c, 0x24030049, 0x54830004, 0x24030708, 0x2403012c],
    timers: [1, 5],
    count: 2,
  },
  {
    // lbu a1, 0x1d5(s0); li a0, 300; li v1, -2; addiu a1, a1, 1; sb a1, 0x1d5(s0); sw a0, 0x414(s0)
    name: "Remobra",
    words: [0x920501d5, 0x2404012c, 0x2403fffe, 0x24a50001, 0xa20501d5, 0xae040414],
    timers: [1],
    count: 1,
  },
  {
    // bnel v1, v0 (Cephadrome); li v0, 900; li v0, 1800
    name: "Cephalos",
    words: [0x54620004, 0x24020384, 0x24020708],
    timers: [1],
    count: 4,
  },
  {
    // bnel a0, v1 (Mosswine); li v1, 900; li v1, 2400
    name: "Bullfango",
    words: [0x54830004, 0x24030384, 0x24030960],
    timers: [1],
    count: 2,
  },
  {
    // bnel a0, v1 (Vespoid Queen); li v1, 900; li v1, 2700
    name: "Vespoids and Hornetaurs",
    words: [0x54830004, 0x24030384, 0x24030a8c],
    timers: [1],
    count: 1,
  },
  {
    // bnel v1, v0; li v0, 1800; li v0, 1350
    name: "Blangos and Congas",
    words: [0x54620004, 0x24020708, 0x24020546],
    timers: [2],
    count: 2,
  },
  {
    // bnel a0, v1; li v1, 1800; li v1, 1350
    name: "Blangos and Congas",
    words: [0x54830004, 0x24030708, 0x24030546],
    timers: [2],
    count: 2,
  },
];

/** Where `site`'s code is in `file` (offsets of its first word). */
function find(file: Buffer, site: BodySite): number[] {
  const found: number[] = [];
  const { words } = site;
  for (let at = 0; at + words.length * 4 <= file.length; at += 4) {
    const matches = words.every((word, k) => {
      const w = file.readUInt32LE(at + k * 4);
      return word === null ? w >>> 26 === JAL : w === word;
    });
    if (matches) found.push(at);
  }
  return found;
}

/** The result: who got a minute, and who didn't. */
export interface SmallBodies {
  raised: string[];
  missing: string[];
}

/** Raises every short body time in `game_task` to a minute. */
export function patchSmallBodies(gameTask: LoadedOverlay, edits: Edits): SmallBodies {
  const file = gameTask.ovl.reader.buf;
  const found = SITES.map((site) => find(file, site));
  // A name with any of its sites not matching stays as the game has it.
  const missing = new Set(
    SITES.filter((site, s) => found[s]!.length !== site.count).map((site) => site.name),
  );
  const raised = new Set(SITES.map((site) => site.name).filter((name) => !missing.has(name)));
  if (raised.size > 0) {
    const out = edits.overlay(gameTask);
    SITES.forEach((site, s) => {
      if (!raised.has(site.name)) return;
      for (const at of found[s]!) {
        for (const k of site.timers) {
          const word = file.readUInt32LE(at + k * 4);
          out.writeUInt32LE(((word & 0xffff0000) | MINUTE) >>> 0, at + k * 4);
        }
      }
    });
  }
  return { raised: [...raised], missing: [...missing] };
}

export function smallBodiesReport({ raised, missing }: SmallBodies): Report {
  const notes =
    raised.length > 0
      ? [`A slain small monster's body can be carved for at least a minute: ${raised.join(", ")}.`]
      : [];
  if (missing.length > 0) {
    notes.push(`Left as the game has them, as their code doesn't match: ${missing.join(", ")}.`);
  }
  return {
    title: "Small monster bodies",
    notes,
    lines: [],
    summary:
      raised.length === 0
        ? "Small monster bodies: not applied (game_task's death code doesn't match)"
        : missing.length > 0
          ? `Small monster bodies: a minute to carve, except ${missing.join(", ")}`
          : "Small monster bodies: a minute to carve",
  };
}
