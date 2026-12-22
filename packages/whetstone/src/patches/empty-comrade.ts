/**
 * No empty Comrade's items (`rewards.skipEmptyComrade`): after a quest with a
 * Felyne Comrade, their items screen is skipped when they brought nothing. The
 * blob code is `blob/empty-comrade.c`, on hook 8.
 *
 * What the game does (EBOOT code): the quest's results step (EU 0x08874C58,
 * the phase a u32 at `$s0 + 0xA0`), once the rewards' screen has faded out
 * (phase 5), asks whether a Comrade came back with it (EU 0x08873488). If not,
 * it goes to phase 7. If so it fades in (EU 0x0884D790, `$a1` 16 frames,
 * `$a2` 0), resets the HUD, empties the reward slots, fills the first 16 with
 * what the Comrade found (EU 0x08873A0C) and was taught to bring (EU
 * 0x08873CC0), and goes to phase 6, their screen. Nothing there looks at
 * whether they found anything.
 *
 * The blob takes the fade's call and the second fill's: the fade is held until
 * the items are in, and with every slot empty the phase is set so that the
 * game's own `+ 1` makes it 7, the screen still faded out as that phase
 * expects. Without the blob the game is as it was.
 */
import { decodeObjects } from "../blob/link.js";
import { EMPTY_COMRADE_OBJECTS } from "../blob/empty-comrade-object.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import type { Report } from "../report.js";
import {
  codeSegment,
  findUnique,
  jumpTarget,
  maskImmediates,
  masked,
  segmentOffset,
} from "./mips.js";

const TITLE = "Skip empty Comrade's items";

/** Phase 5 from the Comrade's check (EU 0x088753E4) to the phase 7 branch, immediates masked. */
export const PHASE_5 = masked([
  0x0e21cd22, 0x8c442c7c, 0x50400017, 0x24020007, 0x3c02089d, 0x8c44c01c, 0x24050010, 0x0e2135e4,
  0x00003021, 0x3c02089d, 0x0e208f7b, 0x8c44bbec, 0x3c0208a6, 0x0e21ce69, 0x8c442c7c, 0x3c0208a6,
  0x0e21ce83, 0x8c442c7c, 0x3c0208a6, 0x0e21cf30, 0x8c442c7c, 0x8e0200a0, 0x24420001, 0x10000427,
  0xae0200a0, 0x10000425, 0xae0200a0,
]);
/** Its words the blob relies on whole: the phase with no Comrade, the fade's and the phase. */
const EXACT: Record<number, number> = {
  3: 0x24020007,
  6: 0x24050010,
  8: 0x00003021,
  21: 0x8e0200a0,
  22: 0x24420001,
  24: 0xae0200a0,
};
/** The fade's call, and the second fill's, in words from the start. */
const FADE = 7;
const FILL = 19;

export interface EmptyComrade {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** What the blob needs, or why not. */
export function findEmptyComrade(eboot: Buffer): EmptyComrade | string {
  const failed = "this EBOOT's quest results don't match";
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [start] = findUnique(eboot, segment, [PHASE_5], maskImmediates);
  if (start == null) return failed;
  const offset = segmentOffset(segment);
  const at = (k: number) => eboot.readUInt32LE(offset(start + k * 4));
  if (!Object.entries(EXACT).every(([k, w]) => at(Number(k)) === w)) return failed;
  const call = (k: number, site: string): LoaderCall => ({
    call: start + k * 4,
    target: jumpTarget(at(k), start + k * 4),
    site,
  });
  const fade = call(FADE, "rf_comrade_fade_site");
  return {
    externs: { rf_comrade_fade: fade.target },
    calls: [fade, call(FILL, "rf_comrade_fill_site")],
  };
}

export const emptyComradeObjects = () => decodeObjects(EMPTY_COMRADE_OBJECTS);

export const emptyComradeReport = (): Report => ({
  title: TITLE,
  notes: ["A Felyne Comrade who brought nothing back from a quest has no items screen."],
  lines: [],
  summary: "Skip empty Comrade's items: no reward screen for a Comrade with nothing",
});

export const emptyComrade: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["rewards.skipEmptyComrade"],
  prepare: ({ game }) => {
    const found = findEmptyComrade(game.eboot);
    if (typeof found === "string") return found;
    return { ...found, objects: emptyComradeObjects(), report: emptyComradeReport() };
  },
};
