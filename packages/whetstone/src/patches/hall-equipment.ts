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
 * which is offline only, the hook doesn't look. Online, the hunter's rebuild
 * after a change loads into a group of resource slots of its own
 * (`hall-rebuild.ts`), not another hunter's.
 *
 * Online, the blob also brings the game's records up to date after a change
 * in the hall, its own and the others' (`blob/hall-equipment.c`), or a quest
 * builds the hunter from the equipment worn when they joined. It takes the
 * lobby net the Wardrobe uses (`lobbyNetExterns`: the village ghosts' PDP calls, the
 * online word, the unit manager and the lobby hunter class), the net
 * manager's global (`hall-marks.ts`) and the lobby's spawn queue (Hide
 * helmet's `findTownReload`); with online play off, or any of them not found,
 * they're 0 and the blob syncs nothing. With them goes a second call of hook
 * 8, the hall closing for an online quest (`findQuestDeparture`), where the
 * blob has the quest's hunters wear what the hall drew them in.
 *
 * The blob also puts right a hall that looks empty: the game takes its list of
 * who's there once, about 3 seconds after joining, and a connection that
 * stalled until then left everyone out of it for good (`docs/village.md`).
 */
import { decodeObjects } from "../blob/link.js";
import { HALL_EQUIPMENT_OBJECTS } from "../blob/hall-equipment-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { FeatureContext, LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findNetManager } from "./hall-marks.js";
import { findPromptHunter } from "./harvest.js";
import { findTownReload } from "./helmet.js";
import { netShareObjects } from "./village-ghosts.js";
import { lobbyNetExterns, ONLINE_OFF } from "./wardrobe.js";
import {
  ADDIU,
  codeSegment,
  findUnique,
  functionStart,
  hiLo,
  imm,
  jalsTo,
  jumpTarget,
  LB,
  LBU,
  maskImmediates,
  maskWord,
  op,
  rs,
  rt,
} from "./mips.js";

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

/** The net manager's count of the quest's members, and the town's object's first hunter's MAC. */
const QUEST_COUNT = 0xbbd;
const TOWN_MACS = 0x50;

/**
 * `lobby_task`'s one call of what puts the hall's models into an online
 * quest's order as it closes (EU 0x09A787A8 calling 0x09A79338, with the
 * town's object): the only code there that reads the count of the quest's
 * members. It compares their MACs with the town's. Or why not.
 */
export function findQuestDeparture(lobbyTask: LoadedOverlay): LoaderCall | string {
  const { reader, loadBase } = lobbyTask.ovl;
  const code = reader.buf;
  const segment = { offset: 0, vaddr: loadBase, size: code.length & ~3 };
  const mismatch = "this game's hall closing for a quest doesn't match";
  const counts: number[] = [];
  for (let at = 0; at < segment.size; at += 4) {
    const w = code.readUInt32LE(at);
    if (op(w) === LBU && imm(w) === QUEST_COUNT) counts.push(loadBase + at);
  }
  const start = counts.length === 1 ? functionStart(code, segment, counts[0]!, 0x40) : null;
  if (start === null) return mismatch;
  let macs = false;
  for (let at = counts[0]! - loadBase; at < counts[0]! - loadBase + 0x40; at += 4) {
    const w = at < segment.size ? code.readUInt32LE(at) : 0;
    macs ||= op(w) === LB && imm(w) === TOWN_MACS;
  }
  const calls = jalsTo(code, segment, start);
  if (!macs || calls.length !== 1) return mismatch;
  return { call: calls[0]!, target: start, overlay: lobbyTask, site: "rf_hall_quest_site" };
}

/** `add(net, member)`: puts a member the hall's list doesn't have into it (EU 0x0889C914). */
export const ADD_MEMBER = [
  0x27bdfff0, 0xafbf000c, 0x80890ee3, 0x240d0001, 0x1920001d, 0x00006021, 0x00805021, 0x24060001,
  0x2407ffff, 0x00005821,
] as const;
/** The copy of the session's members into that list as a hall is joined (EU 0x088B0E2C). */
export const COPY_MEMBERS = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00808021, 0x0e22bef0, 0x00a09021,
  0xa2020000, 0x3c1009a2, 0x00008821, 0x2610fde0, 0x0e22c12d, 0x260400b8, 0x5040000e, 0x26310001,
] as const;
/** In it: the session's address (`lui`, `addiu`) and its members' offset there (`addiu`). */
const SESSION_HI = 9;
const SESSION_LO = 11;
const SESSION_MEMBERS = 13;

/** The game's add of a member to the hall's list, and the session's own members; or why not. */
export function findSessionMembers(elf: Buffer): { add: number; session: number } | string {
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  // The quest's list has an add and a copy that differ only in their offsets, so those are kept.
  const mask = (word: number) =>
    op(word) === ADDIU && rs(word) === rt(word) ? maskImmediates(word) : maskWord(word);
  const [add, copy] = findUnique(
    elf,
    segment,
    [ADD_MEMBER.map(mask), COPY_MEMBERS.map(mask)],
    mask,
  );
  if (!add || !copy) return "this game's list of the hall's hunters doesn't match";
  const word = (k: number) => elf.readUInt32LE(segment.offset + copy - segment.vaddr + k * 4);
  return { add, session: hiLo(word(SESSION_HI), word(SESSION_LO)) + imm(word(SESSION_MEMBERS)) };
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
 * net (`wardrobe.ts`), the net manager's global, the session's members and the
 * game's add of one to the hall's list, the lobby's spawn queue and the call as the hall closes for a quest; or all 0 and no call, with why.
 */
export function hallSyncExterns(
  game: FeatureContext["game"],
  online: boolean,
): { externs: Record<string, number>; calls: LoaderCall[]; why?: string } {
  const calls: LoaderCall[] = [];
  const more = () => {
    const manager = findNetManager(game);
    if (typeof manager === "string") return manager;
    const town = findTownReload(game.lobbyTask);
    if (typeof town === "string") return town;
    const quest = findQuestDeparture(game.lobbyTask);
    if (typeof quest === "string") return quest;
    const members = findSessionMembers(game.eboot!);
    if (typeof members === "string") return members;
    calls.push(quest);
    return { manager, queue: town.queue, ...members };
  };
  const found = lobbyNetExterns(game, online, more, (net) => ({
    rf_hall_sync_on: net.on,
    rf_hall_sync_units: net.units,
    rf_hall_sync_lobby_draw: net.lobby_draw,
    rf_hall_sync_net: net.manager,
    rf_hall_sync_queue: net.queue,
    rf_hall_sync_session: net.session,
    rf_hall_sync_add: net.add,
  }));
  return { ...found, calls: found.why === undefined ? calls : [] };
}

export const hallEquipmentObjects = () => [
  ...decodeObjects(HALL_EQUIPMENT_OBJECTS),
  ...netShareObjects(),
];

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
      calls: [...found.calls, ...sync.calls],
      objects: hallEquipmentObjects(),
      report: hallEquipmentReport(sync.why),
    };
  },
};
