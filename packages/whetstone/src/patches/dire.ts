/**
 * The Dire monsters' scars (`blob/dire.c`, docs/dire.md): a page a species,
 * kept on the disc (`disc-page.ts`), and the index that finds it. The pages
 * (`dire-data.ts`) are the same for every disc, as the monsters' textures are;
 * the blob checks each texture before it touches it. They're drawn by the code
 * that draws wounds, so they come with it (`wounds.ts`).
 */
import { decodeObjects } from "../blob/link.js";
import { DIRE_OBJECTS } from "../blob/dire-object.js";
import { DIRE_DATA } from "../dire-data.js";
import type { LoaderPart } from "../mods.js";
import { DISC_PAGE_BYTES, discPageReader, pageCheck } from "./disc-page.js";

export const direObjects = () => decodeObjects(DIRE_OBJECTS);

/** `struct entry` (`blob/dire.c`). */
const ENTRY_BYTES = 12;

/** The pages, one after another, and their index, which ends with an empty entry. */
export function direPages(data: readonly string[] = DIRE_DATA): { index: Buffer; pages: Buffer } {
  const pages = data.map((page) => Buffer.from(page, "base64"));
  const index = Buffer.alloc((pages.length + 1) * ENTRY_BYTES);
  let at = 0;
  pages.forEach((page, i) => {
    if (page.length > DISC_PAGE_BYTES) throw new Error(`Monster ${page[0]}'s scars are too long`);
    index.writeUInt8(page[0]!, i * ENTRY_BYTES);
    index.writeUInt16LE(page.length, i * ENTRY_BYTES + 2);
    index.writeUInt32LE(at, i * ENTRY_BYTES + 4);
    index.writeUInt32LE(pageCheck(page), i * ENTRY_BYTES + 8);
    at += page.length;
  });
  return { index, pages: Buffer.concat(pages) };
}

/** What the scars add to the wounds' part, or why they can't go in. */
export function direScars(
  eboot: Buffer,
): Required<Pick<LoaderPart, "objects" | "externs" | "data" | "disc">> | string {
  const reader = discPageReader(eboot);
  if (typeof reader === "string") return reader;
  const { index, pages } = direPages();
  return {
    objects: [...direObjects(), ...reader.objects],
    externs: reader.externs,
    data: { rf_dire_index: index },
    disc: { rf_dire_pages: pages },
  };
}
