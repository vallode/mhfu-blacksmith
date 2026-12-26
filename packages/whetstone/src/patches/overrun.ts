/**
 * Snappy Litter! (`quests.overrun`): a High Rank Guild quest where a pack of
 * eight Velocidromes is out at once, and the goal is to hunt them all.
 * Blob code runs it (`blob/overrun.c`, on the code loader's quest load and
 * quest frame hooks); this file picks the quest it starts from, finds the
 * game's spawn and adds the quest's board record.
 *
 * - The quest: an ID no quest uses but the game keeps a clear flag for
 *   (2014, as `endless.ts` found), put on the Guild's 6★ list by the blob
 *   (`quest-lists.ts`) and on its `level6.mib` here. Its file is a High Rank
 *   Guild hunt of Velocidromes in the Jungle (the template: 2006, Flanked by
 *   Velocidrome, on an unshuffled disc), rewritten by the blob after each
 *   load: the template's list of them is ended after the first, which the
 *   pack is copied from.
 * - The pack: seven more of the template's Velocidrome, let out by the
 *   game's own spawn (EU game_task 0x09AB2958), which the game's tracks of
 *   large monsters call.
 */
import { decodeObjects } from "../blob/link.js";
import { OVERRUN_OBJECTS } from "../blob/overrun-object.js";
import type { Edits } from "../edits.js";
import { addBoardRecord, type NewRecord } from "../game/board-add.js";
import { RECORD_HEADER_SIZE, RECORD_QUEST_ID } from "../game/board.js";
import { HUNT_FLAGS, SLAY_FLAGS, setGoals } from "../game/goals.js";
import type { GameData, LoadedQuest } from "../game/load.js";
import { FEE, PENALTY, QUEST_TYPE, REWARD, TARGET_NUM } from "../game/quest-fields.js";
import { MON_DATA_SIZE, readSpawns } from "../game/spawns.js";
import { questTier } from "../game/tiers.js";
import type { LocaleBundle } from "../locale.js";
import { questHub } from "mhfu-extract/src/emit/quests.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { TEST_SLOT, textRoom, textStrings, type QuestText } from "./endless.js";
import { findQuestLoadSites, type HookSites } from "./game-hooks.js";
import { findMonsterExterns } from "./monster-hp.js";
import { findAll, maskImmediates } from "./mips.js";
import { boardList, listIndex } from "./quest-lists.js";
import { Writer } from "mhfu-extract/src/quests/document.js";

export const VELOCIDROME = 27;
/** The Jungle by day and by night: the quest's text is the Jungle's. */
const JUNGLE = new Set([6, 20]);
/** The pack: the template's Velocidrome and seven more (`MAX_EXTRAS` in overrun.c). */
export const PACK = 8;
const QUEST_REWARD = 20000;

export const QUEST = {
  id: 2014,
  board: "guild",
  star: 6,
  stars: 6,
  level: "mission_jpn/level6.mib",
  /** The template on an unshuffled disc; another Velocidrome hunt otherwise. */
  template: 2006,
  fee: 1200,
  reward: QUEST_REWARD,
  /** A third of the reward, as the game's. */
  penalty: Math.round(QUEST_REWARD / 3 / 100) * 100,
  text: {
    title: "Snappy Litter!",
    goal: `Hunt ${PACK} Velocidrome`,
    fail: "Reward Zero\nTime Over",
    details:
      "Meow! I was minding my own\npurr-sonal business when I\nturned a corner and saw not\n" +
      "one but EIGHT Velocidromes!\nThere must be a real alpha\namongst them. Culling this\n" +
      "herd is your purr-ogative,\nHunter!",
    /** As the template's card has it ("2 Velocidrome"): its quarry only. */
    monsters: `${PACK} Velocidrome`,
    client: "Terrified Felyne",
  } satisfies QuestText,
} as const;

/**
 * The start of the game's spawn, `spawn(monsters, record)` (EU game_task
 * 0x09AB2958), immediates masked: it allocates a unit for the record's
 * emID, sets it up, gives it a slot and places it from the record.
 */
const SPAWN_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x00a08821, 0x90a50000, 0x0e6ac576,
  0x00809021, 0x00408021, 0x56000003, 0x3c0208a6, 0x1000003b, 0x8fbf000c, 0x8c442c5c, 0x3c020008,
  0x00821021, 0x8c420034, 0x54400005, 0x3c020008, 0x3c020008, 0x00821021, 0x10000008, 0xac500034,
].map(maskImmediates);

/** The game's spawn (a game_task address), or why it can't be found. */
export function findSpawn(game: GameData): number | string {
  const { buf } = game.gameTask.ovl.reader;
  const hits = findAll(buf, SPAWN_SIGNATURE, 0, buf.length, maskImmediates);
  if (hits.length !== 1) return "this game's monster spawn doesn't match";
  return game.gameTask.ovl.loadBase + hits[0]!;
}

export interface OverrunTables {
  template: LoadedQuest;
  payload: Buffer;
  /** Where the blob writes the text: the template's own. */
  textAt: number;
  /** The template's second Velocidrome record, which the blob turns into the list's end, or 0. */
  cut: number;
}

/** The bytes `write_text` in overrun.c writes: the strings, six pointers, seven languages. */
export const textBytes = (t: QuestText) =>
  ((Buffer.byteLength(textStrings(t).join("\0") + "\0", "utf8") + 3) & ~3) + 6 * 4 + 7 * 4;

/**
 * A High Rank Guild hunt of Velocidromes in the Jungle, and nothing else
 * large, all in one list (so ending it after the first leaves one): the
 * template if the quests have it so, or the one of the most stars.
 */
function localizeOverrunText(bundle?: LocaleBundle): QuestText {
  const tr = bundle?.quests?.[String(QUEST.id)];
  if (!tr) return QUEST.text;
  return {
    title: tr.title || QUEST.text.title,
    goal: tr.goal || QUEST.text.goal,
    fail: tr.fail || QUEST.text.fail,
    details: tr.details || QUEST.text.details,
    monsters: tr.monsters || QUEST.text.monsters,
    client: tr.client || QUEST.text.client,
  };
}

export function overrunTables(
  game: GameData,
  edits: Edits,
  text: QuestText = QUEST.text,
): OverrunTables | string {
  const candidates = game.quests.flatMap((quest) => {
    const { header } = quest.parsed;
    const tier = questTier(quest.parsed);
    if (tier?.band !== "high" || questHub(header.questId) !== "guild") return [];
    if (!JUNGLE.has(header.map)) return [];
    const payload = edits.questNow(quest);
    const large = readSpawns(payload, header).large;
    if (
      large.length === 0 ||
      large.some(
        (s, k) =>
          s.monsterId !== VELOCIDROME ||
          s.quantity !== 1 ||
          s.offset !== large[0]!.offset + k * MON_DATA_SIZE,
      )
    ) {
      return [];
    }
    const goals = setGoals(payload);
    if (
      goals.length !== 1 ||
      (goals[0]!.flags !== HUNT_FLAGS && goals[0]!.flags !== SLAY_FLAGS) ||
      goals[0]!.id !== VELOCIDROME ||
      goals[0]!.count !== large.length
    ) {
      return [];
    }
    const room = textRoom(payload);
    if (!room || room.end - room.start < textBytes(text)) return [];
    return [{ quest, payload, room, cut: large[1]?.offset ?? 0 }];
  });
  candidates.sort(
    (a, b) =>
      Number(b.quest.parsed.header.questId === QUEST.template) -
        Number(a.quest.parsed.header.questId === QUEST.template) ||
      b.quest.parsed.header.questStars - a.quest.parsed.header.questStars ||
      a.quest.parsed.header.questId - b.quest.parsed.header.questId,
  );
  const pick = candidates[0];
  if (!pick) return "no High Rank Guild hunt of Velocidromes in the Jungle can be its template";
  return { template: pick.quest, payload: pick.payload, textAt: pick.room.start, cut: pick.cut };
}

const DATA_MAGIC = 0x3144524f; // "ORD1"
const DATA_BYTES = 40;

/** The blob's tables (`struct data` in overrun.c), then the text. */
export function encodeOverrun(
  t: OverrunTables,
  list: { list: number; index: number },
  questText: QuestText = QUEST.text,
): Buffer {
  const w = new Writer();
  w.fill(0, DATA_BYTES);
  const text = w.pos;
  w.bytes(
    Buffer.from(
      textStrings(questText)
        .map((s) => `${s}\0`)
        .join(""),
      "utf8",
    ),
  );
  w.align(4);
  [
    DATA_MAGIC,
    QUEST.id | (t.template.parsed.header.questId << 16),
    QUEST.stars | ((PACK - 1) << 8) | (list.index << 16),
    QUEST.fee,
    QUEST.reward,
    QUEST.penalty,
    list.list,
    text,
    t.textAt,
    t.cut,
  ].forEach((v, n) => w.patch32(n * 4, v >>> 0));
  return w.done();
}

/** The board record: the template's header with the quest's ID, stars, money and goal. */
export function overrunRecord(t: OverrunTables, questText: QuestText = QUEST.text): NewRecord {
  const header = Buffer.from(t.payload.subarray(0x4c, 0x4c + RECORD_HEADER_SIZE));
  const field = (offset: number) => offset - 0x4c;
  const STORY = (1 << 25) | (1 << 26);
  header.writeUInt32LE((header.readUInt32LE(field(QUEST_TYPE)) & ~STORY) >>> 0, field(QUEST_TYPE));
  header.writeUInt32LE(QUEST.fee, field(FEE));
  header.writeUInt32LE(QUEST.reward, field(REWARD));
  header.writeUInt32LE(QUEST.penalty, field(PENALTY));
  header.writeUInt16LE(PACK, field(TARGET_NUM));
  header.writeUInt16LE(QUEST.id, RECORD_QUEST_ID);
  header.writeUInt8(QUEST.stars, RECORD_QUEST_ID + 2);
  return { header, strings: textStrings(questText) };
}

const TITLE = "Snappy Litter!";

/** What `quests.overrun` adds, or why it can't go in. */
export function prepareOverrun(
  game: GameData,
  edits: Edits,
  sites: HookSites,
  test = false,
  bundle?: LocaleBundle,
) {
  const { eboot } = game;
  const { segment } = sites;
  const questLoad = findQuestLoadSites(
    eboot,
    segment,
    game.lobbyTask.ovl.reader.buf,
    game.lobbyTask.ovl.loadBase,
    game.gameTask.ovl.reader.buf,
    game.gameTask.ovl.loadBase,
  );
  if (typeof questLoad === "string") return questLoad;
  const monsters = findMonsterExterns(game.gameTask.ovl.reader.buf, game.gameTask.ovl);
  if (typeof monsters === "string") return monsters;
  const spawn = findSpawn(game);
  if (typeof spawn === "string") return spawn;
  const slot = { ...QUEST, ...(test ? TEST_SLOT : {}) };
  const list = boardList(eboot, segment, slot);
  if (typeof list === "string") return list;
  const board = game.boards.find((b) => b.path === slot.level);
  if (!board) return `${slot.level} wasn't read`;
  if (board.records.some((r) => r.questId === QUEST.id)) {
    return `${slot.level} already has quest ${QUEST.id}`;
  }
  const questText = localizeOverrunText(bundle);
  const t = overrunTables(game, edits, questText);
  if (typeof t === "string") return t;
  const record = overrunRecord(t, questText);
  const withRecord = (e: Edits) => addBoardRecord(e.dataFileNow(board.index), record);
  const checked = withRecord(edits);
  if (typeof checked === "string") return `${board.path}: ${checked}`;
  const data = encodeOverrun(t, { list: list.list, index: listIndex(slot) }, questText);
  const report: Report = {
    title: TITLE,
    notes: [
      `${QUEST.text.title} (Guild ${QUEST.star}★, quest ${QUEST.id}): from quest ${t.template.parsed.header.questId}, ${PACK} Velocidromes at once, ${QUEST.fee}z fee, ${QUEST.reward}z reward.`,
    ],
    lines: [],
    summary: `${TITLE}: on (Guild ${QUEST.star}★)`,
  };
  return {
    data: { rf_overrun_data: data },
    externs: {
      rf_overrun_lists: list.table,
      rf_overrun_default_buf: questLoad.defaultBuffer,
      rf_overrun_spawn: spawn,
      rf_monsters: monsters.rf_monsters!,
    },
    questLoad,
    report,
    /** Adds the board record onto the board file as it is by then. */
    patch: (e: Edits) => {
      const out = withRecord(e);
      if (typeof out === "string") throw new Error(`${board.path}: ${out}`);
      out.copy(e.dataFile(board.index));
    },
  };
}

export const overrunObjects = () => decodeObjects(OVERRUN_OBJECTS);

export const overrun: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["quests.overrun"],
  prepare: ({ sites, game, edits, overrunTest, options }) => {
    if (typeof sites === "string") return sites;
    const found = prepareOverrun(game, edits, sites, overrunTest, options.localeBundle);
    if (typeof found === "string") return found;
    // The disc's choice + 1: an extern's address is never 0.
    const externs = { ...found.externs, rf_overrun_test: overrunTest ? 2 : 1 };
    return { objects: overrunObjects(), ...found, externs };
  },
};
