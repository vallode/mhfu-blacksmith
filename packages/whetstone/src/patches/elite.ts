/**
 * Elite monsters (`elites.enabled`): now and then a large monster in a quest is a
 * stronger version of itself, and its quest pays more. Blob code
 * (`blob/elite.c`) runs on the shared monster boosts (`blob/monsters.c`, on
 * the code loader's quest frame hook), which scale its health and attack;
 * the rest it writes into the game's own per-monster state.
 *
 * Whether a monster is an elite is a roll made from its quest's ID, its spawn
 * record's place among the quest's (the same on every disc, as its offset in the
 * file isn't), how many of that record are left (a kill
 * counts them down) and a round kept in the save, which moves on when the hunter sleeps or a quest ends. The quest counter's card makes
 * the same rolls from a table of each quest's large monster records
 * (`eliteQuests`), so it can show a faint purple band behind the name of a
 * quest that has an elite, and be right. Online, a party's quest rolls in the
 * round of the hunter who posted it, which the discs tell each other
 * (`blob/elite-share.c`), so everyone in it meets the same elites, and the
 * Quest Board's page of it has the band too.
 *
 * What the game does (found on the EU disc, the same offsets on JP):
 *
 * - A monster's attack multiplier, the quest's stat row times its rage
 *   multiplier, is cached at `+0x380` (f32; defense at `+0x384`). The game
 *   writes it at spawn, when rage starts and when rage ends, and its hits
 *   read it. The shared boosts multiply it again each time it changes.
 * - Rage: the species' parameters hang off its `game_task` table entry
 *   (`+0x1AC`, 0 for monsters that don't enrage): a meter threshold (s16),
 *   the rage's length in frames (s16), speed, attack and defense multipliers,
 *   and the meter's gain by health left. A monster copies the threshold to
 *   `+0x570` when it's set up, fills its meter at `+0x56E`, and when it's
 *   full starts rage: bit `0x20` of `+0x638`, `+0x56C` frames left.
 * - Pauses: an elite stands in its idle between moves at most
 *   `ELITE_IDLE_FRAMES`, through the shared monster boosts
 *   (`src/patches/aggression.ts` says how).
 * - Speed: each frame a monster runs its animations at
 *   `2 × speed (+0x4B0) × (100 + +0x769) / 100`. Moves set `+0x769` (u8)
 *   for themselves and a change of move clears it; the blob sets it when 0. It
 *   waits for the move's first step, so no moment of the move is skipped
 *   (`blob/monster-pace.h`).
 *   Past a move's last hit, and through a turn, it's at least
 *   `ELITE_TAIL_SPEED` (the shared monster boosts again).
 * - Size: `+0x274` (u16) is the size in percent and a `game_task` function
 *   scales the model (`+0x220`…) from it and the base scale at `+0x270`.
 *   The game itself grows a monster this way mid-quest. The quest's size
 *   record (what the Guild Card takes) is separate and left alone.
 * - Colour: each monster has its own copy of its model's materials, 16
 *   bytes each from the pointer at `+0x58` to the one at `+0x5C`: diffuse
 *   RGB, alpha, ambient RGB, then the texture. The EBOOT's model renderer
 *   sets each mesh's GE material from it every frame, so the blob tints an
 *   elite there and no other monster changes.
 * - The quest state (behind a global) counts the time left down at `+0x10`,
 *   which only rises when a new quest starts, and points at the quest file
 *   in memory (`+0x50`) and its reward tables (`+0x5C`). The reward screen
 *   rolls the main table (kind `0x8000`) as many times as its byte `+3`
 *   says (Luck skills add more), picking items by weight; the zenny and
 *   points come from the file's header (`+0x54`, `+0x3C`).
 * - Area changes: the route op (EU 0x09AB8D48) keeps its mode in `+0x506`
 *   (2 stepping, 3 an explicit area, 0xA the target hunter's area) and the
 *   area it names in `+0x504` and `+0x508`; mode 3 also sets the walk's
 *   destination `+0x2E0` and clears `+0x540`. The step op (0x09AB94D0) walks
 *   there through the neighbouring areas (0x09ACFFD0). An engaged monster
 *   walks off to an area of its own and doesn't follow the hunter (watched
 *   live), so an elite is given the hunter's area (`chase` in `blob/elite.c`, `chase.ts`),
 *   except Base Camp, the map's first stage (game_sub's stage lists, as the
 *   Chart Room reads them: `src/patches/perks-charts.ts`).
 * - The game's random numbers come from an EBOOT function `(object, k)`
 *   that steps the u16 state `k` of an object behind a global. The blob
 *   reads streams 0 and 1 to stir its own generator, without stepping them.
 *
 * Everything is found by code signatures, which match the EU and JP (FUC)
 * discs.
 */
import { OVL_HEADER_SIZE, type OvlFile } from "mhfu-extract/src/container/ovl.js";
import { questHub } from "mhfu-extract/src/emit/quests.js";
import { CHASE_OBJECTS } from "../blob/chase-object.js";
import { ELITE_OBJECTS } from "../blob/elite-object.js";
import { ELITE_SHARE_OBJECTS } from "../blob/elite-share-object.js";
import { decodeObjects } from "../blob/link.js";
import { MONSTERS_OBJECTS } from "../blob/monsters-object.js";
import type { LoaderPlan } from "../loader-plan.js";
import { notApplied } from "../report.js";
import { ELITE_IDLE_FRAMES, idleCapProblem, tailSpeedProblem } from "./aggression.js";
import type { Edits } from "../edits.js";
import type { GameData, LoadedQuest } from "../game/load.js";
import { readSpawns } from "../game/spawns.js";
import { findTextExterns } from "./hud-text.js";
import { findNetManager } from "./hall-marks.js";
import { findKeyQuestSites } from "./key-quests.js";
import { findCaptureExterns, findMonsterExterns } from "./monster-hp.js";
import { findRendererGlobal } from "./hitboxes.js";
import type { HookCall } from "./game-hooks.js";
import {
  findAll,
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  type Segment,
  word,
} from "./mips.js";
import { findGhostNet, netExterns, netShareObjects } from "./village-ghosts.js";

/**
 * The game's `rand(object, k)` (EU 0x088900C4): `sll v0,a1,1; lui at,hi;
 * addu v0,v0,a0; ori at,at,lo; addu a0,v0,at; lhu v1,0(a0)`. `null` words
 * are the `lui` and `ori` that hold the streams' offset.
 */
export const RAND_SIGNATURE = [0x00051040, null, 0x00441021, null, 0x00412021, 0x94830000];
const RAND_LUI = 0x3c010000;
const RAND_ORI = 0x34210000;

/**
 * In `game_task`'s HP function: `lui v0,hi; lw v0,lo(v0); lb v0,0x116(v0)`,
 * the quest state's stat table, through the global that holds it.
 */
const QUEST_STATE_WORDS = [0x3c020000, 0x8c420000, 0x80420116];
const QUEST_STATE_MASKS = [0xffff0000, 0xffff0000, 0xffffffff];

/** `game_task`'s size function (EU 0x09AC7668), exactly: `lhu v1,0x274(a0)` and the float maths. */
export const APPLY_SIZE_SIGNATURE = [
  0x94830274, 0x04620004, 0x00032842, 0x44830000, 0x10000006, 0x46800060, 0x30630001, 0x00a32825,
  0x44850000, 0x46800060, 0x46010840, 0x3c0342c8, 0x44830000, 0x46000843, 0xc4800270, 0x46010002,
];

/** The blob's externs for elites, or why they can't be found. */
export function findEliteExterns(
  vanillaEboot: Buffer,
  segment: Segment,
  ovl: OvlFile,
  chance: number,
): Record<string, number> | string {
  const end = segment.offset + segment.size;
  const rands = findAll(vanillaEboot, RAND_SIGNATURE, segment.offset, end).filter(
    (at) =>
      (word(vanillaEboot, at + 4) & 0xffff0000) >>> 0 === RAND_LUI &&
      (word(vanillaEboot, at + 12) & 0xffff0000) >>> 0 === RAND_ORI,
  );
  if (rands.length !== 1) return "this EBOOT's random number code doesn't match";
  const randAt = rands[0]!;
  const rand = segment.vaddr + (randAt - segment.offset);
  const streams =
    (((word(vanillaEboot, randAt + 4) & 0xffff) << 16) |
      (word(vanillaEboot, randAt + 12) & 0xffff)) >>>
    0;

  // The object's global: what `lui r,hi; lw a0,lo(r)` loads just before most `jal rand`s.
  const holders = new Map<number, number>();
  for (let at = segment.offset + 8; at + 4 <= end; at += 4) {
    const w = word(vanillaEboot, at);
    if (w >>> 26 !== 0x03 || jumpTarget(w, segment.vaddr + (at - segment.offset)) !== rand) {
      continue;
    }
    const lw = word(vanillaEboot, at - 4);
    if (lw >>> 26 !== 0x23 || ((lw >>> 16) & 31) !== 4) continue;
    const base = (lw >>> 21) & 31;
    const lui = word(vanillaEboot, at - 8);
    if (lui >>> 26 !== 0x0f || ((lui >>> 16) & 31) !== base) continue;
    const holder = hiLo(lui, lw);
    holders.set(holder, (holders.get(holder) ?? 0) + 1);
  }
  const [[rng, uses] = [0, 0], [, next] = [0, 0]] = [...holders].sort((a, b) => b[1] - a[1]);
  if (uses < 20 || uses < next * 4) return "this EBOOT's random number object wasn't found";

  const gameTask = ovl.reader.buf;
  const quests = new Set(
    findAll(
      gameTask,
      QUEST_STATE_WORDS,
      OVL_HEADER_SIZE,
      gameTask.length,
      (w, k) => (w & QUEST_STATE_MASKS[k]!) >>> 0,
    ).map((at) => hiLo(word(gameTask, at), word(gameTask, at + 4))),
  );
  if (quests.size !== 1) return "game_task's quest state code doesn't match";

  const sizes = findAll(gameTask, APPLY_SIZE_SIGNATURE, OVL_HEADER_SIZE);
  if (sizes.length !== 1) return "game_task's size code doesn't match";

  const quest = [...quests][0]!;
  return {
    ...rendererExterns(findRendererGlobal(vanillaEboot, segment), quest),
    rf_quest: quest,
    rf_rng: rng,
    rf_rng_streams: streams,
    rf_apply_size: ovl.loadBase + sizes[0]!,
    rf_elite_chance: chance,
    // Shorter pauses between moves, where the AI is the one the cap was made for.
    rf_elite_idle: idleCapProblem(gameTask) ? 1 : ELITE_IDLE_FRAMES + 1,
  };
}

/** The siege monsters (Lao-Shan Lung, Ashen Lao-Shan Lung, Shen Gaoren), which are never elites. */
const SIEGE = new Set([7, 50, 55]);

/**
 * The Training School's quests lend the gear and are set up for it: never an
 * elite. One made to have an elite would be let through here. (Its Challenge
 * Quests have none either: they aren't among the disc's quest files.)
 */
const isTraining = (questId: number) => questHub(questId) === "training-school";

/** A quest that can have elites: its ID, rank and stars, and its large monsters' spawn records. */
export interface EliteQuest {
  id: number;
  rank: number;
  stars: number;
  /** Each record's offset in the quest file, and how many of it come, one after another. */
  records: { offset: number; quantity: number }[];
}

/** The quests whose large monsters can be elites, as the game will have them. */
export function eliteQuests(game: GameData, edits: Edits): EliteQuest[] {
  const seen = new Set<number>();
  return game.quests.flatMap((quest: LoadedQuest) => {
    const { header } = quest.parsed;
    if (seen.has(header.questId)) return [];
    seen.add(header.questId);
    if (isTraining(header.questId)) return [];
    const payload = edits.questNow(quest);
    const records = readSpawns(payload, header)
      .large.filter((s) => !SIEGE.has(s.monsterId) && s.offset <= 0xffff)
      .map(({ offset, quantity }) => ({ offset, quantity }));
    if (records.length === 0 || header.questId === 0) return [];
    return [{ id: header.questId, rank: header.rank, stars: header.questStars, records }];
  });
}

/**
 * The blob's `rf_elite_quests`: per quest, u16s of its ID, rank << 8 |
 * stars, its records' count and their offsets and quantities; an ID of 0 ends it.
 */
export function encodeEliteQuests(quests: readonly EliteQuest[]): Buffer {
  const words = quests.flatMap((q) => [
    q.id,
    ((q.rank & 0xff) << 8) | (q.stars & 0xff),
    q.records.length,
    ...q.records.flatMap((r) => [r.offset, r.quantity]),
  ]);
  words.push(0);
  const out = Buffer.alloc(words.length * 2);
  words.forEach((w, k) => out.writeUInt16LE(w, k * 2));
  return out;
}

/** The card's layout fields: its left and width, and its quest name's row. */
const LAYOUT_CARD_LEFT = 0x18;
const LAYOUT_CARD_WIDTH = 0x1c;
const LAYOUT_CLEAR_Y = 0x3e;
const LAYOUT_TITLE_Y = 0xde;
/** The band: this far in from the card's sides, and above the name's top. */
const BAND_INSET = 4;
const BAND_ABOVE = 3;
/**
 * The town's HUD the card's frame is drawn on: its first
 * `lui $v0, hi; lw $a0, lo($v0)` that is followed by `lui $v0` and
 * `lhu $a1, ($v0)`, the frame's x from the layout table (EU at the card's
 * +0x84, `*0x089CBBEC`; JP at +0x70, `*0x089C6CBC`). The printer's is
 * loaded the same way, but followed by a call.
 */
const CARD_HUD_WITHIN = 0x100;

/** What the card's band needs, or why it can't be drawn. */
export function findEliteCard(
  lobbyTask: Buffer,
  base: number,
  eboot: Buffer,
): { call: number; card: number; externs: Record<string, number> } | string {
  const found = findKeyQuestSites(lobbyTask, base, eboot);
  if (typeof found === "string") return found;
  const why = "this game's quest card doesn't match";
  const at = (vaddr: number) => word(lobbyTask, vaddr - base);
  let lui = 0;
  let lw = 0;
  for (let k = 0; k < CARD_HUD_WITHIN && !lw; k += 4) {
    const [a, b, c, d] = [0, 4, 8, 12].map((d) => at(found.card + k + d) >>> 16);
    if (a === 0x3c02 && b === 0x8c44 && c === 0x3c02 && d === 0x9445) {
      lui = at(found.card + k);
      lw = at(found.card + k + 4);
    }
  }
  if (!lw) return why;
  const field = (offset: number) => lobbyTask.readInt16LE(found.layout - base + offset);
  const left = field(LAYOUT_CARD_LEFT);
  const width = field(LAYOUT_CARD_WIDTH);
  const titleY = field(LAYOUT_TITLE_Y);
  const clearY = field(LAYOUT_CLEAR_Y);
  if (width <= 2 * BAND_INSET || titleY <= clearY || titleY > clearY + 40) return why;
  return {
    call: found.call,
    card: found.card,
    externs: {
      rf_card_record: found.externs.rf_card_record!,
      rf_card_hud: hiLo(lui, lw),
      rf_elite_band_x: left + BAND_INSET,
      rf_elite_band_y: titleY - BAND_ABOVE,
      rf_elite_band_w: width - 2 * BAND_INSET,
      rf_elite_card: 2,
    },
  };
}

/**
 * The Quest Board's page of a posted quest (EU 0x09A90858, `page(board)`),
 * immediates masked: drawn each frame while the board asks whether to join.
 */
export const BOARD_PAGE_SIGNATURE = [
  0x27bdfee0, 0xafbf001c, 0xafb50018, 0xafb40014, 0xafb30010, 0xafb2000c, 0xafb10008, 0x00809821,
  0x0e6a3e62, 0xafb00004, 0x00409021, 0x3c0209b2, 0x8c443820, 0x3c1109b0, 0x3c1009b0, 0x02402821,
  0x26314ab0, 0x0e6a2132, 0x26104b58, 0x7c02a420,
];
/** Its layout table: `lui $s1`, `addiu $s1, $s1`; and the quest name's row, `lui $v0`, `lh $a2, ($v0)`. */
const PAGE_LAYOUT = [0x34, 0x40] as const;
const PAGE_TITLE = [0x1f8, 0x1fc] as const;
const LUI_V0 = 0x3c02;
const LH_A2_V0 = 0x8446;
/** The table's fields: the page's left and width. */
const PAGE_LEFT = 0xc;
const PAGE_WIDTH = 0x10;

/**
 * The page's one call, for its band, which is the card's (`band`): the game
 * lays both out alike. Or why it can't have one.
 */
export function findBoardPage(
  lobbyTask: Buffer,
  base: number,
  band: Record<string, number>,
): HookCall | string {
  const why = "this game's Quest Board page doesn't match";
  const lobby = { offset: 0, vaddr: base, size: lobbyTask.length };
  const signature = BOARD_PAGE_SIGNATURE.map(maskImmediates);
  const [page] = findUnique(lobbyTask, lobby, [signature], maskImmediates);
  if (page == null) return why;
  const at = (offset: number) => word(lobbyTask, page - base + offset);
  const [titleLui, titleLh] = PAGE_TITLE.map(at) as [number, number];
  if (titleLui >>> 16 !== LUI_V0 || titleLh >>> 16 !== LH_A2_V0) return why;
  const layout = hiLo(at(PAGE_LAYOUT[0]), at(PAGE_LAYOUT[1]));
  const field = (vaddr: number) =>
    vaddr >= base && vaddr + 2 <= base + lobbyTask.length
      ? lobbyTask.readInt16LE(vaddr - base)
      : NaN;
  if (
    field(layout + PAGE_LEFT) + BAND_INSET !== band.rf_elite_band_x ||
    field(layout + PAGE_WIDTH) - 2 * BAND_INSET !== band.rf_elite_band_w ||
    field(hiLo(titleLui, titleLh)) - BAND_ABOVE !== band.rf_elite_band_y
  )
    return why;
  const calls = jalsTo(lobbyTask, lobby, page);
  return calls.length === 1 ? { call: calls[0]!, target: page } : why;
}

/** Why elites don't follow the hunter, where the renderer or `chase.ts`'s part wasn't found. */
export const CHASE_PROBLEM = "this game's renderer, map or monster AI code doesn't match";

/**
 * The renderer, whose subject is the hunter an elite follows. Without it,
 * `rf_elite_chase` is 1 and the elites still run, they just don't follow. The
 * global is then never read, so it's `fallback` (an extern's address just has
 * to be one).
 */
export function rendererExterns(
  renderer: number | string,
  fallback: number,
): Record<string, number> {
  return typeof renderer === "string"
    ? { rf_elite_renderer: fallback, rf_elite_chase: 1 }
    : { rf_elite_renderer: renderer, rf_elite_chase: 2 };
}

/** The elite blob code, with the monster boosts (`blob/monsters.c`) and chase (`blob/chase.c`) it registers with. */
export const eliteObjects = () => [
  ...decodeObjects(ELITE_OBJECTS),
  ...decodeObjects(MONSTERS_OBJECTS),
  ...decodeObjects(CHASE_OBJECTS),
];

/** What gives a party's quest the same elites for everyone, with online play, or why it can't. */
export function eliteShare(game: GameData) {
  const net = findGhostNet(game);
  if (typeof net === "string") return net;
  const members = findNetManager(game);
  if (typeof members === "string") return members;
  return {
    objects: [...decodeObjects(ELITE_SHARE_OBJECTS), ...netShareObjects()],
    externs: { ...netExterns(net), rf_who_members: members },
  };
}

/**
 * What the shared monster boosts need for elites and Aggression's pauses:
 * game_task's monster manager and species table (not the HUD's gauges), and
 * the capture lookup where it's found. Or why not; null when neither is on.
 */
export function findMonsterBase(plan: LoaderPlan): Record<string, number> | string | null {
  const { game, settings } = plan.context;
  if (!settings["elites.enabled"] && settings["monsterAi.aggression"] === "off") return null;
  const { ovl } = game.gameTask;
  if (typeof plan.sites === "string") return plan.sites;
  const found = findMonsterExterns(ovl.reader.buf, ovl);
  if (typeof found === "string") return found;
  const { segment } = plan.sites;
  return { ...found, ...findCaptureExterns(game.eboot!, segment, ovl.reader.buf, ovl) };
}

/** Elite monsters. Returns whether their quicker recoveries need the motion tails' table. */
export function prepareElites(
  plan: LoaderPlan,
  base: Record<string, number> | string | null,
): boolean {
  const { game, settings } = plan.context;
  const { sites, reports } = plan;
  if (!settings["elites.enabled"]) return false;
  const { ovl } = game.gameTask;
  let found: Record<string, number> | string = base!;
  if (typeof sites !== "string" && typeof found !== "string") {
    const elite = findEliteExterns(game.eboot!, sites.segment, ovl, settings["elites.chance"]);
    found =
      typeof elite === "string"
        ? elite
        : found.rf_spawn_record === undefined
          ? "this game's spawn record lookup wasn't found"
          : { ...found, ...elite };
  }
  if (typeof found === "string") {
    reports.push(notApplied("Elite monsters", found));
    return false;
  }
  // The quest counter's card: a band behind the name of a quest with an elite.
  const { ovl: lobby } = game.lobbyTask;
  const card = findEliteCard(lobby.reader.buf, lobby.loadBase, game.eboot!);
  const text = typeof sites === "string" ? sites : findTextExterns(game.eboot!, sites);
  if (typeof card === "string" || typeof text === "string") {
    reports.push(
      notApplied(
        "Elite monsters on the quest card",
        typeof card === "string" ? card : String(text),
      ),
    );
    // Never read without the card: any address will do.
    const fallback = found.rf_quest!;
    Object.assign(found, {
      rf_card_hud: fallback,
      rf_fill: fallback,
      rf_elite_band_x: 1,
      rf_elite_band_y: 1,
      rf_elite_band_w: 1,
      rf_elite_card: 1,
    });
    if (plan.externs.rf_card_record === undefined) found.rf_card_record = fallback;
  } else {
    Object.assign(found, card.externs, { rf_fill: text.rf_fill! });
    plan.questCard = { call: card.call, card: card.card };
  }
  plan.data.rf_elite_quests = encodeEliteQuests(eliteQuests(game, plan.context.edits));
  plan.objects.push(...eliteObjects());
  Object.assign(plan.externs, found);
  if (settings["online.play"]) {
    const share = eliteShare(game);
    if (typeof share === "string") {
      reports.push(notApplied("The same elites for everyone online", share));
    } else {
      plan.objects.push(...share.objects);
      Object.assign(plan.externs, share.externs);
      const page =
        found.rf_elite_card === 2
          ? findBoardPage(lobby.reader.buf, lobby.loadBase, found)
          : "the quest card wasn't found";
      // Without it, no call's target is 1.
      plan.externs.rf_elite_page = typeof page === "string" ? 1 : page.target;
      if (typeof page === "string") {
        reports.push(notApplied("Elite monsters on the Quest Board", page));
      } else {
        plan.boardPageCalls = [{ ...page, overlay: game.lobbyTask }];
      }
    }
  }
  plan.elites = true;
  const idleWhy = idleCapProblem(ovl.reader.buf);
  if (idleWhy) reports.push(notApplied("Elite monsters' shorter pauses", idleWhy));
  const tailWhy = tailSpeedProblem(ovl.reader.buf);
  if (tailWhy) reports.push(notApplied("Elite monsters' quicker recoveries", tailWhy));
  return !tailWhy;
}
