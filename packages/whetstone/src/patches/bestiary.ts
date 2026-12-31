/**
 * The Bestiary (`monsterList.bestiary`): the game's Monster List (START,
 * Reference, Monster List), in a quest or in the village, made a monster
 * book (`blob/bestiary.c`). Families and their monsters on the left; on the
 * right a stack of pages: an overview (the game's own description, hunts,
 * what it's weak to), its hitzones (a cutaway of the monster coloured by how
 * well a kind of damage goes in, and the table) and its status tolerances.
 *
 * What the game does (EBOOT, EU addresses; JP's code is the same elsewhere):
 * Reference (EU 0x0881E92C, `run(menu, buttons)`, the START menus' entry run)
 * holds a list of three, the Combo List, the Monster List and Comrade Info,
 * its row at the menu's `+0x57F` and `+0x57E` set while one is open. Each
 * frame one is open it takes START (closing the menu) and ○ (back to its
 * list) itself, then runs the open one: the Monster List's
 * `run(menu, buttons)` (EU 0x088260D4). Reference's draw (EU 0x088180CC,
 * `draw(menu)`, which both START menus' draws call) draws its list, or the
 * open one: the Monster List's `draw(menu)` (EU 0x08819E10). Hook 8 takes
 * the Monster List's run and draw calls (`findMonsterListCalls`), and the
 * blob answers them in place of the game's list: nothing of it runs or draws.
 *
 * Its tables are built here per disc: `rf_bestiary`, the list, and
 * `rf_bestiary_pages`, a page for each monster, which stays on the disc and is
 * read as it's shown (`disc-page.ts`):
 *
 * - Hitzones, base HP and tolerances from the disc's `game_task.ovl`, its
 *   `MonChunk[90]` (mhfu-extract `monsters/hitzones.ts`). They're only in
 *   memory during a quest, so the blob can't read them in the village.
 * - Part names from mhfu-extract's monster overlay (`overlay/monsters.json`,
 *   part -> [table, row], matched against the EU disc).
 * - Names as the disc names them (EU, US), else the built-in ones, and the
 *   game's descriptions from English message file 19 (EU and US; JP discs
 *   use the built-in English in `src/bestiary-text.ts`).
 * - The cutaways and families from `src/bestiary-art.ts`, drawn from the
 *   site's models (`scripts/bestiary-art.mjs`).
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import {
  BESTIARY_MESSAGE_TABLE,
  BestiaryError,
  bestiaryEntryFor,
  readBestiary,
  type BestiaryEntry,
} from "mhfu-extract/src/monsters/bestiary.js";
import {
  HITZONE_COLUMNS,
  locateMonsterChunks,
  readMonsterChunks,
  type MonsterChunk,
} from "mhfu-extract/src/monsters/hitzones.js";
import { MONSTER_OVERLAY } from "mhfu-extract/src/overlay/monsters.js";
import { readMessageFile } from "mhfu-extract/src/strings/messages.js";
import { MONSTER_NAME_FILE, MONSTER_NAME_INDEXES } from "mhfu-extract/src/strings/monster-names.js";
import { JP_BASE_ADDRESS } from "mhfu-extract/src/tables/offsets.js";
import {
  CROWN_CHECK_SIGNATURE,
  CROWN_GROUPS_SIGNATURE,
  findCrownExterns,
  findSpriteExterns,
} from "./monster-hp.js";
import { DISC_PAGE_BYTES, discPageReader, pageCheck } from "./disc-page.js";
import { BESTIARY_ART, BESTIARY_FAMILIES } from "../bestiary-art.js";
import { BESTIARY_TEXT } from "../bestiary-text.js";
import { BESTIARY_OBJECTS } from "../blob/bestiary-object.js";
import { decodeObjects } from "../blob/link.js";
import { monsterNameIndexes, type GameData } from "../game/load.js";
import {
  DEFAULT_LOCALE,
  displayColumns,
  LOCALE_INFO,
  type Locale,
  type LocaleBundle,
} from "../locale.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { localizedMonsterNames } from "../names.js";
import { codeSegment, findUnique, hiLo, jumpTarget, maskImmediates, segmentWords } from "./mips.js";

/**
 * The Info books (items 831 Lynian Info to 859 Fatalis Info, bought in the
 * Village, the Guild Hall and from the Peddler) that open each monster's
 * pages, by emID: a book or two, as `item ID - 830`. The game marks one
 * bought in the save's item flags. A monster not listed here is always open.
 * The books are named for a species or a family, so a family's monsters
 * share one unless the game has a book of their own (the Carapaceons' two
 * books each open both).
 */
export const BESTIARY_BOOKS: Readonly<Record<number, readonly number[]>> = Object.fromEntries(
  (
    [
      [2, [29]], // Fatalis (all three)
      [36, [29]],
      [71, [29]],
      [7, [27]], // Lao-Shan Lung
      [50, [27]],
      [58, [28]], // Yama Tsukami
      [33, [22]], // Kirin
      [54, [23]], // Kushala Daora
      [60, [23]],
      [59, [24]], // Chameleos
      [64, [25]], // Lunastra
      [65, [26]], // Teostra
      [1, [9]], // Flying Wyvern Info: Rathian, Rathalos, Khezu, Basarios, Gravios, Monoblos, Diablos
      [37, [9]],
      [42, [9]],
      [11, [9]],
      [49, [9]],
      [41, [9]],
      [15, [9]],
      [45, [9]],
      [22, [9]],
      [17, [9]],
      [47, [9]],
      [26, [9]],
      [44, [9]],
      [14, [9]],
      [43, [9]],
      [75, [11]], // Tigrex
      [81, [12]], // Nargacuga
      [76, [13]], // Akantor
      [88, [14]], // Ukanlos
      [77, [6]], // Bird Wyvern Info
      [27, [6]],
      [28, [6]],
      [31, [6]],
      [6, [6]],
      [38, [6]],
      [20, [6]],
      [39, [6]],
      [82, [7]], // Hypnocatrice
      [78, [8]], // Yian Garuga
      [40, [8]],
      [8, [15]], // Piscine Info: Cephadrome, Plesioth
      [21, [15]],
      [46, [15]],
      [83, [16]], // Lavasioth
      [68, [20]], // Pelagus Info: Bulldrome, Congalala, Blangonga
      [52, [20]],
      [85, [20]],
      [51, [20]],
      [84, [20]],
      [53, [21]], // Rajang
      [89, [21]],
      [48, [17, 18]], // Carapaceon Info 1 and 2: Daimyo Hermitaur, Shogun Ceanataur
      [86, [17, 18]],
      [67, [17, 18]],
      [87, [17, 18]],
      [55, [19]], // Shen Gaoren
      [80, [3]], // Neopteron Info: Vespoid Queen
      [79, [2]], // Shakalaka Info: King Shakalaka
    ] as const
  ).map(([emId, books]) => [emId, books]),
);

/** `struct monster` and `struct entry` in `blob/bestiary.c`: their sizes. */
export const MONSTER_SIZE = 20;
export const ENTRY_SIZE = 244;
/** Where an entry's parts and zones are in it. */
export const PARTS_AT = 116;
export const ZONES_AT = 38;
export const ICON_AT = 110;
export const MAX_PARTS = 8;
export const ZONE_ROWS = 8;
export const PART_SIZE = 16;
/** A description's lines: up to this many columns (a symbol counts two), at most DESCRIPTION_LINES. */
export const DESCRIPTION_COLUMNS = 46;
export const DESCRIPTION_LINES = 9;
/** A part's name in the table: up to 11 columns. */
export const PART_NAME_COLUMNS = 11;

/** A part's name for the table: "front-legs" is "Front legs", "chest-broken" "Chest (broken)". */
export function partName(part: string): string {
  const special: Record<string, string> = {
    "chest-broken": "Chest (brk)",
    "head-rage": "Head (rage)",
    "blade-tailtip": "Tail blade",
    "back-tail": "Tail (back)",
    "belly-legs": "Belly, legs",
    "belly-chest": "Belly,chest",
    "neck-back": "Neck, back",
    "wing-membrane": "Membrane",
    all: "Whole body",
  };
  const name = special[part] ?? part.replace(/-/g, " ");
  const out = name[0]!.toUpperCase() + name.slice(1);
  return out.length > PART_NAME_COLUMNS ? out.slice(0, PART_NAME_COLUMNS) : out;
}

/** Columns `text` takes, matching `rf_columns` in `blob/rf-util.h`. */
const columns = (text: string) => displayColumns(text);

/** Words wrapped to `width` columns, at most `lines` lines (the last ends in "..." if cut). */
export function wrap(
  text: string,
  width = DESCRIPTION_COLUMNS,
  lines = DESCRIPTION_LINES,
): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (columns(next) <= width) {
      line = next;
      continue;
    }
    if (line) out.push(line);
    line = word;
  }
  if (line) out.push(line);
  if (out.length > lines) {
    out.length = lines;
    let last = out[lines - 1]!;
    while (columns(`${last}...`) > width) last = last.slice(0, last.lastIndexOf(" "));
    out[lines - 1] = `${last}...`;
  }
  return out;
}

/**
 * The game's descriptions (the message file for `locale`, else English file 19),
 * or null where they can't be read (JP discs: `BESTIARY_TEXT` stands in).
 */
function readDescriptions(game: GameData, locale: Locale = DEFAULT_LOCALE): BestiaryEntry[] | null {
  if (game.region === "jp" || !game.eboot) return null;
  const candidates = new Set([
    LOCALE_INFO[locale].messageFile ?? MONSTER_NAME_FILE,
    MONSTER_NAME_FILE,
  ]);
  for (const fileIndex of candidates) {
    if (fileIndex >= game.dataBin.fileCount) continue;
    try {
      const table = readMessageFile(game.dataBin.read(fileIndex))?.[BESTIARY_MESSAGE_TABLE];
      if (!table) continue;
      // The US EBOOT's tables are EU's, 0x120 later (as its monster names').
      const shift = monsterNameIndexes(game.region) - MONSTER_NAME_INDEXES;
      const entries = readBestiary(new BinaryReader(game.eboot), JP_BASE_ADDRESS, table, shift);
      if (entries) return entries;
    } catch (error) {
      if (error instanceof BestiaryError || error instanceof RangeError) continue;
      throw error;
    }
  }
  return null;
}

/** The text the blob prints: no '~' (the printer's codes) and no control characters but line breaks. */
const clean = (text: string) => text.replace(/~/g, "-").replace(/[\0-\x09\x0b-\x1f]/g, " ");

/**
 * Reference's open entry run (EU 0x0881EA9C): its input flag cleared (`li
 * $v1, -5; li $v0, 1; and; sw`), then by its row (`lbu $v1, 0x57F($s1)`)
 * the Combo List's run and the Monster List's, `jal run; move $a1, $s0`, the
 * Monster List's at `+0x3C`. Masked.
 */
export const LIST_RUN_CODE = [
  0x2403fffb, 0x24020001, 0x00831824, 0xae2305e8, 0x9223057f, 0x50620009, 0x02202021, 0x50600003,
  0x02202021, 0x10000007, 0x00000000, 0x0e209867, 0x02002821, 0x10000003, 0x00000000, 0x0e209835,
  0x02002821,
];
const LIST_RUN_SIGNATURE = LIST_RUN_CODE.map(maskImmediates);
export const LIST_RUN_CALL = 0x3c;
/**
 * Reference's draw (EU 0x088180CC), `draw(menu)`: by its state (`lbu $v1,
 * 0x57E($a0)`) its list, from the template at EU 0x0893AFB4, or the open
 * one's draw: the Combo List's `jal` at `+0xA0`, the Monster List's at
 * `+0xB0`. Masked.
 */
export const LIST_DRAW_CODE = [
  0x27bdffc0, 0xafbf000c, 0xafb00008, 0x9083057e, 0x24050001, 0x10650018, 0x00808021, 0x10600003,
  0x00000000, 0x10000059, 0x8fbf000c, 0x0e206325, 0x00000000, 0x3c050894, 0x27a40018, 0x24a5afb4,
  0x00003021, 0x00003821, 0x0e20be89, 0x00004021,
];
const LIST_DRAW_SIGNATURE = LIST_DRAW_CODE.map(maskImmediates);
export const COMBO_DRAW_CALL = 0xa0;
export const LIST_DRAW_CALL = 0xb0;

/**
 * Hook 8's calls for the Monster List, its run and its draw, or why they
 * can't be found. The game makes them only from the START menu, with a save
 * loaded.
 */
export function findMonsterListCalls(eboot: Buffer): LoaderCall[] | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWords(eboot, segment);
  const [reference, draw] = findUnique(
    eboot,
    segment,
    [LIST_RUN_SIGNATURE, LIST_DRAW_SIGNATURE],
    maskImmediates,
  );
  if (reference == null || draw == null) return "this EBOOT's Monster List code doesn't match";
  const jal = (vaddr: number) => at(vaddr) >>> 26 === 3;
  if (!jal(draw + COMBO_DRAW_CALL) || !jal(draw + LIST_DRAW_CALL)) {
    return "this EBOOT's Reference doesn't draw the Monster List as expected";
  }
  const run = reference + LIST_RUN_CALL;
  const drawn = draw + LIST_DRAW_CALL;
  return [
    { call: run, target: jumpTarget(at(run), run), site: "rf_bestiary_site" },
    { call: drawn, target: jumpTarget(at(drawn), drawn) },
  ];
}

export interface Bestiary {
  /** `rf_bestiary`. */
  data: Buffer;
  /** `rf_bestiary_pages`. */
  pages: Buffer;
  /** Hook 8's calls (`findMonsterListCalls`): the list's run, then its draw. */
  calls: LoaderCall[];
  monsters: number;
  described: number;
}

/**
 * Reads each monster's stylized icon cell `(u, v)` on cockpit texture `0x8002`
 * (set 11, 36×36 cells) from the EBOOT's crown-group and Monster List tables.
 * Returns an empty map if the EBOOT doesn't carry those tables (e.g. unit-test
 * fixtures).
 */
function readMonsterIconUvs(eboot: Buffer): Map<number, readonly [number, number]> {
  const out = new Map<number, readonly [number, number]>();
  const segment = codeSegment(eboot);
  if (!segment) return out;
  const at32 = segmentWords(eboot, segment);
  const [groupsSite, checkSite] = findUnique(
    eboot,
    segment,
    [CROWN_GROUPS_SIGNATURE, CROWN_CHECK_SIGNATURE],
    maskImmediates,
  );
  if (groupsSite == null || checkSite == null) return out;
  const groupsTbl = hiLo(at32(groupsSite + 8), at32(groupsSite + 12));
  const crownTbl = hiLo(at32(checkSite + 4), at32(checkSite + 8));
  const primaryToUv = new Map<number, readonly [number, number]>();
  const CROWN_ENTRIES = 62;
  const segEnd = segment.vaddr + segment.size;
  if (crownTbl < segment.vaddr || crownTbl + CROWN_ENTRIES * 14 > segEnd) return out;
  for (let i = 0; i < CROWN_ENTRIES; i++) {
    const off = segment.offset + (crownTbl - segment.vaddr) + i * 14;
    primaryToUv.set(eboot[off + 3]!, [eboot[off + 1]!, eboot[off + 2]!]);
  }
  for (const { id } of BESTIARY_ART) {
    const ptrAt = groupsTbl + id * 4;
    if (ptrAt < segment.vaddr || ptrAt + 4 > segEnd) continue;
    const ptr = at32(ptrAt);
    if (ptr < segment.vaddr || ptr >= segEnd) continue;
    const uv = primaryToUv.get(eboot[segment.offset + (ptr - segment.vaddr)]!);
    if (uv) out.set(id, uv);
  }
  return out;
}

/** Bytes added one after another, from `start`; `add` says where each went. */
function appender(start: number) {
  const pieces: Buffer[] = [];
  let end = start;
  const add = (bytes: Buffer) => {
    const at = end;
    pieces.push(bytes);
    end += bytes.length;
    return at;
  };
  return { pieces, add, text: (s: string) => add(Buffer.from(`${clean(s)}\0`, "utf8")) };
}

/** Builds the tables from the disc, or says why it can't. */
export function prepareBestiary(
  game: GameData,
  locale: Locale = DEFAULT_LOCALE,
  bundle?: LocaleBundle,
): Bestiary | string {
  const calls = findMonsterListCalls(game.eboot);
  if (typeof calls === "string") return calls;
  const ovl = game.gameTask.ovl;
  const located = locateMonsterChunks(ovl);
  if (!located) return "this disc's game_task has no monster table";
  const chunks = readMonsterChunks(ovl, located.offset);
  const names = localizedMonsterNames(game, locale);
  const descriptions = readDescriptions(game, locale);
  const iconUvs = readMonsterIconUvs(game.eboot);
  const overlay = new Map(MONSTER_OVERLAY.map((m) => [m.id, m]));
  const familyName = (f: string) => bundle?.bestiary?.families?.[f] || f;
  const localizedPartName = (part: string) => {
    const en = partName(part);
    const tr = bundle?.bestiary?.parts?.[en] || en;
    return displayColumns(tr) > PART_NAME_COLUMNS ? tr.slice(0, PART_NAME_COLUMNS) : tr;
  };

  type Monster = { id: number; family: number; art: Buffer; chunk: MonsterChunk };
  const monsters: Monster[] = [];
  for (const { id, family, art } of BESTIARY_ART) {
    const chunk = chunks[id];
    if (!chunk?.hitzones?.[0]) continue;
    monsters.push({ id, family, art: Buffer.from(art, "base64"), chunk });
  }
  if (monsters.length === 0) return "no monster on this disc has hitzones";

  const header = 4 + 4 * BESTIARY_FAMILIES.length;
  const list = appender(header + monsters.length * MONSTER_SIZE);
  const head = Buffer.alloc(header);
  head.writeUInt16LE(monsters.length, 0);
  head.writeUInt16LE(BESTIARY_FAMILIES.length, 2);
  BESTIARY_FAMILIES.forEach((f, k) => head.writeUInt32LE(list.text(familyName(f)), 4 + 4 * k));

  const index = Buffer.alloc(monsters.length * MONSTER_SIZE);
  const pages = appender(0);
  let described = 0;
  for (const [k, m] of monsters.entries()) {
    const row = index.subarray(k * MONSTER_SIZE, (k + 1) * MONSTER_SIZE);
    const e = Buffer.alloc(ENTRY_SIZE);
    const page = appender(ENTRY_SIZE);
    // The disc's own text, else the built-in English (JP discs have none).
    const description =
      (descriptions && bestiaryEntryFor(descriptions, m.id)?.description) || BESTIARY_TEXT[m.id];
    if (description) described++;
    const lines = description ? wrap(clean(description)) : [];
    e.writeUInt32LE(lines.length ? page.text(lines.join("\n")) : 0, 0);
    e.writeUInt32LE(page.add(m.art), 4);
    e.writeUInt8(m.id, 8);
    const tables = m.chunk.hitzones!;
    const slots = Object.entries(overlay.get(m.id)?.hitzones ?? {})
      .filter(([, [t, r]]) => tables[t]?.[r])
      .slice(0, MAX_PARTS);
    // Without names for its parts, the table lists its rows.
    const parts: [string, number, number][] = slots.length
      ? slots.map(([p, [t, r]]) => [localizedPartName(p), t, r])
      : tables[0]!.slice(0, MAX_PARTS).map((_, r) => [`Part ${r + 1}`, 0, r]);
    e.writeUInt8(parts.length, 9);
    e.writeUInt8(Math.min(tables[0]!.length, ZONE_ROWS), 10);
    e.writeUInt16LE(Math.min(m.chunk.baseHp, 0xffff), 12);
    // Stylized monster icon UV on texture 0x8002 (set 11, 36×36).
    const iconUv = iconUvs.get(m.id);
    if (iconUv) {
      e.writeUInt8(iconUv[0], ICON_AT);
      e.writeUInt8(iconUv[1], ICON_AT + 1);
      e.writeUInt8(1, ICON_AT + 2);
    }
    // Tolerances: poison, paralysis, sleep, KO; each initial, increase, and duration (poison: damage).
    const t = m.chunk.tolerances;
    const status = [
      [t.poison.initial, t.poison.increase, t.poison.damage],
      [t.paralysis.initial, t.paralysis.increase, t.paralysis.duration],
      [t.sleep.initial, t.sleep.increase, t.sleep.duration],
      [t.ko.initial, t.ko.increase, t.ko.duration],
    ];
    status.flat().forEach((v, j) => e.writeUInt16LE(Math.min(v, 0xffff), 14 + 2 * j));
    // The zones (table 0's rows by the cutaway's cells), 9 values each.
    tables[0]!.slice(0, ZONE_ROWS).forEach((row, r) => {
      HITZONE_COLUMNS.forEach((c, j) => e.writeUInt8(row.values[c], ZONES_AT + r * 9 + j));
    });
    parts.forEach(([name, table, row], j) => {
      const at = PARTS_AT + j * PART_SIZE;
      e.writeUInt32LE(page.text(name), at);
      e.writeUInt8(row, at + 4);
      e.writeUInt8(table, at + 5);
      HITZONE_COLUMNS.forEach((c, i) => e.writeUInt8(tables[table]![row]!.values[c], at + 6 + i));
    });
    const bytes = Buffer.concat([e, ...page.pieces]);
    if (bytes.length > DISC_PAGE_BYTES) return `${names(m.id)}'s page is too long`;
    row.writeUInt32LE(list.text(names(m.id)), 0);
    row.writeUInt32LE(pages.add(bytes), 4);
    row.writeUInt32LE(pageCheck(bytes), 8);
    row.writeUInt16LE(bytes.length, 12);
    row.writeUInt8(m.family, 14);
    // The Info books that open it (0 for none).
    (BESTIARY_BOOKS[m.id] ?? []).forEach((book, j) => row.writeUInt8(book, 15 + j));
  }
  const data = Buffer.concat([head, index, ...list.pieces]);
  return { data, pages: Buffer.concat(pages.pieces), calls, monsters: monsters.length, described };
}

export const bestiaryObjects = () => decodeObjects(BESTIARY_OBJECTS);

export const bestiary: LoaderFeature = {
  title: "Bestiary",
  on: (settings) => settings["monsterList.bestiary"],
  prepare: ({ game, settings, sites, options }) => {
    const found = prepareBestiary(game, settings["mods.language"], options.localeBundle);
    if (typeof found === "string") return found;
    const reader = discPageReader(game.eboot);
    if (typeof reader === "string") return reader;
    const { data, pages, calls, monsters, described } = found;
    const sprites =
      typeof sites === "string" ? null : findSpriteExterns(game.eboot!, sites.segment);
    const crowns = typeof sites === "string" ? {} : findCrownExterns(game.eboot!, sites.segment);
    return {
      objects: [...bestiaryObjects(), ...reader.objects],
      externs: { ...reader.externs, ...(sprites ?? {}), ...crowns },
      data: { rf_bestiary: data },
      disc: { rf_bestiary_pages: pages },
      calls,
      report: {
        title: "Bestiary",
        notes: [
          "The Monster List (START, Reference) becomes a Bestiary: a monster book, by family, with each monster's description, hunts, Guild Card crowns, weaknesses, a cutaway of its hitzones and its status tolerances.",
        ],
        lines: [],
        summary: `Bestiary: ${monsters} monsters, ${described} with the game's description (${data.length} bytes, ${pages.length} on the disc)`,
      },
    };
  },
};
