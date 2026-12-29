/**
 * What one of the server's own Event Quests is called, from its file
 * (events.ts), for the Online Gathering Hall's list (hall.ts's parties). The
 * game's own quests' names are labels.ts's.
 */

/** A quest file's header has its text's place here: a pointer to a pointer for each of LANGUAGES. */
const TEXT = 0x60;
const LANGUAGES = 7;
const NAME_MAX = 64;
const DECODER = new TextDecoder();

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
  const name = DECODER.decode(data.subarray(at, end)).replace(/~C\d\d/g, "");
  return name.replace(/[\0-\x20]+/g, " ").trim() || undefined;
}
