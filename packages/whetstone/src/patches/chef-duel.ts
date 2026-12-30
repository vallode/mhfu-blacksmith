/**
 * Chef cook-off (`house.chefDuel`): a Cook-off row on the Felyne Kitchen's
 * board, above BBQ Service, once the Village's 3★ urgent quest is cleared.
 * The player picks one of their chefs, who takes on a rival chef in a card
 * duel on the kitchen's stove. The blob code is `blob/chef-duel.c`,
 * on calls of hook 8; this finds them per disc and makes room for the row.
 *
 * docs/chef-cook-off.md ("What it uses of the game") has the game's routines and
 * their EU addresses; US, JP and FUC have the same code elsewhere. Many are
 * found already by others: hall meals' finder (the kitchen, its XP, the save, the
 * message box, the name plates), the chef bubbles' (the chefs' check), the
 * welcome window's (the town HUD's layer), the merchant's (the story) and photo
 * mode's (look()).
 *
 * The changes, in lobby_task: the list's template has 7 rows and its loop
 * draws six from the table, whose fourth is now the board's title ID (the
 * blob names the row, and without it the row reads "Kitchen Board"); BBQ
 * Service's and BBQ Pickup's grey bits move up one. The board keeps its own
 * row numbers: the Cook-off row is row 6, out of the open table's range, and
 * the blob maps the cursor between the two orders.
 */
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { decodeObjects } from "../blob/link.js";
import { CHEF_DUEL_OBJECTS } from "../blob/chef-duel-object.js";
import { prepareChefBubbles } from "./chef-bubble.js";
import type { HookSites, MenuSites } from "./game-hooks.js";
import { prepareHallMeals } from "./hall-meals.js";
import { prepareIntro } from "./intro.js";
import { prepareMerchantGear } from "./merchant-gear.js";
import { LOOK_SIGNATURE } from "./photo.js";
import {
  codeSegment,
  codeWordsOr0,
  findAll,
  findAllInSegment,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jalTo,
  jumpTarget,
  op,
  segmentWordsOr0,
  type Segment,
} from "./mips.js";
import { findBoxStock } from "./combine.js";
import { findItemName } from "./game-sites.js";
import { findBoxCalls, findSoundExterns } from "./send-all.js";

/**
 * The chefs' and Comrades' names over their heads, coloured by level: the function that reads
 * the save's chefs (`ori $s4, $v0, 0x96fc`) and lifts each name 110 up (`lui $v0, 0x42dc`).
 */
const LABELS_WORDS = [0x345496fc, null, 0x3c0242dc] as const;

/**
 * The HUD's texture filter, `filter(hud, linear)`: it queues GE command 0xC6 (TFLT) on the HUD's
 * layer, nearest for 0 and linear for 1: `lui $v0, 0xc600; sw $v0, 0($s1)`, a branch and its
 * delay slot, then `lui $v0, 0xc600; ori $v0, $v0, 0x101`.
 */
const FILTER_WORDS = [0x3c02c600, 0xae220000, null, null, 0x3c02c600, 0x34420101] as const;

/** The list's grey bits: `ori $v0, $s1, 8; andi $s1, $v0, 0xff; li $v0, 2; beql; move $s0, $zero; ori $v0, $s1, 0x10; andi; move $s0, $zero`. */
const GREY_WORDS = [
  0x36220008,
  0x305100ff,
  0x24020002,
  null,
  0x00008021,
  0x36220010,
  0x305100ff,
  0x00008021,
] as const;
/** From the list's start: the grey bits, and the rest the blob and the changes use. */
const LIST = {
  grey: 0xb8,
  templateLui: 0x3c,
  templateAddiu: 0x44,
  cursor: 0x74, // lb $a3, 5($s0)
  box: 0x88,
  rowsLui: 0x98,
  rowsAddiu: 0xac,
  rowId: 0xf0, // lhu $a1, 0($s3)
  rowText: 0xf4,
  rowColour: 0x110, // seb $a3, $v1
  rowPrint: 0x114, // print(printer, x, y, colour, text)
  loop: 0x124, // slti $v0, $s0, 5
} as const;
const LIST_START = 0x27bdffb0;
const CURSOR_WORD = 0x82070005;
const ROW_ID_WORD = 0x96650000;
const LOOP_WORD = 0x2a020005;
const ROW_COLOUR_WORD = 0x7c033c20;
/** The template's rows, and the rows the table gives (Change/Dismiss is drawn on its own). */
const TEMPLATE_ROWS = 0xa;
const ROWS = 6;
const TABLE_ROWS = 5;
/** Where the Cook-off row goes in the table, before BBQ Service: the blob's COOK_OFF_SHOWN. */
const COOK_OFF_SHOWN = 3;
/** `lb $a1, 5($s1); lw $a0; jal nav; li $a2, 6; sb $v0, 5($s1)`: the list's cursor move. */
const NAV_WORDS = [0x82250005, null, null, 0x24060006, 0xa2220005] as const;
/** Before it: `lw $a0; jal sound; li $a1, 7`, the buzz of a row that doesn't open. */
const BUZZ = -0x18;
const BUZZ_ID = 0x24050007;
/** The list's draw with its help: `jal list; move $a1, $zero; lb $a1, 5($s0); move $a0, $s0; jal help; move $a2, $zero`. */
const HELP_WORDS = (list: number) => [
  jalTo(list),
  0x00002821,
  0x82050005,
  0x02002021,
  null,
  0x00003021,
];
/** In help(): `lhu $a1, 0($v0); lui; jal text; lw $a0`. */
const HELP_TEXT = 0x34;
const HELP_ID_WORD = 0x94450000;

export interface KitchenBoard {
  /** The board's title ID, which the table's Cook-off row has. */
  title: number;
  calls: LoaderCall[];
  patch: (lobbyTask: Buffer) => void;
}

/** The Kitchen Board's calls for hook 8 and its changes, or why they can't be found. */
export function prepareKitchenBoard(lobbyTask: LoadedOverlay): KitchenBoard | string {
  const why = "this game's Kitchen Board doesn't match";
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + code.length;
  const at = codeWordsOr0(code, base, end);
  const find = (words: readonly (number | null)[]) => findAll(code, words).map((o) => base + o);
  const address = (lui: number, addiu: number) => hiLo(at(lui), at(addiu));
  const half = (vaddr: number) => code.readUInt16LE(vaddr - base);

  const greys = find(GREY_WORDS);
  if (greys.length !== 1) return why;
  const list = greys[0]! - LIST.grey;
  if (
    at(list) !== LIST_START ||
    at(list + LIST.cursor) !== CURSOR_WORD ||
    op(at(list + LIST.box)) !== 3 ||
    at(list + LIST.rowId) !== ROW_ID_WORD ||
    op(at(list + LIST.rowText)) !== 3 ||
    at(list + LIST.rowColour) !== ROW_COLOUR_WORD ||
    op(at(list + LIST.rowPrint)) !== 3 ||
    at(list + LIST.loop) !== LOOP_WORD
  ) {
    return why;
  }
  const template = address(list + LIST.templateLui, list + LIST.templateAddiu);
  const rows = address(list + LIST.rowsLui, list + LIST.rowsAddiu);
  if (template < base || template >= end || half(template + TEMPLATE_ROWS) !== ROWS) return why;
  // The table's five IDs, then room for a sixth; its title is the ID before.
  if (rows - 2 < base || rows + 2 * (TABLE_ROWS + 1) > end || half(rows + 2 * TABLE_ROWS) !== 0) {
    return why;
  }
  const title = half(rows - 2);
  const ids = Array.from({ length: TABLE_ROWS }, (_, k) => half(rows + 2 * k));

  const navs = find(NAV_WORDS);
  if (navs.length !== 1) return why;
  const nav = navs[0]! + 8;
  const buzz = nav + BUZZ;
  if (op(at(nav)) !== 3 || op(at(buzz)) !== 3 || at(buzz + 4) !== BUZZ_ID) return why;

  const helps = find(HELP_WORDS(list));
  if (helps.length !== 1) return why;
  const helpCall = helps[0]! + 16;
  const help = jumpTarget(at(helpCall), helpCall);
  const helpText = help + HELP_TEXT;
  if (op(at(helpText)) !== 3 || at(helpText - 4 * 2) !== HELP_ID_WORD) return why;
  const text = jumpTarget(at(list + LIST.rowText), list + LIST.rowText);
  if (jumpTarget(at(helpText), helpText) !== text) return why;

  const call = (vaddr: number, site: string): LoaderCall => ({
    call: vaddr,
    target: jumpTarget(at(vaddr), vaddr),
    overlay: lobbyTask,
    site,
  });
  return {
    title,
    calls: [
      call(nav, "rf_duel_nav_site"),
      call(buzz, "rf_duel_buzz_site"),
      call(list + LIST.box, "rf_duel_cursor_site"),
      call(list + LIST.rowText, "rf_duel_row_site"),
      call(list + LIST.rowPrint, "rf_duel_row_print_site"),
      call(helpCall, "rf_duel_help_site"),
      call(helpText, "rf_duel_help_text_site"),
    ],
    patch(file) {
      const write16 = (vaddr: number, v: number) => file.writeUInt16LE(v, vaddr - base);
      const write32 = (vaddr: number, v: number) => file.writeUInt32LE(v >>> 0, vaddr - base);
      write16(template + TEMPLATE_ROWS, ROWS + 1);
      const table = [...ids.slice(0, COOK_OFF_SHOWN), title, ...ids.slice(COOK_OFF_SHOWN)];
      table.forEach((id, k) => write16(rows + 2 * k, id));
      write32(list + LIST.loop, LOOP_WORD + 1);
      // BBQ Service's and BBQ Pickup's grey bits (1 << row), a row down: each twice itself.
      write32(list + LIST.grey, GREY_WORDS[0] + (1 << COOK_OFF_SHOWN));
      write32(list + LIST.grey + 0x14, GREY_WORDS[5] + (2 << COOK_OFF_SHOWN));
    },
  };
}

/**
 * The cooking music's call: `bnezl $v0; li $v0, track; li $v0, other; andi $a2, $v0, 0xffff;
 * lui $v0; lw $a0, music; move $a3, $s0; li $a1, 1; jal play; move $t0, $zero`.
 */
const COOKING_WORDS = [
  0x54000000, 0x24020000, 0x24020000, 0x3046ffff, 0x3c020000, 0x8c440000, 0x02003821, 0x24050001,
  0x0c000000, 0x00004021,
] as const;
/** After the meal: `lui; lw $a0, music; move $a1, $zero; jal pause; move $a2, $zero; lui; lw; move $a1, $zero; jal back; li $a2, 8`. */
const RESUME_WORDS = [
  0x3c020000, 0x8c440000, 0x00002821, 0x0c000000, 0x00003021, 0x3c020000, 0x8c440000, 0x00002821,
  0x0c000000, 0x24060008,
] as const;
/** Those words' addresses, targets and IDs out: a jal's and a bnezl's operands, the low half of the rest. */
const musicMask = (words: readonly number[]) => (word: number, k: number) => {
  const w = words[k]!;
  if (w === 0x0c000000 || w === 0x54000000) return (word & 0xfc000000) >>> 0;
  return w & 0xffff ? word : (word & 0xffff0000) >>> 0;
};
/** In the EBOOT, from play(): play at the music's own volume, which calls it; from back(): fade, a jump to the same ramp. */
const PLAY_OWN = 0x88;
const PLAY_OWN_CALL = 0x5c;
const FADE = -0x60;
const BACK_RAMP = 0x50;
/** From pause(): playing(music, channel), `addiu $sp, -0x10; sw $ra; lui; jal state; lw $a0; blezl $v0`. */
const PLAYING = 0x60;
/** In play(): the tracks' object, the global its `lui $v0` and `lw $a0` load. */
const PLAY_TRACKS_LUI = 0x14;
const PLAY_TRACKS_LW = 0x1c;

/** The music's calls (externs `rf_duel_music…`, `rf_duel_cooking`), or why they can't be found. */
export function findKitchenMusic(
  eboot: Buffer,
  lobbyTask: LoadedOverlay,
): Record<string, number> | string {
  const why = "this game's kitchen music doesn't match";
  const segment = codeSegment(eboot);
  if (!segment) return why;
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + code.length;
  const at = codeWordsOr0(code, base, end);
  const atEboot = segmentWordsOr0(eboot, segment);
  const find = (words: readonly number[]) =>
    findAll(code, words, 0, code.length, musicMask(words)).map((o) => base + o);
  const cookings = find(COOKING_WORDS);
  const resumes = find(RESUME_WORDS);
  if (cookings.length !== 1 || resumes.length !== 1) return why;
  const cooking = cookings[0]!;
  const resume = resumes[0]!;
  const global = (lui: number, lw: number) => hiLo(at(lui), at(lw));
  const music = global(cooking + 16, cooking + 20);
  if (global(resume, resume + 4) !== music || global(resume + 20, resume + 24) !== music)
    return why;
  const play = jumpTarget(at(cooking + 32), cooking + 32);
  const pause = jumpTarget(at(resume + 12), resume + 12);
  const back = jumpTarget(at(resume + 32), resume + 32);
  const playOwn = play + PLAY_OWN;
  const fade = back + FADE;
  // play-at-own-volume calls play; fade jumps (`j ramp; move $a3, $zero`) where back calls.
  if (atEboot(playOwn + PLAY_OWN_CALL) !== jalTo(play)) return why;
  const ramp = atEboot(back + BACK_RAMP);
  if (op(ramp) !== 3 || op(atEboot(fade + 8)) !== 2 || atEboot(fade + 12) !== 0x00003821)
    return why;
  if (jumpTarget(atEboot(fade + 8), fade + 8) !== jumpTarget(ramp, back + BACK_RAMP)) return why;
  // play() takes its channel's player from the tracks' object: `lui $v0; …; lw $a0, tracks`.
  const tracksLui = atEboot(play + PLAY_TRACKS_LUI);
  const tracksLw = atEboot(play + PLAY_TRACKS_LW);
  if (tracksLui >>> 16 !== 0x3c02 || tracksLw >>> 16 !== 0x8c44) return why;
  const tracks = hiLo(tracksLui, tracksLw);
  const playing = pause + PLAYING;
  if (
    atEboot(playing) !== 0x27bdfff0 ||
    atEboot(playing + 4) !== 0xafbf000c ||
    op(atEboot(playing + 0xc)) !== 3 ||
    op(atEboot(playing + 0x14)) !== 0x16
  ) {
    return why;
  }
  return {
    rf_duel_music: music,
    rf_duel_music_play: playOwn,
    rf_duel_music_fade: fade,
    rf_duel_music_pause: pause,
    rf_duel_music_back: back,
    rf_duel_music_playing: playing,
    rf_duel_cooking: at(cooking + 4) & 0xffff,
    rf_duel_tracks: tracks,
  };
}

/**
 * The sound played at a place, `soundAt(sound, bank, id, 0, volume, 0, &position, 2, [sp] 0, 0, 0)`
 * (EU 0x08883B54), as the town plays a Felyne's voice at it: 0x1CC after the menu's sound (EU
 * 0x08883988) on every disc, its prologue and `lui v0, 0x3f80` (1.0) its own, and its call of the
 * check both make (`jal` at +0x78 in the menu's, +0xF8 in this) the same.
 */
const SOUND_AT = 0x1cc;
const SOUND_AT_START = 0x27bdffa0; // addiu sp, sp, -96
const SOUND_AT_ONE = 0x2c;
const SOUND_AT_ONE_WORD = 0x3c023f80; // lui v0, 0x3f80
const SOUND_AT_CHECK = 0xf8;
const SOUND_CHECK = 0x78;

/**
 * The Item Box calls a part found in the dish takes (`rf_can_store`, `rf_can_store_object`,
 * `rf_add_to_box`, `rf_item_seen`, `rf_box_count`) and the item names (`rf_item_name`), as Send All,
 * Combine and Harvest All find them; all 0 where they can't be, and the cook-off finds no parts.
 */
function findPartExterns(game: GameData, segment: Segment): Record<string, number> {
  const box = findBoxCalls(game.eboot!, segment);
  const name = findItemName(game.eboot!, segment);
  const count = findBoxStock(game.lobbyTask)?.count;
  if (typeof box !== "string" && name !== null && count !== undefined) {
    return { ...box, rf_item_name: name, rf_box_count: count };
  }
  const none = ["rf_can_store", "rf_can_store_object", "rf_add_to_box", "rf_item_seen"];
  return Object.fromEntries([...none, "rf_item_name", "rf_box_count"].map((k) => [k, 0]));
}

export function prepareChefDuel(
  game: GameData,
  sites: HookSites,
  menus: readonly MenuSites[],
  test: boolean | "kitchen",
): { externs: Record<string, number>; calls: LoaderCall[]; patch: KitchenBoard["patch"] } | string {
  const eboot = game.eboot!;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWordsOr0(eboot, segment);

  const kitchen = prepareHallMeals(eboot, game.lobbyTask, game.gameSub);
  if (typeof kitchen === "string") return kitchen;
  const chefs = prepareChefBubbles(game.lobbyTask);
  if (typeof chefs === "string") return chefs;
  const town = prepareIntro(eboot, sites, menus);
  if (typeof town === "string") return town;
  const sound = findSoundExterns(eboot, segment);
  if (typeof sound === "string") return sound;
  // The sound at a place (a chef's voice from its own bank): the routine after the menu's, both
  // calling the same check.
  const soundAt = sound.rf_sound! + SOUND_AT;
  if (
    at(soundAt) !== SOUND_AT_START ||
    at(soundAt + SOUND_AT_ONE) !== SOUND_AT_ONE_WORD ||
    at(soundAt + SOUND_AT_CHECK) !== at(sound.rf_sound! + SOUND_CHECK)
  ) {
    return "this EBOOT's sound routines don't match";
  }
  const story = prepareMerchantGear(game.lobbyTask, game.gameSub);
  if (typeof story === "string") return story;
  const board = prepareKitchenBoard(game.lobbyTask);
  if (typeof board === "string") return board;
  const music = findKitchenMusic(eboot, game.lobbyTask);
  if (typeof music === "string") return music;

  const why = "this EBOOT's town camera doesn't match";
  const [look] = findUnique(eboot, segment, [LOOK_SIGNATURE]);
  if (look == null) return why;
  const lookCalls = jalsTo(eboot, segment, look);
  if (lookCalls.length !== 1) return why;

  const names = kitchen.externs.rf_hall_names!;
  // The names over the chefs' heads: the function holding LABELS_WORDS, called once.
  const labelsAt = findAllInSegment(eboot, segment, LABELS_WORDS);
  if (labelsAt.length !== 1) return "this EBOOT's chef names don't match";
  const labels = functionStart(eboot, segment, labelsAt[0]!);
  const labelCalls = labels === null ? [] : jalsTo(eboot, segment, labels);
  if (labelCalls.length !== 1) return "this EBOOT's chef names don't match";
  const filters = findAllInSegment(eboot, segment, FILTER_WORDS);
  const filter = filters.length === 1 ? functionStart(eboot, segment, filters[0]!, 0x40) : null;
  if (filter === null) return "this EBOOT's HUD texture filter doesn't match";
  return {
    externs: {
      rf_duel_kitchen: kitchen.externs.rf_hall_kitchen!,
      rf_duel_xp: kitchen.externs.rf_hall_xp!,
      rf_duel_save: kitchen.externs.rf_hall_save!,
      rf_duel_hud: kitchen.externs.rf_hall_hud!,
      rf_duel_box_open: kitchen.externs.rf_hall_box_open!,
      rf_duel_check: chefs.externs.rf_chef_check!,
      rf_duel_layer: town.calls[0]!.target,
      rf_duel_look: look,
      rf_duel_names: names,
      rf_duel_labels: labels!,
      rf_duel_filter: filter,
      rf_pad: town.externs.rf_pad!,
      ...sound,
      rf_duel_sound_at: soundAt,
      rf_duel_story: story.externs.rf_merchant_story!,
      rf_duel_town: story.externs.rf_merchant_town!,
      rf_duel_title: board.title,
      rf_duel_test: test === "kitchen" ? 2 : test ? 1 : 0,
      rf_game_task: game.gameTask.ovl.loadBase,
      ...music,
      ...findPartExterns(game, segment),
    },
    calls: [
      ...board.calls,
      ...chefs.calls,
      // The layer's call, without the welcome window's site: intro.c's goes in first when it's in.
      { call: town.calls[0]!.call, target: town.calls[0]!.target },
      { call: lookCalls[0]!, target: look },
      ...kitchen.calls.filter((c) => c.target === names),
      { call: labelCalls[0]!, target: labels! },
    ],
    patch: board.patch,
  };
}

export const chefDuelObjects = () => decodeObjects(CHEF_DUEL_OBJECTS);

export const chefDuelReport = (): Report => ({
  title: "Chef cook-off",
  notes: [
    "The Felyne Kitchen's board has a Cook-off row above BBQ Service once the Village's 3★ urgent quest is cleared. Pick one of your chefs to take on a rival chef on the kitchen's stove, to the kitchen's cooking music, three whisks each. The rival serves a dish of two ingredients: beat its power with a card, make a real Attack or Defense meal with one of them (Order up!), or call out a bad recipe (Nya-bjection!). The turn's loser drops a whisk. Your chef earns experience, more for a win, and up to one win in eight finds a rare part of a monster from your last five hunts in the dish, one your Item Box holds fewer than two of, sent there. Each hunt counts for one win only. After a cook-off, the row opens again once you sleep in your House's bed or a quest ends.",
  ],
  lines: [],
  summary: "Chef cook-off: a card duel against a rival chef from the Kitchen Board, for experience",
});

export const chefDuel: LoaderFeature = {
  title: "Chef cook-off",
  on: (settings) => settings["house.chefDuel"],
  prepare: ({ game, sites, menus, options }) => {
    if (typeof sites === "string") return sites;
    const found = prepareChefDuel(game, sites, menus, options.duelTest ?? false);
    if (typeof found === "string") return found;
    return {
      externs: found.externs,
      calls: found.calls,
      patch: (edits) => found.patch(edits.overlay(game.lobbyTask)),
      objects: chefDuelObjects(),
      report: chefDuelReport(),
    };
  },
};
