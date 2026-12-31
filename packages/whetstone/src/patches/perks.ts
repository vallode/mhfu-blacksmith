/**
 * Guild perks (`guild.perks`): Guild Points, which the game otherwise only
 * counts towards an award, buy perks that last, on a tree the Guild Hall
 * Felyne keeps in place of her chat. The blob code is `blob/perks.c`, on its
 * calls of hook 8 (the Felyne's talk, the map's check, the reaction
 * handlers' has_skill calls, then each group's) and the pad, HUD, quest
 * frame, quest load, hit and rewards hooks; this finds them and the game's
 * addresses per disc. Each group of perks finds its own (`perks-<group>.ts`):
 * a group whose code isn't on the disc is left out and says why in the
 * report, and the rest go in.
 *
 * What the game does (EU, from live RAM in PPSSPP; the JP (FUC) disc's code
 * matches the signatures below, with the same offsets):
 *
 * - The town's NPC talks run on one `lobby_task` object (EU 0x09B0FFC0).
 *   While a chat NPC (one who only talks) talks, `lobby_task` calls the chat
 *   talk (EU 0x09A95B70) with it once a frame, from one place. The talk
 *   returns 2 to go on and 0 or 3 to end.
 * - On its first frame (`+0x39` 0) the talk sets up: `+0x3B` is the NPC's
 *   talk ID (the NPC's own `+0x480`; the Guild Hall's Felyne is 0x14), and
 *   `+0x39` 1. From then on it shows its pages with the EBOOT's
 *   `show_message(hud, text, progress, kind, flag)` (EU 0x0883095C), whose
 *   `progress` counts the characters typed (-1 shows them all). The box is
 *   22 columns a line and reads `~C` colours and `~B` button icons. The HUD
 *   is a global (EU 0x089CBBEC) the talk loads before its call.
 * - Guild Points are the save's u32 at `+0x696EC`. The Village board reads it
 *   for its elder dragon quests, so perks keep what they spend apart
 *   (`points_spent`, docs/guild-perks.md).
 * - The quest's minimap asks `has_map(_, hunter)` (EBOOT, EU 0x08844654)
 *   from one place (EU 0x08843260) whether to draw: the Map skill (skill
 *   value 0x33 at 0x85) or a Map (item 0x35F) in the pouch.
 * - The reaction handlers ask `has_skill(hunter, skill)` (EBOOT, EU
 *   0x088D6A1C) once per effect: HG Earplug (0x5B), Earplug (0x5A), Windproof
 *   Low (0x82), High (0x83), Dragon (0x84, twice) and Quake Res (0xB5). A
 *   non-zero answer takes the handler's blocked exit. The attacking monster
 *   is at the hunter's `+0x2F4`; its species (emID) is the monster's
 *   `+0x1E8`. The wind handler's 0xD5 check isn't explained, so it's left
 *   alone. An owned Nerve perk answers 1 for its monster and its variants.
 *
 * A test build (`perksBoard`, extern `rf_perks_board` 2) opens a design
 * board at the Felyne instead: the seals in their states, the gates' marks,
 * and a page of fills to find how many the HUD takes; on its chart the
 * gates' progress is made up (`blob/perks.c`).
 */
import { decodeObjects } from "../blob/link.js";
import { PERKS_OBJECTS } from "../blob/perks-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderPlan } from "../loader-plan.js";
import { notApplied, type Report } from "../report.js";
import { type CallGroup, callTrack, type HookCall, type HookSites } from "./game-hooks.js";
import { findTextDraw, findTextExterns, RGBA_SPRITE_TABLE } from "./hud-text.js";
import { findSpriteExterns } from "./monster-hp.js";
import { prepareAcclimation } from "./perks-acclimation.js";
import { MITHRIDATISM_OFF, prepareMithridatism } from "./perks-mithridatism.js";
import { CLIMATE_OFF, prepareClimate } from "./perks-climate.js";
import {
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  masked,
  maskImmediates,
  word,
  segmentOffset,
  segmentWords,
} from "./mips.js";
import { prepareCarvesRewards } from "./perks-carves-rewards.js";
import { CHARTS_OFF, prepareCharts } from "./perks-charts.js";
import { FORTUNE_OFF, prepareFortune } from "./perks-fortune.js";
import { GATHERING_OFF, prepareGathering } from "./perks-gathering.js";
import { SURVEYS_OFF, prepareSurveys } from "./perks-surveys.js";
import { prepareMonsterHud } from "./perks-monster-hud.js";
import { prepareToolsPouch, TOOLS_POUCH_OFF } from "./perks-tools-pouch.js";
import { prepareTacticianItems } from "./perks-tactician-items.js";
import { prepareTacticianMoves } from "./perks-tactician-moves.js";
import { prepareVitals, VITALS_OFF } from "./perks-vitals.js";
import { prepareTacticianGear } from "./perks-tactician-gear.js";
import { prepareMotion } from "./perks-motion.js";
import { findSprintCall } from "./perks-sprint.js";
import { prepareStarter } from "./perks-starter.js";
import { prepareStun } from "./perks-stun.js";
import { prepareApothecary } from "./perks-apothecary.js";
import { BARE_ISLE_OFF, prepareBareIsle } from "./perks-bare-isle.js";
import {
  FELYNE_COMRADE_OFF,
  FELYNE_KITCHEN_OFF,
  prepareFelyne,
  prepareFelyneComrade,
  prepareFelyneKitchen,
} from "./perks-felyne.js";
import { prepareGates } from "./perks-gates.js";
import { prepareKits } from "./perks-kits.js";
import { findSoundExterns } from "./send-all.js";
import { felyneFlingObjects, findFelyneFlingSites } from "./felyne-fling.js";
import { prepareTwoComrades, twoComradesObjects } from "./two-comrades.js";

/** The Guild Hall Felyne's talk ID (`blob/perks.c`'s `FELYNE`). */
export const PERKS_NPC = 0x14;

/** The chat NPC talk (EU 0x09A95B70), every immediate masked. */
export const CHAT_TALK_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x3c02089d, 0x8c43c438, 0x00808021, 0x3c0209a5, 0x90650028,
  0x0e2373af, 0x8c44f0c4, 0x8c4502f4, 0x54a00004, 0x82030039, 0xae000000, 0x10000013, 0x24020003,
  0x24020001, 0x5062000b, 0x02002021, 0x50600003, 0x02002021, 0x1000000c, 0x24020002,
]);
/** The talk's `lb $v1, 0x39($s0)`: its step. */
const CHAT_TALK_STEP = [0x30, 0x82030039] as const;
/** The talk's setup, its `jal` (from its start): it stores the NPC's ID at `+0x3B`. */
const CHAT_TALK_SETUP_CALL = 0x5c;
/** The setup's `lbu $a1, 0x480($a1)` and `sb $v0, 0x3b($s1)`. */
const SETUP_WORDS = [
  [0x20, 0x90a50480],
  [0x3c, 0xa222003b],
] as const;

/** `show_message(hud, text, progress, kind, flag)` (EU 0x0883095C), immediates masked. */
export const SHOW_MESSAGE_SIGNATURE = masked([
  0x27bdffc0, 0xafbf002c, 0xafb60028, 0xafb50024, 0xafb40020, 0xafb3001c, 0xafb20018, 0xafb10014,
  0xafb00010, 0x90820604, 0x00a0a021, 0x00e09821, 0x0100b021, 0x10400003, 0x0080a821, 0x100000de,
  0x2402ffff, 0x24020003, 0x56620005, 0x24020004, 0x24020010, 0xa2a205f0,
]);
/** `show_message`'s store of what it shows: `+0x5F0`. */
const SHOW_MESSAGE_WORDS = [[0x54, 0xa2a205f0]] as const;

/** `has_map(_, hunter)` (EU 0x08844654), immediates masked. */
export const HAS_MAP_SIGNATURE = masked([
  0x27bdfff0, 0x00a02021, 0xafbf000c, 0x0e235ab2, 0x24050033, 0x304200ff, 0x50400004, 0x3c02089d,
  0x38420085, 0x10000005, 0x2c420001, 0x8c44c438, 0x0e215a2b, 0x2405035f, 0x0002102b, 0x8fbf000c,
  0x03e00008, 0x27bd0010,
]);
/** Its `li $a1, 0x33` (the Map skill's value), `xori 0x85` and `li $a1, 0x35F` (the Map). */
const HAS_MAP_WORDS = [
  [0x10, 0x24050033],
  [0x20, 0x38420085],
  [0x34, 0x2405035f],
] as const;

/**
 * The reaction handlers' `jal has_skill(hunter, skill)` calls, four words
 * before each's `jal` to thirteen after, every immediate masked. The skill
 * each asks is checked separately, the window being unique without it. Its
 * answer is 1 if the hunter has the skill that blocks the effect:
 *
 * - HG Earplug (0x5B) and Earplug (0x5A), in the roars' handler (0x16-0x1E).
 * - Wind Low (0x82), Wind High (0x83) and Wind Dragon (0x84, twice), in the
 *   wind handler (reactions 5-7).
 * - Quake Res (0xB5), in the tremor handler (0x13-0x14).
 *
 * The wind handler asks 0xD5 too, after the dragon skill; what it is isn't
 * known, so it's left alone.
 */
export const NERVE_SIGNATURES: readonly (readonly number[])[] = [
  // HG Earplug: the answer branches straight to the handler's blocked exit.
  [
    0x0320f809, 0x24070000, 0x10000000, 0x00000000, 0x0c000000, 0x24050000, 0x30440000, 0x24030000,
    0x50830000, 0x24100000, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000, 0x54830000,
    0x02202021, 0x92230000,
  ],
  // Earplug: the answer goes on to the roar's size check, which blocks the roar.
  [
    0x24100000, 0x10000000, 0x00000000, 0x02202021, 0x0c000000, 0x24050000, 0x30430000, 0x24020000,
    0x50620000, 0x32840000, 0x02202021, 0x0c000000, 0x24050000, 0x30430000, 0x24020000, 0x54620000,
    0x96220000, 0x32840000,
  ],
  // Wind Low: the answer blocks wind reaction 6.
  [
    0x02202021, 0x24100000, 0x10000000, 0x00000000, 0x0c000000, 0x24050000, 0x30440000, 0x24030000,
    0x50830000, 0x24030000, 0x5a800000, 0x92240000, 0x24030000, 0x16430000, 0x00000000, 0x10000000,
    0x24100000, 0x0c000000,
  ],
  // Wind High: the answer branches to the blocked exit.
  [
    0x24020000, 0x52420000, 0x02202021, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000,
    0x50830000, 0x24100000, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000, 0x10830000,
    0x00000000, 0x02202021,
  ],
  // Wind Dragon, the wind handler's first check: the answer branches to the blocked exit.
  [
    0x24030000, 0x50830000, 0x24100000, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000,
    0x10830000, 0x00000000, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000, 0x10830000,
    0x00000000, 0x32940000,
  ],
  // Wind Dragon, the wind handler's second check: the answer branches to the blocked exit.
  [
    0x16430000, 0x00000000, 0x10000000, 0x24100000, 0x0c000000, 0x24050000, 0x30440000, 0x24030000,
    0x50830000, 0x24100000, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000, 0x10830000,
    0x00000000, 0x32830000,
  ],
  // Quake Res: the answer branches straight to the blocked exit.
  [
    0x0320f809, 0x24070000, 0x10000000, 0x00000000, 0x0c000000, 0x24050000, 0x30440000, 0x24030000,
    0x50830000, 0x24100000, 0x02202021, 0x0c000000, 0x24050000, 0x30440000, 0x24030000, 0x54830000,
    0x02202021, 0x24100000,
  ],
];
/** The skill each `NERVE_SIGNATURES` window's call asks. */
export const NERVE_SKILLS = [0x5b, 0x5a, 0x82, 0x83, 0x84, 0x84, 0xb5] as const;
/** Where the window's `jal has_skill` is, in words. */
const NERVE_CALL = 4;

/** How far before a `jal show_message` its `$a0`'s `lw` and `lui` may be. */
const HUD_WINDOW = 8;

/** The global a `jal` at `at` loads its `$a0` from: `lui r, hi` then `lw $a0, lo(r)` before it. */
function argGlobal(buf: Buffer, at: number): number | null {
  for (let lw = at; lw >= Math.max(0, at - HUD_WINDOW * 4); lw -= 4) {
    const l = word(buf, lw);
    if (l >>> 26 !== 0x23 || ((l >>> 16) & 31) !== 4) continue;
    const reg = (l >>> 21) & 31;
    for (let lui = lw - 4; lui >= Math.max(0, lw - HUD_WINDOW * 4); lui -= 4) {
      const u = word(buf, lui);
      if (u >>> 26 === 0x0f && ((u >>> 16) & 31) === reg) return hiLo(u, l);
    }
    return null;
  }
  return null;
}

export interface Perks {
  externs: Record<string, number>;
  /**
   * Its calls of hook 8, a group per track in their order on the disc, each
   * naming the site its blob code knows it by: the chat talk's in
   * `lobby_task`, the map draw's `has_map` and the reaction handlers'
   * `has_skill` calls (`rf_perks_site`), the carves-rewards track's
   * `register_spot` calls, then the other tracks'. A track that isn't in has
   * no calls, and its site is `NO_SITE`.
   */
  calls: CallGroup[];
  /** Whether the gathering track went in (its gather cue's art goes in with it). */
  gathering: boolean;
  /** Whether Second Comrade went in (its code is linked only then). */
  comrades: boolean;
  /** Whether Cat Overboard went in (its code is linked only then). */
  felyneFling: boolean;
  /** Tables the blob needs per disc (the carves-rewards pointer table). */
  data?: Record<string, Buffer>;
  /** Why a track's code wasn't found on this disc, for the report. */
  notes: string[];
  /** Whether Out-of-reach carves (`rewards.carveRescue`) goes in with the perks. */
  carveRescue?: boolean;
}

/**
 * The perks' calls and externs, or why they can't be found. `discEboot` is
 * the EBOOT as the disc gets it, for what the perks put back as the disc has it.
 */
export function preparePerks(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  sites: HookSites,
  discEboot: Buffer = vanillaEboot,
): Perks | string {
  const mismatch = "this game's town talk code doesn't match";
  const { reader, loadBase: base } = lobbyTask.ovl;
  const lobby = reader.buf;
  const lobbyCode = { offset: 0, vaddr: base, size: lobby.length };
  const [talk] = findUnique(lobby, lobbyCode, [CHAT_TALK_SIGNATURE], maskImmediates);
  if (talk == null) return mismatch;
  const start = talk - base;
  if (word(lobby, start + CHAT_TALK_STEP[0]) !== CHAT_TALK_STEP[1]) return mismatch;
  const setupCall = word(lobby, start + CHAT_TALK_SETUP_CALL);
  if (setupCall >>> 26 !== 0x03) return mismatch;
  const setup = jumpTarget(setupCall, talk + CHAT_TALK_SETUP_CALL) - base;
  if (setup < 0 || setup + 0x40 > lobby.length) return mismatch;
  if (SETUP_WORDS.some(([at, w]) => word(lobby, setup + at) !== w)) return mismatch;
  const talkCalls = jalsTo(lobby, lobbyCode, talk);
  if (talkCalls.length !== 1) return mismatch;

  const { segment } = sites;
  const offsetOf = segmentOffset(segment);
  const [showMessage, hasMap] = findUnique(
    vanillaEboot,
    segment,
    [SHOW_MESSAGE_SIGNATURE, HAS_MAP_SIGNATURE],
    maskImmediates,
  );
  if (showMessage == null) return "this EBOOT's message code doesn't match";
  if (SHOW_MESSAGE_WORDS.some(([at, w]) => word(vanillaEboot, offsetOf(showMessage) + at) !== w)) {
    return "this EBOOT's message code doesn't match";
  }
  if (
    hasMap == null ||
    HAS_MAP_WORDS.some(([at, w]) => word(vanillaEboot, offsetOf(hasMap) + at) !== w)
  ) {
    return "this EBOOT's map check doesn't match";
  }
  const mapCalls = jalsTo(vanillaEboot, segment, hasMap);
  if (mapCalls.length !== 1) return "this EBOOT's map check doesn't match";

  const game = gameTask.ovl.reader.buf;
  const gameBase = gameTask.ovl.loadBase;
  const nerve = findUnique(
    game,
    { offset: 0, vaddr: gameBase, size: game.length },
    NERVE_SIGNATURES,
    maskImmediates,
  );
  const nerveMismatch = "this game's roar, wind and tremor code doesn't match";
  if (nerve.some((site) => site == null)) return nerveMismatch;
  const hasSkill = jumpTarget(
    word(game, nerve[0]! - gameBase + NERVE_CALL * 4),
    nerve[0]! + NERVE_CALL * 4,
  );
  const nerveCalls: HookCall[] = [];
  for (const [k, site] of nerve.entries()) {
    const call = site! + NERVE_CALL * 4;
    const at = call - gameBase;
    if (word(game, at) >>> 26 !== 0x03) return nerveMismatch;
    if (jumpTarget(word(game, at), call) !== hasSkill) return nerveMismatch;
    if (word(game, at + 4) !== ((0x09 << 26) | (5 << 16) | NERVE_SKILLS[k]!)) return nerveMismatch;
    nerveCalls.push({ call, target: hasSkill, overlay: gameTask });
  }

  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const textDraw = findTextDraw(vanillaEboot, segment);
  if (typeof textDraw === "string") return textDraw;
  const sound = findSoundExterns(vanillaEboot, segment);
  if (typeof sound === "string") return sound;
  const sprites = findSpriteExterns(vanillaEboot, segment) ?? {
    rf_hud_sprite: 0,
    rf_hud_sprites: 0,
  };

  // The HUD: what `lobby_task` loads `$a0` from before its calls to `show_message`.
  const huds = new Map<number, number>();
  for (const call of jalsTo(lobby, lobbyCode, showMessage)) {
    // The `lw` may be in the delay slot.
    const hud = argGlobal(lobby, call - base + 4);
    if (hud != null) huds.set(hud, (huds.get(hud) ?? 0) + 1);
  }
  const [[hud, uses] = [0, 0]] = [...huds].sort((a, b) => b[1] - a[1]);
  if (uses < 2) return mismatch;

  const externs: Record<string, number> = {
    ...text,
    ...sound,
    ...sprites,
    rf_text_draw: textDraw,
    rf_chat_talk: talk,
    rf_show_message: showMessage,
    rf_town_hud: hud,
  };
  // The gather cue fades its sprites with the item icon's coloured routine, on the stretched one's
  // sheet; drawn from any other table, the cue's sprite indexes would be wrong.
  const rgba = text.rf_hud_sprite_rgba;
  if (rgba !== undefined) {
    const at = segmentWords(vanillaEboot, segment);
    const [lui, addiu] = RGBA_SPRITE_TABLE;
    if (hiLo(at(rgba + lui), at(rgba + addiu)) !== sprites.rf_hud_sprites) {
      delete externs.rf_hud_sprite_rgba;
    }
  }
  const calls: HookCall[] = [
    { call: talkCalls[0]!, target: talk, overlay: lobbyTask },
    { call: mapCalls[0]!, target: hasMap },
    ...nerveCalls,
  ];
  const notes: string[] = [];

  // The area Charts answer the map's call above; without them the game's check still runs.
  const charts = prepareCharts(vanillaEboot, sites);
  if (typeof charts === "string") {
    notes.push(`The area Charts and the Chart Room aren't in: ${charts}.`);
    Object.assign(externs, CHARTS_OFF);
  } else {
    Object.assign(externs, charts.externs);
  }

  // The Bestiary's Sighting, Tracks and Captor: extra code, so a disc without it keeps the tree.
  const monsterHud = prepareMonsterHud(vanillaEboot, segment);
  const monsterHudCalls = typeof monsterHud === "string" ? [] : monsterHud.calls;
  if (typeof monsterHud === "string") {
    notes.push(`The Bestiary's Sighting, Tracks and Captor aren't in: ${monsterHud}.`);
    externs.rf_perks_monster_hud = 0;
  } else {
    Object.assign(externs, monsterHud.externs);
  }

  // The Vitals gauges: drawn on the HUD hook, so no calls.
  const vitals = prepareVitals(
    vanillaEboot,
    segment,
    sites.gauges,
    gameTask.ovl.reader.buf,
    gameTask.ovl,
  );
  const vitalsCalls = typeof vitals === "string" ? [] : vitals.calls;
  if (typeof vitals === "string") {
    notes.push(`The Vitals gauges, At Ease and Sprint aren't in: ${vitals}.`);
    Object.assign(externs, VITALS_OFF);
  } else {
    Object.assign(externs, vitals.externs);
  }

  // The area Surveys: marks on the minimap of an owned Survey's map.
  const surveys = prepareSurveys(vanillaEboot, gameTask, segment, hasMap);
  const surveysCalls = typeof surveys === "string" ? [] : surveys.calls;
  if (typeof surveys === "string") {
    notes.push(`The area Surveys aren't in: ${surveys}.`);
    Object.assign(externs, SURVEYS_OFF);
  } else {
    Object.assign(externs, surveys.externs);
  }

  // The Trophy perks: one more carve, added before the game registers the spot.
  const carves = prepareCarvesRewards(vanillaEboot, segment, gameTask, gameSub);
  const carvesCalls: HookCall[] = [];
  let carvesData: Record<string, Buffer> | undefined;
  if (typeof carves === "string") {
    notes.push(`The Trophy perks aren't in: ${carves}.`);
    externs.rf_perks_carves_rewards = 0;
    externs.rf_perks_spoils_spots = 0;
  } else {
    Object.assign(externs, carves.externs, { rf_perks_carves_rewards: 1 });
    carvesCalls.push(...carves.calls);
    carvesData = carves.data;
  }

  // The Fortune perks and the four Hoards.
  const fortune = prepareFortune(vanillaEboot, segment, gameTask, gameSub);
  const fortuneCalls = typeof fortune === "string" ? [] : fortune.calls;
  let fortuneData: Record<string, Buffer> | undefined;
  if (typeof fortune === "string") {
    notes.push(`The Fortune perks and the elders' Hoards aren't in: ${fortune}.`);
    Object.assign(externs, FORTUNE_OFF);
  } else {
    Object.assign(externs, fortune.externs, { rf_perks_fortune: 1 });
    fortuneData = fortune.data;
  }

  // Master Surveyor and the Forager tree: gathering points refill, hand gathers improve.
  const gathering = prepareGathering(vanillaEboot, gameTask, segment);
  const gatheringCalls = typeof gathering === "string" ? [] : gathering.calls;
  if (typeof gathering === "string") {
    notes.push(
      `The gathering perks (Master Surveyor and the Forager tree) and the Gathering icon are left out: ${gathering}.`,
    );
    Object.assign(externs, GATHERING_OFF);
  } else {
    externs.rf_perks_gathering = 1;
    Object.assign(externs, gathering.externs);
    notes.push(...gathering.notes);
    if (typeof vitals === "string") {
      notes.push("The Gathering icon shows without its background and □ button.");
    }
  }

  // The Field Pouch's stacks, paint and sturdier tools.
  const tools = prepareToolsPouch(vanillaEboot, gameTask, discEboot);
  const toolsPouch: HookCall[] = [];
  let toolsData: Record<string, Buffer> | undefined;
  if (typeof tools === "string") {
    notes.push(`The Field Pouch's stacks and paint aren't in on this image: ${tools}.`);
    Object.assign(externs, TOOLS_POUCH_OFF);
  } else {
    Object.assign(externs, tools.externs);
    toolsPouch.push(...tools.calls);
    toolsData = tools.data;
    if (tools.note) notes.push(tools.note);
  }

  // The climate Natives: Heat Cancel and Cold Elimination on their map.
  const climate = prepareClimate(vanillaEboot, gameTask, gameSub, segment, hasSkill);
  const climateCalls = typeof climate === "string" ? [] : climate.calls;
  if (typeof climate === "string") {
    notes.push(
      `The climate perks (Desert, Volcano and Snowy Mountains Native) aren't in: ${climate}.`,
    );
    Object.assign(externs, CLIMATE_OFF);
  } else {
    Object.assign(externs, climate.externs);
  }

  // The Tactician's combines and Demolitionist's barrel bombs: each goes in when found.
  const items = prepareTacticianItems(vanillaEboot, gameTask, sites);
  Object.assign(externs, items.externs);
  notes.push(...items.notes);

  // Provoker, Hold the Line and Long Roll.
  const moves = prepareTacticianMoves(vanillaEboot, gameTask, gameSub, hasSkill);
  const tacticianMoves = typeof moves === "string" ? [] : moves.calls;
  if (typeof moves === "string") {
    notes.push(`Provoker, Hold the Line and Long Roll aren't in: ${moves}.`);
    Object.assign(externs, {
      rf_perks_tactician: 0,
      rf_perks_tactician_calls: 0,
      rf_perks_monsters: 0,
      rf_perks_em_chunks: 0,
      rf_perks_camera: 0,
    });
  } else {
    Object.assign(externs, moves.externs, { rf_perks_tactician_calls: moves.calls.length });
  }

  // Desert, Volcano and Snowy Mountains Acclimation: their drinks last twice as long.
  const acclimation = prepareAcclimation(vanillaEboot, gameTask);
  const acclimationCalls = typeof acclimation === "string" ? [] : acclimation.calls;
  if (typeof acclimation === "string") {
    notes.push(`The Acclimation perks aren't in: ${acclimation}.`);
    Object.assign(externs, { rf_perks_acclimation: 0, rf_perks_acclimation_stage: 0 });
  } else {
    Object.assign(externs, acclimation.externs);
  }

  // Mithridatism: Poison Negated in the Swamp.
  const mithridatism = prepareMithridatism(vanillaEboot, gameTask, gameSub, sites, hasSkill);
  const mithridatismCalls = typeof mithridatism === "string" ? [] : mithridatism.calls;
  if (typeof mithridatism === "string") {
    notes.push(`Mithridatism isn't in: ${mithridatism}.`);
    Object.assign(externs, MITHRIDATISM_OFF);
  } else {
    Object.assign(externs, mithridatism.externs);
  }

  // Iron Skull and Wyvern Skull: the stun it takes to get dizzy.
  const stun = prepareStun(gameTask);
  if (typeof stun === "string") notes.push(`Iron Skull and Wyvern Skull aren't in: ${stun}.`);

  // Weighted Knives, Remote Detonation and Quick Trapper.
  const gear = prepareTacticianGear(vanillaEboot, gameTask, gameSub, hasSkill, segment);
  const tacticianGear = typeof gear === "string" ? [] : gear.calls;
  if (typeof gear === "string") {
    notes.push(
      `The tactician's gear (Weighted Knives, Remote Detonation and Quick Trapper) isn't in: ${gear}.`,
    );
    Object.assign(externs, {
      rf_perks_tactician_gear: 0,
      rf_perks_tactician_gear_quick: 0,
      rf_perks_tactician_gear_knives: 0,
      rf_perks_tactician_gear_bombs: 0,
      rf_perks_tactician_gear_bomb_manager: 0,
      rf_perks_tactician_gear_camera: 0,
      rf_perks_tactician_gear_calls: 0,
    });
  } else {
    Object.assign(externs, gear.externs);
  }

  // The Lores and Forager: quicker carving and hand gathers.
  const motion = prepareMotion(vanillaEboot, segment, gameTask, gameSub, hasSkill);
  const motionCalls = typeof motion === "string" ? [] : motion.calls;
  if (typeof motion === "string") {
    notes.push(`The Lores and Forager aren't in: ${motion}.`);
    Object.assign(externs, {
      rf_perks_motion: 0,
      rf_perks_motion_find_spot: 0,
      rf_perks_motion_run: 0,
      rf_perks_motion_camera: 0,
      rf_perks_motion_hunter: 0,
    });
  } else {
    Object.assign(externs, motion.externs);
    notes.push(...motion.notes);
  }

  // Sprint: holding R while no large monster has spotted you sprints.
  const sprint = findSprintCall(gameTask);
  const sprintCalls = typeof sprint === "string" ? [] : [sprint];
  if (typeof sprint === "string") {
    notes.push(`Sprint isn't in: ${sprint}.`);
    externs.rf_perks_sprint = 0;
  } else {
    externs.rf_perks_sprint = 1;
  }

  // The starter perks' Pack Mule: the carry drain's stamina calls.
  const starter = prepareStarter(gameTask);
  if (typeof starter === "string") notes.push(`Pack Mule isn't in: ${starter}.`);
  Object.assign(externs, typeof starter === "string" ? { rf_perks_starter: 0 } : starter.externs);

  // The Apothecary: the flex after drinking.
  const apothecary = prepareApothecary(gameTask, hasSkill);
  if (typeof apothecary === "string") notes.push(`The Apothecary isn't in: ${apothecary}.`);
  Object.assign(
    externs,
    typeof apothecary === "string"
      ? {
          rf_perks_apothecary: 0,
          rf_perks_apothecary_end: 0,
          rf_perks_apothecary_state: 0,
          rf_perks_apothecary_rate: 0,
        }
      : apothecary.externs,
  );

  // The Bare Isle: skills with no armor on.
  const bare = prepareBareIsle(vanillaEboot, gameTask, sites);
  const bareIsle = typeof bare === "string" ? [] : bare.calls;
  if (typeof bare === "string") notes.push(`The Bare Isle perks aren't in: ${bare}.`);
  Object.assign(externs, typeof bare === "string" ? BARE_ISLE_OFF : bare.externs);

  // The Felyne island: the first part's three calls, then the comrade's three and the Kitchen's
  // two, each part only when its code was found (the blob counts its sites in that order).
  const felyne: HookCall[] = [];
  const felyneData: Record<string, Buffer> = {};
  const first = prepareFelyne(gameTask, gameSub, hasSkill);
  if (typeof first === "string") {
    notes.push(`The Felyne perks aren't in: ${first}.`);
    externs.rf_perks_felyne = 0;
  } else {
    Object.assign(externs, first.externs, { rf_perks_felyne: 1 });
    felyne.push(...first.calls);
  }
  const felyneComrade = prepareFelyneComrade(vanillaEboot, gameTask, gameSub);
  if (typeof felyneComrade === "string") {
    notes.push(`The Felyne comrade perks aren't in: ${felyneComrade}.`);
    Object.assign(externs, FELYNE_COMRADE_OFF);
  } else {
    Object.assign(externs, felyneComrade.externs);
    felyne.push(...felyneComrade.calls);
    Object.assign(felyneData, felyneComrade.data);
  }
  const kitchen = prepareFelyneKitchen(gameTask, gameSub);
  if (typeof kitchen === "string") {
    notes.push(`The Felyne Kitchen perks aren't in: ${kitchen}.`);
    Object.assign(externs, FELYNE_KITCHEN_OFF);
  } else {
    Object.assign(externs, kitchen.externs);
    felyne.push(...kitchen.calls);
    Object.assign(felyneData, kitchen.data);
  }

  // Second Comrade: two Felyne Comrades on a quest. Its code is linked only when found.
  const comrades = prepareTwoComrades({
    eboot: vanillaEboot,
    lobbyTask,
    gameTask,
    gameSub,
  });
  if (typeof comrades === "string") notes.push(`Second Comrade isn't in: ${comrades}.`);
  else Object.assign(externs, comrades.externs);

  // Cat Overboard: a hit launches the Comrade. Its code is linked only when found.
  const fling = findFelyneFlingSites(gameTask, sites);
  if (typeof fling === "string") notes.push(`Cat Overboard isn't in: ${fling}.`);
  else Object.assign(externs, fling.externs);

  // The kits: the gather button at a mining or bug point, and the gates' tool/gather counts.
  const kits = prepareKits(vanillaEboot, gameTask);
  const kitsCalls = typeof kits === "string" ? [] : kits.calls;
  if (typeof kits === "string") {
    notes.push(`The gathering kits aren't in: ${kits}.`);
    Object.assign(externs, { rf_perks_kits: 0, rf_perks_kits_pouch: 0 });
  } else {
    Object.assign(externs, kits.externs);
  }

  // The gates' progress: the game's cleared-quest test; without it the gates stay at zero
  // off the design board.
  const gates = prepareGates(vanillaEboot);
  if (typeof gates === "string") {
    notes.push(`The gates' progress isn't counted: ${gates}.`);
    Object.assign(externs, { rf_perks_gates: 0, rf_gates_cleared: 0 });
  } else {
    Object.assign(externs, gates.externs, { rf_perks_gates: 1 });
  }

  return {
    externs,
    // In this order on every disc: the blob knows each track's calls from its site on.
    calls: [
      callTrack("rf_perks_site", calls),
      callTrack("rf_perks_carves_rewards_site", carvesCalls),
      callTrack("rf_perks_monster_hud_site", monsterHudCalls),
      callTrack("rf_perks_gathering_site", gatheringCalls),
      callTrack("rf_perks_tools_pouch_site", toolsPouch),
      callTrack("rf_perks_felyne_site", felyne),
      callTrack("rf_perks_bare_isle_site", bareIsle),
      callTrack("rf_perks_tactician_site", tacticianMoves),
      callTrack("rf_perks_vitals_site", vitalsCalls),
      // Tactician's and Demolitionist's calls each have a site of their own too.
      callTrack("rf_perks_tactician_items_site", items.calls),
      callTrack("rf_perks_kits_site", kitsCalls),
      // The Fortune perks' carve and capture/break calls, and the Hoards'.
      callTrack("rf_perks_fortune_site", fortuneCalls),
      callTrack("rf_perks_surveys_site", surveysCalls),
      callTrack("rf_perks_acclimation_site", acclimationCalls),
      callTrack("rf_perks_mithridatism_site", mithridatismCalls),
      callTrack("rf_perks_climate_site", climateCalls),
      callTrack("rf_perks_tactician_gear_site", tacticianGear),
      callTrack("rf_perks_motion_site", motionCalls),
      callTrack("rf_perks_sprint_site", sprintCalls),
      callTrack("rf_perks_starter_site", typeof starter === "string" ? [] : starter.calls),
      callTrack("rf_perks_apothecary_site", typeof apothecary === "string" ? [] : apothecary.calls),
      callTrack("rf_comrades_site", typeof comrades === "string" ? [] : comrades.calls),
      { calls: typeof comrades === "string" ? [] : [comrades.town], share: "address" },
      // felyne-fling.c knows its call by its target.
      { calls: typeof fling === "string" ? [] : fling.calls, share: "address" },
    ],
    gathering: gatheringCalls.length > 0,
    comrades: typeof comrades !== "string" && comrades.calls.length > 0,
    felyneFling: typeof fling !== "string",
    data: {
      ...carvesData,
      ...fortuneData,
      ...toolsData,
      ...(typeof stun === "string" ? {} : stun.data),
      ...(typeof motion === "string" ? {} : motion.data),
      ...felyneData,
    },
    notes,
  };
}

export const perksObjects = () => decodeObjects(PERKS_OBJECTS);

export const perksReport = (notes: readonly string[] = []): Report => ({
  title: "Guild perks",
  notes: [
    "The Guild Hall Felyne shows the tree of perks Guild Points buy for good, in place of her chat, opened by hunting each monster, questing in each area and more. All are in; a monster's island shows once that monster is first hunted.",
    ...notes,
  ],
  lines: [],
  summary: "Guild perks: the tree of perks Guild Points will buy",
});

/** `rewards.carveRescue`'s title. It rides on Victory Spoils' spot tracking (`blob/perks-spoils.c`). */
export const CARVE_RESCUE = "Out-of-reach carves";

/** 1 when the blob can rescue carves: the carve spots and the Fortune perks' reward lists were found. */
export const carveRescue = (externs: Record<string, number>): number =>
  externs.rf_perks_fortune === 1 && externs.rf_perks_spoils_spots ? 1 : 0;

/**
 * Why Out-of-reach carves can't go in, or null if it can: it needs the Guild perks on (`perksOn`)
 * and prepared (`perks`: their externs, why they weren't found, or undefined if never prepared).
 */
export function carveRescueMissing(
  perksOn: boolean,
  perks: { externs: Record<string, number> } | string | undefined,
): string | null {
  if (!perksOn) return "it goes in with the Guild perks, which are off";
  if (perks === undefined || typeof perks === "string") {
    return "it goes in with the Guild perks, which aren't in";
  }
  if (!carveRescue(perks.externs)) return "this game's carve spots or reward lists weren't found";
  return null;
}

/** Guild perks: calls of the menu's hook, so they go in (and out) with them. */
export function prepareGuildPerks(plan: LoaderPlan) {
  const { game, edits, settings, options } = plan.context;
  const rescueWanted = settings["rewards.carveRescue"];
  const rescueMissing = (perks: { externs: Record<string, number> } | string | undefined) => {
    const why = rescueWanted ? carveRescueMissing(settings["guild.perks"], perks) : null;
    if (why) plan.reports.push(notApplied(CARVE_RESCUE, why));
    return rescueWanted && !why;
  };
  if (!plan.menus || !settings["guild.perks"] || typeof plan.sites === "string") {
    rescueMissing(undefined);
    return;
  }
  // The EBOOT as the disc gets it: the stack perks put its carry limits back, randomfu's too.
  const found = preparePerks(
    game.eboot!,
    game.lobbyTask,
    game.gameTask,
    game.gameSub,
    plan.sites,
    edits.eboot(),
  );
  if (typeof found === "string") {
    plan.reports.push(notApplied("Guild perks", found));
    rescueMissing(found);
    return;
  }
  plan.optional.push(...perksObjects());
  if (found.comrades) plan.optional.push(...twoComradesObjects());
  if (found.felyneFling) plan.optional.push(...felyneFlingObjects());
  found.carveRescue = rescueMissing(found);
  if (found.carveRescue) {
    found.notes.push(
      `${CARVE_RESCUE}: a large monster's carves the hunter never came close enough to take are added to a cleared quest's rewards.`,
    );
  }
  Object.assign(plan.externs, found.externs, {
    rf_perks_board: options.perksBoard ? 2 : 1,
    rf_gathering_cue_mode: settings["hud.gatherIcon"] ? 2 : 1,
    rf_perks_spoils_rescue: found.carveRescue ? 1 : 0,
  });
  Object.assign(plan.data, found.data ?? {});
  plan.perks = found;
}
