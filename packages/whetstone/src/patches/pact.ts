/**
 * Hunter's Pact (`pact.enabled`): when a quest starts, a window offers three
 * pacts drawn at random, each a penalty paired with its reward: more zenny,
 * more quest reward draws, items from the quest's own rewards and monsters,
 * or equipment of its rank. Rewards are paid only if
 * the quest is completed. Taking none changes nothing. The blob code is
 * `blob/pact.c`, on the code loader's pad, quest frame, HUD and rewards hooks
 * (`game-hooks.ts`), with its parts in `blob/pact-*.c`; this finds the
 * game's addresses it uses, per disc, and links it with the reward pool
 * (`pactPool`, in `pact-pool.ts`, packed by `pact-tables.ts`): per seed on a
 * randomfu disc, one fixed draw on Whetstone's own (`pactFeature`).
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
 * - Cloaked fades every large monster to a shimmer (`blob/pact-cloak.c`):
 *   Chameleos's own cloak is in its model (meshes whose draw callback,
 *   vtable `+0x68`, scrolls their texture by its fade counter `+0x7EC`), so
 *   the pact takes the scene's draw (hook 8's call, as the silhouette does)
 *   and scales the alpha of each cloaked monster's GE commands. The map's
 *   per-monster test (EU 0x08844578), its three calls taken as the Guild
 *   perks' Sighting takes them, answers 0 for one.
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
import { readGatheringItems } from "mhfu-extract/src/quests/gathering.js";
import { questHub } from "mhfu-extract/src/emit/quests.js";
import { parseQuest, type ParsedQuest } from "mhfu-extract/src/quests/parser.js";
import { ARMOR_SLOTS } from "mhfu-extract/src/tables/armor.js";
import {
  readEquipmentCreate,
  readEquipmentUpgrade,
  type CraftMaterial,
} from "mhfu-extract/src/tables/recipes.js";
import { rapidFireTableOffset, RAPID_FIRE_END } from "mhfu-extract/src/tables/gunner.js";
import type { TableAddressResolver } from "mhfu-extract/src/tables/resolver.js";
import { decodeObjects } from "../blob/link.js";
import { CHASE_OBJECTS } from "../blob/chase-object.js";
import { MONSTERS_OBJECTS } from "../blob/monsters-object.js";
import { PACT_OBJECTS } from "../blob/pact-object.js";
import {
  findCaptureExterns,
  findMonsterExterns,
  findSpriteExterns,
  MAP_SHOWS_SIGNATURE,
} from "./monster-hp.js";
import { MONSTER_HUD_MAP_CALLS } from "./perks-monster-hud.js";
import { prepareSilhouette } from "./silhouette.js";
import { prepareCharts } from "./perks-charts.js";
import {
  findHitSite,
  findMenuSites,
  HOOK,
  MENU,
  type EntryHook,
  type HookSites,
} from "./game-hooks.js";
import { prepareGates } from "./perks-gates.js";
import { findPauseSound, PAUSE_AT, UNPAUSE_AT, type PauseSites, type PauseSound } from "./photo.js";
import {
  codeSegment,
  findAllInSegment,
  findUnique,
  jalsTo,
  jTo,
  jumpTarget,
  luiLwAddress,
  maskCall,
  masked,
  maskImmediates,
  maskWord,
  type Segment,
  word,
  segmentWords,
} from "./mips.js";
import { findTextExterns } from "./hud-text.js";
import { findComradeDespawn, findUnitManager } from "./two-comrades.js";
import { prepareAdded } from "./pact-added.js";
import { prepareInfest } from "./pact-infest.js";
import { findSpawn } from "./overrun.js";
import { findRecovery } from "./pact-rest.js";
import { findVillageRoll } from "./stay-in-bed.js";
import { findSoundExterns } from "./send-all.js";
import { GOAL_MONSTER, readGoals, TYPE_SLAY, type Goal } from "../game/goals.js";
import { isPlayable, questTier } from "../game/tiers.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import { readArmorPieces, pieceName } from "../game/armor.js";
import { capturableMonsters } from "../game/capturable.js";
import { inAll, readMonsterDrops } from "../game/monster-rewards.js";
import { encodePartBreaks, readPartBreaks } from "../game/part-breaks.js";
import { collectRecipeSlots } from "../game/recipes.js";
import { collectWeaponStats } from "../game/weapons.js";
import type { Edits } from "../edits.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { notApplied } from "../report.js";
import { Rng } from "../rng.js";
import { findItemTable, type ItemTable } from "../game/item-table.js";
import {
  ARMOR_BOX_TYPE,
  DELIVERY,
  MELEE_BOX_TYPE,
  type PactQuest,
  RANGED_BOX_TYPE,
  TIED_ITEMS,
  bossParts,
  demandCaps,
  ownParts,
  pactLevels,
  pactPool,
  readItemValues,
  scarceCaps,
  tiedItems,
  trainingTokens,
  type ItemChance,
} from "./pact-pool.js";
import {
  encodeCapturable,
  encodeDrops,
  encodeMapAreas,
  encodePactPool,
  encodePieceMaterials,
  encodeTokens,
} from "./pact-tables.js";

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
  const at = segmentWords(vanillaEboot, segment);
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
  const at = segmentWords(vanillaEboot, segment);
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

/**
 * `rf_pact_pause_fns`: the EBOOT's `pause`, `unpause` and `noPause`, or 0s (the
 * game isn't stopped); then `pause`'s sound calls (`findPauseSound`): the
 * sound's global, `mute` and its argument, `stop` and its, or 0s (the game
 * isn't stopped online).
 */
export function encodePause(pause: PauseSites | null, sound: PauseSound | null = null): Buffer {
  const out = Buffer.alloc(32);
  if (!pause) return out;
  out.writeUInt32LE(pause.paused + PAUSE_AT, 0);
  out.writeUInt32LE(pause.paused + UNPAUSE_AT, 4);
  out.writeUInt32LE(pause.noPause, 8);
  if (!sound) return out;
  out.writeUInt32LE(sound.global, 12);
  out.writeUInt32LE(sound.mute, 16);
  out.writeUInt32LE(sound.muteArg, 20);
  out.writeUInt32LE(sound.stop, 24);
  out.writeUInt32LE(sound.stopArg, 28);
  return out;
}

/**
 * The network state's global (EU 0x08A631A0) and its online word's offset
 * (EU and US 0xF7A57C, JP 0xF7A3BC), as `village-ghosts.ts` (`STATE_LOAD`)
 * reads them: `lui v0, hi; lw a0, lo(v0); addiu v1, zero, 1; lui v0, 0xF8;
 * addu v0, a0, v0; lw v0, lo(v0)`. Other globals are read the same way with
 * other offsets (EU 0x089CC438 + 0x6AF14), so the 1 and the offset's high
 * half are matched as they are, a null in a masked word.
 */
const ONLINE_STATE_SIGNATURE = [
  0x3c020000, // lui v0, hi(net)
  0x8c440000, // lw a0, lo(net)(v0)
  0x24030001, // addiu v1, zero, 1
  0x3c0200f8, // lui v0, hi(online)
  0x00821021, // addu v0, a0, v0
  0x8c420000, // lw v0, lo(online)(v0)
] as const;
/** The signature's words matched as they are; the rest with `maskImmediates`. */
const ONLINE_STATE_EXACT = new Set([2, 3]);

export interface OnlineStateSite {
  net: number;
  online: number;
}

/**
 * The network state's global and online-bit offset, or null where it isn't
 * found. The game checks it in about ten places; one or two read a word
 * beside it (US + 0xF7A574) or were rewritten (FUComplete), so the pair most
 * of them read is the one.
 */
export function findOnlineState(vanillaEboot: Buffer, segment: Segment): OnlineStateSite | null {
  const hits = findAllInSegment(vanillaEboot, segment, ONLINE_STATE_SIGNATURE, (word, k) =>
    ONLINE_STATE_EXACT.has(k) ? word : maskImmediates(word),
  );
  const at = segmentWords(vanillaEboot, segment);
  const sites = hits.map((found) => ({
    net: luiLwAddress(at(found), at(found + 4)),
    online: luiLwAddress(at(found + 12), at(found + 20)),
  }));
  const counts = new Map<string, number>();
  for (const { net, online } of sites)
    counts.set(`${net}:${online}`, (counts.get(`${net}:${online}`) ?? 0) + 1);
  const best = sites.find(({ net, online }) => counts.get(`${net}:${online}`)! * 2 > sites.length);
  return best ?? null;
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
 * How the HUD's update starts (EU 0x0883F280), after its prologue: it does
 * nothing while a cutscene plays, `lui v1, hi; lw v1, lo(v1); lw v1, 0x88(v1);
 * bnez v1, <its end>`. The global (EU 0x09A4F06C) holds the quest's cutscene
 * object, whose `+0x88` is the cutscene playing, or 0 (`CUTSCENE_PLAYING` in
 * `blob/pact-offers.c`).
 */
const CUTSCENE_TEST_AT = 0x10;
const CUTSCENE_TEST = [
  [0x3c030000, 0xffff0000], // lui v1, hi(cutscenes)
  [0x8c630000, 0xffff0000], // lw v1, lo(cutscenes)(v1)
  [0x8c630088, 0xffffffff], // lw v1, 0x88(v1)
  [0x14600000, 0xffff0000], // bnez v1, end
] as const;

/** The global holding the quest's cutscene object, read from the HUD's update; null where it doesn't match. */
export function findCutscenes(
  vanillaEboot: Buffer,
  { segment, hudUpdate }: Pick<HookSites, "segment" | "hudUpdate">,
): number | null {
  const at = segmentWords(vanillaEboot, segment);
  const test = hudUpdate + CUTSCENE_TEST_AT;
  if (!CUTSCENE_TEST.every(([word, mask], k) => (at(test + k * 4) & mask) >>> 0 === word))
    return null;
  return luiLwAddress(at(test), at(test + 4));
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

/**
 * Cloaked's externs and hook 8 calls: the scene's draw and the list global
 * (`prepareSilhouette`), and the map's per-monster test with its three calls.
 * Where any isn't found, `rf_pact_cloak` is 1 and Cloaked isn't offered.
 */
export function findCloakSites(
  vanillaEboot: Buffer,
): { externs: Record<string, number>; calls: LoaderCall[] } | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const scene = prepareSilhouette(vanillaEboot, "off");
  if (typeof scene === "string") return scene;
  const [mapTest] = findUnique(vanillaEboot, segment, [MAP_SHOWS_SIGNATURE]);
  const mapCalls = mapTest == null ? [] : jalsTo(vanillaEboot, segment, mapTest);
  if (mapTest == null || mapCalls.length !== MONSTER_HUD_MAP_CALLS) {
    return "this EBOOT's monster map code doesn't match";
  }
  return {
    externs: {
      rf_pact_cloak: 2,
      rf_pact_ge_list: scene.externs.rf_silhouette_list!,
      rf_pact_scene_draw: scene.externs.rf_silhouette_draw!,
      rf_pact_map_test: mapTest,
    },
    calls: [...scene.calls, ...mapCalls.map((call) => ({ call, target: mapTest }))],
  };
}

/** Cloaked's externs where its code wasn't found: never read, an extern's address just has to be one. */
const NO_CLOAK = {
  rf_pact_cloak: 1,
  rf_pact_ge_list: 1,
  rf_pact_scene_draw: 1,
  rf_pact_map_test: 1,
};

/**
 * The HUD update's step that sets the HUD off this frame (EU 0x0883F580):
 * hud `+0x5DB` is `+0x5DC`, the Options' switch, unless the hunter's `+0x614`
 * bit 0 is set (L held, picking an item), when it stays 0. Then a countdown
 * (hud `+0x577`), and `jal` (its target 0 here) with the HUD.
 */
export const HUD_OFF_WORDS = [
  0x8e220530, 0x8c420614, 0x30420001, 0x0002102b, 0x54400004, 0x92220577, 0x922205dc, 0xa22205db,
  0x92220577, 0x50400004, 0x02202021, 0x2442ffff, 0xa2220577, 0x02202021, 0x0c000000, 0x00000000,
] as const;
const HUD_OFF_CALL = 14;

/**
 * Instinct's hook 8 call: the one right after the HUD update decides whether
 * the HUD shows this frame, before it draws any of it.
 */
export function findInstinctSite(vanillaEboot: Buffer): LoaderCall | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [at] = findUnique(vanillaEboot, segment, [HUD_OFF_WORDS], maskCall);
  if (at == null) return "this EBOOT's HUD update doesn't match";
  const call = at + HUD_OFF_CALL * 4;
  const word = vanillaEboot.readUInt32LE(segment.offset + call - segment.vaddr);
  return { call, target: jumpTarget(word, call) };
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

/** The pact's objects, with the monster boosts (`blob/monsters.c`) and chase (`blob/chase.c`) it registers with. */
export const pactObjects = () => [
  ...decodeObjects(PACT_OBJECTS),
  ...decodeObjects(MONSTERS_OBJECTS),
  ...decodeObjects(CHASE_OBJECTS),
];

/**
 * Whether the quest is to slay small monsters: something none of its large
 * ones is, by its goals (`blob/pact.c`, `slays_small`).
 */
export function slaysSmall(payload: Buffer, quest: ParsedQuest): boolean {
  const goals = readGoals(payload);
  const names = (g: Goal) => (g.flags & GOAL_MONSTER) !== 0;
  if ((quest.header.questType & 0xff) !== TYPE_SLAY || !names(goals[0]!)) return false;
  return !goals.some((g) => names(g) && quest.largeMonsters.some((m) => m.monsterId === g.id));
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
/**
 * The red bar coming back, in the hunter's frame (game_task, EU 0x09A69A20):
 * every 60 frames (15 to 240 with the recovery skills), where the health is
 * under the red bar, `add_health(hunter, n)` through `vtable[0x68]`, n the
 * gap or 1 to 3, whichever is less. Its two calls' return addresses are what
 * Dry lets heal. Masked: 52 words, to the word after the second call.
 */
const DRY_REFILL_SIGNATURE = masked([
  0x3c02089d, 0x8c42c438, 0x7c111e20, 0x9442001c, 0x0043001a, 0x00001010, 0x1440002c, 0x00000000,
  0x8603041c, 0x860202e4, 0x0043082a, 0x10200027, 0x00000000, 0x00621023, 0x7c029620, 0x96020628,
  0x10400003, 0x24110001, 0x26220001, 0x7c028e20, 0x02002021, 0x0e236ba6, 0x24050020, 0x304300ff,
  0x24020001, 0x5462000a, 0x7c121e20, 0x920205fe, 0x28410003, 0x50200004, 0x26220002, 0x26220001,
  0x10000002, 0x7c028e20, 0x7c028e20, 0x7c121e20, 0x7c111620, 0x0062102a, 0x54400008, 0x8e190000,
  0x8e190000, 0x02202821, 0x8f390068, 0x0320f809, 0x02002021, 0x10000005, 0x00000000, 0x02402821,
  0x8f390068, 0x0320f809, 0x02002021, 0x86020442,
]);
/** Where `DRY_REFILL_SIGNATURE`'s two `add_health` calls return to, in bytes from its start. */
export const DRY_REFILL_RETURNS = [45 * 4, 51 * 4] as const;

/**
 * The drain (game_task, EU 0x09A6DD70, `drain(hunter, amount, red)`): what
 * heat, poison and lava take off the hunter, a point or two at a time,
 * through `add_health(hunter, -amount)`, and the faint if none is left. That
 * call's return address (`DRAIN_RETURN`, `blob/pact.c`) is how Glass tells it
 * from a hit. Masked: 27 words.
 */
const DRAIN_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x3c02089d, 0x8c42c438, 0x948301e6, 0x00c08021,
  0x90420028, 0x00621026, 0x2c420001, 0x14400003, 0x00808821, 0x10000040, 0x00001021, 0x8c990000,
  0x7c051620, 0x00021023, 0x8f390068, 0x0320f809, 0x7c022e20, 0x7c101620, 0x50400004, 0x862202e4,
  0x862202e4, 0xa622041c, 0x862202e4,
]);
/** The heat's wait set again (`sh $v0, 0x696($s2)`), three words before its call of the drain. */
const HEAT_WAIT = 0xa6420696;
/** Every 30th frame (`mfhi $v1`), four words before a carried item's call of the drain. */
const CARRY_TICK = 0x00001810;

export interface Drain {
  /** The drain itself (`rf_pact_drain`). */
  target: number;
  /** Its calls for a carried Powderstone or Khezu Whelp and for the heat, through hook 8. */
  calls: LoaderCall[];
  /** Where its four calls return to, for what a faint was; 0 where one isn't told apart. */
  from: { poison: number; carried: number; heat: number; lava: number };
}

/** The drain's frame (`addiu $sp, $sp, -16`; `sw $ra, 0xc($sp)`), where the blob reads its caller. */
const DRAIN_FRAME = [0x27bdfff0, 0xafbf000c] as const;
/** The poison's timer read (`lh $v1, 0x388($s2)`), at most this many words before its call. */
const POISON_TIMER = 0x86430388;
const POISON_REACH = 100;
/** Hot ground's interval (`andi $a0, $s0, 0xffff`), eight words before its call. */
const LAVA_TICK = 0x3204ffff;

/** No call told apart: each faint by the drain is "other". */
const NO_FROM = { poison: 0, carried: 0, heat: 0, lava: 0 };

/**
 * The drain and the two calls of it that Glass skips, or why they can't be
 * had. It has four, in one function: poison's, a carried item's, the heat's
 * and hot ground's (lava).
 */
export function findDrain(gameTask: LoadedOverlay): Drain | string {
  const { reader, loadBase } = gameTask.ovl;
  const code = { offset: 0, vaddr: loadBase, size: reader.buf.length };
  const why = "this game's health drain code doesn't match";
  const [target] = findUnique(reader.buf, code, [DRAIN_SIGNATURE], maskImmediates);
  if (target == null) return why;
  const calls = jalsTo(reader.buf, code, target);
  const at = (vaddr: number) => word(reader.buf, vaddr - loadBase);
  const [poison, carry, heat, lava] = calls;
  if (calls.length !== 4 || at(carry! - 16) !== CARRY_TICK || at(heat! - 12) !== HEAT_WAIT)
    return why;
  // Poison's and hot ground's only tell a faint apart: without them nothing else is lost.
  const framed = DRAIN_FRAME.every((w, k) => at(target + k * 4) === w);
  const poisoned = Array.from({ length: POISON_REACH }, (_, k) => poison! - (k + 1) * 4).some(
    (vaddr) => vaddr >= loadBase && at(vaddr) === POISON_TIMER,
  );
  // Each call returns past its delay slot.
  const from = framed
    ? {
        poison: poisoned ? poison! + 8 : 0,
        carried: carry! + 8,
        heat: heat! + 8,
        lava: at(lava! - 32) === LAVA_TICK ? lava! + 8 : 0,
      }
    : NO_FROM;
  return {
    target,
    calls: [carry!, heat!].map((call) => ({ call, target, overlay: gameTask })),
    from,
  };
}

/**
 * In the per-frame goal check (EU 0x0886E468), an elder dragon's goal (flags
 * `0x18004`): with `0x10000`, `quest_time(quest, 1) / 2` (the limit) must be
 * no less than `quest_time(quest, 0)` (what's left) before the dragon,
 * hurt enough, leaves and the goal is met.
 */
const ELDER_CLOCK_SIGNATURE = [
  0x00a31824, 0x50600000, 0x8e430000, 0x02402021, 0x0c000000, 0x24050000, 0x04410000, 0x00029843,
  0x24420000, 0x00029843, 0x02402021, 0x0c000000, 0x00002821, 0x0262082a,
];
/** The limit's call and the time left's, in words from its start. */
const ELDER_CLOCK = { limit: 4, left: 11 };
/** `addiu $a1, $zero, 1`: the first call's delay slot, the limit. */
const WHICH_LIMIT = 0x24050001;

/** The elder's goal's call for the quest's limit, or why it can't be had. */
export function findElderClock(eboot: Buffer, segment: Segment): LoaderCall | string {
  const why = "this EBOOT's elder dragon goal doesn't match";
  const [start] = findUnique(eboot, segment, [ELDER_CLOCK_SIGNATURE], maskImmediates);
  if (start == null) return why;
  const at = segmentWords(eboot, segment);
  const call = start + ELDER_CLOCK.limit * 4;
  const left = start + ELDER_CLOCK.left * 4;
  const target = jumpTarget(at(call), call);
  if (at(call + 4) !== WHICH_LIMIT || jumpTarget(at(left), left) !== target) return why;
  return { call, target };
}

export interface DryHooks {
  entryHooks: EntryHook[];
  calls: LoaderCall[];
  /** The red bar's refill calls' return addresses, the heals Dry lets through. */
  externs: { rf_pact_refill: number; rf_pact_refill_more: number };
}

/** Dry's externs where its hooks weren't found: never read, an extern's address just has to be one. */
const NO_DRY = { rf_pact_refill: 1, rf_pact_refill_more: 1 };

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
  const at = segmentWords(eboot, segment);
  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const [use, refill] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [DRY_USE_SIGNATURE, DRY_REFILL_SIGNATURE],
    maskImmediates,
  );
  if (use == null) return "this game's item use code doesn't match";
  if (refill == null) return "this game's red health code doesn't match";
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
    externs: {
      rf_pact_refill: refill + DRY_REFILL_RETURNS[0],
      rf_pact_refill_more: refill + DRY_REFILL_RETURNS[1],
    },
  };
}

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

/** The reward pool (`pactPool`), its tokens, and the monsters' drops and quests it was made from, as `edits` leave the disc. */
export function readPactPool(game: GameData, edits: Edits, table: ItemTable, seeded?: Rng) {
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
  const rewardChances: ItemChance[] = [];
  const quests: PactQuest[] = game.quests.flatMap((q) => {
    const tier = questTier(q.parsed);
    if (!tier) return [];
    const payload = edits.questNow(q);
    const now = parseQuest(payload);
    const monsters = now.largeMonsters.flatMap(
      (m) => dropped.get(`${tier.band}:${m.monsterId}`) ?? [],
    );
    for (const { itemId, inAll: chance } of now.rewards.flatMap((t) => inAll(t.items))) {
      rewardChances.push({ band: tier.band, itemId, chance });
    }
    const items = [...monsters, ...now.rewards.flatMap((t) => t.items.map((i) => i.itemId))];
    const tieable = (ids: number[]) => new Set(ids.filter((id) => id > 0 && id < TIED_ITEMS));
    const delivery = (now.header.questType & 0xff) === DELIVERY;
    const points = delivery ? tieable(readGatheringItems(payload, now).items) : new Set<number>();
    const slaying = slaysSmall(payload, now);
    const hunt = !delivery && !slaying;
    const own = new Set(hunt ? monsters.filter((id) => parts.get(tier.band)?.has(id)) : []);
    return [
      {
        ...tier,
        items: tieable(items),
        ...(points.size > 0 && { gathered: points }),
        ...(own.size > 0 && { own }),
        slaying,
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
  const rng = seeded ?? new Rng(WHETSTONE_POOL_SEED);
  const pool = pactPool(
    values,
    equipment,
    rng,
    demand,
    tied,
    quests,
    new Set(drops.map((d) => d.itemId)),
    tokens,
    bossParts(drops),
    scarceCaps(
      drops.map((d) => ({ ...d, chance: d.inAll })),
      rewardChances,
      tiedItems(
        quests.flatMap(({ band, gathered = [] }) =>
          [...gathered].map((itemId) => ({ band, itemId })),
        ),
      ),
    ),
  );
  return { pool, tokens, drops, quests };
}

/**
 * The Hunter's Pact as a code loader feature: its game addresses, and its
 * reward pool and tables read from the disc as `edits` leave it (after a
 * randomizer's shuffles, its items, equipment, recipes and rewards as they
 * left them).
 */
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
      const { pool, tokens, drops, quests } = readPactPool(game, edits, table, options.rng);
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
      // end's despawn of it, which Solo calls itself and then skips at the
      // quest's end; without both Solo isn't offered.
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
      const sound = pause ? findPauseSound(game.eboot!, pause.paused) : null;
      data.rf_pact_pause_fns = encodePause(pause, typeof sound === "string" ? null : sound);
      if (!pause) reports.push(notApplied("Hunter's Pact pause", options.pause as string));
      else if (typeof sound === "string")
        reports.push(notApplied("Hunter's Pact pause online", sound));
      // Whether the quest is online: then the party votes (pact-vote.ts), or without that there are no pacts.
      const onlineState =
        typeof sites === "string" ? null : findOnlineState(game.eboot!, sites.segment);
      data.rf_pact_online_state = encodeOnlineState(onlineState);
      // A vote waits for the quest's opening cutscene, which hides the window.
      const cutscenes = typeof sites === "string" ? null : findCutscenes(game.eboot!, sites);
      data.rf_pact_cutscenes = encodeOptionalFn(cutscenes);
      if (cutscenes === null)
        reports.push(
          notApplied("Hunter's Pact online after a cutscene", "this EBOOT's HUD doesn't match"),
        );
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
      // Glass spares the hunter heat and bombs, by the drain's calls and Dry's hook on the health change; without them, those faint too.
      const drain = typeof dry === "string" ? dry : findDrain(game.gameTask);
      if (typeof drain === "string")
        reports.push(notApplied("Hunter's Pact Glass against heat and bombs", drain));
      // Cloaked's scene draw and map test; without them it isn't offered.
      const cloak = findCloakSites(game.eboot!);
      if (typeof cloak === "string") reports.push(notApplied("Hunter's Pact Cloaked", cloak));
      const cloakCalls = typeof cloak === "string" ? [] : cloak.calls;
      // Instinct with L held; without it, Instinct is still offered, and L shows the HUD.
      const instinct = findInstinctSite(game.eboot!);
      if (typeof instinct === "string")
        reports.push(notApplied("Hunter's Pact Instinct while L is held", instinct));
      // The game's spawn, which lets the Added monster and Infested's small monsters out; without it, neither is offered.
      const spawn = findSpawn(game);
      data.rf_pact_spawn_fn = encodeOptionalFn(typeof spawn === "string" ? null : spawn);
      // The Added monster: the quest loader's hook, the per-frame track call, the quest start's spawn, and the monsters each map takes.
      const added =
        typeof sites === "string"
          ? sites
          : typeof spawn === "string"
            ? spawn
            : prepareAdded(game, edits, sites.segment);
      // Bloodthirst's heal and Clean cuts' bounce: the hunter's hits (hook 7), the site damage numbers take; without it, neither is offered.
      const hit = findHitSite(game.gameSub.ovl.reader.buf, game.gameSub.ovl.loadBase);
      if (typeof hit === "string")
        reports.push(notApplied("Hunter's Pact Bloodthirst and Clean cuts", hit));
      if (typeof added === "string") reports.push(notApplied("Hunter's Pact Added monster", added));
      else Object.assign(data, added.data);
      // Infested: each map's small monster areas, and the game's spawn.
      const infest = typeof spawn === "string" ? spawn : prepareInfest(game, edits);
      if (typeof infest === "string") reports.push(notApplied("Hunter's Pact Infested", infest));
      else Object.assign(data, infest.data);
      // Winded and Exhausted: the hunter's stamina recovery; without it, neither is offered.
      const rest = findRecovery(game.gameTask);
      // The village's roll after a quest, which moves the offers' round on; without it a clear does.
      const village = findVillageRoll(game.gameTask);
      if (typeof village === "string")
        reports.push(notApplied("Hunter's Pact rounds with the village", village));
      const villageCall: LoaderCall[] =
        typeof village === "string"
          ? []
          : [{ call: village.farmCall + 12, target: village.roll, overlay: game.gameTask }];
      // An elder dragon's goal, which Time limit has wait and a failed pact never meets; without it, a hurt one leaves at half the cut limit, or as a pact fails.
      const elder = typeof sites === "string" ? sites : findElderClock(game.eboot!, sites.segment);
      if (typeof elder === "string")
        reports.push(
          notApplied("Hunter's Pact Time limit and failed pacts on elder dragons", elder),
        );
      if (typeof rest === "string")
        reports.push(notApplied("Hunter's Pact Winded and Exhausted", rest));
      return {
        objects: pactObjects(),
        externs: {
          ...found,
          rf_pact_test: options.test ? 2 : 1,
          rf_pact_dry: typeof dry === "string" ? 0 : 1,
          rf_pact_drain: typeof drain === "string" ? 0 : drain.target,
          rf_pact_poison: typeof drain === "string" ? 0 : drain.from.poison,
          rf_pact_carried: typeof drain === "string" ? 0 : drain.from.carried,
          rf_pact_heat: typeof drain === "string" ? 0 : drain.from.heat,
          rf_pact_lava: typeof drain === "string" ? 0 : drain.from.lava,
          rf_pact_thirst: typeof hit === "string" ? 1 : 2,
          rf_pact_rest: typeof rest === "string" ? 0 : rest.target,
          rf_pact_elder_clock: typeof elder === "string" ? 0 : elder.target,
          rf_pact_village_roll: typeof village === "string" ? 0 : village.roll,
          ...(typeof added !== "string" && { rf_pact_default_buf: added.questLoad.defaultBuffer }),
          ...(typeof cloak === "string" ? NO_CLOAK : cloak.externs),
          ...(typeof dry === "string" ? NO_DRY : dry.externs),
          rf_pact_hud_off_set: typeof instinct === "string" ? 1 : instinct.target,
        },
        data,
        ...(typeof dry !== "string" && { entryHooks: dry.entryHooks }),
        ...(typeof hit !== "string" && { hit }),
        ...(typeof added !== "string" && { questLoad: added.questLoad }),
        ...((units !== null ||
          typeof dry !== "string" ||
          cloakCalls.length > 0 ||
          typeof instinct !== "string" ||
          typeof added !== "string" ||
          typeof rest !== "string" ||
          typeof drain !== "string" ||
          typeof elder !== "string" ||
          villageCall.length > 0) && {
          calls: [
            ...(units !== null ? [despawn!] : []),
            ...(typeof dry !== "string" ? dry.calls : []),
            ...cloakCalls,
            ...(typeof instinct !== "string" ? [instinct] : []),
            ...(typeof added !== "string" ? added.calls : []),
            ...(typeof rest !== "string" ? rest.calls : []),
            ...(typeof drain !== "string" ? drain.calls : []),
            ...villageCall,
            ...(typeof elder !== "string" ? [elder] : []),
          ],
        }),
      };
    },
  };
}
