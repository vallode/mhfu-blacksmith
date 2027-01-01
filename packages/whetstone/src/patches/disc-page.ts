/**
 * Tables that stay on the disc, read a page at a time as they're shown
 * (`blob/disc-page.c`): `LoaderPart.disc`, stored in the blob's file after the
 * blob and the town bank, and in none of the blob's room
 * (`docs/code-loader.md`, "Tables read from the disc").
 */
import { decodeObjects } from "../blob/link.js";
import { DISC_PAGE_OBJECTS } from "../blob/disc-page-object.js";
import { fnv1a } from "../hash.js";
import type { BlobObject } from "../mods.js";
import { findImports } from "./code-loader.js";
import { codeSegment } from "./mips.js";
import { SCE_IO_LSEEK } from "./town-bank.js";

/** The longest page: `RF_DISC_PAGE_BYTES` in `blob/disc-page.h`. */
export const DISC_PAGE_BYTES = 12288;

/** A page's checksum, as `rf_disc_page` works it out. */
export const pageCheck = (page: Uint8Array): number => fnv1a(page);

/** The reader's object and extern, for a feature's `LoaderPart`, or why it can't go in. */
export function discPageReader(
  eboot: Buffer,
): { objects: BlobObject[]; externs: { rf_disc_lseek: number } } | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const lseek = findImports(eboot, segment).get(SCE_IO_LSEEK);
  if (lseek === undefined) return "this EBOOT doesn't import sceIoLseek";
  return { objects: decodeObjects(DISC_PAGE_OBJECTS), externs: { rf_disc_lseek: lseek } };
}
