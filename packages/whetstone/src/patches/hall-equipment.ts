/**
 * Change Equipment in the Gathering Hall (`hall.equipment`): the hall's Item
 * Box opens as the house's does, with Change Equipment, so the hunter can
 * change weapon and armor without going home.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Opening an interaction point switches on its type (`+2` of the point at
 *   the hunter's `+0x554`): `lw $s2, 0x554($s1); lhu $v1, 2($s2); sltiu $at,
 *   $v1, 0x16` (EU 0x09AAD950), then a jump table. Type 6 is the house's Item
 *   Box, type 7 one without Change Equipment: the farm's and the Gathering
 *   Hall's.
 * - Both cases are `init(menu, farm)` (EU 0x09ADC998) on the town's menu
 *   object (`$s0 + 0xA888`), then the town's state: 0x17 for the house's
 *   box, 0x19 for the other. Each state waits a frame (0x18, 0x1A) and then
 *   runs the same menu task, so the two only differ by `farm`.
 * - `init` keeps `farm` at the menu's `+0x34`. It makes confirm on Change
 *   Equipment (row 3) a refused sound, has the list take the farm's row
 *   names, and leaves out what the house adds around the hunter: the camera
 *   and screen effect on opening and closing (the EBOOT's object at
 *   `*0x089CBBE4`), the side window beside the list and START hiding the
 *   menu. Change Equipment's own run and draw don't read it.
 * - The hunter's stage is its u16 `+0x29A` (`harvest.ts`): 0x55 the Gathering
 *   Hall, 0x2E Pokke Farm.
 *
 * Hook 8 takes the type 7 case's `init` call: the blob (`blob/hall-equipment.c`)
 * makes it with `farm` 0 when the local hunter (`hunter(*players, save[0x28])`,
 * the interaction prompt's, `harvest.ts`) is in the hall. The case keeps the
 * game's words: FUComplete's "Full chest guildhall (offline)" writes jumps
 * over them (`j` to its own check over the first word, which it moves into
 * the jump's delay slot, the fourth word cleared, then `j` over the fifth and
 * sixth) every time `lobby_task` loads, and its check jumps back to the
 * `init` call. An earlier version rewrote the case itself; FUComplete's jumps
 * then skipped `init`, and the box's first frame jumped to 0.
 * The farm's box stays as it was. It works in an online hall too (Whetstone's
 * online play keeps the network, `no-online.ts`): unlike FUComplete's check,
 * which is offline only, the hook doesn't look.
 *
 * Online, the blob also brings the game's records up to date after a change
 * in the hall, its own and the others' (`blob/hall-equipment.c`), or a quest
 * builds the hunter from the equipment worn when they joined. It takes the
 * lobby net the Wardrobe uses (`lobbyNetExterns`: the village ghosts' PDP calls, the
 * online word, the unit manager and the lobby hunter class), the net
 * manager's global (`hall-marks.ts`) and the lobby's spawn queue (Hide
 * helmet's `findTownReload`); with online play off, or any of them not found,
 * they're 0 and the blob syncs nothing.
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_EQUIPMENT_OBJECTS } from "../blob/hall-equipment-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { FeatureContext, LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findNetManager } from "./hall-marks.js";
import { findPromptHunter } from "./harvest.js";
import { findTownReload } from "./helmet.js";
import { lobbyNetExterns, ONLINE_OFF } from "./wardrobe.js";
import { hiLo, imm, jumpTarget, op, rs, rt } from "./mips.js";

/** The hunter's point: `lw $x, 0x554($hunter)`, then `lhu $y, 2($x)` and `sltiu $at, $y, n`. */
const POINT = 0x554;
/** The house's Item Box and the other one, by point type. */
const HOUSE_BOX = 6;
const OTHER_BOX = 7;
/** The hunter's stage, and the Gathering Hall's. */
export const HUNTER_STAGE = 0x29a;
export const HALL_STAGE = 0x55;
/** The town's states for each box. */
const HOUSE_STATE = 0x17;
const OTHER_STATE = 0x19;

/** A box case: `addiu $a0, $s, 0x2890; addiu $a0, $a0, 0x7ff8; jal init; li $a1, farm; li $v1, state; sw $v1, 0($s); li $v1, 1; b out; sb $v1, 8($s)`. */
function caseWords(at: (vaddr: number) => number, pc: number, farm: number, state: number) {
  const w = Array.from({ length: 9 }, (_, k) => at(pc + k * 4));
  const object = rs(w[0]!);
  const ok =
    op(w[0]!) === 0x09 &&
    rt(w[0]!) === 4 &&
    imm(w[0]!) === 0x2890 &&
    w[1] === 0x24847ff8 &&
    op(w[2]!) === 3 &&
    w[3] === (farm ? 0x24050001 : 0x00002821) &&
    w[4] === (0x24030000 | state) &&
    w[5] === (0xac030000 | (object << 21)) >>> 0 &&
    w[6] === 0x24030001 &&
    w[7]! >>> 16 === 0x1000 &&
    w[8] === (0xa0030008 | (object << 21)) >>> 0;
  return ok ? { words: w, object, init: w[2]! } : null;
}

export interface HallEquipment {
  externs: Record<string, number>;
  /** Hook 8's call: the type 7 case's `init`. */
  calls: LoaderCall[];
}

/** The type 7 Item Box case's `init` call in `lobby_task`, or why not. */
export function findHallBoxInit(lobbyTask: LoadedOverlay): LoaderCall | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const mismatch = "this game's Item Box opening doesn't match";

  const tables: number[] = [];
  for (let pc = base; pc + 0x24 <= base + code.length; pc += 4) {
    const point = at(pc);
    const type = at(pc + 4);
    const bound = at(pc + 8);
    if (op(point) !== 0x23 || imm(point) !== POINT) continue;
    if (op(type) !== 0x25 || imm(type) !== 2 || rs(type) !== rt(point)) continue;
    if (op(bound) !== 0x0b || rs(bound) !== rt(type) || imm(bound) <= OTHER_BOX) continue;
    // beqz $at, out; nop; lui $r, hi; sll; addiu $r, $r, lo; addu; lw; jr.
    const lui = at(pc + 0x14);
    const lo = at(pc + 0x1c);
    if (op(lui) !== 0x0f || op(lo) !== 0x09 || rs(lo) !== rt(lui)) continue;
    tables.push(hiLo(lui, lo));
  }
  if (tables.length !== 1) return mismatch;
  const table = tables[0]!;
  const house = caseWords(at, at(table + HOUSE_BOX * 4), 0, HOUSE_STATE);
  const otherAt = at(table + OTHER_BOX * 4);
  const other = caseWords(at, otherAt, 1, OTHER_STATE);
  if (!house || !other || house.object !== other.object || house.init !== other.init) {
    return mismatch;
  }
  const call = otherAt + 2 * 4;
  return {
    call,
    target: jumpTarget(other.init, call),
    overlay: lobbyTask,
    site: "rf_hall_box_site",
  };
}

/** The hook's call and the blob's externs, or why not. */
export function prepareHallEquipment(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
): HallEquipment | string {
  const hunter = findPromptHunter(vanillaEboot);
  if (!hunter) return "this game's interaction prompt doesn't match";
  const init = findHallBoxInit(lobbyTask);
  if (typeof init === "string") return init;
  return {
    externs: { rf_hall_box_hunter: hunter.hunter, rf_hall_box_players: hunter.players },
    calls: [init],
  };
}

/**
 * What the blob needs to sync equipment changed in an online hall: the lobby
 * net (`wardrobe.ts`), the net manager's global and the lobby's spawn queue;
 * or all 0, with why.
 */
export function hallSyncExterns(
  game: FeatureContext["game"],
  online: boolean,
): { externs: Record<string, number>; why?: string } {
  const more = {
    keys: ["manager", "queue"] as const,
    find: () => {
      const manager = findNetManager(game);
      if (typeof manager === "string") return manager;
      const town = findTownReload(game.lobbyTask);
      if (typeof town === "string") return town;
      return { manager, queue: town.queue };
    },
  };
  return lobbyNetExterns(
    game,
    online,
    (net) => ({
      rf_hall_sync_pdp_create: net.pdp_create,
      rf_hall_sync_pdp_delete: net.pdp_delete,
      rf_hall_sync_pdp_send: net.pdp_send,
      rf_hall_sync_pdp_recv: net.pdp_recv,
      rf_hall_sync_ether: net.ether,
      rf_hall_sync_state: net.state,
      rf_hall_sync_online: net.online,
      rf_hall_sync_link: net.link,
      rf_hall_sync_units: net.units,
      rf_hall_sync_lobby_draw: net.lobby_draw,
      rf_hall_sync_net: net.manager,
      rf_hall_sync_queue: net.queue,
    }),
    more,
  );
}

export const hallEquipmentObjects = () => decodeObjects(HALL_EQUIPMENT_OBJECTS);

export const hallEquipmentReport = (syncWhy?: string): Report => ({
  title: "Hall equipment",
  notes: [
    "The Gathering Hall's Item Box opens as the house's, with Change Equipment: weapon and armor can be changed in the hall.",
    ...(syncWhy === undefined
      ? ["Online, a change in the hall reaches the hunter's quests and the other hunters."]
      : syncWhy === ONLINE_OFF
        ? []
        : [`Online, a change in the hall isn't sent to the game's records (${syncWhy}).`]),
  ],
  lines: [],
  summary: "Hall equipment: Change Equipment at the Gathering Hall's Item Box",
});

export const hallEquipment: LoaderFeature = {
  title: "Hall equipment",
  on: (settings) => settings["hall.equipment"],
  prepare: ({ game, settings }) => {
    const found = prepareHallEquipment(game.eboot!, game.lobbyTask);
    if (typeof found === "string") return found;
    const sync = hallSyncExterns(game, settings["online.play"]);
    return {
      ...found,
      externs: { ...found.externs, ...sync.externs },
      objects: hallEquipmentObjects(),
      report: hallEquipmentReport(sync.why),
    };
  },
};
