/**
 * Liver of Legend! (`quests.liverOfLegend`): the Village 2★ delivery of three
 * Piscine Livers stops being a key quest, and Cephalos, who carve them, come
 * at the hunter rather than swimming off and carve twice. All three are data.
 *
 * What the game does (EU addresses; the same data on US, JP and FUC):
 *
 * - Key quests: an Urgent Quest shows once every key quest of its star is
 *   cleared. `keys_cleared(hub, star)` (`game_sub`, EU 0x09C1A820) takes a
 *   list from one of two EBOOT tables of eleven pointers, the Guild's (EU
 *   0x089B1EE8) or the Village's (EU 0x089B1F14), and walks it with
 *   `quest_cleared` (`perks-gates.ts`) until a 0. `lobby_task` reads the same
 *   tables for the boards. Village 2★'s list is 10105, 10110, 10111, 10117
 *   (Liver of Legend!), 0, so writing 0 over 10117 leaves the other three.
 *   The quest's type (quest file `+0x4C`, copied into its board record) has
 *   bit 26 set too, which the game doesn't test for this; Whetstone's key
 *   quest label and the Guild perks' key quest count do, so it's cleared.
 *   The Guild's 3★ Liver of Legend! (1018) was never a key quest.
 * - Distance bands: op `83 00 N` in a monster's AI (`docs/monster-ai.md`)
 *   picks one of N + 1 cases by the distance to its target against N
 *   thresholds at monster `+0x648`, nearest first; with no target, or past
 *   the last, it takes the last. A negative threshold counts as passed.
 *   `bands(monster, set)` (EU 0x09AC73B0) copies them from `emChunk`
 *   `+0xA0 + set * 0x20`: their action starter (EU 0x09AE8180) loads set 0
 *   unless its fourth argument's low byte is 3 or 4, and Cephalos's and
 *   Cephadrome's own code loads set 1 in nine of their group 0 actions.
 *   Cephalos's set 0 is 300, 700, 2500 and 4000, and set 1 is all -1, so
 *   while set 1 is loaded it acts as if the hunter were out of reach.
 * - Cephalos and Cephadrome share one AI root. Their fight in the sand
 *   (`j81[4]` calm, `j81[5]` enraged) chooses by those bands. Every choice
 *   but one aims at the target and swims at it (`13`, then action 2.3) to
 *   attack; the other, action 2.10, swims to the next of the area's sand
 *   points after the nearest (a per-species list, `emChunk` pointer 0's
 *   `+8`), then surfaces. The farthest case picks it 24 times in 32 and a
 *   ranged move (2.14) the rest; the two nearest pick it 0 to 4 times in 32.
 *   So far off, or after a set 1 action, a Cephalos swims away.
 * - Whetstone sets Cephalos's last two thresholds, in both sets, to
 *   `NEVER_FAR`: past 700 it chooses as it does at mid range (2.10 six times
 *   in 32 calm, eight enraged). Cephadrome's bands are its own and unchanged.
 * - Carves: a body carve spot's count is the u8 at `+0x2A` of the monster's
 *   52-byte `bodytailshiny` row (mhfu-extract `monsters/rewards.ts`), 1 for
 *   Cephalos. It becomes 2, or stays what a randomizer made it if that's more.
 */
import {
  locateRewardTables,
  readCarveCounts,
  type CarveCounts,
} from "mhfu-extract/src/monsters/rewards.js";
import { locateMonsterChunks, MONSTER_CHUNK_SIZE } from "mhfu-extract/src/monsters/hitzones.js";
import type { Edits } from "../edits.js";
import { questRecords } from "../game/board.js";
import type { GameData } from "../game/load.js";
import { QUEST_TYPE } from "../game/quest-fields.js";
import { notApplied, type Report, type ReportLine } from "../report.js";

const TITLE = "Liver of Legend!";

/** The Village 2★ Liver of Legend!: deliver 3 Piscine Livers. */
export const LIVER_OF_LEGEND = 10117;
/** The Village 2★ key quest list as the EBOOT has it, its 0 included. */
export const VILLAGE_2_KEYS = [10105, 10110, 10111, LIVER_OF_LEGEND, 0] as const;
/** Bit 26 of a quest's type: a key quest. */
export const KEY_QUEST_BIT = 1 << 26;

export const CEPHALOS = 34;
/** `emChunk` offset of the distance band sets: two of 0x20 bytes, four f32 thresholds first. */
export const BANDS_OFFSET = 0xa0;
export const BAND_SET_SIZE = 0x20;
/** Cephalos's thresholds as the game has them, set 0 then set 1. */
export const CEPHALOS_BANDS = [
  [300, 700, 2500, 4000],
  [-1, -1, -1, -1],
] as const;
/** Farther than a hunter can be from a monster in one area. */
export const NEVER_FAR = 1_000_000;
/** What both of Cephalos's sets become: its nearest two thresholds, then never. */
export const NEW_BANDS = [300, 700, NEVER_FAR, NEVER_FAR] as const;
export const CEPHALOS_CARVES = 2;

/** The EBOOT's Village 2★ key quest list, as a byte pattern. */
function keyListBytes(): Buffer {
  const buf = Buffer.alloc(VILLAGE_2_KEYS.length * 2);
  VILLAGE_2_KEYS.forEach((id, i) => buf.writeUInt16LE(id, i * 2));
  return buf;
}

/**
 * Takes Liver of Legend! out of the EBOOT's Village 2★ key quest list: the
 * list's file offset, or why not. It's found by its contents, on a u16
 * boundary, which are there once on every disc.
 */
export function dropKeyQuest(eboot: Buffer): number | string {
  const pattern = keyListBytes();
  const found: number[] = [];
  for (let at = eboot.indexOf(pattern); at >= 0; at = eboot.indexOf(pattern, at + 1)) {
    if (at % 2 === 0) found.push(at);
  }
  if (found.length === 0) return "this EBOOT's Village 2★ key quests don't match";
  if (found.length > 1) return "this EBOOT's Village 2★ key quests show up twice";
  const at = found[0]!;
  eboot.writeUInt16LE(0, at + 3 * 2);
  return at;
}

/** Cephalos's distance bands, at `tableAt` (the monster table) in `game_task.ovl`: both sets as `NEW_BANDS`, or why not. */
export function bringCephalosCloser(gameTask: Buffer, tableAt: number): string | null {
  const base = tableAt + CEPHALOS * MONSTER_CHUNK_SIZE + BANDS_OFFSET;
  const at = (set: number, i: number) => base + set * BAND_SET_SIZE + i * 4;
  const matches = CEPHALOS_BANDS.every((set, s) =>
    set.every((value, i) => gameTask.readFloatLE(at(s, i)) === value),
  );
  if (!matches) return "this game's Cephalos distances don't match";
  for (let s = 0; s < CEPHALOS_BANDS.length; s++) {
    NEW_BANDS.forEach((value, i) => gameTask.writeFloatLE(value, at(s, i)));
  }
  return null;
}

/** Cephalos's body carves in `gameSub` (`game_sub.ovl`) to at least `CEPHALOS_CARVES`: before and after. */
export function carveCephalosTwice(
  gameSub: Buffer,
  counts: readonly CarveCounts[],
): { before: number; after: number } | string {
  const cephalos = counts.find((c) => c.emId === CEPHALOS);
  if (!cephalos) return "this game's carve counts weren't found";
  const before = gameSub.readUInt8(cephalos.offset);
  if (before === 0) return "Cephalos has no body carves on this disc";
  const after = Math.max(before, CEPHALOS_CARVES);
  gameSub.writeUInt8(after, cephalos.offset);
  return { before, after };
}

export function easierLiverOfLegend(game: GameData, edits: Edits): Report {
  const notes: string[] = [];
  const lines: ReportLine[] = [];
  const failed: string[] = [];
  const skip = (what: string, why: string) => {
    notes.push(`${what} isn't in this image: ${why}.`);
    failed.push(what);
  };

  // Each part goes in on its own; a part is checked on a copy before it changes anything.
  const quest = game.quests.find((q) => q.parsed.header.questId === LIVER_OF_LEGEND);
  const key = quest ? dropKeyQuest(Buffer.from(edits.eboot())) : "this disc has no such quest";
  if (typeof key === "string") skip("Not a key quest", key);
  else {
    dropKeyQuest(edits.eboot());
    // The type's key bit, in the quest file and each board record.
    const payload = edits.quest(quest!);
    payload.writeUInt32LE((payload.readUInt32LE(QUEST_TYPE) & ~KEY_QUEST_BIT) >>> 0, QUEST_TYPE);
    for (const { board, record } of questRecords(game.boards, LIVER_OF_LEGEND)) {
      const data = edits.dataFile(board.index);
      data.writeUInt32LE((data.readUInt32LE(record.offset) & ~KEY_QUEST_BIT) >>> 0, record.offset);
    }
    notes.push(
      "The Village 2★ Liver of Legend! is no longer a key quest: the 2★ Urgent Quest needs the other three.",
    );
  }

  const tableAt = locateMonsterChunks(game.gameTask.ovl)?.offset;
  const bands =
    tableAt === undefined
      ? "this game's monster table wasn't found"
      : bringCephalosCloser(Buffer.from(edits.dataFileNow(game.gameTask.index)), tableAt);
  if (bands) skip("Cephalos come at you", bands);
  else {
    bringCephalosCloser(edits.overlay(game.gameTask), tableAt!);
    notes.push(
      "Cephalos everywhere come at you from any distance instead of swimming off to other sand.",
    );
  }

  const rewards = locateRewardTables(game.gameSub.ovl);
  const counts = rewards ? readCarveCounts(game.gameSub.ovl, rewards.carves) : [];
  const carves = rewards
    ? carveCephalosTwice(Buffer.from(edits.dataFileNow(game.gameSub.index)), counts)
    : "this game's carve tables weren't found";
  if (typeof carves === "string") skip("Cephalos carve twice", carves);
  else {
    carveCephalosTwice(edits.overlay(game.gameSub), counts);
    notes.push("Cephalos carve twice.");
    lines.push({ where: "Cephalos", text: `body carves x${carves.after} (was x${carves.before})` });
  }

  if (failed.length === 3) return notApplied(TITLE, "none of its parts match this game");
  return {
    title: TITLE,
    notes,
    lines,
    summary: failed.length
      ? `${TITLE}: applied, but not: ${failed.join(", ")}`
      : `${TITLE}: applied`,
  };
}
