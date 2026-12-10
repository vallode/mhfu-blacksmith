/**
 * Alternative goals (`quests.alternativeGoals`): a few quests clear by
 * either of two goals. Sinking Feeling (Village 1★, deliver 3 Popo Tongues)
 * also clears when its Tigrex is hunted. All of it is data.
 *
 * What the game does (EU addresses; the same code on US, JP and FUC):
 *
 * - A quest has two goal slots (`game/goals.ts`) and a byte for how many
 *   must be met (header `0x6A`, kept at quest `+0x67C`). Every goal is
 *   counted down and gets bit 0x20 once met, whichever the byte says.
 * - The clear check (EU 0x0886E828) makes a mask of the met goals and tests
 *   it by that byte: 2, both (mask 3); 1, the first (mask & 1); anything
 *   else never clears. The disc's quests need 1 with one goal or 2 with two,
 *   and so do the downloadable ones (49 and 3). Whetstone makes anything
 *   else, so any quest's 0 or 3 and up, mean "any goal met" (`GOALS_ANY`, 3): the
 *   "anything else" branch (`b` to the end, `move v0, zero`) goes to the
 *   test the other two share, with the mask's "any bit set" as its value.
 * - A kill or capture (EU 0x0886AEEC) notes the monster at quest `+0x24`
 *   when `is_goal(quest, emID)` (EU 0x08870264) says it's one of the goals,
 *   which the goal's "met" event then carries. It walks the two goals and,
 *   for a monster goal whose emID is the one asked about, takes it for 2,
 *   takes it only if it's the first for 1, and passes it over otherwise;
 *   anything else is made to take it, as for 2. Other monsters are never
 *   goals: the emID is compared before the byte is read.
 * - The quest file gets the second goal (a hunt of the monster: a kill or a
 *   capture) and `GOALS_ANY`, as do its board records (their header copy
 *   holds the goals), and every language's goal line says both.
 */
import type { Edits } from "../edits.js";
import {
  questRecords,
  readBoardRecords,
  readRecordText,
  recordBase,
  type BoardFile,
  type BoardRecord,
} from "../game/board.js";
import { usedEnd } from "../game/board-add.js";
import {
  GOALS_NEEDED,
  GOAL_ITEM,
  GOAL_OFFSETS,
  HUNT_FLAGS,
  readGoals,
  writeGoal,
  type Goal,
} from "../game/goals.js";
import type { GameData, LoadedQuest } from "../game/load.js";
import { readQuestText, writeQuestText, type QuestText } from "../game/quest-text.js";
import { readSpawns } from "../game/spawns.js";
import { notApplied, type Report } from "../report.js";
import { codeSegment, findUnique, maskWord } from "./mips.js";

const TITLE = "Alternative goals";

/** Goals needed: any one of them. The game's own are 1 and 2. */
export const GOALS_ANY = 3;

export const TIGREX = 75;

/** The goal line's pointer in a `StringPTRs` block. */
const S_GOAL = 4;
/** `LangPTRs` entries. */
const LANG_SLOTS = 7;

/** A goal line's language, as `ALTERNATIVES` words them. */
export type GoalLanguage = "en" | "de" | "fr" | "es" | "it" | "ja";

export interface Alternative {
  quest: number;
  name: string;
  /** The monster whose hunt also clears it. */
  monster: number;
  /** What goes after each language's goal line. */
  or: Record<GoalLanguage, string>;
}

export const ALTERNATIVES: readonly Alternative[] = [
  {
    quest: 10004,
    name: "Sinking Feeling",
    monster: TIGREX,
    or: {
      en: " or\nHunt the Tigrex",
      de: "\noder den Tigrex erjagen",
      fr: "\nou chasser le Tigrex",
      es: "\no caza al Tigrex",
      it: "\no caccia il Tigrex",
      ja: "\nまたはティガレックスの狩猟",
    },
  },
];

/** The clear check's test of the goals needed (EU 0x0886E8AC). */
export const CLEAR_CHECK = [
  0x9086067c, // lbu  a2, 0x67C(a0)   goals needed
  0x24020002, // li   v0, 2
  0x50c2000f, // beql a2, v0, both
  0x31230003, //  andi v1, t1, 3
  0x24030001, // li   v1, 1
  0x50c30003, // beql a2, v1, test
  0x31220001, //  andi v0, t1, 1     the first
  0x10000015, // b    end             anything else: not cleared
  0x00001021, //  move v0, zero
  0x14430012, // test: bne v0, v1, no
  0x00000000,
] as const;
/** The `b end` and its delay slot, in `CLEAR_CHECK`. */
const CLEAR_ELSE = 7;
/** `b test` (one word past the delay slot) and `sltu v0, zero, t1`: any goal met. */
export const CLEAR_ANY = [0x10000001, 0x0009102b] as const;

/** `is_goal`'s test of the goals needed (EU 0x088702A8), reached only for a monster goal whose emID matched. */
export const GOAL_CHECK = [
  0x9083067c, // lbu  v1, 0x67C(a0)
  0x5065000e, // beql v1, a1(2), yes
  0x24020001, //  li   v0, 1
  0x10620003, // beq  v1, v0(1), first
  0x00000000,
  0x10000005, // b    next          anything else: pass this goal over
  0x00000000,
  0x15400003, // first: bnez t2, next
  0x00000000,
  0x10000006, // b    yes
  0x00000000,
] as const;
/** The `b next` in `GOAL_CHECK`, which becomes `b yes` (`jr ra`, v0 still 1). */
const GOAL_ELSE = 5;
export const GOAL_ANY = 0x1000000a;

export interface GoalSites {
  /** File offsets in the EBOOT. */
  clear: number;
  goal: number;
}

/** Where the two tests are in the EBOOT, or why not. */
export function findGoalSites(eboot: Buffer): GoalSites | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [clear, goal] = findUnique(eboot, segment, [
    CLEAR_CHECK.map(maskWord),
    GOAL_CHECK.map(maskWord),
  ]);
  if (clear == null) return "this game's quest clear check doesn't match";
  if (goal == null) return "this game's quest goal check doesn't match";
  const file = (vaddr: number) => vaddr - segment.vaddr + segment.offset;
  return { clear: file(clear), goal: file(goal) };
}

/** Any goal met clears a quest that needs `GOALS_ANY`, and either goal's monster is a goal. */
export function patchGoalChecks(eboot: Buffer, sites: GoalSites): void {
  CLEAR_ANY.forEach((w, k) => eboot.writeUInt32LE(w, sites.clear + (CLEAR_ELSE + k) * 4));
  eboot.writeUInt32LE(GOAL_ANY, sites.goal + GOAL_ELSE * 4);
}

/** Kana, CJK and full-width forms: a line the JP disc's own text has. */
const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff\uff00-\uffef]/;

/**
 * Each text block's language: the slot's on an EU disc (German to Italian,
 * the rest English), whatever its letters; on a JP disc Japanese where the
 * line has Japanese in it (FUComplete's are English); English on US.
 */
export function blockLanguage(
  region: string,
  slots: readonly number[],
  line: string,
): GoalLanguage {
  if (region === "eu") {
    const EU_SLOTS: Record<number, GoalLanguage> = { 2: "de", 3: "fr", 4: "es", 5: "it" };
    return EU_SLOTS[slots[0]!] ?? "en";
  }
  return region === "jp" && JAPANESE.test(line) ? "ja" : "en";
}

/** Each goal string's new line, or why the text can't take it. */
export function goalChanges(
  text: QuestText,
  region: string,
  alt: Alternative,
): Map<number, string> | string {
  if (text.locked) return text.locked;
  const changes = new Map<number, string>();
  for (const block of text.blocks) {
    const ptr = block.pointers[1]!;
    const line = block.texts[1]!;
    if (ptr === 0 || changes.has(ptr)) continue;
    if (line.includes("\n")) return "its goal line already takes two lines";
    changes.set(ptr, line + alt.or[blockLanguage(region, block.slots, line)]);
  }
  return changes;
}

/**
 * The quest as the game has it, with nothing else in its second goal slot
 * and the monster among its large monsters; why not otherwise.
 */
export function checkQuest(payload: Buffer, quest: LoadedQuest, alt: Alternative): string | null {
  const goals = readGoals(payload);
  if (payload[GOALS_NEEDED] !== 1) return "it doesn't need just the one goal";
  if (!(goals[0]!.flags & GOAL_ITEM)) return "its goal isn't a delivery";
  if (goals[1]!.flags !== 0) return "it has a second goal";
  const large = readSpawns(payload, quest.parsed.header).large;
  if (!large.some((s) => s.monsterId === alt.monster)) return "the monster isn't on it";
  return null;
}

/** The new lines, each once, NUL-ended on 4-byte boundaries, and where each is. */
function packLines(changes: ReadonlyMap<number, string>) {
  const lines = [...new Set(changes.values())];
  const at: number[] = [];
  let size = 0;
  for (const line of lines) {
    at.push(size);
    size += (Buffer.byteLength(line, "utf8") + 1 + 3) & ~3;
  }
  const strings = Buffer.alloc(size);
  lines.forEach((line, k) => strings.write(line, at[k]!, "utf8"));
  return { strings, at: (line: string) => at[lines.indexOf(line)]! };
}

/** Points each block's goal at its line in `changes`, the lines being at `base`. */
function pointGoals(
  buf: Buffer,
  text: QuestText,
  changes: ReadonlyMap<number, string>,
  base: number,
  at: (line: string) => number,
): void {
  for (const block of text.blocks) {
    const line = changes.get(block.pointers[1]!);
    if (line !== undefined) buf.writeUInt32LE(base + at(line), block.offset + S_GOAL);
  }
}

/** The loader's quest buffer (`QUEST_MAX` in endless.ts). */
const QUEST_MAX = 0x6800;

/** How long the quest would be with `changes` appended to `payload`, aligned as `appendToQuest` does. */
export function grownSize(payload: Buffer, changes: ReadonlyMap<number, string>): number {
  return changes.size === 0
    ? payload.length
    : ((payload.length + 3) & ~3) + packLines(changes).strings.length;
}

/** Whether a quest file of `size` bytes still fits its sectors (`capacity`) and the loader's buffer. */
export const fitsQuest = (size: number, capacity: number) => size <= Math.min(capacity, QUEST_MAX);

/** Each block's goal line as `changes` has it, appended to the quest and pointed at. */
function appendGoalLines(
  edits: Edits,
  quest: LoadedQuest,
  text: QuestText,
  changes: ReadonlyMap<number, string>,
): void {
  const { strings, at } = packLines(changes);
  const offset = edits.appendToQuest(quest, strings);
  pointGoals(edits.quest(quest), text, changes, offset, at);
}

/**
 * Each block's goal line as `changes` has it, in the board file's padding
 * after the last byte its records use (`usedEnd`), and pointed at; why not,
 * where the padding is too short or another record shares the blocks.
 */
export function padGoalLines(
  data: Buffer,
  records: readonly BoardRecord[],
  record: BoardRecord,
  text: QuestText,
  changes: ReadonlyMap<number, string>,
): string | null {
  const own = new Set(text.blocks.map((b) => b.offset));
  for (const other of records) {
    if (other === record) continue;
    if (other.stringPtrTbl === record.stringPtrTbl) return "another quest shares its text";
    for (let k = 0; k < LANG_SLOTS; k++) {
      if (own.has(data.readUInt32LE(other.stringPtrTbl + k * 4))) {
        return "another quest shares its text";
      }
    }
  }
  const used = usedEnd(data, records);
  if (typeof used === "string") return used;
  const { strings, at } = packLines(changes);
  const base = (used.end + 3) & ~3;
  if (base + strings.length > data.length) return "its goal line has no room";
  strings.copy(data, base);
  pointGoals(data, text, changes, base, at);
  return null;
}

/**
 * Writes as many of the lines as fit among the quest's own strings
 * (`writeQuestText`), dropping the longest first; the ones left over, to
 * append. The file can only grow within its sectors.
 */
export function writeWhatFits(
  payload: Buffer,
  text: QuestText,
  changes: ReadonlyMap<number, string>,
): Map<number, string> {
  const rest = new Map<number, string>();
  const tried = new Map(changes);
  const bytes = (line: string) => Buffer.byteLength(line, "utf8");
  while (tried.size > 0 && !writeQuestText(payload, text, tried)) {
    const [longest] = [...tried].sort((a, b) => bytes(b[1]) - bytes(a[1]))[0]!;
    rest.set(longest, tried.get(longest)!);
    tried.delete(longest);
  }
  return rest;
}

/** The quest's records in a board file (`data`, as edited so far) given the second goal and its line; why not. */
export function addToBoard(
  data: Buffer,
  read: BoardFile,
  alt: Alternative,
  goal: Goal,
  region: string,
): string | null {
  const records = readBoardRecords(data);
  const mine = records?.filter((r) => r.questId === alt.quest) ?? [];
  if (!records || mine.length === 0) return "it no longer reads as a board with the quest";
  const board = { ...read, data, records };
  for (const record of mine) {
    const base = recordBase(record);
    if (data[base + GOALS_NEEDED] !== 1 || data.readUInt32LE(base + GOAL_OFFSETS[1]) !== 0) {
      return "its record has other goals than the quest";
    }
    writeGoal(data, 1, goal, base);
    data[base + GOALS_NEEDED] = GOALS_ANY;
    const { text } = readRecordText(data, board, record);
    const lines = goalChanges(text, region, alt);
    if (typeof lines === "string") return lines;
    if (writeQuestText(data, text, lines)) continue;
    const padded = padGoalLines(data, records, record, text, lines);
    if (padded) return padded;
  }
  return null;
}

/** Gives the quest its second goal: in the file and its board records, goals and text. */
function addAlternative(game: GameData, edits: Edits, alt: Alternative): string | null {
  const quest = game.quests.find((q) => q.parsed.header.questId === alt.quest);
  if (!quest) return "this disc has no such quest";
  const now = edits.questNow(quest);
  const wrong = checkQuest(now, quest, alt);
  if (wrong) return wrong;

  // Tried on copies first: nothing changes unless every part fits.
  const payload = Buffer.from(now);
  const goal = { flags: HUNT_FLAGS, id: alt.monster, count: 1 };
  writeGoal(payload, 1, goal);
  payload[GOALS_NEEDED] = GOALS_ANY;
  const text = readQuestText(payload, quest.parsed.header);
  const changes = goalChanges(text, game.region, alt);
  if (typeof changes === "string") return changes;
  // Where the lines don't fit among the quest's strings, they go after its end.
  const rest = writeWhatFits(payload, text, changes);
  if (!fitsQuest(grownSize(payload, rest), quest.file.capacity)) {
    return "its goal line has no room";
  }

  const files = new Map<number, Buffer>();
  for (const { board: read } of questRecords(game.boards, alt.quest)) {
    if (files.has(read.index)) continue;
    // Its records as earlier patches left the file, which may have added or laid them out again.
    const data = Buffer.from(edits.dataFileNow(read.index));
    files.set(read.index, data);
    const why = addToBoard(data, read, alt, goal, game.region);
    if (why) return `${read.path}: ${why}`;
  }

  payload.copy(edits.quest(quest));
  if (rest.size > 0) appendGoalLines(edits, quest, text, rest);
  for (const [index, data] of files) data.copy(edits.dataFile(index));
  return null;
}

export function addAlternativeGoals(game: GameData, edits: Edits): Report {
  const sites = findGoalSites(Buffer.from(edits.eboot()));
  if (typeof sites === "string") return notApplied(TITLE, sites);
  const notes: string[] = [];
  const added: string[] = [];
  for (const alt of ALTERNATIVES) {
    const why = addAlternative(game, edits, alt);
    if (why) notes.push(`${alt.name} isn't in this image: ${why}.`);
    else added.push(alt.name);
  }
  if (added.length === 0) {
    return notApplied(TITLE, notes.map((n) => n.replace(/\.$/, "")).join("; "));
  }
  patchGoalChecks(edits.eboot(), sites);
  notes.unshift(`Quests cleared by either of two goals: ${added.join(", ")}.`);
  return {
    title: TITLE,
    notes,
    lines: ALTERNATIVES.filter((a) => added.includes(a.name)).map((a) => ({
      where: a.name,
      text: `or hunt the ${a.monster === TIGREX ? "Tigrex" : `monster ${a.monster}`}`,
    })),
    summary:
      added.length < ALTERNATIVES.length
        ? `${TITLE}: applied, but not: ${ALTERNATIVES.filter((a) => !added.includes(a.name))
            .map((a) => a.name)
            .join(", ")}`
        : `${TITLE}: applied`,
  };
}
