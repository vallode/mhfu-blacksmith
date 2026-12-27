/**
 * What each quest is called, by its ID, for the Online Gathering Hall's list
 * (hall.ts's parties): the game's own from data/, in English as all of
 * Whetstone's text is, and the server's own Event Quests' from their files
 * (events.ts).
 *
 * The bundle has the names in it (scripts/build.ts, QUEST_NAMES); from
 * source (tsx: the tests, `pnpm start`) they're read from data/.
 */
import { fileURLToPath } from "node:url";
import { readData } from "game-data";

export function dataQuestNames(): Record<string, string> {
  const data = fileURLToPath(new URL("../../../data", import.meta.url));
  return readData<{ quest: Record<string, string> }>(data, "strings", "en.json").quest;
}

declare const QUEST_NAMES: Record<string, string> | undefined;

const NAMES: Record<string, string> =
  typeof QUEST_NAMES === "object" ? QUEST_NAMES : dataQuestNames();

/** A quest of the game's by its ID, if it's one. */
export function questName(id: number): string | undefined {
  return Object.hasOwn(NAMES, id) ? NAMES[id] : undefined;
}

/** A quest file's header has its text's place here: a pointer to a pointer for each of LANGUAGES. */
const TEXT = 0x60;
const LANGUAGES = 7;
const NAME_MAX = 64;

/** A quest file's own name, in the first language it has; undefined if it can't be read. */
export function fileQuestName(data: Uint8Array): string | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  /** The pointer at `at`; 0 if there's none, or no room for one. */
  const pointer = (at: number) => (at && at + 4 <= data.length ? view.getUint32(at, true) : 0);
  const table = pointer(TEXT);
  if (!table) return undefined;
  let texts = 0;
  for (let k = 0; k < LANGUAGES && !texts; k++) texts = pointer(table + k * 4);
  const at = pointer(texts); // the first text is the name
  if (!at) return undefined;
  const end = data.indexOf(0, at);
  if (at >= data.length || end < 0 || end - at > NAME_MAX) return undefined;
  // Colour codes and line breaks aren't for a line of the list.
  const name = new TextDecoder().decode(data.subarray(at, end)).replace(/~C\d\d/g, "");
  return name.replace(/[\0-\x20]+/g, " ").trim() || undefined;
}
