/**
 * The languages a hunter's player speaks (packages/whetstone/blob/languages.c), chosen on their
 * disc. In a Gathering Hall each disc tells the others, and so the server, whose beacon is a peer
 * there: when it changes, and every few seconds. 8 bytes: 'LNG1', then a u32 with a bit a language,
 * by its number in the disc's list (languages.c's `codes`), which only ever grows at the end; none
 * set once they've unticked them all.
 *
 * The server keeps them on the login (Conn.languages) and lists each hall's, the most spoken first,
 * for the list of halls (`languageEntries`) and /status. It has no use for which language is which.
 */
import { HALL_ENTRY, HALL_ENTRY_END, HALLS } from "./hall.js";
import { GROUP_LEN } from "./protocol.js";

export const LANGUAGES_SIZE = 8;
const LANGUAGES_MAGIC = 0x31474e4c; // 'LNG1'

/** The languages a packet says its sender speaks, a bit each; undefined for any other packet. */
export function readLanguages(p: Uint8Array): number | undefined {
  if (p.length !== LANGUAGES_SIZE) return undefined;
  const view = new DataView(p.buffer, p.byteOffset, p.length);
  return view.getUint32(0, true) === LANGUAGES_MAGIC ? view.getUint32(4, true) : undefined;
}

/** In the place of a hunter's place, as PARTY is (hall.ts): this entry is its hall's languages. */
const LANGUAGES = 0x20;

/** What a hall's hunters speak, by the languages' numbers from 1: up to 8, the most spoken first. */
export function mostSpoken(spoken: readonly (number | undefined)[]): number[] {
  const speakers = Array.from(
    { length: 32 },
    (_, n) => spoken.filter((bits) => ((bits ?? 0) >>> n) & 1).length,
  );
  return [...speakers.keys()]
    .filter((n) => speakers[n])
    .sort((a, b) => speakers[b]! - speakers[a]! || a - b)
    .slice(0, GROUP_LEN)
    .map((n) => n + 1);
}

/**
 * An entry of the list of halls for each hall whose hunters have said what they speak, as [group
 * name, BSSID]: up to 8 languages, by their numbers from 1, the most spoken first, then 0s, over
 * the group name; the BSSID is ENTRY, the hall, LANGUAGES, 0, 0 and 'W'. A disc from before them
 * takes one for another group, which it has no use for.
 */
export function languageEntries(
  halls: readonly (readonly (number | undefined)[])[],
): [Uint8Array, Uint8Array][] {
  return halls.slice(0, HALLS).flatMap((spoken, hall): [Uint8Array, Uint8Array][] => {
    const listed = mostSpoken(spoken);
    if (!listed.length) return [];
    const name = new Uint8Array(GROUP_LEN);
    name.set(listed);
    return [[name, Uint8Array.of(HALL_ENTRY, hall, LANGUAGES, 0, 0, HALL_ENTRY_END)]];
  });
}
