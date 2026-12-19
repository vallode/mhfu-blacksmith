/**
 * Swarms (with `online.eventQuests`): an event quest that asks for it
 * (`swarm` in its spec, `src/event-quest.ts`) has many large monsters out at
 * once, let out on every game in the quest by the same routine Snappy
 * Litter!'s pack uses. See `blob/swarm.c` and `docs/online-hall.md`,
 * "Swarms".
 *
 * The blob needs the game's spawn (`findSpawn`, overrun.ts), the monster
 * manager, the quest loader's calls (hook 3) and the unit heap's room: the
 * spawn reads the heap from a global itself (EU `lui $v0, 0x08A6` and
 * `lw $a0, 0x2C5C($v0)`, then `lui $v0, 8` for its offset), and those words
 * give the global and the offset on every disc.
 */
import { decodeObjects } from "../blob/link.js";
import { SWARM_OBJECTS } from "../blob/swarm-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findQuestLoadSites } from "./game-hooks.js";
import { findMonsterExterns } from "./monster-hp.js";
import { findSpawn } from "./overrun.js";

const TITLE = "Swarms";

/** Where in the spawn (`SPAWN_SIGNATURE`) it reads the heap: the global's `lui` and `lw`, then the offset's `lui`. */
const HEAP_LUI = 11 * 4;
const HEAP_LW = 14 * 4;
const OFFSET_LUI = 15 * 4;

export interface UnitHeap {
  /** The global the heap hangs off. */
  holder: number;
  /** The heap's offset from it. */
  offset: number;
}

/** The unit heap, from the spawn's own reads of it, or why not. */
export function findUnitHeap(game: GameData, spawn: number): UnitHeap | string {
  const { ovl } = game.gameTask;
  const at = ovl.vaddrToOffset(spawn);
  const word = (n: number) => ovl.reader.buf.readUInt32LE(at + n);
  const lui = word(HEAP_LUI);
  const lw = word(HEAP_LW);
  const off = word(OFFSET_LUI);
  // lui $v0, hi; lw $a0, lo($v0); lui $v0, offset
  if (lui >>> 16 !== 0x3c02 || lw >>> 16 !== 0x8c44 || off >>> 16 !== 0x3c02) {
    return "the spawn's read of the unit heap doesn't match";
  }
  const holder = ((lui & 0xffff) << 16) + ((lw << 16) >> 16);
  return { holder: holder >>> 0, offset: (off & 0xffff) << 16 };
}

const report = (applied: boolean): Report => ({
  title: TITLE,
  notes: [
    applied
      ? "An event quest from the server can let many large monsters out at once, the same ones on every hunter's game."
      : "Not on this disc: the code loader isn't on it.",
  ],
  lines: [],
  summary: applied ? "Swarms in event quests" : "Swarms in event quests: not applied",
});

export const swarm: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["online.eventQuests"] && settings["online.play"],
  prepare: ({ sites, game }) => {
    if (typeof sites === "string") return sites;
    const questLoad = findQuestLoadSites(
      game.eboot,
      sites.segment,
      game.lobbyTask.ovl.reader.buf,
      game.lobbyTask.ovl.loadBase,
      game.gameTask.ovl.reader.buf,
      game.gameTask.ovl.loadBase,
    );
    if (typeof questLoad === "string") return questLoad;
    const monsters = findMonsterExterns(game.gameTask.ovl.reader.buf, game.gameTask.ovl);
    if (typeof monsters === "string") return monsters;
    const spawn = findSpawn(game);
    if (typeof spawn === "string") return spawn;
    const heap = findUnitHeap(game, spawn);
    if (typeof heap === "string") return heap;
    return {
      objects: decodeObjects(SWARM_OBJECTS),
      externs: {
        rf_swarm_spawn: spawn,
        rf_swarm_heap_holder: heap.holder,
        rf_swarm_heap_off: heap.offset,
        rf_swarm_default_buf: questLoad.defaultBuffer,
        rf_monsters: monsters.rf_monsters!,
      },
      questLoad,
      finish: (applied) => report(applied),
    };
  },
};
