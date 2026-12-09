/**
 * Hunter's Pact (`pact.enabled`): when a quest starts, a window offers three
 * pacts drawn at random, each a penalty paired with its reward: more zenny,
 * more quest reward draws, items from the quest's own rewards and monsters,
 * or equipment of its rank. Rewards are paid only if
 * the quest is completed. Taking none changes nothing. The blob code is
 * `blob/pact.c`, on the code loader's pad, quest frame, HUD and rewards hooks
 * (`game-hooks.ts`); this finds the game's addresses it uses, per disc, and
 * builds the reward pool (`pactPool`): per seed on a randomfu disc, one
 * fixed draw on Whetstone's own (`pactFeature`).
 *
 * What the game does (found on the EU and JP discs):
 *
 * - The quest object sits in the HUD object at `+0x1220` (the global the
 *   quest loader is handed, EU `*0x08A62C7C`). Its `+0x10` is the clock
 *   (ticks left, counting down), `+0x14` the reward zenny and `+0x18` the
 *   penalty a faint takes off it (a third of the reward on every disc
 *   quest), `+0x4C` the loaded quest file (EU 0x08A5C440). Its `+0x714` is
 *   the index of the file the loader read last: asked for the same quest
 *   again, the loader keeps what's in memory, so a pact that edits the file
 *   clears it. Its text is offsets from the file's start (`+0x60`,
 *   `game/quest-text.ts`), read each time it's shown: sealing points each
 *   language's details (the info screen's page 4) at the pact's list in
 *   the blob, in place of the description.
 * - The reward roll (EU 0x0886F894) is handed the quest object and reads
 *   its reward tables from the pointer at `+0x5C` (into the loaded file;
 *   the elites' quest state, `elite.ts`, is the same object). It draws from
 *   the main table (kind `0x8000`) as many times as its byte `+3` says, at
 *   most 9, then gives each slot past those a chance (the Luck skills raise
 *   it). It fills the save's reward box (`+0x390`, 32 slots of item and
 *   amount: its own in the first 16, captures' and breaks' in the rest) and
 *   sorts each half; the reward screen shows the box. The pact adds its items
 *   to the first free slots.
 * - Hunted keeps each large monster aware (`+0x4B9`, with `+0x4BE`) and
 *   engaged (`+0x503`, `+0x514`) as the game's own noticing does (EU
 *   0x09AC92B0, 0x09AC9B08), and sends it after the hunter between areas as
 *   elites do (`elite.ts`, "Area changes"). A map's first area is its Base
 *   Camp, where nothing follows; it's offered only on maps of three or more.
 * - Unseen watches for any large monster's engaged bit (`+0x503`) on the
 *   hunter, and runs the clock down to a tick. It's only for quests won
 *   without a large monster: deliveries and slayings of others, from Base
 *   Camp.
 * - Break asks for a part of the quest's one hunted monster, as the game's
 *   own goals: the quest's second goal (HUD `+0x1950`, and as set `+0x1960`)
 *   takes flags `0x4004`, the emID and the break's number, and the goals to
 *   meet (HUD `+0x189C`) become 2. Every break sets its bit in the monster
 *   (`+0x774`) and in the quest's byte for the species (HUD `+0x17E2 +
 *   emID`; EU 0x09AD7F48), which the goal check reads (EU 0x0886E36C), so the
 *   hunt can't complete with the part whole; the pact then runs the clock
 *   down once the monster has been down a second. The parts offered
 *   (`game/part-breaks.ts`) are those whose flinches take at most half the
 *   monster's health as it spawned, from its flinch counters (`+0x580`, 8 a
 *   part: the damage until the next flinch, which is health too). The pact
 *   takes up to 25% of its health, never past that half.
 * - The equipment box is the save's `+0x548`, 800 to 1000 slots (8 to 10
 *   pages of 100, by quest flags 829 and 830). `freeSlot(save)` (EU
 *   0x088506A4, FUC 0x088505E8) gives the first slot whose byte 0 is 0, or
 *   0xFFFF when the box is full; the pact asks it (and searches the first 800
 *   itself where it isn't found), and offers only the pieces there's room
 *   for, seldom one the box already has (worn pieces stay in it). 12 bytes
 *   a slot: `01`, the
 *   type (0-4 armor: legs, head, chest, arms, waist; 5 melee, 6 ranged), the
 *   ID (u16), then the armor's level and three decorations (as the site's
 *   save reader has it, `apps/blacksmith/public/javascript/save-worker.js`,
 *   0x4A0 bytes further on in memory than in the save file).
 * - The window: the HUD's "Armor Sphere received." card is drawn by
 *   `window(hud, rect, text, 0xFF)` (EU 0x0882FC50): a framed box at the
 *   rect's x, y, w, h (u16s at `+0`), whose glyph size (`+8`, `+9`: 14x14),
 *   colour (`+0xA`), frame style (`+0xB`, 0 for the card) and line height
 *   (`+0x10`) it gives the printer. Its text it prints with
 *   `print(printer, x, y, "%s", text)` (EU 0x088920A8, its call at `+0xFC`),
 *   which reads `~Cnn` colours and `~Bnn` button icons in the text.
 * - Layers: the HUD draws into display lists by layer, 9 to 14, drawn in
 *   that order. The HUD's shapes go to the layer in its `+0x534` byte; the
 *   printer's text to 9 plus its `+0x12F` (0 to 5, set by a setter the
 *   signature below covers). The pact draws in the last, over the map and
 *   item bar.
 * - Shade: `fill(hud, x, y, w, h, r, g, b, alpha)` (EU 0x0882D8DC, the
 *   ninth argument on the stack) draws a translucent rectangle, as the game's
 *   fades do.
 * - Item icons: `itemIcon(hud, item, x, y, w, h, marks, alpha)` (EU
 *   0x0882E2C0) draws an item's icon in its colour, as the pouch and item
 *   box do, into the HUD's layer. `equipmentIcon(hud, type, id, x, y, w, h,
 *   alpha, dim)` (EU 0x08831338) does the same for a piece of equipment, by
 *   its equipment box type and ID, in its rarity's colour. The window shows
 *   each item and piece reward's.
 * - Input: shops and dialogues set the pad object's `+0x17` to keep input
 *   from the game (see `game-hooks.ts`); the pact does too while its window
 *   is open, and reads the buttons from the controller read itself.
 * - Pause: while the window is open the game is stopped by its own pause,
 *   as photo mode stops it (`photo.ts`), so a monster beside the hunter's
 *   start waits too. Paused, the HUD's update skips the gauges and hook 1
 *   with them, so the window is drawn from the quest frame hook.
 *
 * - The pact waits for the hunter to earn it: no offers until the Guild's
 *   first urgent quest (1104, Hunter Rank 2) or the Village's (10104, 2★)
 *   is cleared, by the game's own `quest_cleared` (`perks-gates.ts`).
 *
 * Everything is found by code signatures, which match the EU and JP (FUC)
 * discs.
 */
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { displayRarity, rankFromRarity } from "mhfu-extract/src/emit/common.js";
import { HUNTER_TYPE_BITS } from "mhfu-extract/src/emit/armor.js";
import { questHub } from "mhfu-extract/src/emit/quests.js";
import { MAP_AREAS, readGatheringItems } from "mhfu-extract/src/quests/gathering.js";
import { parseQuest, readObjectives, type ParsedQuest } from "mhfu-extract/src/quests/parser.js";
import { ARMOR_SLOTS, type ArmorSlot } from "mhfu-extract/src/tables/armor.js";
import { ITEM_ENTRY_SIZE } from "mhfu-extract/src/tables/offsets.js";
import {
  readEquipmentCreate,
  readEquipmentUpgrade,
  type CraftMaterial,
} from "mhfu-extract/src/tables/recipes.js";
import { rapidFireTableOffset, RAPID_FIRE_END } from "mhfu-extract/src/tables/gunner.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { decodeObjects } from "../blob/link.js";
import { MONSTERS_OBJECTS } from "../blob/monsters-object.js";
import { PACT_OBJECTS } from "../blob/pact-object.js";
import { findCaptureExterns, findMonsterExterns, findSpriteExterns } from "./monster-hp.js";
import { prepareCharts } from "./perks-charts.js";
import { findMenuSites, HOOK, MENU, type EntryHook, type HookSites } from "./game-hooks.js";
import { prepareGates } from "./perks-gates.js";
import { PAUSE_AT, UNPAUSE_AT, type PauseSites } from "./photo.js";
import {
  findUnique,
  jTo,
  jumpTarget,
  luiLwAddress,
  masked,
  maskImmediates,
  maskWord,
  type Segment,
  word,
} from "./mips.js";
import { findTextExterns } from "./hud-text.js";
import { findComradeDespawn, findUnitManager } from "./two-comrades.js";
import { findSoundExterns } from "./send-all.js";
import { isNeverDrawn } from "../game/quest-fields.js";
import { isPlayable, questTier, type Band, type Tier } from "../game/tiers.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import { readArmorPieces, pieceName } from "../game/armor.js";
import { capturableMonsters } from "../game/capturable.js";
import { readMonsterDrops } from "../game/monster-rewards.js";
import { encodePartBreaks, readPartBreaks } from "../game/part-breaks.js";
import { collectRecipeSlots } from "../game/recipes.js";
import { collectWeaponStats } from "../game/weapons.js";
import type { Edits } from "../edits.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { notApplied } from "../report.js";
import { itemName } from "../names.js";
import { Rng } from "../rng.js";
import { findItemTable, STACK_FIELD, type ItemTable } from "../game/item-table.js";

/**
 * The EBOOT's `freeSlot(save)` (EU 0x088506A4, FUC 0x088505E8), whole: the
 * index of the first equipment box slot (`save+0x548`, 12 bytes each) whose
 * byte 0 is 0, among the box's pages of 100, or 0xFFFF.
 */
export const FREE_SLOT_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0c000000, 0x249004a0, 0x7c021e20, 0x1860000c, 0x00002821,
  0x00002021, 0x02041021, 0x904200a8, 0x54400003, 0x24a20001, 0x10000006, 0x30a2ffff, 0x7c022e20,
  0x00a3102a, 0x1440fff7, 0x2484000c, 0x3402ffff, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0010,
];

/** `ori v0, zero, 0xffff`, which the signature masks: the full box's value `blob/pact.c` tests for. */
const FREE_SLOT_FULL: readonly [number, number] = [0x4c, 0x3402ffff];

/** `freeSlot`'s address, as `blob/pact.c` reads it (`rf_pact_free_slot_fn`), or null. */
export function findFreeSlot(vanillaEboot: Buffer, segment: Segment): number | null {
  const [found] = findUnique(vanillaEboot, segment, [FREE_SLOT_SIGNATURE.map(maskWord)]);
  if (found == null) return null;
  const [at, full] = FREE_SLOT_FULL;
  return word(vanillaEboot, segment.offset + (found - segment.vaddr) + at) === full ? found : null;
}

/**
 * The EBOOT's `level(hunter, sharpness)` (EU 0x088DAB94, FUC 0x088DD4DC),
 * immediates masked: 0 unless the hunter's weapon is a melee one
 * (`hunter+0x4E9` is 5), else how many of the weapon's cumulative sharpness
 * thresholds lie below `sharpness`, the colour it's on (0 red to 6 purple).
 * Its curve is the weapon type's pointer into the sharpness table, plus the
 * weapon's SharpnessID (`hunter+0x4EA` its ID).
 */
export const SHARPNESS_LEVEL_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb10000, 0xafb00000, 0x90830000, 0x24020000, 0x00a08021, 0x10620000,
  0x00808821, 0x10000000, 0x00001021, 0x3c020000, 0x8c440000, 0x0c000000, 0x26250000, 0x30420000,
  0x00022880, 0x3c020000, 0x24420000, 0x00451021, 0x96230000, 0x8c460000, 0x7c102620, 0x00031040,
  0x00431021, 0x000218c0, 0x3c020000, 0x24420000, 0x00431021, 0x90450000, 0x000518c0, 0x00651823,
  0x00031840, 0x00001021, 0x00c32821, 0x84a30000, 0x0064082a, 0x10200000, 0x00000000, 0x24420000,
  0x30420000, 0x28430000, 0x14600000, 0x24a50000, 0x8fbf0000, 0x8fb10000, 0x8fb00000, 0x03e00008,
];
/** The words the signature masks that the blade pacts rely on: the weapon's kind and ID fields. */
const SHARPNESS_LEVEL_FIELDS: readonly [number, number][] = [
  [0x10, 0x908304e9], // lbu v1, 0x4e9(a0)
  [0x14, 0x24020005], // addiu v0, zero, 5
  [0x50, 0x962304ea], // lhu v1, 0x4ea(s1)
];

/** `level`'s address, as `blob/pact.c` reads it (`rf_pact_level_fn`), or null where it isn't found. */
export function findSharpnessLevel(vanillaEboot: Buffer, segment: Segment): number | null {
  const [found] = findUnique(vanillaEboot, segment, [SHARPNESS_LEVEL_SIGNATURE], maskImmediates);
  if (found == null) return null;
  const at = (vaddr: number) => word(vanillaEboot, segment.offset + (vaddr - segment.vaddr));
  return SHARPNESS_LEVEL_FIELDS.every(([k, w]) => at(found + k) === w) ? found : null;
}

/**
 * The rapid fire table's address in memory (EU 0x08979488), as `blob/pact.c`
 * reads it (`rf_pact_rapid_fire`): `{ u32 weapon ID, u32 flags }` entries
 * the game's rapid fire check looks the equipped bowgun's ID up in, up to an
 * ID of 999. Null where the table isn't where it should be: no entry ends it
 * in range, or it lies outside the code's segment.
 */
const RAPID_FIRE_ENTRIES = 354;
export function findRapidFire(
  eboot: Buffer,
  segment: Segment,
  resolver: TableAddressResolver | undefined,
): number | null {
  try {
    const reader = new BinaryReader(eboot);
    const start = rapidFireTableOffset(reader, resolver);
    let end = -1;
    for (let k = 0; k < RAPID_FIRE_ENTRIES; k++) {
      if (reader.u32(start + k * 8) === RAPID_FIRE_END) {
        end = k;
        break;
      }
    }
    const inside =
      start >= segment.offset && start + 8 * (end + 1) <= segment.offset + segment.size;
    return end > 0 && inside ? segment.vaddr + (start - segment.offset) : null;
  } catch {
    return null;
  }
}

/**
 * The EBOOT's `has_skill(hunter, skill)` (EU 0x088D6A1C), whole, immediates
 * masked: 1 if `skill` is one of the six activation IDs of the hunter's
 * active armor skills, a byte each from `lbu v0, list(v0)`. Every effect of
 * a skill asks it, so a curse is its ID written into a free one of them.
 */
export const HAS_SKILL_SIGNATURE = [
  0x30a300ff, 0x00002821, 0x00851021, 0x90420676, 0x54430003, 0x24a50001, 0x10000005, 0x24020001,
  0x28a20006, 0x5440fff9, 0x00851021, 0x00001021, 0x03e00008,
];
/** The words the signature masks that the curses rely on: the list's six slots and its search. */
const HAS_SKILL_FIELDS: readonly [number, number][] = [
  [0x00, 0x30a300ff], // andi v1, a1, 0xff
  [0x20, 0x28a20006], // slti v0, a1, 6
];
/** `lbu v0, list(v0)`, the list's offset in the hunter in its immediate. */
const HAS_SKILL_LIST_AT = 0x0c;

/** Where `has_skill` reads the hunter's active skills, as `blob/pact.c` reads it (`rf_pact_skill_list`), or null. */
export function findSkillList(vanillaEboot: Buffer, segment: Segment): number | null {
  const [found] = findUnique(
    vanillaEboot,
    segment,
    [HAS_SKILL_SIGNATURE.map(maskImmediates)],
    maskImmediates,
  );
  if (found == null) return null;
  const at = (vaddr: number) => word(vanillaEboot, segment.offset + (vaddr - segment.vaddr));
  if (!HAS_SKILL_FIELDS.every(([k, w]) => at(found + k) === w)) return null;
  return at(found + HAS_SKILL_LIST_AT) & 0xffff;
}

/**
 * `rf_pact_level_fn` and `rf_pact_free_slot_fn`: a game function's address, 0
 * for none (no blade pacts; the blob's own search for a free slot).
 */
export function encodeOptionalFn(address: number | null): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(address ?? 0);
  return out;
}

/** `rf_pact_pause_fns`: the EBOOT's `pause`, `unpause` and `noPause`, or 0s (the game isn't stopped). */
export function encodePause(pause: PauseSites | null): Buffer {
  const out = Buffer.alloc(12);
  if (!pause) return out;
  out.writeUInt32LE(pause.paused + PAUSE_AT, 0);
  out.writeUInt32LE(pause.paused + UNPAUSE_AT, 4);
  out.writeUInt32LE(pause.noPause, 8);
  return out;
}

/**
 * The network state's global (EU 0x08A631A0) and its online word's offset
 * (EU and US 0xF7A57C, JP 0xF7A3BC), as `village-ghosts.ts` (`STATE_LOAD`)
 * reads them: `lui v0, hi; lw a0, lo(v0); addiu v1, zero, 1; lui v0, hi;
 * addu v0, a0, v0; lw v0, lo(v0)`.
 */
const ONLINE_STATE_SIGNATURE = [
  0x3c020000, // lui v0, hi(net)
  0x8c440000, // lw a0, lo(net)(v0)
  0x24030001, // addiu v1, zero, 1
  0x3c020000, // lui v0, hi(online)
  0x00821021, // addu v0, a0, v0
  0x8c420000, // lw v0, lo(online)(v0)
] as const;

export interface OnlineStateSite {
  net: number;
  online: number;
}

/** The network state's global and online-bit offset, or null where it isn't found. */
export function findOnlineState(vanillaEboot: Buffer, segment: Segment): OnlineStateSite | null {
  const [found] = findUnique(vanillaEboot, segment, [ONLINE_STATE_SIGNATURE], maskImmediates);
  if (found == null) return null;
  const at = (vaddr: number) => word(vanillaEboot, segment.offset + (vaddr - segment.vaddr));
  if (at(found + 8) !== ONLINE_STATE_SIGNATURE[2]) return null;
  return {
    net: luiLwAddress(at(found), at(found + 4)),
    online: luiLwAddress(at(found + 12), at(found + 20)),
  };
}

/** `rf_pact_online_state`: `{ netGlobal, onlineOffset }`, or 0s where it isn't found. */
export function encodeOnlineState(site: OnlineStateSite | null): Buffer {
  const out = Buffer.alloc(8);
  if (!site) return out;
  out.writeUInt32LE(site.net >>> 0, 0);
  out.writeUInt32LE(site.online >>> 0, 4);
  return out;
}

/**
 * Hunted's externs: the stage manager and stage lists, for Base Camp and how
 * many areas the map has (`perks-charts.ts`), and the capture code, where
 * found, to leave a captured monster be. `rf_pact_hunt` 1 offers no Hunted.
 */
export function findHuntExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
  gameTask: Buffer,
  ovl: OvlFile,
): Record<string, number> {
  const charts = prepareCharts(vanillaEboot, sites);
  if (typeof charts === "string") {
    // Never read, with `rf_pact_hunt` 1; an extern's address just has to be one.
    const none = sites.segment.vaddr;
    return { rf_pact_hunt: 1, rf_pact_stage_manager: none, rf_pact_stage_lists: none };
  }
  return {
    ...findCaptureExterns(vanillaEboot, sites.segment, gameTask, ovl),
    rf_pact_hunt: 2,
    rf_pact_stage_manager: charts.externs.rf_chart_stage_manager!,
    rf_pact_stage_lists: charts.externs.rf_chart_stage_lists!,
  };
}

/** The blob's externs for the pact (and the monster boosts it uses), or why they can't be found. */
export function findPactExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
  gameTask: Buffer,
  ovl: OvlFile,
): Record<string, number> | string {
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const monsters = findMonsterExterns(gameTask, ovl);
  if (typeof monsters === "string") return monsters;
  // The menus' sounds and the button that chooses, as the reward screen has them.
  const sound = findSoundExterns(vanillaEboot, sites.segment);
  if (typeof sound === "string") return sound;
  const sprite = findSpriteExterns(vanillaEboot, sites.segment);
  // No combines greys the START menu's Combine; it's offered only where the menu's hook goes in.
  const menus = findMenuSites(vanillaEboot, sites.segment);
  const combine =
    typeof menus === "string" ? undefined : menus.find((m) => m.menu === MENU.quest)?.combine;
  return {
    rf_pact_combine_id: combine ?? 0,
    ...text,
    ...monsters,
    ...sound,
    ...(sprite ?? {}),
    ...findHuntExterns(vanillaEboot, sites, gameTask, ovl),
  };
}

/** The pact's objects, with the monster boosts (`blob/monsters.c`) it registers with. */
export const pactObjects = () => [
  ...decodeObjects(PACT_OBJECTS),
  ...decodeObjects(MONSTERS_OBJECTS),
];

/** Somewhere in the pool: items by grade (1 to 3), or equipment. */
export const POOL_KINDS = 4;
const POOL_BANDS: readonly Band[] = ["low", "high", "g"];
const SPAN_BYTES = 4;
const ITEM_BYTES = 2;
const PIECE_BYTES = 3;
/** An item's limit past this is none: no pact gives as many. */
const MOST_LIMIT = 31;
/** An item reward's entry type; equipment has the equipment box's. */
const ITEM_TYPE = 0xff;
/** Equipment pieces per rarity, at least (where the game has them). */
const EQUIPMENT_PER_RARITY = 12;
/** Pieces made from a quest's own materials the pool holds for it, where the game has them. */
export const RELATED_PIECES = 3;
/** The same for a gathering quest: more, as they all share the same few dozen. */
export const GATHERED_PIECES = 10;
/** A piece serves a quest when its recipe takes nearly as much from it as the last of the best it needs. */
const SHARE_NEAR = 0.6;
/** Pieces per rank drawn for that, at most: room for `EQUIPMENT_PER_RARITY` of every rarity is left. */
const RELATED_PER_RANK = 180;
/** Materials kept for a piece, at most: `blob/pact.c`'s too. */
export const PIECE_MATERIALS = 4;
/** Marks a piece's material as a gathering quest's (`blob/pact.c`). */
export const GATHERED = 0x8000;
/** Gathered materials kept for a piece, at most: the rest are for hunts, which read only unmarked ones. */
const GATHERED_MATERIALS = 2;
/**
 * A material is distinctive when at most this share of its rank's quests
 * give it: Rathalos Plate, not the ores and bones half the board pays.
 */
const DISTINCTIVE_SHARE = 0.1;
/** Equipment pieces per rank, at most: `blob/pact.c`'s `had` bits. */
export const RANK_PIECES = 256;
/**
 * At most this share of what every recipe needs of an item, in one reward
 * (jackpots too, `blob/pact.c`): a niche material never comes in a pile
 * that covers every craft it's for.
 */
export const DEMAND_SHARE = 3;
/** Each rank's equipment rarities, as shown (`displayRarity`). */
export const BAND_RARITIES: Record<Band, readonly [number, number]> = {
  low: [1, 5],
  high: [6, 8],
  g: [9, 10],
};
/**
 * What an item reward is worth, in item-table price (the general store's
 * buy price; for materials the same scale, Rathalos Plate 48500), by rank
 * and grade. Grade 1 pays for the lightest penalties, grade 3 the hardest.
 */
export const GRADE_VALUES: Record<Band, readonly [number, number, number]> = {
  low: [3000, 10000, 35000],
  high: [12000, 40000, 120000],
  g: [40000, 120000, 360000],
};
/**
 * How many of an item each grade gives, least and most: a handful of
 * something common for a light penalty, one or two rare things for a hard one.
 */
export const GRADE_AMOUNTS: readonly (readonly [number, number])[] = [
  [3, 10],
  [2, 5],
  [1, 3],
];
/**
 * How many of something gathered a hard penalty on a gathering quest gives,
 * where `GRADE_AMOUNTS` of it aren't worth enough: High and G Rank's points
 * give nothing as rare as a monster's plate. Always more than grade 3's own
 * amounts, which is how `blob/pact.c` tells them (`MOST_RARE`).
 */
export const PILE_AMOUNTS = [4, 10] as const;
/** The least of grade 3's value such a pile is worth. */
const PILE_WORTH = 1 / 3;
/** A monster's own parts: those at most this many species drop at a rank. */
const OWN_SPECIES = 2;
/** Marks them in `rf_pact_drops` (`blob/pact.c`). */
export const OWN = 0x8000;
/** How far a reward's worth may stray from its grade's value, either way. */
const VALUE_SPREAD = [0.6, 1.6] as const;
/** Longest name, in bytes (names are ASCII). */
const NAME_BYTES = 28;

/** The equipment box's type for an armor slot. */
export const ARMOR_BOX_TYPE: Record<ArmorSlot, number> = {
  leg: 0,
  head: 1,
  chest: 2,
  arm: 3,
  waist: 4,
};
export const MELEE_BOX_TYPE = 5;
export const RANGED_BOX_TYPE = 6;

export interface PoolEquipment {
  /** The equipment box's type (`ARMOR_BOX_TYPE`, `MELEE_BOX_TYPE`, `RANGED_BOX_TYPE`). */
  type: number;
  id: number;
  name: string;
  /** Raw rarity (shown as rarity + 1). */
  rarity: number;
  /** `HunterType` bits, for armor: pieces both sexes can wear go in the pool. */
  bits?: number;
  /** Every item its crafting and upgrade recipes take. */
  materials?: Iterable<number>;
}

/** A quest as the pact reads it: its tier, and the items it's tied to (`blob/pact.c`, `tie_quest`). */
export interface PactQuest extends Tier {
  items: ReadonlySet<number>;
  /** A gathering quest's: what its gathering points give (`tie_gathered`), in place of `items` for its equipment. */
  gathered?: ReadonlySet<number>;
  /** A hunt's: its monsters' own parts (`ownParts`), which its equipment is made from first. */
  own?: ReadonlySet<number>;
}

/** An item's price (`ItemTable.priceField`) and carry limit, from the item table. */
export interface ItemValue {
  price: number;
  carry: number;
  /** The most one reward gives (`demandCaps`); none when no recipe needs it. */
  most?: number;
}

/**
 * The most of each item one reward gives: a third of what every crafting
 * and upgrade recipe needs of it in all, rounded up. Items no recipe needs
 * (they only sell) have none.
 */
export function demandCaps(
  slots: Iterable<{ itemId: number; quantity: number }>,
): Map<number, number> {
  const total = new Map<number, number>();
  for (const { itemId, quantity } of slots) {
    total.set(itemId, (total.get(itemId) ?? 0) + quantity);
  }
  return new Map([...total].map(([id, n]) => [id, Math.max(1, Math.ceil(n / DEMAND_SHARE))]));
}

/** Every item's price and carry limit, from the disc's item table. */
export function readItemValues(eboot: Buffer, table: ItemTable): Map<number, ItemValue> {
  const values = new Map<number, ItemValue>();
  for (let id = 1; id < table.count; id++) {
    const at = table.base + id * ITEM_ENTRY_SIZE;
    values.set(id, {
      price: eboot.readUInt32LE(at + table.priceField),
      carry: eboot.readUInt8(at + STACK_FIELD),
    });
  }
  return values;
}

/**
 * How many of an item make a reward worth about `value`, within `grade`'s
 * amounts and the item's carry limit; null when none do. Items with no
 * price (supplies, Commendations) or that can't stack (eggs) never fit.
 */
export function rewardAmount(item: ItemValue, value: number, grade: number): number | null {
  const [least, most] = GRADE_AMOUNTS[grade]!;
  if (item.price <= 0 || item.carry < 2) return null;
  const top = Math.min(most, item.carry, item.most ?? Infinity);
  if (top < least) return null;
  const amount = Math.max(least, Math.min(top, Math.round(value / item.price)));
  const worth = amount * item.price;
  return worth >= value * VALUE_SPREAD[0] && worth <= value * VALUE_SPREAD[1] ? amount : null;
}

/** As `rewardAmount`, for a gathering quest's hard penalties: a pile of something gathered (`PILE_AMOUNTS`). */
export function pileAmount(item: ItemValue, value: number): number | null {
  const [least, most] = PILE_AMOUNTS;
  if (item.price <= 0) return null;
  const top = Math.min(most, item.carry, item.most ?? Infinity);
  const amount = Math.min(top, Math.round(value / item.price));
  return amount >= least && amount * item.price >= value * PILE_WORTH ? amount : null;
}

export interface PactPoolEntry {
  id: number;
  type: number;
  amount: number;
  name: string;
  /** An item's: the most one reward gives (`demandCaps`), 0 for no limit. */
  most?: number;
  /** A piece's rarity, as shown (`displayRarity`). */
  rarity?: number;
  /** A piece's materials that tie it to quests: distinctive ones, and gathered ones marked `GATHERED`. */
  materials?: readonly number[];
}

/** The reward pool, by band and kind (items of grade 1 to 3, then equipment). */
export type PactPool = PactPoolEntry[][][];

function sample<T>(list: readonly T[], n: number, rng: Rng): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, n);
}

const ascii = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .slice(0, NAME_BYTES);

/** How many of a rank's `quests` give each of the materials few of them do (`DISTINCTIVE_SHARE`). */
function distinctiveMaterials(quests: readonly PactQuest[]): Map<number, number> {
  const given = new Map<number, number>();
  for (const { items } of quests) for (const id of items) given.set(id, (given.get(id) ?? 0) + 1);
  const most = Math.max(1, quests.length * DISTINCTIVE_SHARE);
  return new Map([...given].filter(([, n]) => n <= most));
}

/**
 * The hunted monsters' own parts that say whose piece it is: of those in its
 * recipes, the monster's with the most. Kaiser Crown takes a Rathalos Plate,
 * but is Teostra's.
 */
function mainParts(materials: ReadonlySet<number>, hunts: readonly ReadonlySet<number>[]) {
  const most = new Map<number, number>();
  for (const own of hunts) {
    const taken = [...own].filter((id) => materials.has(id));
    // A hunt of two monsters has both's parts: the hunt of one of them counts.
    for (const id of taken) most.set(id, Math.min(most.get(id) ?? Infinity, taken.length));
  }
  const top = Math.max(...most.values());
  return new Set([...most].filter(([, n]) => n === top).map(([id]) => id));
}

/**
 * What ties a piece to its rank's quests. For gathering quests, of a piece
 * with nothing only monsters drop (`dropped`, and not in `gathered`, any
 * rank's): up to two materials the rank's points give (`points`, how many
 * quests give each), marked `GATHERED`. For hunts, as many of the hunted
 * monsters' own parts (`mainParts`), then its other distinctive ones. The
 * fewest quests' come first of each, and one that's both is there twice.
 */
function tyingMaterials(
  materials: ReadonlySet<number>,
  distinctive: ReadonlyMap<number, number>,
  points: ReadonlyMap<number, number>,
  gathered: ReadonlySet<number>,
  dropped: ReadonlySet<number>,
  hunts: readonly ReadonlySet<number>[],
): number[] {
  const all = [...materials];
  const parts = mainParts(materials, hunts);
  const isPart = (id: number) => hunts.some((own) => own.has(id));
  const own = all
    .filter((id) => parts.has(id) || (distinctive.has(id) && !isPart(id)))
    .sort(
      (a, b) =>
        Number(parts.has(b)) - Number(parts.has(a)) ||
        (distinctive.get(a) ?? Infinity) - (distinctive.get(b) ?? Infinity) ||
        a - b,
    );
  const picked = all.some((id) => dropped.has(id) && !gathered.has(id))
    ? []
    : all
        .filter((id) => points.has(id))
        .sort((a, b) => points.get(a)! - points.get(b)! || a - b)
        .slice(0, GATHERED_MATERIALS);
  return [
    ...picked.map((id) => id | GATHERED),
    ...own.slice(0, PIECE_MATERIALS - GATHERED_MATERIALS),
  ];
}

/**
 * Pieces of `gear` such that each quest has `RELATED_PIECES` (a gathering quest `GATHERED_PIECES`) that fit its
 * stars and are made from its materials, and as many made from its monsters' own parts, or all there are: each time the one
 * that serves the most quests still short, the first in `gear` of equals. A
 * quest's are the ones whose recipes take most from it, as far as it needs.
 */
function relatedPieces<T extends { rarity: number; materials: readonly number[]; recipe: number }>(
  gear: readonly T[],
  quests: readonly PactQuest[],
  levels: Buffer,
): Set<T> {
  const short = quests.flatMap((q) => {
    const level = levels[levelAt(q)]!;
    const made = (from: (id: number) => boolean, need: number) => {
      const fits = gear
        .filter((e) => e.rarity >= (level & 15) && e.rarity <= level >> 4)
        .map((e) => ({ e, share: e.materials.filter(from).length / e.recipe }))
        .filter(({ share }) => share > 0)
        .sort((a, b) => b.share - a.share);
      const least = (fits[Math.min(need, fits.length) - 1]?.share ?? 0) * SHARE_NEAR;
      return {
        fits: new Map(fits.filter(({ share }) => share >= least).map(({ e, share }) => [e, share])),
        need,
      };
    };
    const { items, gathered, own } = q;
    if (gathered) {
      return [made((id) => (id & GATHERED) !== 0 && gathered.has(id & ~GATHERED), GATHERED_PIECES)];
    }
    const related = made((id) => items.has(id), RELATED_PIECES);
    if (!own) return [related];
    const parts = made((id) => own.has(id), RELATED_PIECES);
    return parts.fits.size < RELATED_PIECES ? [parts, related] : [parts];
  });
  const taken = new Set<T>();
  while (taken.size < RELATED_PER_RANK) {
    const serves = new Map<T, number>();
    for (const { fits, need } of short) {
      if (need > 0) for (const [e, share] of fits) serves.set(e, (serves.get(e) ?? 0) + share);
    }
    let best: T | undefined;
    for (const e of gear) {
      if ((serves.get(e) ?? 0) > (best ? serves.get(best)! : 0)) best = e;
    }
    if (!best) break;
    taken.add(best);
    for (const q of short) if (q.fits.delete(best)) q.need--;
  }
  return taken;
}

/**
 * The pact's rewards for each rank: the items some quest at that rank can be
 * tied to (`tiedItems`), in three grades by what they're worth
 * (`GRADE_VALUES`, in the amounts `GRADE_AMOUNTS` allows, and no more than
 * `demand` lets one reward give), and equipment of that rank's rarities, by
 * rarity: pieces made from what each of `quests` gives (`relatedPieces`),
 * and some of each rarity whatever they're made from (the blob offers those
 * that fit the quest's stars, `pactLevels`, and mostly the related ones).
 * `dropped` is every item monsters drop: a piece that takes one no gathering
 * quest gives isn't a gathering quest's. An item can be in more than one grade, in different
 * amounts. The blob offers only the current quest's own tied items
 * (`blob/pact.c`, `tie_quest`), never another quest's nor one no quest is
 * tied to. `tokens` (`trainingTokens`) are in Low Rank's hardest grade, one
 * at a time, for the training quests' jackpots.
 */
export function pactPool(
  itemValues: ReadonlyMap<number, ItemValue>,
  equipment: readonly PoolEquipment[],
  rng: Rng,
  demand: ReadonlyMap<number, number> = new Map(),
  tied: ReadonlyMap<Band, ReadonlySet<number>> = new Map(),
  quests: readonly PactQuest[] = [],
  dropped: ReadonlySet<number> = new Set(),
  tokens: ReadonlySet<number> = new Set(),
): PactPool {
  const gathered = new Set(quests.flatMap((q) => [...(q.gathered ?? [])]));
  const levels = pactLevels(quests);
  const { male, female } = HUNTER_TYPE_BITS;
  const drawable = (id: number) =>
    id > 0 && id < TIED_ITEMS && !isNeverDrawn(id) && itemName(id) !== `Item ${id}`;
  return POOL_BANDS.map((band) => {
    const items = [...(tied.get(band) ?? [])].filter(drawable).sort((a, b) => a - b);
    const ranked = quests.filter((q) => q.band === band);
    const points = new Map<number, number>();
    for (const { gathered: given } of ranked) {
      for (const id of given ?? []) points.set(id, (points.get(id) ?? 0) + 1);
    }
    const hunts = ranked.flatMap((q) => (q.own ? [q.own] : []));
    const amountOf = (id: number, item: ItemValue, value: number, g: number) =>
      rewardAmount(item, value, g) ?? (g === 2 && points.has(id) ? pileAmount(item, value) : null);
    const grades = GRADE_VALUES[band].map((value, g) =>
      items
        .flatMap((id) => {
          const item = itemValues.get(id);
          const most = demand.get(id);
          const token = band === "low" && g === 2 && tokens.has(id);
          const amount = token ? 1 : item && amountOf(id, { ...item, most }, value, g);
          return amount ? [{ id, amount, most: most ?? 0 }] : [];
        })
        .sort((a, b) => a.id - b.id)
        .map(({ id, amount, most }) => ({
          id,
          type: ITEM_TYPE,
          amount,
          name: ascii(itemName(id)),
          most,
        })),
    );
    const distinctive = distinctiveMaterials(ranked);
    const fitting = equipment
      .filter(
        (e) =>
          rankFromRarity(displayRarity(e.rarity)) === `${band}-rank` &&
          (e.bits === undefined || ((e.bits & male) !== 0 && (e.bits & female) !== 0)) &&
          ascii(e.name).length > 0,
      )
      .map((e) => {
        const recipe = new Set(e.materials ?? []);
        return {
          id: e.id,
          type: e.type,
          amount: 1,
          name: ascii(e.name),
          rarity: displayRarity(e.rarity),
          materials: tyingMaterials(recipe, distinctive, points, gathered, dropped, hunts),
          recipe: recipe.size,
        };
      });
    const gear = sample(fitting, fitting.length, rng);
    const taken = relatedPieces(gear, ranked, levels);
    const count = new Map<number, number>();
    for (const { rarity } of taken) count.set(rarity, (count.get(rarity) ?? 0) + 1);
    for (const e of gear) {
      const n = count.get(e.rarity) ?? 0;
      if (taken.has(e) || n >= EQUIPMENT_PER_RARITY) continue;
      taken.add(e);
      count.set(e.rarity, n + 1);
    }
    const pieces = [...taken].sort((a, b) => a.rarity - b.rarity || a.type - b.type || a.id - b.id);
    return [...grades, pieces];
  });
}

/** Star levels `pactLevels` covers; a quest's stars past it count as the last. */
export const LEVEL_STARS = 16;

/** Where `pactLevels` holds a tier's rarities. */
const levelAt = ({ band, stars }: Tier) =>
  POOL_BANDS.indexOf(band) * LEVEL_STARS + Math.min(stars, LEVEL_STARS - 1);

/**
 * The rarities a piece of equipment may have, for each rank and star level,
 * as `blob/pact.c` reads them (`rf_pact_levels`: a byte per rank and stars,
 * the lowest rarity in its low half and the highest in its high half). A
 * quest's place among its rank's star levels (from the fewest stars any of
 * `tiers` has to the most) is its place among the rank's rarities: the
 * rarity there and the next one up. So a piece is never weaker than what its
 * star level gives, and no more than a step ahead: Low Rank's 1 star pays
 * rarity 1 or 2, its 5 stars (of 6) rarity 4 or 5.
 */
export function pactLevels(tiers: Iterable<Tier>): Buffer {
  const out = Buffer.alloc(POOL_BANDS.length * LEVEL_STARS);
  const list = [...tiers];
  POOL_BANDS.forEach((band, b) => {
    const stars = list.filter((t) => t.band === band).map((t) => t.stars);
    const [lo, hi] = BAND_RARITIES[band];
    const fewest = stars.length ? Math.min(...stars) : 1;
    const most = stars.length ? Math.max(...stars) : 1;
    for (let s = 0; s < LEVEL_STARS; s++) {
      const place =
        most > fewest ? (Math.min(Math.max(s, fewest), most) - fewest) / (most - fewest) : 0;
      const low = lo + Math.floor(place * (hi - lo));
      out[b * LEVEL_STARS + s] = low | (Math.min(hi, low + 1) << 4);
    }
  });
  return out;
}

/** A gathering quest's type, the low byte of the header's `questType`. */
const DELIVERY = 2;
/** The type of a slaying, and an objective slot's kind for a monster. */
const SLAY = 1;
const OBJECTIVE_MONSTER = 1;
/** Species the capture bitmask and the drops table cover (emIDs below it). */
const CAPTURABLE_BITS = 96;
/** Items a quest can be tied to (IDs below it): `blob/pact.c`'s `tied` bits. */
export const TIED_ITEMS = 2048;

/** An item a monster drops at a rank, or a quest of that rank gives (no `emId`). */
export interface TiedItem {
  band: Band;
  itemId: number;
  emId?: number;
}

/** Each rank's items some quest can be tied to: its monsters' drops and its own rewards. */
export function tiedItems(items: Iterable<TiedItem>): Map<Band, Set<number>> {
  const out = new Map<Band, Set<number>>();
  for (const { band, itemId } of items) {
    if (itemId <= 0 || itemId >= TIED_ITEMS) continue;
    const set = out.get(band) ?? new Set<number>();
    set.add(itemId);
    out.set(band, set);
  }
  return out;
}

/** Each rank's items that few species drop (`OWN_SPECIES`): Rathalos Scale, not Monster Bone+. */
export function ownParts(drops: Iterable<TiedItem>): Map<Band, Set<number>> {
  const species = new Map<string, TiedItem & { by: Set<number> }>();
  for (const drop of drops) {
    if (drop.emId === undefined) continue;
    const key = `${drop.band}:${drop.itemId}`;
    const seen = species.get(key) ?? { ...drop, by: new Set<number>() };
    seen.by.add(drop.emId);
    species.set(key, seen);
  }
  return tiedItems([...species.values()].filter(({ by }) => by.size <= OWN_SPECIES));
}

/**
 * What each large monster drops at each rank (carves, captures, breaks), as
 * `blob/pact.c` reads them (`rf_pact_drops`): a span (first, count) per rank
 * and species, then the item IDs, u16 each, a monster's own parts (`ownParts`)
 * marked `OWN`. A quest's pact rewards lean to
 * its large monsters' drops at its rank.
 */
export function encodeDrops(drops: readonly TiedItem[]): Buffer {
  const parts = ownParts(drops);
  const lists = POOL_BANDS.map(() =>
    Array.from({ length: CAPTURABLE_BITS }, () => new Set<number>()),
  );
  for (const { band, emId, itemId } of drops) {
    const b = POOL_BANDS.indexOf(band);
    if (b < 0 || emId === undefined || emId <= 0 || emId >= CAPTURABLE_BITS) continue;
    if (itemId > 0 && itemId < TIED_ITEMS) lists[b]![emId]!.add(itemId);
  }
  const head = POOL_BANDS.length * CAPTURABLE_BITS * SPAN_BYTES;
  const items = lists.flatMap((species, b) =>
    species.map((set) =>
      [...set]
        .sort((x, y) => x - y)
        .map((id) => (parts.get(POOL_BANDS[b]!)?.has(id) ? id | OWN : id)),
    ),
  );
  const out = Buffer.alloc(head + items.flat().length * 2);
  let index = 0;
  items.forEach((list, k) => {
    out.writeUInt16LE(index, k * SPAN_BYTES);
    out.writeUInt16LE(list.length, k * SPAN_BYTES + 2);
    for (const id of list) out.writeUInt16LE(id, head + index++ * 2);
  });
  return out;
}

/**
 * The large monsters that can be captured, as `blob/pact.c` reads them
 * (`rf_pact_capturable`): bit n for emID n, then the same bits for a pitfall
 * trap working, then a shock trap. Capture or nothing is offered only where
 * every large monster of the quest is one.
 */
export function encodeCapturable(monsters: Iterable<number>): Buffer {
  const bytes = CAPTURABLE_BITS / 8;
  const out = Buffer.alloc(bytes * 3);
  for (const em of monsters) {
    if (em <= 0 || em >= CAPTURABLE_BITS) continue;
    out[em >> 3]! |= 1 << (em & 7);
    if (!SHOCK_ONLY.has(em)) out[bytes + (em >> 3)]! |= 1 << (em & 7);
    if (!PITFALL_ONLY.has(em)) out[bytes * 2 + (em >> 3)]! |= 1 << (em & 7);
  }
  return out;
}

/**
 * Large monsters only one of the two traps works on (`item_effects` in
 * `data/monsters`): a Capture or nothing quest's supply box gets the one
 * that works.
 */
const SHOCK_ONLY = new Set([8, 14, 26, 27, 28, 31, 43, 44, 48, 67, 68, 77, 86, 87]);
const PITFALL_ONLY = new Set([20, 39, 54, 60, 64, 65]);

/** Strings in the names' dictionary, at most: the bytes from 0x80. */
const DICTIONARY_STRINGS = 128;
/** The longest of them. */
const DICTIONARY_LENGTH = 10;

/**
 * `names` (ASCII) with what they share ("Rathalos ", "Helm") replaced by a
 * byte from 0x80 up, for a string of `dictionary`: each time the one that
 * saves the most. It takes a third off the names.
 */
export function packNames(names: readonly string[]): { packed: string[]; dictionary: string[] } {
  const packed = [...names];
  const dictionary: string[] = [];
  // How often each part comes in the names, kept as they change: only the
  // names holding the string just taken are counted again.
  const uses = new Map<string, number>();
  for (const name of packed) countParts(name, uses, 1);
  while (dictionary.length < DICTIONARY_STRINGS) {
    let most = 0;
    let tied: string[] = [];
    for (const [part, n] of uses) {
      const saves = (part.length - 1) * n - (part.length + 1);
      if (saves > most) [most, tied] = [saves, [part]];
      else if (saves === most && most > 0) tied.push(part);
    }
    if (!most) break;
    // Of those saving as much, the one met first in the names.
    const best = tied.length === 1 ? tied[0]! : firstPart(packed, new Set(tied));
    const byte = String.fromCharCode(0x80 + dictionary.length);
    for (let k = 0; k < packed.length; k++) {
      const name = packed[k]!;
      if (!name.includes(best)) continue;
      countParts(name, uses, -1);
      packed[k] = name.replaceAll(best, byte);
      countParts(packed[k]!, uses, 1);
    }
    dictionary.push(best);
  }
  return { packed, dictionary };
}

/** A character a dictionary string can hold: printable ASCII, not a dictionary byte. */
const printable = (c: number) => c >= 0x20 && c <= 0x7e;

/** Adds `delta` to `uses` for each part of `name`: 2 to `DICTIONARY_LENGTH` printable characters. */
function countParts(name: string, uses: Map<string, number>, delta: number): void {
  for (let start = 0; start < name.length;) {
    let end = start;
    while (end < name.length && printable(name.charCodeAt(end))) end++;
    for (let from = start; from < end - 1; from++) {
      const longest = Math.min(end, from + DICTIONARY_LENGTH);
      for (let to = from + 2; to <= longest; to++) {
        const part = name.slice(from, to);
        const n = (uses.get(part) ?? 0) + delta;
        if (n) uses.set(part, n);
        else uses.delete(part);
      }
    }
    start = end + 1;
  }
}

/** The first of `wanted` in `names`, in the order `countParts` goes through them. */
function firstPart(names: readonly string[], wanted: ReadonlySet<string>): string {
  for (const name of names) {
    for (let start = 0; start < name.length;) {
      let end = start;
      while (end < name.length && printable(name.charCodeAt(end))) end++;
      for (let from = start; from < end - 1; from++) {
        const longest = Math.min(end, from + DICTIONARY_LENGTH);
        for (let to = from + 2; to <= longest; to++) {
          const part = name.slice(from, to);
          if (wanted.has(part)) return part;
        }
      }
      start = end + 1;
    }
  }
  throw new Error("a part counted in no name");
}

/** The pool as `blob/pact.c` reads it (`rf_pact_pool`). */
export function encodePactPool(pool: PactPool): Buffer {
  for (const kinds of pool) {
    const count = kinds[POOL_KINDS - 1]!.length;
    if (count > RANK_PIECES) {
      throw new RangeError(`Hunter's Pact has ${count} pieces for a rank, past its ${RANK_PIECES}`);
    }
  }
  const lists = pool.flat(1);
  const isPieces = (k: number) => k % POOL_KINDS === POOL_KINDS - 1;
  const entries = lists.filter((_, k) => !isPieces(k)).flat();
  const pieces = lists.filter((_, k) => isPieces(k)).flat();
  // An item comes in several grades and ranks: its name and limit go in once.
  const items = new Map<string, { index: number; entry: PactPoolEntry }>();
  const itemKey = (e: PactPoolEntry) => `${e.id}:${e.most ?? 0}:${e.name}`;
  for (const entry of entries) {
    if (!items.has(itemKey(entry))) items.set(itemKey(entry), { index: items.size, entry });
  }
  const headAt = lists.length * SPAN_BYTES;
  const entriesAt = headAt + 8;
  const itemsAt = entriesAt + entries.length * 2;
  const piecesAt = itemsAt + items.size * ITEM_BYTES;
  const namesAt = piecesAt + pieces.length * PIECE_BYTES;
  const { packed, dictionary } = packNames([
    ...[...items.values()].map(({ entry }) => entry.name),
    ...pieces.map((e) => e.name),
  ]);
  const text = (parts: readonly string[]) =>
    Buffer.from(parts.map((part) => `${part}\0`).join(""), "latin1");
  const names = text(packed);
  const dictionaryAt = namesAt + names.length;
  if (dictionaryAt > 0xffff) {
    throw new RangeError(
      `Hunter's Pact pool is ${dictionaryAt} bytes, past its 64 KB of u16 offsets`,
    );
  }
  const head = Buffer.alloc(namesAt);
  let entry = 0;
  let piece = entries.length;
  lists.forEach((list, k) => {
    head.writeUInt16LE(isPieces(k) ? piece : entry, k * SPAN_BYTES);
    head.writeUInt16LE(list.length, k * SPAN_BYTES + 2);
    if (isPieces(k)) piece += list.length;
    else entry += list.length;
  });
  [entries.length, items.size, namesAt, dictionaryAt].forEach((n, k) =>
    head.writeUInt16LE(n, headAt + k * 2),
  );
  entries.forEach((e, k) => {
    const { index } = items.get(itemKey(e))!;
    if (index > 0xfff || e.amount > 15) {
      throw new RangeError(`Hunter's Pact can't pack ${e.amount} of ${e.name}, its item ${index}`);
    }
    head.writeUInt16LE((index << 4) | e.amount, entriesAt + k * 2);
  });
  for (const { index, entry: e } of items.values()) {
    if (e.id >= TIED_ITEMS) throw new RangeError(`Hunter's Pact can't pack item ${e.id}`);
    const most = e.most && e.most <= MOST_LIMIT ? e.most : 0;
    head.writeUInt16LE((most << 11) | e.id, itemsAt + index * ITEM_BYTES);
  }
  pieces.forEach((e, k) => {
    const rarity = e.rarity ?? 0;
    if (e.id > 0xfff || rarity > 15) {
      throw new RangeError(`Hunter's Pact can't pack ${e.name}, piece ${e.id} of rarity ${rarity}`);
    }
    const at = piecesAt + k * PIECE_BYTES;
    head.writeUInt16LE((rarity << 12) | e.id, at);
    head.writeUInt8(e.type, at + 2);
  });
  return Buffer.concat([head, names, text(dictionary)]);
}

/**
 * What the pool's pieces are made from, as `blob/pact.c` reads it
 * (`rf_pact_materials`): each rank's first piece, u16 each, then
 * `PIECE_MATERIALS` u16 item IDs a piece, 0 for none.
 */
export function encodePieceMaterials(pool: PactPool): Buffer {
  const ranks = pool.map((kinds) => kinds[POOL_KINDS - 1]!);
  const out = Buffer.alloc((ranks.length + ranks.flat().length * PIECE_MATERIALS) * 2);
  let piece = 0;
  ranks.forEach((pieces, b) => {
    out.writeUInt16LE(piece, b * 2);
    for (const { materials = [] } of pieces) {
      const at = (ranks.length + piece++ * PIECE_MATERIALS) * 2;
      materials.slice(0, PIECE_MATERIALS).forEach((id, k) => out.writeUInt16LE(id, at + k * 2));
    }
  });
  return out;
}

/** How many areas each map has, as `blob/pact.c` reads it (`rf_pact_areas`): a byte a map. */
export function encodeMapAreas(): Buffer {
  const out = Buffer.alloc(32);
  for (const [map, areas] of Object.entries(MAP_AREAS)) out[Number(map)] = areas;
  return out;
}

/**
 * Whether the quest is about its large monsters: not a delivery, nor a
 * slaying of something else with one about (`blob/pact.c`, `sneakable`).
 */
function huntsLarge(payload: Buffer, quest: ParsedQuest): boolean {
  const type = quest.header.questType & 0xff;
  const [first, second] = readObjectives(new BinaryReader(payload));
  if (type !== SLAY || first!.kind !== OBJECTIVE_MONSTER) return type !== DELIVERY;
  return [first!, second!].some(
    (o) => o.kind === OBJECTIVE_MONSTER && quest.largeMonsters.some((m) => m.monsterId === o.id),
  );
}

/** What each piece's recipes take, crafting and upgrades, by box type and ID (`pieceKey`). */
function pieceMaterials(
  eboot: Buffer,
  resolver: TableAddressResolver | undefined,
): Map<string, Set<number>> {
  const reader = new BinaryReader(eboot);
  const out = new Map<string, Set<number>>();
  const add = (type: number, id: number, craft: readonly CraftMaterial[]) => {
    const key = pieceKey(type, id);
    const items = out.get(key) ?? new Set<number>();
    for (const { itemId, quantity } of craft) if (itemId && quantity) items.add(itemId);
    out.set(key, items);
  };
  const create = readEquipmentCreate(reader, resolver);
  for (const slot of ARMOR_SLOTS) {
    for (const e of create[slot]) add(ARMOR_BOX_TYPE[slot], e.equipId, e.craft);
  }
  for (const section of MELEE_SECTIONS) {
    for (const e of create[section]) add(MELEE_BOX_TYPE, e.equipId, e.craft);
  }
  for (const section of RANGED_SECTIONS) {
    for (const e of create[section]) add(RANGED_BOX_TYPE, e.equipId, e.craft);
  }
  const upgrade = readEquipmentUpgrade(reader, resolver);
  for (const e of upgrade.blademaster) add(MELEE_BOX_TYPE, e.index, e.craft);
  for (const e of upgrade.gunner) add(RANGED_BOX_TYPE, e.index, e.craft);
  return out;
}

const pieceKey = (type: number, id: number) => `${type}:${id}`;
const MELEE_SECTIONS = [
  "greatSwordLongSword",
  "lanceGunlance",
  "swordAndShieldDualBlades",
  "hammerHuntingHorn",
  "ancientRustBlademaster",
] as const;
const RANGED_SECTIONS = ["lightBowgun", "heavyBowgun", "bow", "ancientRustGunner"] as const;

export interface PactOptions {
  /**
   * The reward pool's draw: a randomizer's own stream, so its seed decides
   * it. Whetstone alone draws the same pool every time.
   */
  rng?: Rng;
  /**
   * The game's pause (`findPauseSites`), which stops the game while the window
   * is open, or why it wasn't found: then only the clock and the hunter stand
   * still. Its dimming has to be patched too (`patchDim`).
   */
  pause: PauseSites | string;
  /** For testing in game: the pact's milestones and Guild Points start high. */
  test?: boolean;
}

/** Whetstone alone: one fixed draw, so the same disc and settings give the same pool. */
const WHETSTONE_POOL_SEED = "whetstone\u0000pact-pool";

/**
 * Dry's two hooks: the item icon (EU 0x0882E0D0, `icon(hud, item, x, y, w, h,
 * ..)`, which the item bar and the START menu's pouch draw with), where the
 * blob marks a healing item with an X, and the item use (EU 0x09AA7480,
 * `item_use(hunter, mode)`), whose `pouch_slot(save, hunter+0x648)` call it
 * answers with an empty slot, so the game refuses the item as it does an
 * empty one. Both masked: the icon routine's first 28 words, the use's first 19.
 */
const DRY_ICON_SIGNATURE = masked([
  0x27bdffb0, 0xafbf003c, 0xafbe0038, 0xafb70034, 0xafb60030, 0xafb5002c, 0xafb40028, 0x00c0a021,
  0x30a6ffff, 0x00061840, 0x00661821, 0xafb30024, 0xafb20020, 0xafb1001c, 0x0003b0c0, 0x3c03089a,
  0x2463d19d, 0x0076b821, 0xafb00018, 0x92e60000, 0x240300ff, 0x00e09821, 0x01009021, 0x01208821,
  0xa3aa004f, 0x10c30056, 0x0080a821, 0x0e209a70,
]);
const DRY_USE_SIGNATURE = masked([
  0x27bdffc0, 0xafbf001c, 0xafb20018, 0xafb10014, 0xafb00010, 0x00a08821, 0x948501e6, 0x00809021,
  0x3c03089d, 0x8c64c438, 0x90830028, 0x00a31826, 0x2c630001, 0x50600368, 0x8fbf001c, 0x0e215a21,
  0x96450648, 0x84430002, 0x1c600006,
]);
/**
 * The hunter's health change (EU 0x088D6594, `add_health(hunter, s16 delta)`,
 * the hunter class's `vtable[0x68]`): every healing effect that isn't an item
 * use (the Hunting Horn's songs, a Comrade's, a Health Flute or Lifepowder
 * from another hunter) goes through it with a positive delta. Masked: its
 * first 20 words.
 */
const DRY_HEAL_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x948301e6, 0x00808821, 0x3c02089d, 0x8c44c438,
  0x90820028, 0x00621026, 0x2c420001, 0x14400003, 0x00a08021, 0x10000045, 0x00001021, 0x0e213e97,
  0x00002821, 0x304300ff, 0x24020001, 0x54620007,
]);
/** The `jal pouch_slot` in `DRY_USE_SIGNATURE`, in bytes from its start; its delay slot is `lhu $a1, 0x648($s2)`. */
const DRY_USE_POUCH_CALL = 15 * 4;

export interface DryHooks {
  entryHooks: EntryHook[];
  calls: LoaderCall[];
}

/** Dry's hooks on this disc, or why they can't be had. */
export function findDryHooks(
  eboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
): DryHooks | string {
  const [icon, heal] = findUnique(
    eboot,
    segment,
    [DRY_ICON_SIGNATURE, DRY_HEAL_SIGNATURE],
    maskImmediates,
  );
  if (icon == null) return "this EBOOT's item icon code doesn't match";
  if (heal == null) return "this EBOOT's health code doesn't match";
  const at = (vaddr: number) => word(eboot, segment.offset + (vaddr - segment.vaddr));
  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const [use] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [DRY_USE_SIGNATURE],
    maskImmediates,
  );
  if (use == null) return "this game's item use code doesn't match";
  const call = use + DRY_USE_POUCH_CALL;
  const jal = word(game, call - loadBase);
  if (jal >>> 26 !== 0x03) return "this game's item use code doesn't match";
  return {
    entryHooks: [
      {
        hook: HOOK.icon,
        site: icon,
        words: 2,
        resume: [at(icon), jTo(icon + 8), at(icon + 4)],
        regs: true,
      },
      {
        hook: HOOK.heal,
        site: heal,
        words: 2,
        resume: [at(heal), jTo(heal + 8), at(heal + 4)],
        regs: true,
      },
    ],
    calls: [{ call, target: jumpTarget(jal, call), overlay: gameTask, site: "rf_pact_dry_site" }],
  };
}

/**
 * The Hunter's Pact as a code loader feature: its game addresses, and its
 * reward pool and tables read from the disc as `edits` leave it (after a
 * randomizer's shuffles, its items, equipment, recipes and rewards as they
 * left them).
 */
/**
 * What the Training School's quests give (coins, tickets, Small Goldenfish):
 * the only items their pacts pay (`blob/pact.c`, `tie_quest`). The blob reads
 * them as Low Rank, their rank (0, or 4 for Subjugation Training) being none
 * of High or G Rank's.
 */
export function trainingRewards(game: Pick<GameData, "quests">, edits: Pick<Edits, "questNow">) {
  return game.quests.flatMap((q) => {
    if (questHub(q.parsed.header.questId) !== "training-school" || !isPlayable(q.parsed)) return [];
    return parseQuest(edits.questNow(q)).rewards.flatMap((t) => t.items.map((i) => i.itemId));
  });
}

/**
 * What the Training School gives with no price, so no grade of the pool can
 * hold it: its tickets, which its gear takes, and the Expand Pickaxe. The
 * training quests' jackpots pay these (`blob/pact.c`, `rf_pact_tokens`).
 */
export function trainingTokens(rewards: Iterable<number>, values: ReadonlyMap<number, ItemValue>) {
  const tokens = new Set<number>();
  for (const id of rewards) {
    const item = values.get(id);
    const drawable = id > 0 && id < TIED_ITEMS && !isNeverDrawn(id);
    if (drawable && item && item.price <= 0 && item.carry >= 2) tokens.add(id);
  }
  return tokens;
}

/** `rf_pact_tokens`: bit n for item n, a token (`trainingTokens`). */
export function encodeTokens(tokens: Iterable<number>): Buffer {
  const out = Buffer.alloc(TIED_ITEMS / 8);
  for (const id of tokens) if (id > 0 && id < TIED_ITEMS) out[id >> 3]! |= 1 << (id & 7);
  return out;
}

export function pactFeature(game: GameData, edits: Edits, options: PactOptions): LoaderFeature {
  return {
    title: "Hunter's Pact",
    prepare: ({ sites, reports }) => {
      const { ovl } = game.gameTask;
      const found =
        typeof sites === "string"
          ? sites
          : findPactExterns(game.eboot!, sites, ovl.reader.buf, ovl);
      if (typeof found === "string") return found;
      // What items are worth and how many fit, for grading the pact's item rewards.
      const table = findItemTable(game);
      if (!table) return "this disc's item table couldn't be read";
      const data: Record<string, Buffer> = {};
      const out = edits.eboot();
      const made = pieceMaterials(out, game.resolver);
      const equipment = [
        ...collectWeaponStats(out, game.resolver).map((w) => ({
          type: w.family === "Blademaster" ? MELEE_BOX_TYPE : RANGED_BOX_TYPE,
          id: w.index,
          name: w.name,
          rarity: w.rarity,
        })),
        ...readArmorPieces(out, game.resolver).map((p) => ({
          type: ARMOR_BOX_TYPE[p.slot],
          id: p.index,
          name: pieceName(p),
          rarity: p.rarity,
          bits: p.bits,
        })),
      ].map((e) => ({ ...e, materials: made.get(pieceKey(e.type, e.id)) }));
      // As the shops left prices and carry limits, so no reward pays past the limit.
      const values = readItemValues(out, table);
      // What every recipe needs: no reward gives a third of it.
      const demand = demandCaps(collectRecipeSlots(out, game.resolver));
      // What each quest is about: its large monsters' drops at its rank and its
      // own rewards. The blob ties its items to those.
      const drops = readMonsterDrops(game, edits);
      const dropped = new Map<string, number[]>();
      for (const { band, emId, itemId } of drops) {
        const key = `${band}:${emId}`;
        dropped.set(key, [...(dropped.get(key) ?? []), itemId]);
      }
      const parts = ownParts(drops);
      const quests: PactQuest[] = game.quests.flatMap((q) => {
        const tier = questTier(q.parsed);
        if (!tier) return [];
        const payload = edits.questNow(q);
        const now = parseQuest(payload);
        const monsters = now.largeMonsters.flatMap(
          (m) => dropped.get(`${tier.band}:${m.monsterId}`) ?? [],
        );
        const items = [...monsters, ...now.rewards.flatMap((t) => t.items.map((i) => i.itemId))];
        const tieable = (ids: number[]) => new Set(ids.filter((id) => id > 0 && id < TIED_ITEMS));
        const points =
          (now.header.questType & 0xff) === DELIVERY
            ? tieable(readGatheringItems(payload, now).items)
            : new Set<number>();
        const own = new Set(
          huntsLarge(payload, now) ? monsters.filter((id) => parts.get(tier.band)?.has(id)) : [],
        );
        return [
          {
            ...tier,
            items: tieable(items),
            ...(points.size > 0 && { gathered: points }),
            ...(own.size > 0 && { own }),
          },
        ];
      });
      const training = trainingRewards(game, edits);
      const tied = tiedItems([
        ...drops,
        ...quests.flatMap(({ band, items, gathered = [] }) =>
          [...items, ...gathered].map((itemId) => ({ band, itemId })),
        ),
        ...training.map((itemId) => ({ band: "low" as const, itemId })),
      ]);
      const tokens = trainingTokens(training, values);
      const rng = options.rng ?? new Rng(WHETSTONE_POOL_SEED);
      const pool = pactPool(
        values,
        equipment,
        rng,
        demand,
        tied,
        quests,
        new Set(drops.map((d) => d.itemId)),
        tokens,
      );
      data.rf_pact_pool = encodePactPool(pool);
      data.rf_pact_tokens = encodeTokens(tokens);
      data.rf_pact_materials = encodePieceMaterials(pool);
      data.rf_pact_areas = encodeMapAreas();
      data.rf_pact_breaks = encodePartBreaks(readPartBreaks(game));
      data.rf_pact_drops = encodeDrops(drops);
      // The blade pacts' colour lookup; without it they aren't offered.
      const level =
        typeof sites === "string" ? null : findSharpnessLevel(game.eboot!, sites.segment);
      data.rf_pact_level_fn = encodeOptionalFn(level);
      if (level === null) {
        reports.push(
          notApplied("Hunter's Pact blade pacts", "this EBOOT's sharpness code doesn't match"),
        );
      }
      // The rapid fire table, for No rapid fire; without it that pact leaves rapid fire be.
      data.rf_pact_rapid_fire = encodeOptionalFn(
        typeof sites === "string" ? null : findRapidFire(game.eboot!, sites.segment, game.resolver),
      );
      // The hunter's active skills, for the curses; without them no curse is offered.
      const skills = typeof sites === "string" ? null : findSkillList(game.eboot!, sites.segment);
      data.rf_pact_skill_list = encodeOptionalFn(skills);
      if (skills === null) {
        reports.push(notApplied("Hunter's Pact curses", "this EBOOT's skill check doesn't match"));
      }
      const freeSlot = typeof sites === "string" ? null : findFreeSlot(game.eboot!, sites.segment);
      data.rf_pact_free_slot_fn = encodeOptionalFn(freeSlot);
      // The unit manager, whose slot 1 is the Comrade's (Solo), and the quest
      // end's despawn of it, before which Solo puts the units back; without
      // both Solo isn't offered.
      const despawn = findComradeDespawn(game);
      const units = despawn ? findUnitManager(game.gameTask) : null;
      data.rf_pact_units = encodeOptionalFn(units);
      data.rf_pact_despawn = encodeOptionalFn(units === null ? null : despawn!.target);
      if (units === null) {
        reports.push(
          notApplied("Hunter's Pact Solo", "this game's quest Comrade code doesn't match"),
        );
      }
      // The game's pause; without it monsters go on behind the window.
      const pause = typeof options.pause === "string" ? null : options.pause;
      data.rf_pact_pause_fns = encodePause(pause);
      if (!pause) reports.push(notApplied("Hunter's Pact pause", options.pause as string));
      // Online quests skip pacts until multiplayer voting and shared effects are implemented.
      const onlineState =
        typeof sites === "string" ? null : findOnlineState(game.eboot!, sites.segment);
      data.rf_pact_online_state = encodeOnlineState(onlineState);
      // The first urgent quests' gate; where the EBOOT's test isn't found, every quest offers pacts.
      const gates = prepareGates(game.eboot!);
      data.rf_pact_cleared_fn = encodeOptionalFn(
        typeof gates === "string" ? null : (gates.externs.rf_gates_cleared ?? null),
      );
      // Equipment that fits each quest's stars.
      data.rf_pact_levels = pactLevels(quests);
      // Capture or nothing's monsters: those the disc's own quests hunt.
      data.rf_pact_capturable = encodeCapturable(capturableMonsters(game.quests));
      // Dry's X and its refusal; without them it isn't offered.
      const dry =
        typeof sites === "string"
          ? "this EBOOT's code isn't known"
          : findDryHooks(game.eboot!, sites.segment, game.gameTask);
      if (typeof dry === "string") reports.push(notApplied("Hunter's Pact Dry", dry));
      return {
        objects: pactObjects(),
        externs: {
          ...found,
          rf_pact_test: options.test ? 2 : 1,
          rf_pact_dry: typeof dry === "string" ? 0 : 1,
        },
        data,
        ...(typeof dry !== "string" && { entryHooks: dry.entryHooks }),
        ...((units !== null || typeof dry !== "string") && {
          calls: [
            ...(units !== null ? [despawn!] : []),
            ...(typeof dry !== "string" ? dry.calls : []),
          ],
        }),
      };
    },
  };
}
