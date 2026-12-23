/**
 * Poogie follows (`poogie.follow`): once introduced, Poogie comes along round
 * Pokke Village and into the Gathering Hall, where it can be petted as at
 * home. The blob code is `blob/poogie-follow.c`, on two calls of hook 8; this
 * finds them, and adds a place to the hall's NPC table.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Each of the town's stages has an NPC table: rows of 0x18 bytes, by six
 *   pointers (EU 0x09B0AD68) and six counts (0x09B0AD80), for the House, the
 *   village, the kitchen, the farm, the hall and one more. The spawner (EU
 *   0x09ADBF44) asks `spawns(npcs, index, stage)` (0x09ADC478) of each row.
 * - Poogie (NPC 0x1D) has a row in the House's table and one in the village's.
 *   With event flag 0x1D (the hunter has met it) `spawns` lets it into the
 *   village only while the town object's `+0x1C` is 2, happy from a pet; 0 is
 *   content, 1 sulking since a tumble, 3 a tumble just now. The hall has no
 *   row, though Poogie's model is loaded there as in every town stage.
 * - A row's script is its waypoints, 20 bytes each: a place and an action. A
 *   happy Poogie's in the village is the one at 0x09B09C3C instead, whose
 *   action is 0x8D: follow the hunter.
 * - The search for whom the hunter can talk to (0x09A79A60) offers each NPC to
 *   `consider(town, hunter, unit, &found, facing)` (0x09A79DF0), in the
 *   table's order. In the House and the village it passes over a Poogie that
 *   isn't content; a pet, its luck and its tumble need nothing of the House.
 */
import { decodeObjects } from "../blob/link.js";
import { POOGIE_FOLLOW_OBJECTS } from "../blob/poogie-follow-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, hiLo, jumpTarget, maskWord } from "./mips.js";
import { findPetSites } from "./poogie-luck.js";

/**
 * The spawner's loop: the stage's count from the table of counts (`lui $v1`,
 * `addiu $v1`), then `spawns(npcs, index, stage)`, whose 1 makes the NPC.
 */
const SPAWNER = [
  0x3c030000, 0x3044ffff, 0x24630000, 0x00641821, 0x90760000, 0x1ac0005c, 0x00008821, 0x02a02021,
  0x02202821, 0x0c000000, 0x02803021, 0x304400ff, 0x24030000, 0x54830051, 0x26310001,
];
const SPAWNS_CALL = 9 * 4;
/** `spawns`, from its start: the row it's asked of, from the table of tables (`lui $v0`, `addiu $v0`). */
const TABLES_AT = 0x30;
/** And its check of Poogie in the village: `lui $v0; lw $v0, town; lbu $v0, 0x1C($v0); xori $v0, 2`. */
const MOOD = [0x3c020000, 0x8c420000, 0x9042001c, 0x38420002];
/** The search's call of `consider` for an NPC, with its facing (`li $t0, 0x2AAB`). */
const CONSIDER = [
  0x02402021, 0x02202821, 0x00403021, 0x27a7003c, 0x4600a306, 0x0c000000, 0x24080000, 0x304200ff,
  0x02028021,
];
const CONSIDER_CALL = 5 * 4;
/**
 * A happy Poogie's script at home and in the village: `lw $v1, home($v1); b;
 * sw $v1, 0x4E0($s0); lw $v1, village($v1); sw $v1, 0x4E0($s0)`, each with its
 * `lui $v1` in the delay slot of the stage's test before them.
 */
const SCRIPT = [
  0x9604029a, 0x24030000, 0x50830009, 0x3c030000, 0x24030000, 0x50830003, 0x3c030000, 0x10000006,
  0x00000000, 0x8c630000, 0x10000003, 0xae030000, 0x8c630000, 0xae030000,
];
const VILLAGE_LUI = 3 * 4;
const VILLAGE_LW = 12 * 4;

/** Table numbers, a row's bytes, and what `blob/poogie-follow.c` takes for granted of the rows. */
const POKKE = 1;
const HALL = 4;
const ROW = 0x18;
const POKKE_ROWS = 16;
const HALL_ROWS = 8;
const POOGIE = 0x1d;

export interface PoogieFollowSites {
  externs: Record<string, number>;
  calls: HookCall[];
  /** The hall's count of NPCs, an address in `lobby_task`. */
  hallCount: number;
}

export function findPoogieFollow(lobbyTask: LoadedOverlay): PoogieFollowSites | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const segment = { offset: 0, vaddr: base, size: code.length };
  const mismatch = "this game's Poogie doesn't match";
  const signatures = [SPAWNER, MOOD, CONSIDER, SCRIPT].map((words) => words.map(maskWord));
  // `addiu` keeps its immediate under maskWord: the counts' address isn't the same on each disc.
  const mask = (w: number) => (w >>> 16 === 0x2463 ? 0x24630000 : maskWord(w));
  const [spawner, mood, search, script] = findUnique(code, segment, signatures, mask);
  if (spawner == null || mood == null || search == null || script == null) return mismatch;

  const inside = (vaddr: number, bytes: number) =>
    vaddr >= base && vaddr + bytes <= base + code.length;
  const u32 = (vaddr: number) => (inside(vaddr, 4) ? code.readUInt32LE(vaddr - base) : 0);
  const u8 = (vaddr: number) => (inside(vaddr, 1) ? code.readUInt8(vaddr - base) : -1);
  const address = (lui: number, low: number) => hiLo(u32(lui), u32(low));

  const spawnsCall = spawner + SPAWNS_CALL;
  const spawns = jumpTarget(u32(spawnsCall), spawnsCall);
  const considerCall = search + CONSIDER_CALL;
  const consider = jumpTarget(u32(considerCall), considerCall);
  if (u32(spawns + TABLES_AT) >>> 16 !== 0x3c02 || u32(spawns + TABLES_AT + 4) >>> 16 !== 0x2442) {
    return mismatch;
  }
  const tables = address(spawns + TABLES_AT, spawns + TABLES_AT + 4);
  const counts = address(spawner, spawner + 8);
  const last = u32(tables + POKKE * 4) + (POKKE_ROWS - 1) * ROW;
  if (
    u8(counts + POKKE) !== POKKE_ROWS ||
    u8(counts + HALL) !== HALL_ROWS ||
    u8(last) !== POOGIE ||
    !inside(u32(tables + HALL * 4), HALL_ROWS * ROW)
  ) {
    return mismatch;
  }
  return {
    externs: {
      rf_poogie_spawns: spawns,
      rf_poogie_consider: consider,
      rf_poogie_tables: tables,
      rf_poogie_script: address(script + VILLAGE_LUI, script + VILLAGE_LW),
      rf_poogie_town: address(mood, mood + 4),
    },
    calls: [
      { call: spawnsCall, target: spawns, overlay: lobbyTask },
      { call: considerCall, target: consider, overlay: lobbyTask },
    ],
    hallCount: counts + HALL,
  };
}

export const poogieFollowObjects = () => decodeObjects(POOGIE_FOLLOW_OBJECTS);

const TITLE = "Poogie follows";
const report: Report = {
  title: TITLE,
  notes: [
    "Once you've met, Poogie follows you round Pokke Village and into the Gathering Hall. You can pet it there for its luck, as at home. After it knocks you over, it stays away until your next hunt.",
  ],
  lines: [],
  summary: "Poogie follows: round the village and into the Gathering Hall",
};

export const poogieFollow: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["poogie.follow"],
  prepare: ({ game }) => {
    const { reader, loadBase } = game.lobbyTask.ovl;
    const found = findPoogieFollow(game.lobbyTask);
    if (typeof found === "string") return found;
    const pet = findPetSites(game.eboot, { buf: reader.buf, base: loadBase });
    if (typeof pet === "string") return pet;
    return {
      externs: { ...found.externs, rf_poogie_at: pet.hunter, rf_poogie_players: pet.hunters },
      calls: found.calls,
      objects: poogieFollowObjects(),
      patch: (edits) =>
        void edits.overlay(game.lobbyTask).writeUInt8(HALL_ROWS + 1, found.hallCount - loadBase),
      report,
    };
  },
};
