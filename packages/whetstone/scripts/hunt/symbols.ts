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
import { BLOB_HEADER_BYTES, BLOB_MAGIC, HEADER } from "../../src/blob/link.js";
import { BLOB_ISO_PATH } from "../../src/patches/code-loader.js";

const EBOOT = 0x08804000;
/** Past the EBOOT's image: what the game loads its overlays into. */
const OVERLAYS = 0x09a4e000;
const RAM_END = 0x0a000000;

export interface Symbols {
  /** The blob's first byte and the one past its last. */
  base: number;
  end: number;
  /** The blob's functions, by address. */
  functions: { at: number; size: number; name: string }[];
}

export interface CodeSection {
  code: Buffer;
  /** For each word, the bits the linker leaves alone. */
  masks: Uint32Array;
  functions: { offset: number; size: number; name: string }[];
}

const SHT_SYMTAB = 2;
const SHT_REL = 9;
const SHF_ALLOC = 0x2;
const SHF_EXECINSTR = 0x4;
const STT_FUNC = 2;
/** The bits a relocation of each type leaves: R_MIPS_32, _26, _HI16, _LO16. */
const KEPT: Record<number, number> = { 2: 0, 4: 0xfc000000, 5: 0xffff0000, 6: 0xffff0000 };

/** The code sections of a relocatable object, ELF32 little-endian. */
export function codeSections(object: string, data: Buffer): CodeSection[] {
  const shoff = data.readUInt32LE(0x20);
  const shentsize = data.readUInt16LE(0x2e);
  const headers = Array.from({ length: data.readUInt16LE(0x30) }, (_, k) => {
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
    search: for (let at = BLOB_HEADER_BYTES >>> 2; at + own.length <= words.length; at++) {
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

/** The symbols of a disc built from the Whetstone in `whetstone`. */
export async function findSymbols(iso: string, whetstone: string): Promise<Symbols> {
  const source = new FileSource(iso);
  let image: Buffer;
  try {
    const entry = new Iso9660Reader(source).stat(BLOB_ISO_PATH);
    image = source.read(entry.lba * 2048, entry.size);
  } finally {
    source.close();
  }
  if (image.readUInt32LE(HEADER.magic) !== BLOB_MAGIC) throw new Error(`No blob on ${iso}.`);
  image = image.subarray(0, image.readUInt32LE(HEADER.size));
  const sections = (await objects(whetstone)).flatMap((o) =>
    codeSections(o.name, Buffer.from(o.base64, "base64")),
  );
  const functions = locate(image, sections);
  const init = functions.find((f) => f.name.endsWith(" rf_init"));
  if (!init) throw new Error(`The blob on ${iso} isn't built from ${whetstone}'s objects.`);
  const base = image.readUInt32LE(HEADER.init) - init.at;
  return {
    base,
    end: base + image.length,
    functions: functions.map((f) => ({ ...f, at: f.at + base })),
  };
}

/** `symbols.json` in a prepared folder, made the first time it's asked for. */
export async function symbolsFor(dir: string, iso: string, whetstone: string): Promise<Symbols> {
  const file = path.join(dir, "symbols.json");
  if (existsSync(file) && statSync(file).mtimeMs >= statSync(iso).mtimeMs) {
    return JSON.parse(readFileSync(file, "utf8")) as Symbols;
  }
  const symbols = await findSymbols(iso, whetstone);
  writeFileSync(file, JSON.stringify(symbols) + "\n");
  return symbols;
}

const hex = (n: number) => `0x${n.toString(16)}`;

/** What's at an address: the blob's function, or else the part of memory. */
export function nameAddress(address: number, symbols?: Symbols): string {
  if (symbols && address >= symbols.base && address < symbols.end) {
    const f = symbols.functions.find((f) => address >= f.at && address < f.at + f.size);
    return f ? `${f.name}+${hex(address - f.at)}` : `blob+${hex(address - symbols.base)}`;
  }
  if (address >= EBOOT && address < OVERLAYS) return "EBOOT";
  if (address >= OVERLAYS && address < (symbols?.base ?? RAM_END)) return "overlay";
  return "not code";
}
