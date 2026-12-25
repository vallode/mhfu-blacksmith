/**
 * Saving once the save file has changed outside this session (a savestate
 * loaded, a second PPSSPP on the same memory stick, a synced folder). The blob
 * code is `blob/save-check.c`, on a call of hook 8; this finds it per disc.
 * Always on; not a setting.
 *
 * What the game does (EBOOT, EU addresses; the save dialogs' object is what
 * the global 0x09A44C60 holds):
 *
 * - Each save puts the time in the file, at `+0x16A0E0` (8 bytes), and once
 *   it's written, in the object at `+0x980`. Loading a hunter takes it from the
 *   file. The object's `+0x97C` is the hunter's slot.
 * - Saving (0x088BBE58) reads the file again and compares the two
 *   (`stamped(dialogs)`, 0x088C0554, called at 0x088BC37C alone). If they
 *   differ, it shows message 0x1B ("The Memory Stick Duo used to start this
 *   game is not inserted.") and writes nothing, every time from then on.
 * - If they're the same, it copies the hunter over its slot of the file just
 *   read (`contract-fee.ts`) and writes that. It also copies the options (14
 *   bytes, save `+0x6ADD8`) and five words of flags the hunters share (save
 *   `+0x6ADE8`, file `+0x10`) over the file's; saving a new hunter (0x088BB200)
 *   and the options (0x088BDDFC) add the file's flags to the save's first.
 * - A hunter has 8 bytes of ID at the save's `+0x679A0` (their Guild Card's
 *   `+0x248`), written once, as they're made (0x08853C88): from the console's
 *   network address, the date and time, and a count.
 * - The function's 16 words are the same on EU, US, JP and FUC.
 */
import { decodeObjects } from "../blob/link.js";
import { SAVE_CHECK_OBJECTS } from "../blob/save-check-object.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment, findAllInSegment, jalTo, maskCall } from "./mips.js";

/** `stamped(dialogs)`, whole. */
export const STAMPED_WORDS = [
  0x8c86094c, 0x3c030017, 0x8c850980, 0x00c31821, 0x8c63a0e0, 0x14a30008, 0x00001021, 0x3c030017,
  0x00c31821, 0x8c840984, 0x8c63a0e4, 0x14830002, 0x00000000, 0x24020001, 0x03e00008, 0x00000000,
] as const;

export const saveCheckObjects = () => decodeObjects(SAVE_CHECK_OBJECTS);

/** The check of the file's stamp and its one call. */
export function findSaveCheck(vanillaEboot: Buffer): HookCall | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const checks = findAllInSegment(vanillaEboot, segment, STAMPED_WORDS, maskCall);
  if (checks.length !== 1) return "this game's check of the save file doesn't match";
  const target = checks[0]!;
  const calls = findAllInSegment(vanillaEboot, segment, [jalTo(target)], (word) => word >>> 0);
  if (calls.length !== 1) return "this game's save doesn't match";
  return { call: calls[0]!, target };
}

export const saveCheck: LoaderFeature = {
  title: "Saving over a changed file",
  prepare: ({ game }) => {
    const found = findSaveCheck(game.eboot);
    if (typeof found === "string") return found;
    return {
      externs: { rf_save_stamped: found.target },
      calls: [found],
      objects: saveCheckObjects(),
      report: {
        title: "Saving over a changed file",
        notes: [
          "Saving works after loading a savestate, or when another PPSSPP has saved to the same folder, as long as your hunter is still in their slot of the save file. It replaces what the file has for that hunter, even if it's newer.",
        ],
        lines: [],
        summary: "Saving works when the save file has changed since it was loaded",
      },
    };
  },
};
