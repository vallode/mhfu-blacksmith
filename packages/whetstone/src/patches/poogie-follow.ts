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
 *   isn't content, before it asks; a pet, its luck and its tumble need nothing
 *   of the House. On the disc it's the House alone, so `consider` is asked of
 *   the village's Poogie every frame, whatever its mood, as in the hall.
 * - A pet plays tracks of its own on the second music channel (EU 0x18EC, then
 *   0x18ED or 0x18F4), and in the village alone it turns the stage's music down
 *   for them; at home that's low already. A stage's tracks are loaded ahead by
 *   0x09A78B38, from a table (0x09B03D18) of a buffer layout and a list of
 *   (slot, track) pairs each. The hall's list has none of those three, and the
 *   layout (in the EBOOT, 0x089AC1A8: 21 slot sizes, up to a 0) no slots for
 *   them, so they'd be silent there. Its slots end 0xEB000 bytes before the
 *   village's do in the same buffer, which leaves room for them. FUComplete
 *   keeps its 38 Event Quests on the end of the hall's music, the last of its
 *   eight tracks: 0x1A6800 bytes in a slot of 0x156800, over whose end nothing
 *   was loaded. So each of the hall's slots is made as big as its file first,
 *   or the pet's tracks would go over the quests.
 * - Lying down (action 0x86) sets bit 17 of a unit's `+0x288`, which holds it
 *   still, and getting up clears it. A pet has Poogie walk up to the hand
 *   (action 0x64) without getting up, as none lies like that at home: with the
 *   bit still set it never gets there, nor runs off after a tumble.
 */
import { decodeObjects } from "../blob/link.js";
import { POOGIE_FOLLOW_OBJECTS } from "../blob/poogie-follow-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jumpTarget,
  maskWord,
  segmentOffset,
  segmentWordsOr0,
} from "./mips.js";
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
/** Before it, its check for a village whose Poogie isn't content: `li $v1, 0x8B; beql stage, $v1`. */
const CONSIDER_STAGE = -13 * 4;
const CONSIDER_STAGE_WORDS = [0x2403008b, 0x52830005];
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

/** The track loader copies its table to the stack (`lui $a2`, `addiu $a2`), then asks `loading(sound)`. */
const TRACKS = [
  0x3c060000, 0xafb0000c, 0x24c60000, 0x27a50028, 0x24040000, 0x8cc30000, 0x8cc20000, 0x2484ffff,
  0xaca30000, 0xaca20000, 0x24c60008, 0x1c80fff9, 0x24a50008, 0x3c020000, 0x0c000000, 0x8c440000,
  0x304200ff,
];
const LOADING_CALL = 14 * 4;
/**
 * The pet's start: `li $a0, 0x8B; …; bne stage, $a0` passes over turning the
 * stage's music down (`li $a2, 0xF; jal; li $a3, 0x32`) anywhere but the village.
 */
const DUCK = [
  0x24040000, 0x3c030000, 0x00a31821, 0x94630000, 0x1464012b, 0x00000000, 0x3c020000, 0x8c440000,
  0x00002821, 0x24060000, 0x0c000000, 0x24070000,
];
const DUCK_STAGE = 0;
const DUCK_BRANCH = 4 * 4;
const DUCK_LEVEL = 11 * 4;
const DUCK_CALL = 10 * 4;
const STAGE_POKKE = 0x8b;
const STAGE_HOUSE = 0x42;
/** In the EBOOT, a slot's size in a layout: `lui $v1; addiu $v1`, plus the layout's 84 bytes and the slot's 4. */
const LAYOUT = [
  0x000520c0, 0x00852823, 0x00052080, 0x3c030000, 0x00852023, 0x24630000, 0x00042080, 0x00641821,
  0x02231821, 0x8c700000,
];
const LAYOUT_LUI = 3 * 4;
const LAYOUT_ADDIU = 5 * 4;
const LAYOUT_SLOTS = 21;
const LAYOUT_BYTES = LAYOUT_SLOTS * 4;
/** The track table's rows, and where the pet's three tracks are in the village's list: `blob/poogie-follow.c` has them too. */
const TRACK_ROW = 12;
const TRACK_LAYOUT = 2;
const TRACK_LIST = 8;
const HALL_TRACKS = 8;
const PET_TRACK = 6;
const PET_TRACKS = 3;
const LIST_END = 0xffff;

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
  /** The search's check for the village, an address in `lobby_task`. */
  passes: number;
  /** The pet's start: its check for the village, an address in `lobby_task`. */
  duck: number;
  /** The hall's slots, the pet's three after its own: the first one's address in the EBOOT, and their sizes. */
  slots: { at: number; sizes: number[] };
}

export function findPoogieFollow(
  eboot: Buffer,
  lobbyTask: LoadedOverlay,
  fileSize: (index: number) => number,
): PoogieFollowSites | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const segment = { offset: 0, vaddr: base, size: code.length };
  const mismatch = "this game's Poogie doesn't match";
  const signatures = [SPAWNER, MOOD, CONSIDER, SCRIPT, TRACKS, DUCK].map((words) =>
    words.map(maskWord),
  );
  // `addiu` keeps its immediate under maskWord: the counts' address isn't the same on each disc.
  const mask = (w: number) => {
    const top = w >>> 16;
    // So are the track table's, and the stage's offset in the save.
    return top === 0x2463 || (top === 0x24c6 && w !== 0x24c60008) || top === 0x9463
      ? (top << 16) >>> 0
      : maskWord(w);
  };
  const [spawner, mood, search, script, loader, duck] = findUnique(code, segment, signatures, mask);
  if (spawner == null || mood == null || search == null || script == null) return mismatch;
  if (loader == null || duck == null) return mismatch;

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
  const passes = search + CONSIDER_STAGE;
  if (CONSIDER_STAGE_WORDS.some((w, k) => u32(passes + k * 4) !== w)) return mismatch;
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

  const loadingCall = loader + LOADING_CALL;
  const loading = jumpTarget(u32(loadingCall), loadingCall);
  const trackTable = address(loader, loader + 8);
  const duckCall = duck + DUCK_CALL;
  const turnDown = jumpTarget(u32(duckCall), duckCall);
  const slots = findSlots(eboot, trackTable, u32, u8, fileSize);
  if (
    !slots ||
    u32(duck + DUCK_STAGE) !== (0x24040000 | STAGE_POKKE) ||
    u32(duck + DUCK_LEVEL) !== 0x24070032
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
      rf_poogie_loading: loading,
      rf_poogie_tracks: trackTable,
      rf_poogie_turn_down: turnDown,
    },
    calls: [
      { call: spawnsCall, target: spawns, overlay: lobbyTask },
      { call: considerCall, target: consider, overlay: lobbyTask },
      { call: loadingCall, target: loading, overlay: lobbyTask },
      { call: duckCall, target: turnDown, overlay: lobbyTask },
    ],
    hallCount: counts + HALL,
    passes,
    duck,
    slots,
  };
}

/**
 * The hall's slots, each at least as big as its file, then three more with the
 * sizes the village's have for the pet's tracks, if they fit.
 */
function findSlots(
  eboot: Buffer,
  trackTable: number,
  u32: (vaddr: number) => number,
  u8: (vaddr: number) => number,
  fileSize: (index: number) => number,
): PoogieFollowSites["slots"] | null {
  const segment = codeSegment(eboot);
  if (!segment) return null;
  const mask = (w: number) => (w >>> 16 === 0x2463 ? 0x24630000 : maskWord(w));
  const [layout] = findUnique(eboot, segment, [LAYOUT.map(mask)], mask);
  if (layout == null) return null;
  const word = segmentWordsOr0(eboot, segment);
  const layouts = hiLo(word(layout + LAYOUT_LUI), word(layout + LAYOUT_ADDIU));
  const row = (group: number) => {
    const list = u32(trackTable + group * TRACK_ROW + TRACK_LIST);
    const sizes = layouts + u8(trackTable + group * TRACK_ROW + TRACK_LAYOUT) * LAYOUT_BYTES;
    const slots = (from: number, count: number) =>
      Array.from({ length: count }, (_, k) => word(sizes + (from + k) * 4));
    return { list, sizes, slot: slots };
  };
  const [pokke, hall] = [row(POKKE), row(HALL)];
  const inOrder = (list: number, count: number) =>
    Array.from({ length: count }, (_, k) => u32(list + k * 4)).every(
      (pair, k) => (pair & 0xffff) === k && pair >>> 16 !== LIST_END,
    );
  const pet = pokke.slot(PET_TRACK, PET_TRACKS);
  const total = (all: number[]) => all.reduce((sum, size) => sum + size, 0);
  const matches =
    pokke.sizes !== hall.sizes &&
    inOrder(pokke.list, PET_TRACK + PET_TRACKS) &&
    inOrder(hall.list, HALL_TRACKS) &&
    (u32(hall.list + HALL_TRACKS * 4) & 0xffff) === LIST_END &&
    pet.every((size) => size > 0) &&
    total(hall.slot(HALL_TRACKS, LAYOUT_SLOTS - HALL_TRACKS)) === 0;
  if (!matches) return null;
  const own = hall
    .slot(0, HALL_TRACKS)
    .map((size, k) => Math.max(size, fileSize(u32(hall.list + k * 4) >>> 16)));
  const sizes = [...own, ...pet];
  return total(sizes) <= total(pokke.slot(0, LAYOUT_SLOTS)) ? { at: hall.sizes, sizes } : null;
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
    const found = findPoogieFollow(game.eboot, game.lobbyTask, (index) =>
      game.dataBin.lengthOf(index),
    );
    if (typeof found === "string") return found;
    const pet = findPetSites(game.eboot, { buf: reader.buf, base: loadBase });
    if (typeof pet === "string") return pet;
    return {
      externs: { ...found.externs, rf_poogie_at: pet.hunter, rf_poogie_players: pet.hunters },
      calls: found.calls,
      objects: poogieFollowObjects(),
      patch: (edits) => {
        const lobby = edits.overlay(game.lobbyTask);
        lobby.writeUInt8(HALL_ROWS + 1, found.hallCount - loadBase);
        lobby.writeUInt8(STAGE_HOUSE, found.passes - loadBase);
        // The music makes way for the pet's anywhere but at home: `bne` to `beq`, on the House.
        lobby.writeUInt8(STAGE_HOUSE, found.duck + DUCK_STAGE - loadBase);
        const branch = found.duck + DUCK_BRANCH - loadBase;
        lobby.writeUInt32LE((lobby.readUInt32LE(branch) & 0x03ffffff) | 0x10000000, branch);
        const eboot = edits.eboot();
        const at = segmentOffset(codeSegment(eboot)!)(found.slots.at);
        found.slots.sizes.forEach((size, k) => eboot.writeUInt32LE(size, at + k * 4));
      },
      report,
    };
  },
};
