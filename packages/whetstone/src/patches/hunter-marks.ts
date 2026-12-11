/**
 * Hunter marks (`online.marks`, with `online.play`): the mark each
 * hunter's Discord account has earned, from the ad hoc server
 * (`apps/adhoc-server/src/marks.ts`), on their name tag in the Online
 * Gathering Hall in place of the weapon-class icon. See `blob/hunter-marks.c`.
 *
 * What the game does (EU addresses; US the same, JP and FUC 0x28 on in the
 * loop): the name tags' loop (EU 0x08835560, the hall's and the village's)
 * draws each hunter's weapon-class icon left of its name with `cap(hud, x,
 * y, sprite)` (EU 0x0882A9DC, JP 0x0882B078), the sprite a u16 of a table
 * (EU 0x0893AE68) by the unit's class byte (+0x1E8): `lbu $v1, 0x1E8($s1);
 * andi $a2, $v0, 0xFFFF; lui $v0, hi; addiu $v0, $v0, lo; sll $v1, $v1, 1;
 * addu $v0, $v0, $v1; lhu $a3, 0($v0); jal cap; move $a0, $s4`. Hook 8 takes
 * that call (EU 0x088357C8, JP 0x088357F0).
 */
import { decodeObjects } from "../blob/link.js";
import { HUNTER_MARKS_OBJECTS } from "../blob/hunter-marks-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { codeSegment, findUnique, jumpTarget, masked, maskImmediates } from "./mips.js";
import { findTextExterns } from "./hud-text.js";
import { findExtraHunter } from "./extra-hunter.js";
import { findNetManager } from "./hall-marks.js";
import { findGhostNet, wordsOf } from "./village-ghosts.js";

const TITLE = "Hunter marks";

/** The weapon icon's call in the name tag loop, from its class byte's load (EU 0x088357AC). */
export const ICON_SIGNATURE = [
  0x922301e8, 0x3046ffff, 0x3c020894, 0x2442ae68, 0x00031840, 0x00431021, 0x94470000, 0x0e20aa77,
  0x02802021,
] as const;
const CLASS_LOAD = 0x922301e8;
const ICON_CALL = 0x1c;
const MOVE_HUD = 0x02802021;

/** The tag loop's weapon icon call and `cap`, or why not. */
export function findIconCall(game: GameData): { call: number; cap: number } | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [at] = findUnique(game.eboot, segment, [masked(ICON_SIGNATURE)], maskImmediates);
  if (at == null) return "the name tags' weapon icon call wasn't found";
  const word = wordsOf(game.eboot.subarray(segment.offset), segment.vaddr);
  const call = at + ICON_CALL;
  if (word(at) !== CLASS_LOAD || word(call + 4) !== MOVE_HUD) {
    return "the name tags' weapon icon call doesn't match";
  }
  return { call, cap: jumpTarget(word(call), call) };
}

const report = (applied: boolean, why?: string): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "In the Online Gathering Hall, a hunter whose Discord account has a mark shows it on their name tag in place of the weapon icon."
      : `Not on this disc: ${why ?? "the code loader isn't on it"}.`,
  ],
  lines: [],
  summary: applied ? "Hunter marks" : "Hunter marks: not applied",
});

export const hunterMarks: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.marks"] && settings["online.play"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const icon = findIconCall(game);
    if (typeof icon === "string") return icon;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const net = findGhostNet(game);
    if (typeof net === "string") return net;
    const extra = findExtraHunter(game);
    if (typeof extra === "string") return extra;
    const members = findNetManager(game);
    if (typeof members === "string") return members;
    return {
      objects: decodeObjects(HUNTER_MARKS_OBJECTS),
      externs: {
        rf_marks_cap: icon.cap,
        rf_fill: text.rf_fill!,
        rf_marks_state: net.rf_ghost_net!,
        rf_marks_online: net.rf_ghost_online!,
        rf_marks_link: net.rf_ghost_link!,
        rf_marks_pdp_create: net.rf_ghost_pdp_create!,
        rf_marks_pdp_delete: net.rf_ghost_pdp_delete!,
        rf_marks_pdp_send: net.rf_ghost_pdp_send!,
        rf_marks_pdp_recv: net.rf_ghost_pdp_recv!,
        rf_marks_ether: net.rf_ghost_ether!,
        rf_marks_players: extra.externs.rf_extra_players!,
        rf_marks_units: extra.externs.rf_extra_units!,
        rf_marks_members: members,
      },
      // Known by its site in the blob: other features may take cap's other calls.
      calls: [{ call: icon.call, target: icon.cap, site: "rf_marks_site" }],
      finish: (applied) => report(applied),
    };
  },
};
