/**
 * Whetstone's save data as the blob lays it out: `struct rf_save_data` in
 * `blob/rf.h`, parsed (as `perks-route.ts` parses `perks-chart.h`), so a test
 * names the field it reads rather than retyping an offset that a new field
 * would move.
 */
import { readFileSync } from "node:fs";
import { SAVE } from "./game.js";

const source = readFileSync(new URL("../blob/rf.h", import.meta.url), "utf8");

/** `rf.h`'s numeric `#define`s, by name. */
export const RF: Readonly<Record<string, number>> = Object.fromEntries(
  [...source.matchAll(/^#define (RF_\w+) (0x[0-9a-fA-F]+|\d+)\b/gm)].map((m) => [
    m[1]!,
    Number(m[2]),
  ]),
);

const SIZES: Record<string, number> = { u8: 1, s8: 1, char: 1, u16: 2, s16: 2, u32: 4, s32: 4 };
const dimension = (text: string) => {
  const n = /^\d+$/.test(text) ? Number(text) : RF[text];
  if (n === undefined) throw new Error(`rf.h: no size for [${text}]`);
  return n;
};

/** Each field of `struct rf_save_data`: its offset in the data, size of one element, and bytes. */
export const SAVE_FIELDS: Readonly<
  Record<string, { offset: number; size: number; bytes: number }>
> = (() => {
  const body = /struct rf_save_data \{([\s\S]*?)\n\};/
    .exec(source)![1]!
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const fields: Record<string, { offset: number; size: number; bytes: number }> = {};
  let offset = 0;
  for (const line of body.split(";").map((s) => s.trim())) {
    if (!line) continue;
    const m = /^(u8|s8|char|u16|s16|u32|s32) (\w+)((?:\[\w+\])*)$/.exec(line);
    if (!m) throw new Error(`rf.h: can't read the save field "${line}"`);
    const size = SIZES[m[1]!]!;
    const count = [...m[3]!.matchAll(/\[(\w+)\]/g)].reduce((n, d) => n * dimension(d[1]!), 1);
    offset = Math.ceil(offset / size) * size;
    fields[m[2]!] = { offset, size, bytes: size * count };
    offset += size * count;
  }
  return fields;
})();

/** Where `struct rf_save_data` starts in the game's save struct. */
export const SAVE_DATA = RF.RF_SAVE_DATA!;

/** A field's offset in `struct rf_save_data`. */
export function saveField(name: string): number {
  const field = SAVE_FIELDS[name];
  if (!field) throw new Error(`struct rf_save_data has no ${name}`);
  return field.offset;
}

/** A field's address, in the save at `save` (the shared EU one by default). */
export function saved(name: string, save = SAVE): number {
  return save + SAVE_DATA + saveField(name);
}
