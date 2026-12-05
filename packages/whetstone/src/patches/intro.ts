/**
 * The welcome window, on every disc with the START menu entry (not an
 * option): the first time a save is played with Whetstone, a window over the
 * town says what Whetstone is and where its settings are. The blob code is
 * `blob/intro.c`, on a call of hook 8; this finds that call.
 *
 * What the game does (EBOOT, EU addresses; the same code on JP):
 *
 * - The town's HUD update (EU 0x0883433C on) draws its layers every frame
 *   the town's HUD shows, each from a call with the HUD object in `$a0`
 *   (`move $a0, $s1` in the delay slot): layer 9 (0x088345FC), 10
 *   (0x08834664), 11 (0x088346D8), then 0x08823A50. Each sets the HUD's
 *   layer (`li $v0, n; sb $v0, 0x534($a0)`) first.
 * - Layer 10 draws the village START menu while it's open: its call of the
 *   menu's draw (EU 0x088346C0) is hook 8's village draw site, which
 *   `findMenuSites` finds. Layer 10's only call is in the update, and layer
 *   11's comes right after it: that call (EU 0x088343DC) is this one's.
 */
import { decodeObjects } from "../blob/link.js";
import { INTRO_OBJECTS } from "../blob/intro-object.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { MENU, type HookSites, type MenuSites } from "./game-hooks.js";
import { functionStart, hiLo, jalsTo, jumpTarget, op } from "./mips.js";

/** `move $a0, $s1`: each layer call's delay slot. */
const HUD_ARG = 0x02202021;
/** Layer 11's `li $v0, 0xB; sb $v0, 0x534($a0)`, from its start. */
const LAYER_WORDS: readonly [number, number][] = [
  [0x0c, 0x2402000b],
  [0x10, 0xa0820534],
];

export interface Intro {
  externs: Record<string, number>;
  /** Its call of hook 8: the town HUD's layer-11 draw. */
  calls: LoaderCall[];
}

/** The town HUD's layer-11 call and the pad's global, or why not. */
export function prepareIntro(
  vanillaEboot: Buffer,
  sites: HookSites,
  menus: readonly MenuSites[],
): Intro | string {
  const { segment } = sites;
  const at = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size
      ? vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr))
      : 0;
  const why = "this EBOOT's town HUD doesn't match";
  const village = menus.find((m) => m.menu === MENU.village);
  if (!village) return why;
  const layer10 = functionStart(vanillaEboot, segment, village.draw.call, 0x100);
  if (layer10 == null) return why;
  const calls = jalsTo(vanillaEboot, segment, layer10);
  if (calls.length !== 1) return why;
  const call = calls[0]! + 8;
  if (at(call - 4) !== HUD_ARG || op(at(call)) !== 3 || at(call + 4) !== HUD_ARG) return why;
  const layer11 = jumpTarget(at(call), call);
  if (LAYER_WORDS.some(([offset, w]) => at(layer11 + offset) !== w)) return why;
  return {
    externs: {
      // `lui v0, hi; jal padRead; lw a0, lo(pad)(v0)`: the pad object's global.
      rf_pad: hiLo(at(sites.pad - 4), at(sites.pad + 4)),
    },
    calls: [{ call, target: layer11, site: "rf_intro_site" }],
  };
}

export const introObjects = () => decodeObjects(INTRO_OBJECTS);

export const intro: LoaderFeature = {
  title: "Welcome window",
  prepare: ({ game, sites, menus }) => {
    if (typeof sites === "string") return sites;
    const found = prepareIntro(game.eboot!, sites, menus);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: introObjects(),
      report: {
        title: "Welcome window",
        notes: [
          "The first time a save is played on this disc's Whetstone (a new hunter, or a save copied over from the unmodified game), a window in town says what Whetstone is and where its settings are. It shows once a save.",
        ],
        lines: [],
        summary: "Welcome window: once, on a save's first load",
      },
    };
  },
};
