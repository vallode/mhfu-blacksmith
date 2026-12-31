/**
 * Paint Coating primer (`weapons.paintPrimer`): a bow's Paint Coating loads as
 * it's chosen and marks the part it hits, and for a while status coatings
 * landing there build a third more. Blob code (`blob/primer.c`); docs/paint-coating.md
 * has the rules.
 *
 * What the game does (EU addresses; seen in PPSSPPHeadless on the EU disc):
 *
 * - A hunter's chosen coating is the pouch slot at `+0x686` and the loaded one
 *   the slot at `+0x5F6`, 0xFF for none; what it is, `+0x55C` (1 Power, 2
 *   Poison, 3 Paralysis, 4 Sleep, 5 Close Range, 6 Paint).
 * - Choosing another (L with △ or ×) runs an EBOOT function on the hunter (EU
 *   0x088D8000), which empties the bow, but for a hunter with Auto-Reload
 *   (`has_skill(hunter, 0xD9)`), for whom it loads the choice. The hunter's
 *   setup asks the same as a quest starts (EU 0x09A65924). Both are hook 8's
 *   calls here, answered yes while the choice is Paint Coating.
 * - A volley uses up one coating as it is shot, before it lands; a slash none.
 * - An attack's coating is its vtable's seventh function's answer (`+0x18`);
 *   the hit function (EU 0x09C43458) asks it of a bow's to paint the monster,
 *   so arrows and slashes both do, in the game as it was. The status an
 *   attack builds is in its `+0x28` and `+0x2A`, and the buildup call, hook
 *   7's, adds it to the monster's counters.
 */
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import { decodeObjects } from "../blob/link.js";
import { PRIMER_OBJECTS } from "../blob/primer-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { findHitSite, findQuestLoadSites, type LoaderCall } from "./game-hooks.js";
import { codeSegment, findAll, functionStart, jumpTarget, word } from "./mips.js";
import { findMonsterExterns } from "./monster-hp.js";

const TITLE = "Paint Coating primer";

export const primerObjects = () => decodeObjects(PRIMER_OBJECTS);

/**
 * Auto-Reload's check, in both places: `move $a0, $s0; jal has_skill; li $a1,
 * 0xD9; andi $v1, $v0, 0xFF; li $v0, 1; bnel $v1, $v0; move $a0, $s0; lhu
 * $a0, 0x686($s0)`. Null for the words that differ.
 */
export const AUTO_RELOAD_CHECK = [
  0x02002021,
  null,
  0x240500d9,
  0x304300ff,
  0x24020001,
  null,
  0x02002021,
  0x96040686,
] as const;
export const CHECK_CALL = 4;
/** The scroll's function: `lhu $a0, 0x1E6($a0)`, the hunter's index, from its start. */
export const SCROLL_INDEX = [0x18, 0x948401e6] as const;
const JAL = 0x03;

/** Auto-Reload's two checks and the function that follows a choice of coating, or why not. */
export function findPrimer(
  eboot: Buffer,
  gameTask: LoadedOverlay,
): { scroll: number; calls: LoaderCall[] } | string {
  const mismatch = "this game's coating code doesn't match";
  const code = codeSegment(eboot);
  if (!code) return mismatch;
  const task = gameTask.ovl.reader.buf;
  const chosen = findAll(eboot, AUTO_RELOAD_CHECK, code.offset, code.offset + code.size);
  const started = findAll(task, AUTO_RELOAD_CHECK, OVL_HEADER_SIZE);
  if (chosen.length !== 1 || started.length !== 1) return mismatch;
  const calls = [
    {
      buf: eboot,
      at: chosen[0]! + CHECK_CALL,
      base: code.vaddr - code.offset,
      site: "rf_primer_scroll_site",
    },
    {
      buf: task,
      at: started[0]! + CHECK_CALL,
      base: gameTask.ovl.loadBase,
      overlay: gameTask,
      site: "rf_primer_start_site",
    },
  ].map(({ buf, at, base, overlay, site }): LoaderCall | null => {
    const w = word(buf, at);
    if (w >>> 26 !== JAL) return null;
    const call = base + at;
    return { call, target: jumpTarget(w, call), site, ...(overlay && { overlay }) };
  });
  const [scrollCall, startCall] = calls;
  if (!scrollCall || !startCall || scrollCall.target !== startCall.target) return mismatch;
  const scroll = functionStart(eboot, code, scrollCall.call);
  if (scroll == null) return mismatch;
  const [offset, index] = SCROLL_INDEX;
  if (word(eboot, scroll - code.vaddr + code.offset + offset) !== index) return mismatch;
  return { scroll, calls: [scrollCall, startCall] };
}

export const paintPrimer: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["weapons.paintPrimer"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const found = findPrimer(game.eboot!, game.gameTask);
    if (typeof found === "string") return found;
    const sub = game.gameSub.ovl;
    const hit = findHitSite(sub.reader.buf, sub.loadBase);
    if (typeof hit === "string") return hit;
    const { ovl } = game.gameTask;
    const monsters = findMonsterExterns(ovl.reader.buf, ovl);
    if (typeof monsters === "string") return monsters;
    const { lobbyTask, gameTask } = game;
    const questLoad = findQuestLoadSites(
      game.eboot,
      sites.segment,
      lobbyTask.ovl.reader.buf,
      lobbyTask.ovl.loadBase,
      gameTask.ovl.reader.buf,
      gameTask.ovl.loadBase,
    );
    if (typeof questLoad === "string") return questLoad;
    return {
      objects: primerObjects(),
      externs: {
        rf_primer_scroll: found.scroll,
        rf_em_chunks: monsters.rf_em_chunks!,
      },
      calls: found.calls,
      hit,
      questLoad,
      report: {
        title: TITLE,
        notes: [
          "Paint Coating loads as soon as it's chosen. A painted arrow or slash marks the part of a large monster it hits, and the coating loaded before goes back in; for 55 seconds, Poison, Paralysis and Sleep Coatings that land on that part build 33% more.",
        ],
        lines: [],
        summary: `${TITLE}: on`,
      },
    };
  },
};
