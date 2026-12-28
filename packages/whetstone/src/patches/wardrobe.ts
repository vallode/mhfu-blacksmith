/**
 * Wardrobe (`box.wardrobe`): layered armour. A Wardrobe row in the Item Box's
 * menu, after Item Sets (or Sell Item), holds 32 looks (8 a page) kept in Whetstone's
 * save data, each the armour worn when it was registered; the hunter is
 * drawn in the look worn while the real armour stays on (`blob/wardrobe.c`),
 * and other hunters online see it, sent in their record's spare bytes.
 *
 * Found here:
 *
 * - The look: entry hooks on the six armour-model getters, which point their
 *   first argument at a shadow record or character holding the look's IDs.
 *   From Hide helmet's finder (`helmet.ts`): model() and saved_model() are
 *   its targets; equipped has_model() is the part loader's next call (EU
 *   0x08851C3C); saved has_model() (EU 0x08851CC8) the function holding
 *   has_model()'s other call; the row byte getters (EU 0x08851DBC,
 *   0x08851E54) the functions that call those two first. Its reload(queue)
 *   rebuilds the hunter after a change. The armour model tables are
 *   model()'s `lui; addiu` pairs.
 * - The row: Item Sets' finder (`item-sets.ts`), whose patch makes room for
 *   both rows, and whose three calls of hook 8 the Wardrobe shares (the blob
 *   knows them by their targets).
 * - Online, the net manager's global (`hall-marks.ts`), whose member lists
 *   hold each player's record as sent, spare bytes and all.
 * - For looks changed during a session, the village ghosts' net code
 *   (`village-ghosts.ts`): the PDP calls, the network state's online word,
 *   the unit manager, the lobby hunter class and the lobby's spawn queue
 *   (Hide helmet's reload queue). Only with online play on: without it, or
 *   where that code isn't found, they're 0 and a look changes for the others
 *   at the next join.
 * - For the dyes (`dyes.ts`), where the hunters' loaded pieces are.
 * - The armour names: the text getter's groups 7, 9, 11, 13 and 15 (head,
 *   chest, arms, waist, legs), stubs after `TEXT_GROUPS`' items.
 */
import { decodeObjects } from "../blob/link.js";
import { WARDROBE_OBJECTS } from "../blob/wardrobe-object.js";
import type { FeatureContext, LoaderFeature } from "../mods.js";
import { dyeData, dyesObjects, findDyePieces } from "./dyes.js";
import { HOOK, type EntryHook } from "./game-hooks.js";
import { TEXT_GROUPS } from "./game-sites.js";
import { findNetManager } from "./hall-marks.js";
import { prepareHelmet } from "./helmet.js";
import { findTextExterns } from "./hud-text.js";
import { prepareItemSets } from "./item-sets.js";
import { findExtraHunter } from "./extra-hunter.js";
import { findGhostNet, findLobbyDrawSlot, netExterns, netShareObjects } from "./village-ghosts.js";
import { findTextNames, findWeaponTables } from "./weapon-tree.js";
import {
  codeSegment,
  codeWordsOr0,
  findUnique,
  jTo,
  jumpTarget,
  luiLwAddress,
  op,
  segmentWordsOr0,
} from "./mips.js";

const ADDIU_SP = 0x27bd0000;
const JR_RA = 0x03e00008;
/** The text getter's armour-name stubs, from its group 0's: `move $a2, $a1; j text; li $a1, group`. */
const NAME_STUBS = {
  head: [7, 0x7c],
  chest: [9, 0xa8],
  arms: [11, 0xd4],
  waist: [13, 0x100],
  legs: [15, 0x12c],
} as const;
/** model()'s table addresses, `lui; addiu` at these offsets into it. */
const MODEL_TABLES = { legs: 0x54, head: 0xac, chest: 0x108, arms: 0x158, waist: 0x1a8 } as const;
/**
 * The tables' rows (`part_ids` in `blob/wardrobe.c`, which keeps a look's IDs
 * under them): back to back in this order, each from the one before, and
 * the legs' last (their count is the game data's, 0 to 419).
 */
const TABLE_ROWS = [
  ["head", 436],
  ["chest", 420],
  ["arms", 411],
  ["waist", 409],
  ["legs", 420],
] as const;
const TABLE_ROW = 40;
const LUI = 0x0f;
const ADDIU = 0x09;
const LW = 0x23;
const JAL = 3;

type Game = FeatureContext["game"];

/** The six getters' entry hooks and the look's externs, or why not. */
export function findWardrobeLook(
  game: Game,
): { hooks: EntryHook[]; externs: Record<string, number> } | string {
  const eboot = game.eboot!;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWordsOr0(eboot, segment);
  const helmet = prepareHelmet(eboot, game.lobbyTask, game.arcadeTask ?? null, false);
  if (typeof helmet === "string") return helmet;
  const model = helmet.calls[0]!.target;
  const loader = helmet.calls[0]!.call;
  const savedModel = helmet.calls[helmet.externs.rf_helmet_models!]!.target;
  const hasModel = helmet.calls[helmet.calls.length - 1]!.target;
  if (op(at(loader + 15 * 4)) !== JAL) return "this EBOOT's armour part loader doesn't match";
  const equippedHas = jumpTarget(at(loader + 15 * 4), loader + 15 * 4);
  // The function that holds a call: back to its `addiu $sp, $sp, -n`, or undefined.
  const start = (pc: number) => {
    while ((at(pc) & 0xffff0000) >>> 0 !== ADDIU_SP || (at(pc) & 0x8000) === 0) {
      pc -= 4;
      if (pc < segment.vaddr) return undefined;
    }
    return pc;
  };
  const callersOf = (target: number) => {
    const out: number[] = [];
    for (let pc = segment.vaddr; pc < segment.vaddr + segment.size; pc += 4)
      if (op(at(pc)) === 3 && jumpTarget(at(pc), pc) === target) out.push(pc);
    return out;
  };
  const savedHas = callersOf(hasModel)
    .map(start)
    .find((f) => f !== undefined && f !== equippedHas);
  if (savedHas === undefined) return "this EBOOT's saved has_model() wasn't found";
  // The row byte getters: the function near each has_model() wrapper that calls it.
  const near = (target: number) =>
    callersOf(target)
      .map(start)
      .filter((f) => f !== undefined && Math.abs(f - target) < 0x400)[0];
  const equippedByte = near(equippedHas);
  const savedByte = near(savedHas);
  if (equippedByte === undefined || savedByte === undefined) {
    return "this EBOOT's armour row getters weren't found";
  }
  const getters = [model, equippedHas, equippedByte, savedModel, savedHas, savedByte];
  for (const f of getters)
    if ([at(f), at(f + 4)].some((w) => w === JR_RA || (op(w) >= 1 && op(w) <= 7)))
      return `this EBOOT's armour getter at 0x${f.toString(16)} starts with a jump`;
  const hook = (site: number, n: number): EntryHook => ({
    hook: n,
    site,
    words: 2,
    regs: true,
    resume: [at(site), jTo(site + 8), at(site + 4)],
  });

  // The armour names: stubs at fixed places after the text getter's group 0.
  const [groups] = findUnique(eboot, segment, [TEXT_GROUPS.map((w) => w ?? 0x08000000)], (w) =>
    op(w) === 2 ? 0x08000000 : w,
  );
  if (groups == null) return "this EBOOT's text lookups don't match";
  const text = jumpTarget(at(groups + 4), groups + 4);
  const names: Record<string, number> = {};
  for (const [part, [group, offset]] of Object.entries(NAME_STUBS)) {
    const stub = groups + offset;
    if (
      at(stub) !== TEXT_GROUPS[0] ||
      op(at(stub + 4)) !== 2 ||
      jumpTarget(at(stub + 4), stub + 4) !== text ||
      at(stub + 8) !== (0x24050000 | group)
    ) {
      return "this EBOOT's armour names don't match";
    }
    names[`rf_wardrobe_${part}_name`] = stub;
  }
  const tables: Record<string, number> = {};
  for (const [part, k] of Object.entries(MODEL_TABLES)) {
    const [hi, lo] = [at(model + k), at(model + k + 4)];
    if (op(hi) !== LUI || op(lo) !== ADDIU || ((hi ^ lo) & 0x001f0000) !== 0) {
      return "this EBOOT's armour model tables don't match";
    }
    tables[`rf_wardrobe_${part}`] = ((hi << 16) + ((lo << 16) >> 16)) >>> 0;
  }
  for (let k = 1; k < TABLE_ROWS.length; k++) {
    const [before, rows] = TABLE_ROWS[k - 1]!;
    if (
      tables[`rf_wardrobe_${TABLE_ROWS[k]![0]}`] !==
      tables[`rf_wardrobe_${before}`]! + rows * TABLE_ROW
    )
      return "this EBOOT's armour model tables aren't laid out as the blob expects";
  }
  const [playersHi, playersLo] = [at(loader - 12), at(loader - 8)];
  if (op(playersHi) !== LUI || op(playersLo) !== LW)
    return "this EBOOT's players table doesn't match";
  const net = findNetManager(game);
  if (typeof net === "string") return net;
  const pieces = findDyePieces(at, loader);
  if (typeof pieces === "string") return pieces;
  const weapon = findWardrobeWeapon(game, at, loader);
  if (typeof weapon === "string") return weapon;
  for (const f of [weapon.getters.record, weapon.getters.slot, weapon.getters.kind])
    if ([at(f), at(f + 4)].some((w) => w === JR_RA || (op(w) >= 1 && op(w) <= 7)))
      return `this EBOOT's weapon getter at 0x${f.toString(16)} starts with a jump`;
  return {
    hooks: [
      ...getters.slice(0, 3).map((f) => hook(f, HOOK.wardrobePlayers)),
      ...getters.slice(3).map((f) => hook(f, HOOK.wardrobeSave)),
      hook(weapon.getters.record, HOOK.wardrobePlayers),
      hook(weapon.getters.slot, HOOK.wardrobeSave),
      hook(weapon.getters.kind, HOOK.wardrobeSave),
    ],
    externs: {
      ...weapon.externs,
      rf_dye_pieces: pieces,
      rf_wardrobe_players: luiLwAddress(playersHi, playersLo),
      rf_wardrobe_net: net,
      rf_wardrobe_reload: helmet.externs.rf_helmet_reload!,
      rf_wardrobe_queue: helmet.externs.rf_helmet_queue!,
      ...tables,
      ...names,
    },
  };
}

/** The armour part loader's weapon calls, from its model() call: model(players, n), then load. */
const WEAPON_MODEL_CALL = 0x88;
const WEAPON_LOAD_CALL = 0x9c;
/** The weapon model getters, from model(players, n) (EU 0x08851F20): (save, slot) and (save, kind, id). */
const SLOT_GETTER = 0x74;
const KIND_GETTER = -0x58;
/** Each getter's first word: `lbu $v1, 0x61($v0)` (at +0x18), `lbu $v1, 1($a1)`, `andi $v1, $a1, 0xff`. */
const RECORD_KIND = 0x90430061;
const SLOT_FIRST = 0x90a30001;
const KIND_FIRST = 0x30a300ff;
/** Where each getter's `lui; addiu` of the melee and ranged weapon tables are. */
const WEAPON_TABLES_AT = { record: [0x30, 0x50], slot: [0x14, 0x34], kind: [0x20, 0x40] } as const;
const MELEE_ROW = 24;
const MELEE_ROWS = 1150;

/**
 * The weapon's model: three EBOOT getters read a weapon's model from the
 * melee or ranged weapon table (its row's first u16), by a player record's
 * weapon, `(players, n)`, by an equipment slot, `(save, slot)`, and by kind and
 * id, `(save, kind, id)`. The first is the part loader's (beside the
 * armour's model() call) and fills the hunter's model cache (+0x534) in every
 * hunter builder, as model() fills the head's; the town's rebuild asks the
 * second with the character's weapon slot; the house's weapon change (lobby
 * queue type 5) asks the third, twice, with the new weapon. Hooking those
 * two calls by their return address, as nothing else tells them apart, leaves
 * the weapon screens' own calls (the smithy's viewer) on the real weapon.
 * The weapon's type is the model's (`modelToWeaponType`), so a look's weapon
 * is drawn only over a weapon of the same type.
 */
function findWardrobeWeapon(
  game: Game,
  at: (vaddr: number) => number,
  loader: number,
):
  | { getters: { record: number; slot: number; kind: number }; externs: Record<string, number> }
  | string {
  const why = "this EBOOT's weapon model getters don't match";
  const [modelCall, loadCall] = [loader + WEAPON_MODEL_CALL, loader + WEAPON_LOAD_CALL];
  if (op(at(modelCall)) !== JAL || op(at(loadCall)) !== JAL) return why;
  const record = jumpTarget(at(modelCall), modelCall);
  const load = jumpTarget(at(loadCall), loadCall);
  const getters = { record, slot: record + SLOT_GETTER, kind: record + KIND_GETTER };
  if (
    at(record + 0x18) !== RECORD_KIND ||
    at(getters.slot) !== SLOT_FIRST ||
    at(getters.kind) !== KIND_FIRST
  )
    return why;
  const tableAt = (pc: number) => {
    const [hi, lo] = [at(pc), at(pc + 4)];
    if (op(hi) !== LUI || op(lo) !== ADDIU || ((hi ^ lo) & 0x001f0000) !== 0) return undefined;
    return ((hi << 16) + ((lo << 16) >> 16)) >>> 0;
  };
  const tables = Object.entries(WEAPON_TABLES_AT).map(([name, [melee, ranged]]) => {
    const f = getters[name as keyof typeof getters];
    return [tableAt(f + melee), tableAt(f + ranged)] as const;
  });
  const [melee, ranged] = tables[0]!;
  if (
    melee === undefined ||
    ranged !== melee + MELEE_ROWS * MELEE_ROW ||
    !tables.every(([m, r]) => m === melee && r === ranged)
  )
    return "this EBOOT's weapon tables aren't laid out as the blob expects";
  const weapons = findWeaponTables(game);
  if (typeof weapons === "string") return weapons;
  if (weapons.rf_tree_melee_values !== melee || weapons.rf_tree_ranged_values !== ranged)
    return "this EBOOT's weapon tables aren't where expected";
  const names = findTextNames(game.eboot!);
  if (typeof names === "string") return names;

  // The house's weapon change: its kind getter's call before the load, and the one before that.
  const { reader, loadBase: base } = game.lobbyTask.ovl;
  const lobby = codeWordsOr0(reader.buf, base);
  const kindCall = (pc: number) =>
    op(lobby(pc)) === JAL && jumpTarget(lobby(pc), pc) === getters.kind;
  const changes: number[] = [];
  for (let pc = base; pc < base + reader.buf.length; pc += 4) {
    const next = pc + 0x14;
    if (kindCall(pc) && op(lobby(next)) === JAL && jumpTarget(lobby(next), next) === load)
      changes.push(pc);
  }
  if (changes.length !== 1) return "this game's weapon change in town doesn't match";
  const second = changes[0]!;
  const firsts: number[] = [];
  for (let pc = second - 0x80; pc < second; pc += 4) if (kindCall(pc)) firsts.push(pc);
  if (firsts.length !== 1) return "this game's weapon change in town doesn't match";
  return {
    getters,
    externs: {
      rf_wardrobe_melee: melee,
      rf_wardrobe_ranged: ranged,
      rf_wardrobe_model_type: weapons.rf_tree_model_type!,
      rf_wardrobe_melee_name: names.rf_tree_melee_name!,
      rf_wardrobe_ranged_name: names.rf_tree_ranged_name!,
      // Where the two calls return to.
      rf_wardrobe_change_test: firsts[0]! + 8,
      rf_wardrobe_change_load: second + 8,
    },
  };
}

export const wardrobeObjects = () => [
  ...decodeObjects(WARDROBE_OBJECTS),
  ...dyesObjects(),
  ...netShareObjects(),
];

/** lobbyNetExterns' why when online play is off. */
export const ONLINE_OFF = "online play is off";

/** What findLobbyNet finds, by name. */
interface LobbyNet {
  /** Says the net is in. Never 0, and the blob reads no more of it. */
  on: number;
  /** The unit manager's global. */
  units: number;
  /** The lobby hunter class's draw slot. */
  lobby_draw: number;
}

/**
 * What a blob feature needs beside `net` (`findGhostNet`'s) to talk on a PDP
 * socket of its own in the Gathering Hall and its quests, or why not.
 */
function findLobbyNet(
  game: FeatureContext["game"],
  net: Record<string, number> | string,
): LobbyNet | string {
  if (typeof net === "string") return net;
  const extra = findExtraHunter(game);
  if (typeof extra === "string") return extra;
  const slot = findLobbyDrawSlot(game);
  if (typeof slot === "string") return slot;
  return { on: net.rf_net_pdp_create!, units: extra.externs.rf_extra_units!, lobby_draw: slot };
}

/**
 * A feature's lobby net externs: the shared ones (`netExterns`), and its own,
 * which `name` gives their names (written out there, so each can be found by
 * name) from findLobbyNet's values and `more`'s; or its own all 0 (the blob's
 * weak `on` says it's off), with why.
 */
export function lobbyNetExterns<M extends object>(
  game: FeatureContext["game"],
  online: boolean,
  more: () => M | string,
  name: (net: LobbyNet & M) => Record<string, number>,
): { externs: Record<string, number>; why?: string } {
  const ghostNet = online ? findGhostNet(game) : ONLINE_OFF;
  const shared = netExterns(ghostNet);
  const net = findLobbyNet(game, ghostNet);
  const extra = typeof net === "string" ? net : more();
  if (typeof net !== "string" && typeof extra !== "string")
    return { externs: { ...shared, ...name({ ...net, ...extra }) } };
  // Only the names `name` gives are read here, not what it's passed.
  const zeros = Object.keys(name({} as LobbyNet & M)).map((extern) => [extern, 0]);
  return { externs: { ...shared, ...Object.fromEntries(zeros) }, why: extra as string };
}

/** What says a look during a session (wardrobe.c) needs, or its own all 0 with why. */
export const wardrobeNetExterns = (game: FeatureContext["game"], online: boolean) =>
  lobbyNetExterns(
    game,
    online,
    () => ({}),
    (net) => ({
      rf_wardrobe_sync_on: net.on,
      rf_wardrobe_units: net.units,
      rf_wardrobe_lobby_draw: net.lobby_draw,
    }),
  );

export const wardrobe: LoaderFeature = {
  title: "Wardrobe",
  on: (settings) => settings["box.wardrobe"],
  prepare: ({ game, box, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const look = findWardrobeLook(game);
    if (typeof look === "string") return look;
    const sets = prepareItemSets(game.eboot!, game.lobbyTask, box);
    if (typeof sets === "string") return sets;
    const text = findTextExterns(game.eboot!, sites);
    if (typeof text === "string") return text;
    // For the report: Item Sets goes in with the same finder, so it's in when it's on.
    const after = settings["pouch.itemSets"] ? "Item Sets" : "Sell Item";
    const [label, run, draw] = sets.calls;
    const net = wardrobeNetExterns(game, settings["online.play"]);
    return {
      objects: wardrobeObjects(),
      externs: {
        ...sets.externs,
        ...look.externs,
        ...net.externs,
        rf_fill: text.rf_fill!,
        rf_wardrobe_label: label!.target,
        rf_wardrobe_run: run!.target,
        rf_wardrobe_draw: draw!.target,
      },
      data: dyeData(game.region),
      // Item Sets' calls, which the loader hooks once when both rows are in.
      calls: sets.calls.map(({ site: _, ...call }) => call),
      entryHooks: look.hooks,
      // One more row, after Item Sets' if it went in: the blob's is the last.
      patch: (edits) => sets.patch(edits.overlay(game.lobbyTask)),
      report: {
        title: "Wardrobe",
        notes: [
          `The Item Box's menu has a Wardrobe row after ${after}: 32 looks of layered armour, 8 a page. The confirm button wears a look (the hunter is drawn in it; the real armour stays on, with its defense and skills), △ registers the armour worn and the weapon held as the look, □ deletes it, SELECT names it and R dyes it: a color for each piece's body and one for its trim. A piece the hunter's sex can't wear shows the real one, and the look's weapon shows only over a weapon of the same type.`,
          net.why === undefined
            ? "Other hunters online see the look, also when it changes in the Gathering Hall."
            : `Other hunters online see the look worn when the hunter joined the Gathering Hall (a change there reaches them when they join again: ${net.why}).`,
        ],
        lines: [],
        summary: "Wardrobe: 32 layered armour looks at the Item Box",
      },
    };
  },
};
