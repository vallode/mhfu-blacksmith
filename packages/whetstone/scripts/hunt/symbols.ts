/**
 * Names a crash's addresses. The blob's functions are found by looking for
 * each committed object's code in the blob file on the built disc, the words
 * the linker fills in masked out: that names static functions too, which the
 * linker doesn't list, and works for any checkout's build without its say.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { BLOB_MAGIC, HEADER, TOWN_HEADER, TOWN_MAGIC } from "../../src/blob/link.js";
import { BLOB_ISO_PATH } from "../../src/patches/code-loader.js";
import type { World } from "./world.js";

const EBOOT = 0x08804000;
/** Past the EBOOT's image: what the game loads its overlays into. */
const OVERLAYS = 0x09a4e000;
const RAM_END = 0x0a000000;

export interface Symbols {
  /** The blob's first byte and the one past its last. */
  base: number;
  end: number;
  /** The blob's functions, by address: those of the town bank too, outside `base` to `end`. */
  functions: { at: number; size: number; name: string }[];
  /** Its variables, static ones too: "wardrobe.c cursor". */
  variables: { at: number; size: number; name: string }[];
}

export interface CodeSection {
  code: Buffer;
  /** For each word, the bits the linker leaves alone. */
  masks: Uint32Array;
  functions: { offset: number; size: number; name: string }[];
}

const SHT_SYMTAB = 2;
const SHT_REL = 9;
const STT_OBJECT = 1;
const R_MIPS_HI16 = 5;
const R_MIPS_LO16 = 6;
const SHF_ALLOC = 0x2;
const SHF_EXECINSTR = 0x4;
const STT_FUNC = 2;
/** The bits a relocation of each type leaves: R_MIPS_32, _26, _HI16, _LO16. */
const KEPT: Record<number, number> = { 2: 0, 4: 0xfc000000, 5: 0xffff0000, 6: 0xffff0000 };

function sectionHeaders(data: Buffer) {
  const shoff = data.readUInt32LE(0x20);
  const shentsize = data.readUInt16LE(0x2e);
  return Array.from({ length: data.readUInt16LE(0x30) }, (_, k) => {
    const field = (at: number) => data.readUInt32LE(shoff + k * shentsize + at);
    return {
      type: field(4),
      flags: field(8),
      offset: field(16),
      size: field(20),
      link: field(24),
      info: field(28),
    };
  });
}

/** The code sections of a relocatable object, ELF32 little-endian. */
export function codeSections(object: string, data: Buffer): CodeSection[] {
  const headers = sectionHeaders(data);
  const source = object.replace(/\.o$/, ".c");
  const symtab = headers.find((s) => s.type === SHT_SYMTAB);
  return headers.flatMap((section, index) => {
    const wanted = SHF_ALLOC | SHF_EXECINSTR;
    if ((section.flags & wanted) !== wanted || section.size < 4) return [];
    const code = data.subarray(section.offset, section.offset + section.size);
    const masks = new Uint32Array(section.size >>> 2).fill(0xffffffff);
    for (const rel of headers) {
      if (rel.type !== SHT_REL || rel.info !== index) continue;
      for (let at = rel.offset; at < rel.offset + rel.size; at += 8) {
        const type = data[at + 4]!;
        masks[data.readUInt32LE(at) >>> 2] = KEPT[type] ?? 0xffffffff;
      }
    }
    const functions: CodeSection["functions"] = [];
    if (symtab) {
      const strings = headers[symtab.link]!.offset;
      for (let at = symtab.offset; at < symtab.offset + symtab.size; at += 16) {
        if ((data[at + 12]! & 0xf) !== STT_FUNC || data.readUInt16LE(at + 14) !== index) continue;
        const name = strings + data.readUInt32LE(at);
        functions.push({
          offset: data.readUInt32LE(at + 4),
          size: data.readUInt32LE(at + 8),
          name: `${source} ${data.toString("latin1", name, data.indexOf(0, name))}`,
        });
      }
    }
    return [{ code, masks, functions }];
  });
}

/** Where each section's code is in a linked image, and so its functions. */
export function locate(image: Buffer, sections: readonly CodeSection[]): Symbols["functions"] {
  const words = new Uint32Array(image.length >>> 2);
  for (let k = 0; k < words.length; k++) words[k] = image.readUInt32LE(k * 4);
  const taken = new Uint8Array(words.length);
  const found: Symbols["functions"] = [];
  // The longest first: a short one could match inside another's code.
  for (const { code, masks, functions } of [...sections].sort(
    (a, b) => b.masks.length - a.masks.length,
  )) {
    const own = Array.from(masks, (mask, k) => (code.readUInt32LE(k * 4) & mask) >>> 0);
    // From the header, which no code matches: how long it is depends on the build.
    search: for (let at = 0; at + own.length <= words.length; at++) {
      for (let k = 0; k < own.length; k++) {
        if (taken[at + k] || (words[at + k]! & masks[k]!) >>> 0 !== own[k]) continue search;
      }
      taken.fill(1, at, at + own.length);
      for (const f of functions) {
        found.push({ at: at * 4 + f.offset, size: f.size, name: f.name });
      }
      break;
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

/**
 * Where an object's variables are in a linked image. Nothing in the image names
 * them, but its code loads their addresses: what the linker added to a
 * `lui`/`lo16` pair is where it put the section the pair points into.
 * `functions` is `locate`'s; an object the disc didn't link has none.
 */
export function locateVariables(
  image: Buffer,
  object: string,
  data: Buffer,
  functions: Symbols["functions"],
  base: number,
): Symbols["variables"] {
  const headers = sectionHeaders(data);
  const symtab = headers.find((s) => s.type === SHT_SYMTAB);
  if (!symtab) return [];
  const strings = headers[symtab.link]!.offset;
  const source = object.replace(/\.o$/, ".c");
  const symbols = Array.from({ length: symtab.size / 16 }, (_, k) => {
    const at = symtab.offset + k * 16;
    const name = strings + data.readUInt32LE(at);
    return {
      name: data.toString("latin1", name, data.indexOf(0, name)),
      value: data.readUInt32LE(at + 4),
      size: data.readUInt32LE(at + 8),
      type: data[at + 12]! & 0xf,
      section: data.readUInt16LE(at + 14),
    };
  });
  const placed = new Map<number, number>();
  for (const rel of headers) {
    if (rel.type !== SHT_REL || !(headers[rel.info]!.flags & SHF_EXECINSTR)) continue;
    const first = symbols.find((s) => s.type === STT_FUNC && s.section === rel.info);
    const at = functions.find((f) => f.name === `${source} ${first?.name}`)?.at;
    if (!first || at === undefined) continue;
    const from = at - first.value;
    const to = headers[rel.info]!.offset;
    const address = (code: Buffer, hi: number, lo: number) =>
      (code.readUInt16LE(hi) << 16) + code.readInt16LE(lo);
    let high: { at: number; symbol: number } | null = null;
    for (let r = rel.offset; r < rel.offset + rel.size; r += 8) {
      const word = data.readUInt32LE(r);
      const symbol = data.readUInt32LE(r + 4) >>> 8;
      if (data[r + 4] === R_MIPS_HI16) high = { at: word, symbol };
      if (data[r + 4] !== R_MIPS_LO16 || high?.symbol !== symbol) continue;
      const { section, value } = symbols[symbol]!;
      if (!section || section >= headers.length || placed.has(section)) continue;
      const linked = address(image, from + high.at, from + word);
      placed.set(section, (linked - address(data, to + high.at, to + word) - value) >>> 0);
    }
  }
  return symbols.flatMap(({ name, value, size, type, section }) => {
    const start = placed.get(section);
    if (type !== STT_OBJECT || start === undefined || name.startsWith("$")) return [];
    return [{ at: start + value - base, size, name: `${source} ${name}` }];
  });
}

/** Every committed object of a checkout; those a disc didn't link match nothing. */
async function objects(whetstone: string): Promise<{ name: string; base64: string }[]> {
  const dir = path.join(whetstone, "src/blob");
  const all: { name: string; base64: string }[] = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith("-object.ts")) continue;
    const module = (await import(pathToFileURL(path.join(dir, file)).href)) as object;
    for (const list of Object.values(module)) all.push(...(list as typeof all));
  }
  return all;
}

/** The town bank's part of the blob's file, after the image, and its address; or null without one. */
export function townPart(file: Buffer, image: Buffer): { bytes: Buffer; at: number } | null {
  const bytes = file.subarray(image.length);
  if (bytes.length < TOWN_HEADER.at + 4) return null;
  if (bytes.readUInt32LE(TOWN_HEADER.magic) !== TOWN_MAGIC) return null;
  const at = bytes.readUInt32LE(TOWN_HEADER.at);
  // A disc from before 2026-12-23 has no address there, nor any code in the bank.
  return at >= EBOOT && at < RAM_END ? { bytes, at } : null;
}

/** The symbols of a disc built from the Whetstone in `whetstone`. */
export async function findSymbols(iso: string, whetstone: string): Promise<Symbols> {
  const source = new FileSource(iso);
  let file: Buffer;
  try {
    const entry = new Iso9660Reader(source).stat(BLOB_ISO_PATH);
    file = source.read(entry.lba * 2048, entry.size);
  } finally {
    source.close();
  }
  if (file.readUInt32LE(HEADER.magic) !== BLOB_MAGIC) throw new Error(`No blob on ${iso}.`);
  const image = file.subarray(0, file.readUInt32LE(HEADER.size));
  const files = (await objects(whetstone)).map((o) => ({
    name: o.name,
    data: Buffer.from(o.base64, "base64"),
  }));
  const sections = files.flatMap((o) => codeSections(o.name, o.data));
  const functions = locate(image, sections);
  // The features only the town has aren't in the image but in the bank.
  const named = new Set(functions.map((f) => f.name));
  const town = townPart(file, image);
  const banked = town
    ? locate(
        town.bytes,
        sections.filter((s) => s.functions.some((f) => !named.has(f.name))),
      )
    : [];
  const init = functions.find((f) => f.name.endsWith(" rf_init"));
  if (!init) throw new Error(`The blob on ${iso} isn't built from ${whetstone}'s objects.`);
  const base = image.readUInt32LE(HEADER.init) - init.at;
  const variables = new Map(
    files
      .flatMap((o) => [
        ...locateVariables(image, o.name, o.data, functions, base).map((v) => at(v, base)),
        ...(town ? locateVariables(town.bytes, o.name, o.data, banked, town.at) : []).map((v) =>
          at(v, town!.at),
        ),
      ])
      .map((v) => [v.name, v]),
  );
  return {
    base,
    end: base + image.length,
    functions: [...banked.map((f) => at(f, town!.at)), ...functions.map((f) => at(f, base))],
    variables: [...variables.values()],
  };
}

/**
 * `symbols.json` in a prepared folder, made the first time it's asked for. One
 * from before variables were in it is made again only for `needVariables`,
 * whose `whetstone` must be the one the disc was built from: a replay's isn't
 * known, and another's objects would name the wrong functions.
 */
export async function symbolsFor(
  dir: string,
  iso: string,
  whetstone: string,
  needVariables = false,
): Promise<Symbols> {
  const file = path.join(dir, "symbols.json");
  if (existsSync(file) && statSync(file).mtimeMs >= statSync(iso).mtimeMs) {
    const kept = JSON.parse(readFileSync(file, "utf8")) as Omit<Symbols, "variables"> &
      Partial<Symbols>;
    if (kept.variables || !needVariables) return { ...kept, variables: kept.variables ?? [] };
  }
  const symbols = await findSymbols(iso, whetstone);
  writeFileSync(file, JSON.stringify(symbols) + "\n");
  return symbols;
}

/** `s`, found at an offset into what's at `start`, by its address. */
function at<S extends { at: number }>(s: S, start: number): S {
  return { ...s, at: s.at + start };
}

const hex = (n: number) => `0x${n.toString(16)}`;

/**
 * What's at an address: the blob's function, or else the part of memory. The
 * town bank's functions are there only in town (`place`); in a quest its
 * overlay is.
 */
export function nameAddress(address: number, symbols?: Symbols, place?: World["place"]): string {
  const f = symbols?.functions.find((f) => address >= f.at && address < f.at + f.size);
  if (symbols && address >= symbols.base && address < symbols.end) {
    return f ? `${f.name}+${hex(address - f.at)}` : `blob+${hex(address - symbols.base)}`;
  }
  if (f && (!place || place === "town")) {
    return `${f.name}+${hex(address - f.at)}${place ? "" : ", if in town"}`;
  }
  if (address >= EBOOT && address < OVERLAYS) return "EBOOT";
  if (address >= OVERLAYS && address < (symbols?.base ?? RAM_END)) return "overlay";
  return "not code";
}
