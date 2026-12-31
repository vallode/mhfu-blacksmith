/**
 * Names for the Japanese collaborations' gear and items on EU and US discs
 * (Amezari Bowgun G, Famitsu Ticket …). Always on; not a setting.
 *
 * What the discs have: the records, recipes and models of all of it are on
 * every disc, but EU's and US's text calls each "dummy", name and
 * description, in all five languages (DATA.BIN 19 to 23, the message files).
 * Their materials come from Event Quests only Japan got, which Whetstone puts on
 * every disc (`dlc-quests.ts`), so they can be made: but the Weapon Tree and
 * the Item List leave out what the disc names "dummy", and the rest of the
 * game's screens show that word.
 *
 * So the text gets the names mhfu-extract's data has, in English in every
 * language, and a description. A message table is a list of offsets, so a
 * string can be anywhere after its table's start: the new ones are written
 * over the leggings' descriptions that repeat an earlier one (9 KB or more a
 * language), whose offsets then share the first. The files keep their size.
 * A text a language does have (German names some waist pieces) is kept.
 *
 * JP and FUComplete discs name all of it already.
 */
import { readMessageFile, type MessageTable } from "mhfu-extract/src/strings/messages.js";
import { EQUIPMENT_NAME_MESSAGES } from "mhfu-extract/src/strings/skill-item-names.js";
import { EQUIPMENT_NAME_TABLES, type NameTable } from "mhfu-extract/src/strings/names.js";
import type { Edits } from "../edits.js";
import type { GameData } from "../game/load.js";
import { tableName } from "../names.js";
import { notApplied, type Report } from "../report.js";

const TITLE = "Names for Japan's event gear";

/** The message file of each language, and what its descriptions say of an item and of gear. */
export const LANGUAGES: readonly { file: number; item: string; gear: string }[] = [
  {
    file: 19,
    item: "Something from a quest that\nonly Japan once had.",
    gear: "Made with the prizes of\nquests only Japan once had.",
  },
  {
    file: 20,
    item: "Vient d'une quête autrefois\nréservée au Japon.",
    gear: "Forgé grâce à des quêtes\nautrefois réservées au Japon.",
  },
  {
    file: 21,
    item: "Aus einer Quest, die es\neinst nur in Japan gab.",
    gear: "Aus Quests, die es einst\nnur in Japan gab.",
  },
  {
    file: 22,
    item: "Viene da una missione un\ntempo solo giapponese.",
    gear: "Creato grazie a missioni un\ntempo solo giapponesi.",
  },
  {
    file: 23,
    item: "Viene de una misión que antes\nsolo tenía Japón.",
    gear: "Hecho gracias a misiones que\nantes solo tenía Japón.",
  },
];

/** The tables of names, by message table; the descriptions of each are in the table after it. */
const NAMES: readonly { table: number; names: NameTable }[] = [
  { table: 1, names: "ItemID" },
  ...(Object.keys(EQUIPMENT_NAME_MESSAGES) as (keyof typeof EQUIPMENT_NAME_MESSAGES)[]).map(
    (kind) => ({ table: EQUIPMENT_NAME_MESSAGES[kind], names: EQUIPMENT_NAME_TABLES[kind] }),
  ),
];
/** The leggings' descriptions, the last of those tables: the room for the new strings. */
export const ROOM_TABLE = EQUIPMENT_NAME_MESSAGES.leggings + 1;

const isDummy = (bytes: Buffer) => /^dummy$/i.test(bytes.toString("latin1").trim());

/** Names what `file` (a message file's bytes) calls "dummy", in place; how many names, or why not. */
export function nameDummies(file: Buffer, texts: { item: string; gear: string }): number | string {
  const tables = readMessageFile(file);
  const roomTable = tables?.[ROOM_TABLE];
  if (!tables || !roomTable) return "its text isn't laid out as expected";

  // What each entry is to say, by string: the names, then the one description of each kind.
  const wanted = new Map<string, { table: MessageTable; index: number }[]>();
  const want = (text: string, table: MessageTable, index: number) =>
    wanted.set(text, [...(wanted.get(text) ?? []), { table, index }]);
  let named = 0;
  for (const { table: at, names } of NAMES) {
    const table = tables[at]!;
    const descriptions = tables[at + 1]!;
    const item = names === "ItemID";
    table.strings.forEach(({ bytes }, id) => {
      const name = id > 0 && isDummy(bytes) ? tableName(names, id) : null;
      if (!name || /^dummy$/i.test(name)) return;
      want(name, table, id);
      named++;
      // An item's description has its ID; gear shares some, so theirs are in an order of their own.
      if (item && isDummy(descriptions.strings[id]!.bytes)) want(texts.item, descriptions, id);
    });
    if (item) continue;
    descriptions.strings.forEach(({ bytes }, index) => {
      if (isDummy(bytes)) want(texts.gear, descriptions, index);
    });
  }

  // The room: strings that repeat an earlier one, which their offsets share from now on.
  const first = new Map<string, number>();
  const room: { offset: number; size: number; index: number; same: number }[] = [];
  if (new Set(roomTable.strings.map(({ offset }) => offset)).size < roomTable.strings.length) {
    return "its descriptions share their text already"; // so writing over one could change another
  }
  roomTable.strings.forEach(({ offset, bytes }, index) => {
    if (isDummy(bytes)) return;
    const text = bytes.toString("latin1");
    const same = first.get(text);
    if (same === undefined) first.set(text, offset);
    else room.push({ offset, size: bytes.length + 1, index, same });
  });
  const point = (table: MessageTable, index: number, offset: number) =>
    file.writeUInt32LE(offset - table.offset, table.offset + index * 4);

  // Placed before anything is written, so a file without the room is left as it was.
  const taken = new Set<(typeof room)[number]>();
  const left = room.map((slot) => ({ slot, at: slot.offset, size: slot.size }));
  const placed: { bytes: Buffer; at: number; entries: { table: MessageTable; index: number }[] }[] =
    [];
  for (const [text, entries] of wanted) {
    const bytes = Buffer.from(`${text}\0`, "utf8");
    const spot = left.find(({ size }) => size >= bytes.length);
    if (!spot) return "its text has no room for them";
    taken.add(spot.slot);
    placed.push({ bytes, at: spot.at, entries });
    spot.at += bytes.length;
    spot.size -= bytes.length;
  }
  for (const { index, same } of taken) point(roomTable, index, same);
  for (const { bytes, at, entries } of placed) {
    bytes.copy(file, at);
    for (const { table, index } of entries) point(table, index, at);
  }
  return named;
}

export function patchJapanNames(game: Pick<GameData, "dataBin">, edits: Edits): Report {
  const done: { file: number; bytes: Buffer }[] = [];
  let count = 0;
  for (const { file, ...texts } of LANGUAGES) {
    if (file >= game.dataBin.fileCount) return notApplied(TITLE, `DATA.BIN has no file ${file}`);
    const bytes = Buffer.from(edits.dataFileNow(file));
    const named = nameDummies(bytes, texts);
    if (typeof named === "string") return notApplied(TITLE, named);
    count = Math.max(count, named);
    done.push({ file, bytes });
  }
  for (const { file, bytes } of done) bytes.copy(edits.dataFile(file));
  return {
    title: TITLE,
    notes: [
      `The ${count} weapons, armor pieces and items of Japan's event quests have their names, where this disc calls them "dummy", and the smithy's Weapon Tree has the weapons.`,
    ],
    lines: [],
    summary: `${TITLE}: ${count}`,
  };
}
