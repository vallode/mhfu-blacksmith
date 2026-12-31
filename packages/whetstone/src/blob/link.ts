/**
 * Links blob code: relocatable MIPS objects (ELF32 little-endian, as
 * `clang --target=mipsel -c` writes them; see `docs/code-loader.md`) placed at a
 * fixed address, behind the header the code loader reads.
 *
 * Only what freestanding, non-PIC code compiled with `-G0` needs: allocated
 * sections laid out in order, and `R_MIPS_32`, `R_MIPS_26`, `R_MIPS_HI16`
 * and `R_MIPS_LO16` relocations with their addends in place (REL). Symbols
 * an object leaves undefined come from the other objects or from `externs`
 * (game functions and data, found per disc); a weak one that neither
 * defines is 0, so code can test for an optional feature. This runs in the
 * browser too, so the same object links at each region's address.
 *
 * Sections named `.town…` and the town tables go in the town bank instead,
 * when the link is given one (`TownBank`): memory of the game's that's free
 * while the town is loaded, which the blob fills from the file itself
 * (`docs/code-loader.md`, "The town bank"). Whole objects go there too, code
 * and all, when the bank names them (`TownBank.objects`), and then nothing
 * outside them may refer to them. Without a bank they're all linked with the
 * rest.
 *
 * Tables that stay on the disc (`disc`) follow both in the file, in no memory
 * at all: code reads their pages as it needs them (`src/patches/disc-page.ts`).
 */
import { fnv1a } from "../hash.js";

/** The blob header: 24 words in front of the code. */
export const BLOB_HEADER_BYTES = 0x60;
/** "RFU1". */
export const BLOB_MAGIC = 0x31554652;
/** Header words: magic, build id, size in bytes, `rf_init`, then `rf_hook0`… */
export const HEADER = { magic: 0, build: 4, size: 8, init: 12, hooks: 16 } as const;
export const MAX_HOOKS = (BLOB_HEADER_BYTES - HEADER.hooks) / 4;

/** The town bank's header: 8 words in front of its tables, the last three 0. */
export const TOWN_HEADER_BYTES = 0x20;
/** "RFT1". */
export const TOWN_MAGIC = 0x31544652;
/** Header words: magic, the main image's build id, bytes stored in the file, bytes in memory, its address. */
export const TOWN_HEADER = { magic: 0, build: 4, stored: 8, bytes: 12, at: 16 } as const;
/** The file's main image ends on this boundary when a bank or a table follows it: the loader reads whole units. */
export const TOWN_FILE_ALIGN = 0x100;
/** The bank's tables start on a 16-byte boundary, as the GE wants a texture's. */
const TOWN_TABLE_ALIGN = 16;
/** Where a section goes in the bank, by its name. */
const TOWN_SECTION = /^\.town(\.|$)/;
/** A town object's section that stays out of the bank (`RF_RESIDENT`, `blob/rf.h`). */
const RESIDENT_SECTION = /\.resident$/;
/** A game hook's entry point. */
const HOOK_NAME = /^rf_hook(\d+)$/;
/** The runtime's object (`blob/runtime.c`). */
const RUNTIME = "runtime.o";
/** What the runtime may refer to in the bank: it runs these once the bank is read. */
const INIT_NAME = /^rf_\w+_init$/;

const SHT_PROGBITS = 1;
const SHT_SYMTAB = 2;
const SHT_NOBITS = 8;
const SHT_REL = 9;
const SHT_RELA = 4;
const SHF_ALLOC = 0x2;
const SHN_UNDEF = 0;
const SHN_ABS = 0xfff1;
const SHN_COMMON = 0xfff2;
const STB_WEAK = 2;
const STT_SECTION = 3;

const R_MIPS_NONE = 0;
const R_MIPS_32 = 2;
const R_MIPS_26 = 4;
const R_MIPS_HI16 = 5;
const R_MIPS_LO16 = 6;

/**
 * Sections holding C string literals. clang puts one it reads a byte of in the
 * 4-byte-aligned one, and may then count on that: its translation is aligned too.
 */
const STRING_SECTIONS: ReadonlySet<string> = new Set([".rodata.str1.1", ".rodata.str1.4"]);

interface Section {
  name: string;
  type: number;
  flags: number;
  offset: number;
  size: number;
  link: number;
  info: number;
  align: number;
}

interface Sym {
  name: string;
  value: number;
  bind: number;
  type: number;
  shndx: number;
  size: number;
}

interface ObjectFile {
  name: string;
  data: Buffer;
  sections: Section[];
  symbols: Sym[];
  /** Where each allocated section landed, by section index. */
  placed: Map<number, number>;
}

function parse(name: string, data: Buffer): ObjectFile {
  if (data.readUInt32BE(0) !== 0x7f454c46 || data[4] !== 1 || data[5] !== 1) {
    throw new Error(`${name} isn't a 32-bit little-endian ELF`);
  }
  if (data.readUInt16LE(0x10) !== 1 || data.readUInt16LE(0x12) !== 8) {
    throw new Error(`${name} isn't a relocatable MIPS object`);
  }
  const shoff = data.readUInt32LE(0x20);
  const shentsize = data.readUInt16LE(0x2e);
  const shnum = data.readUInt16LE(0x30);
  const shstrndx = data.readUInt16LE(0x32);
  const raw = Array.from({ length: shnum }, (_, k) => {
    const at = shoff + k * shentsize;
    return {
      nameOffset: data.readUInt32LE(at),
      type: data.readUInt32LE(at + 4),
      flags: data.readUInt32LE(at + 8),
      offset: data.readUInt32LE(at + 16),
      size: data.readUInt32LE(at + 20),
      link: data.readUInt32LE(at + 24),
      info: data.readUInt32LE(at + 28),
      align: Math.max(1, data.readUInt32LE(at + 32)),
    };
  });
  const cstr = (table: number, offset: number) => {
    const start = raw[table]!.offset + offset;
    return data.toString("latin1", start, data.indexOf(0, start));
  };
  const sections = raw.map((s) => ({ ...s, name: cstr(shstrndx, s.nameOffset) }));
  const symtab = sections.find((s) => s.type === SHT_SYMTAB);
  const symbols: Sym[] = [];
  if (symtab) {
    for (let at = symtab.offset; at < symtab.offset + symtab.size; at += 16) {
      const info = data[at + 12]!;
      symbols.push({
        name: cstr(symtab.link, data.readUInt32LE(at)),
        value: data.readUInt32LE(at + 4),
        size: data.readUInt32LE(at + 8),
        bind: info >>> 4,
        type: info & 0xf,
        shndx: data.readUInt16LE(at + 14),
      });
    }
  }
  return { name, data, sections, symbols, placed: new Map() };
}

/** Section order: code, then read-only data, then data, then zeroed data. */
function rank(section: Section): number {
  if (section.type === SHT_NOBITS) return 3;
  if (section.name.startsWith(".text")) return 0;
  if (section.name.startsWith(".rodata")) return 1;
  return 2;
}

/** A table built per disc: its bytes, or built from the address it's linked at. */
export type BlobTable = Buffer | ((at: number) => Buffer);

/**
 * Looks up a localized replacement for a C string literal in `objectName`
 * (e.g. `"menu.o"`). Returning `undefined` or `""` keeps `english`.
 */
export type BlobStrings = (objectName: string, english: string) => string | undefined;

interface StringRelocationAnalysis {
  /** String sections where every referencing relocation targets a named symbol with zero addend. */
  omittableSections: Set<number>;
  /** Symbols in string sections that can be safely redirected to a string pool, mapped to their English text. */
  remappableSyms: Map<Sym, { section: Section; text: string }>;
}

/** Reads a NUL-terminated UTF-8 string from `section` at byte offset `value`. */
function readSectionString(file: ObjectFile, section: Section, value: number): string {
  const start = section.offset + value;
  const limit = section.offset + section.size;
  const end = file.data.indexOf(0, start);
  const stop = end >= 0 && end < limit ? end : limit;
  return file.data.toString("utf8", start, stop);
}

/**
 * Inspects relocations into `.rodata.str*` sections of `file` so `linkBlob`
 * can redirect them to localized strings and drop replaced `.rodata.str*`
 * sections. Only symbols whose every relocation has a zero addend (standard
 * clang MIPS output for `$.str*`) are remapped.
 */
function analyzeObjectStrings(file: ObjectFile): StringRelocationAnalysis {
  const stringSections = new Set<number>();
  file.sections.forEach((s, i) => {
    if (
      s.type === SHT_PROGBITS &&
      s.flags & SHF_ALLOC &&
      s.size > 0 &&
      STRING_SECTIONS.has(s.name)
    ) {
      stringSections.add(i);
    }
  });
  const omittableSections = new Set<number>(stringSections);
  const referenced = new Set<Sym>();
  const unsafeSyms = new Set<Sym>();

  for (const rel of file.sections) {
    if (rel.type !== SHT_REL) continue;
    const targetSec = file.sections[rel.info];
    if (!targetSec || !(targetSec.flags & SHF_ALLOC)) continue;
    for (let k = 0; k < rel.size / 8; k++) {
      const offset = file.data.readUInt32LE(rel.offset + k * 8);
      const info = file.data.readUInt32LE(rel.offset + k * 8 + 4);
      const sym = file.symbols[info >>> 8];
      const type = info & 0xff;
      if (!sym || type === R_MIPS_NONE || !stringSections.has(sym.shndx)) continue;
      referenced.add(sym);
      const instr = file.data.readUInt32LE(targetSec.offset + offset);
      const supportedType = type === R_MIPS_32 || type === R_MIPS_HI16 || type === R_MIPS_LO16;
      const addend = type === R_MIPS_32 ? instr : type === R_MIPS_LO16 ? (instr << 16) >> 16 : 0;
      // HI16's upper addend is zero when its LO16 has addend 0 (and HI16's own low 16 bits are 0).
      const hiNonZero = type === R_MIPS_HI16 && (instr & 0xffff) !== 0;
      if (!supportedType || sym.type === STT_SECTION || !sym.name || addend !== 0 || hiNonZero) {
        omittableSections.delete(sym.shndx);
        unsafeSyms.add(sym);
      }
    }
  }

  const remappableSyms = new Map<Sym, { section: Section; text: string }>();
  for (const sym of referenced) {
    if (unsafeSyms.has(sym)) continue;
    const section = file.sections[sym.shndx]!;
    remappableSyms.set(sym, { section, text: readSectionString(file, section, sym.value) });
  }
  return { omittableSections, remappableSyms };
}

/**
 * Extracts every unique remappable C string literal from a relocatable MIPS
 * object (in symbol/section order). Uses the same ELF analysis as `linkBlob`,
 * so extraction and link-time localization stay strictly in sync.
 */
export function extractObjectStrings(name: string, data: Buffer): string[] {
  const file = parse(name, data);
  const { remappableSyms } = analyzeObjectStrings(file);
  const ordered = [...remappableSyms.entries()].sort(
    ([a], [b]) => a.shndx - b.shndx || a.value - b.value,
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const [, { text }] of ordered) {
    if (!seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
  }
  return out;
}

/** Where the town bank goes, for `linkBlob`. */
export interface TownBank {
  /** Its address: the bank's header goes here. */
  at: number;
  /** The most it may take in memory, its zeroed part too. */
  room: number;
  /** Tables built per disc that go in it, before its zeroed sections. */
  tables?: Readonly<Record<string, BlobTable>>;
  /** Objects that go in it whole, by name: code that runs only while the town is loaded. */
  objects?: ReadonlySet<string>;
  /**
   * What an object outside the bank may still refer to in `objects`, by its
   * name: its C checks `rf_town_ready()` first. Any other reference is refused.
   */
  guarded?: Readonly<Record<string, readonly string[]>>;
}

export interface LinkedBlob {
  /**
   * What the loader reads: header, then the code and data; padded to
   * `TOWN_FILE_ALIGN` when anything follows, so the header's size is what it reads.
   */
  image: Buffer;
  /** The disc's file: the image, the bank's stored part, then the tables that stay on the disc. */
  file: Buffer;
  /** Global symbols' addresses. */
  symbols: Map<string, number>;
  build: number;
  /** The town bank, when anything went in it. */
  town?: {
    at: number;
    /** Its header and tables: what's read from the file. */
    stored: Buffer;
    /** What it takes in memory, its zeroed sections too. */
    bytes: number;
    /** Where `stored` starts in the file. */
    offset: number;
  };
}

/** The town bank past its room: the caller treats it as a blob too big for its own. */
export class TownRoomError extends Error {}

/**
 * FNV-1a over the image, then the bank's stored part, each with its build
 * field zero, then the tables that stay on the disc; never 0.
 */
function buildId(image: Buffer, bank: Buffer | undefined, disc: Buffer): number {
  const bytes = function* () {
    for (const [buf, field] of [
      [image, HEADER.build],
      [bank ?? Buffer.alloc(0), TOWN_HEADER.build],
    ] as const) {
      for (let k = 0; k < buf.length; k++) yield k >= field && k < field + 4 ? 0 : buf[k]!;
    }
    yield* disc;
  };
  return fnv1a(bytes()) || 1;
}

/** Whether any of `objects` goes in the town bank: whole (`town` names it), or a section of it. */
export function hasTownSections(
  objects: readonly { name: string; data: Buffer }[],
  town: ReadonlySet<string> = new Set(),
): boolean {
  return objects.some(
    (o) =>
      town.has(o.name) ||
      parse(o.name, o.data).sections.some(
        (s) => s.flags & SHF_ALLOC && s.size > 0 && TOWN_SECTION.test(s.name),
      ),
  );
}

/** Objects as `blob/build.mjs` writes them (base64), ready to link. */
export function decodeObjects(
  objects: readonly { name: string; base64: string }[],
): { name: string; data: Buffer }[] {
  return objects.map((o) => ({ name: o.name, data: Buffer.from(o.base64, "base64") }));
}

/**
 * Links `objects` to run at `base` (where the header goes). The objects must
 * define `rf_init`; `rf_hook0`… are optional entry points for game hooks.
 * `maxBytes` bounds the image (the room the loader reads into). `data` adds
 * tables built per disc after everything else, each word-aligned and named
 * by a global symbol the objects can declare `extern`. A table given as a
 * function is built from the address it's linked at (code assembled for it).
 *
 * With `town`, the `.town…` sections and `town.tables` go in the bank at
 * `town.at` (tables, then sections with bytes, then zeroed ones), with every
 * section of `town.objects` but their `.resident` ones, and the
 * symbols `rf_town_at`, `rf_town_stored`, `rf_town_bytes` and `rf_town_file`
 * say where it is, what's read from the file and where in it; a blob linked
 * without one sees them as 0 (weak). A bank nothing goes in isn't made.
 *
 * `disc` tables go in the file only, last, each on a word: the symbol of one
 * is where it starts in the file.
 */
export function linkBlob(
  objects: readonly { name: string; data: Buffer }[],
  base: number,
  externs: Readonly<Record<string, number>> = {},
  maxBytes = Infinity,
  data: Readonly<Record<string, BlobTable>> = {},
  town?: TownBank,
  strings?: BlobStrings,
  disc: Readonly<Record<string, Buffer>> = {},
): LinkedBlob {
  const files = objects.map((o) => parse(o.name, o.data));

  const banked = (file: ObjectFile, section: Section) =>
    town !== undefined &&
    (TOWN_SECTION.test(section.name) ||
      (town.objects?.has(file.name) === true && !RESIDENT_SECTION.test(section.name)));

  // Optional link-time string localization: rewrite `.rodata.str*` symbol
  // references into deduplicated resident and town string pools, dropping
  // replaced `.rodata.str*` sections so translated strings don't double RAM use.
  const omitted = new Map<ObjectFile, Set<number>>();
  const residentPoolMap = new Map<string, number>();
  const residentPoolChunks: Buffer[] = [];
  let residentPoolSize = 0;
  const townPoolMap = new Map<string, number>();
  const townPoolChunks: Buffer[] = [];
  let townPoolSize = 0;
  const remappedSyms = new Map<Sym, { inTownBank: boolean; offset: number }>();

  const internString = (text: string, inTownBank: boolean, align: number): number => {
    if (text.includes("\0")) {
      throw new Error(`Localized string contains embedded NUL: ${JSON.stringify(text)}`);
    }
    const map = inTownBank ? townPoolMap : residentPoolMap;
    const existing = map.get(text);
    if (existing !== undefined && existing % align === 0) return existing;
    const size = inTownBank ? townPoolSize : residentPoolSize;
    const at = Math.ceil(size / align) * align;
    const buf = Buffer.concat([Buffer.alloc(at - size), Buffer.from(`${text}\0`, "utf8")]);
    map.set(text, at);
    if (inTownBank) {
      townPoolChunks.push(buf);
      townPoolSize += buf.length;
    } else {
      residentPoolChunks.push(buf);
      residentPoolSize += buf.length;
    }
    return at;
  };

  if (strings) {
    for (const file of files) {
      const analysis = analyzeObjectStrings(file);
      const drop = new Set<number>();
      for (const secIdx of analysis.omittableSections) {
        // Only drop a string section if every symbol in it that's referenced is remapped.
        drop.add(secIdx);
      }
      if (drop.size > 0) omitted.set(file, drop);
      for (const [sym, { section, text }] of analysis.remappableSyms) {
        const replaced = strings(file.name, text);
        const finalText = replaced !== undefined && replaced.length > 0 ? replaced : text;
        const inTownBank = banked(file, section);
        // If the section wasn't dropped and the string is unchanged, keep it in place.
        if (!drop.has(sym.shndx) && finalText === text) continue;
        const offset = internString(finalText, inTownBank, section.align);
        remappedSyms.set(sym, { inTownBank, offset });
      }
    }
  }
  const residentStrings = residentPoolSize > 0 ? Buffer.concat(residentPoolChunks) : null;
  const townStrings = townPoolSize > 0 ? Buffer.concat(townPoolChunks) : null;

  // Lay out every allocated section, objects in order within each rank.
  const pieces = files.flatMap((file) => {
    const drop = omitted.get(file);
    return file.sections
      .map((section, index) => ({ file, section, index }))
      .filter(
        ({ section, index }) =>
          (section.type === SHT_PROGBITS || section.type === SHT_NOBITS) &&
          section.flags & SHF_ALLOC &&
          !drop?.has(index),
      );
  });
  const resident = pieces.filter(({ file, section }) => !banked(file, section));
  // The bank's: what has bytes first, so only that is read from the file.
  const inBank = pieces.filter(({ file, section }) => banked(file, section));
  resident.sort((x, y) => rank(x.section) - rank(y.section));
  inBank.sort(
    (x, y) => Number(x.section.type === SHT_NOBITS) - Number(y.section.type === SHT_NOBITS),
  );
  let cursor = base + BLOB_HEADER_BYTES;
  let residentStringsAt = 0;
  let placedResidentStrings = false;
  for (const { file, section, index } of resident) {
    // Place localized resident strings right after `.rodata` (rank 1).
    if (residentStrings && !placedResidentStrings && rank(section) > 1) {
      cursor = Math.ceil(cursor / 4) * 4;
      residentStringsAt = cursor;
      cursor += residentStrings.length;
      placedResidentStrings = true;
    }
    if (section.size > 0) cursor = Math.ceil(cursor / section.align) * section.align;
    file.placed.set(index, cursor);
    cursor += section.size;
  }
  if (residentStrings && !placedResidentStrings) {
    cursor = Math.ceil(cursor / 4) * 4;
    residentStringsAt = cursor;
    cursor += residentStrings.length;
  }
  // Common symbols (uninitialised globals without -fno-common) go last,
  // unless an object defines the name; merge using max(size) and max(align).
  const definedNames = new Set(
    files.flatMap((file) =>
      file.symbols
        .filter((sym) => sym.bind !== 0 && sym.shndx !== SHN_UNDEF && sym.shndx !== SHN_COMMON)
        .map((sym) => sym.name),
    ),
  );
  const commonSpecs = new Map<string, { size: number; align: number }>();
  for (const file of files) {
    for (const sym of file.symbols) {
      if (sym.shndx !== SHN_COMMON || definedNames.has(sym.name)) continue;
      const align = Math.max(1, sym.value);
      const prev = commonSpecs.get(sym.name);
      commonSpecs.set(sym.name, {
        size: prev ? Math.max(prev.size, sym.size) : sym.size,
        align: prev ? Math.max(prev.align, align) : align,
      });
    }
  }
  const commons = new Map<string, number>();
  for (const [name, { size, align }] of commonSpecs) {
    cursor = Math.ceil(cursor / align) * align;
    commons.set(name, cursor);
    cursor += size;
  }
  const tables = Object.entries(data).map(([name, table]) => {
    cursor = Math.ceil(cursor / 4) * 4;
    const at = cursor;
    const bytes = typeof table === "function" ? table(at) : table;
    cursor += bytes.length;
    return { name, bytes, at };
  });
  const end = Math.ceil(cursor / 4) * 4;

  // The bank: its header, its tables, its sections with bytes (the stored
  // part ends there), then its zeroed ones.
  const townTables = Object.entries(town?.tables ?? {});
  const bank =
    town && (inBank.length > 0 || townTables.length > 0 || townStrings !== null) ? town : undefined;
  let bankCursor = bank ? bank.at + TOWN_HEADER_BYTES : 0;
  const bankTables = townTables.map(([name, table]) => {
    bankCursor = Math.ceil(bankCursor / TOWN_TABLE_ALIGN) * TOWN_TABLE_ALIGN;
    const at = bankCursor;
    const bytes = typeof table === "function" ? table(at) : table;
    bankCursor += bytes.length;
    return { name, bytes, at };
  });
  let townStringsAt = 0;
  let storedEnd = bankCursor;
  let placedTownStrings = false;
  for (const { file, section, index } of inBank) {
    if (townStrings && !placedTownStrings && section.type === SHT_NOBITS) {
      bankCursor = Math.ceil(bankCursor / 4) * 4;
      townStringsAt = bankCursor;
      bankCursor += townStrings.length;
      storedEnd = bankCursor;
      placedTownStrings = true;
    }
    if (section.size > 0) bankCursor = Math.ceil(bankCursor / section.align) * section.align;
    file.placed.set(index, bankCursor);
    bankCursor += section.size;
    if (section.type !== SHT_NOBITS) storedEnd = bankCursor;
  }
  if (townStrings && !placedTownStrings) {
    bankCursor = Math.ceil(bankCursor / 4) * 4;
    townStringsAt = bankCursor;
    bankCursor += townStrings.length;
    storedEnd = bankCursor;
  }
  const bankStored = bank ? Buffer.alloc(Math.ceil((storedEnd - bank.at) / 4) * 4) : null;
  const bankBytes = bank ? Math.ceil((bankCursor - bank.at) / 4) * 4 : 0;
  if (bank && bankBytes > bank.room) {
    throw new TownRoomError(`The town bank is ${bankBytes} bytes, room for ${bank.room}`);
  }

  const discTables = Object.entries(disc);
  const image = Buffer.alloc(
    bank || discTables.length > 0
      ? Math.ceil((end - base) / TOWN_FILE_ALIGN) * TOWN_FILE_ALIGN
      : end - base,
  );
  if (image.length > maxBytes) {
    throw new Error(`The blob is ${image.length} bytes, room for ${maxBytes}`);
  }
  /** The buffer an address's bytes are in, and where. */
  const bytesAt = (address: number): [Buffer, number] =>
    bank && bankStored && address >= bank.at && address < bank.at + bankBytes
      ? [bankStored, address - bank.at]
      : [image, address - base];

  for (const { file, section, index } of pieces) {
    if (section.type === SHT_NOBITS) continue;
    const [to, at] = bytesAt(file.placed.get(index)!);
    file.data.copy(to, at, section.offset, section.offset + section.size);
  }
  if (residentStrings) residentStrings.copy(image, residentStringsAt - base);
  if (townStrings && bankStored && bank) townStrings.copy(bankStored, townStringsAt - bank.at);

  for (const { bytes, at } of tables) bytes.copy(image, at - base);
  for (const { bytes, at } of bankTables) bytes.copy(bankStored!, at - bank!.at);

  const globals = new Map<string, number>(commons);
  const strong = new Set<string>([...tables, ...bankTables].map((t) => t.name));
  const weakDefined = new Set<string>();
  for (const { name, at } of [...tables, ...bankTables]) globals.set(name, at);
  if (bank) {
    for (const [name, value] of [
      ["rf_town_at", bank.at],
      ["rf_town_stored", bankStored!.length],
      ["rf_town_bytes", bankBytes],
      ["rf_town_file", image.length],
    ] as const) {
      strong.add(name);
      globals.set(name, value);
    }
  }
  const discPieces: Buffer[] = [];
  let fileEnd = image.length + (bankStored?.length ?? 0);
  for (const [name, bytes] of discTables) {
    if (strong.has(name)) throw new Error(`${name} is defined twice`);
    strong.add(name);
    globals.set(name, fileEnd);
    const piece = Buffer.concat([bytes, Buffer.alloc(-bytes.length & 3)]);
    discPieces.push(piece);
    fileEnd += piece.length;
  }
  const discBytes = Buffer.concat(discPieces);
  const valueOf = (file: ObjectFile, sym: Sym): number | null => {
    const remapped = remappedSyms.get(sym);
    if (remapped) {
      return ((remapped.inTownBank ? townStringsAt : residentStringsAt) + remapped.offset) >>> 0;
    }
    if (sym.shndx === SHN_ABS) return sym.value;
    if (sym.shndx === SHN_COMMON) return commons.get(sym.name) ?? null;
    const at = file.placed.get(sym.shndx);
    return at === undefined ? null : (at + sym.value) >>> 0;
  };
  for (const file of files) {
    for (const sym of file.symbols) {
      if (sym.bind === 0 || sym.shndx === SHN_UNDEF || !sym.name) continue;
      if (sym.shndx === SHN_COMMON) continue; // already in globals, or defined elsewhere
      const value = valueOf(file, sym);
      if (value === null) continue;
      if (sym.bind === STB_WEAK) {
        if (!strong.has(sym.name) && !weakDefined.has(sym.name)) {
          weakDefined.add(sym.name);
          globals.set(sym.name, value);
        }
        continue;
      }
      if (strong.has(sym.name)) throw new Error(`${sym.name} is defined twice`);
      strong.add(sym.name);
      globals.set(sym.name, value);
    }
  }
  /** A symbol's value; null for a weak one nothing defines (0, never called). */
  const resolve = (file: ObjectFile, sym: Sym): number | null => {
    if (sym.shndx !== SHN_UNDEF) {
      const value = valueOf(file, sym);
      if (value !== null) return value;
    }
    const value = globals.get(sym.name) ?? externs[sym.name];
    if (value === undefined && sym.bind === STB_WEAK) return null;
    if (value === undefined) throw new Error(`${file.name}: ${sym.name} is undefined`);
    return value;
  };

  // Where the town objects' symbols are: gone with the town, so nothing outside may count on them.
  const townObjects = files.filter((file) => bank?.objects?.has(file.name));
  const townNames = new Set(
    townObjects.flatMap((file) =>
      file.symbols
        .filter(
          (sym) =>
            sym.bind !== 0 && inTown(file, sym) && globals.get(sym.name) === valueOf(file, sym),
        )
        .map((sym) => sym.name),
    ),
  );
  function inTown(file: ObjectFile, sym: Sym): boolean {
    const remapped = remappedSyms.get(sym);
    if (remapped) return remapped.inTownBank;
    const section = file.placed.has(sym.shndx) ? file.sections[sym.shndx] : undefined;
    return section !== undefined && banked(file, section);
  }
  for (const name of townNames) {
    if (name === "rf_init" || HOOK_NAME.test(name)) {
      throw new Error(`${name} is in the town bank: the game calls it from a quest too`);
    }
  }
  const refuseTown = (file: ObjectFile, sym: Sym) => {
    const own = sym.shndx !== SHN_UNDEF;
    if (own ? !(townObjects.includes(file) && inTown(file, sym)) : !townNames.has(sym.name)) return;
    if (file.name === RUNTIME && INIT_NAME.test(sym.name)) return;
    if (bank?.guarded?.[file.name]?.includes(sym.name)) return;
    throw new Error(
      `${file.name} refers to ${sym.name || "a section"} in the town bank, which is gone in a quest`,
    );
  };

  for (const file of files) {
    for (const rel of file.sections) {
      if (rel.type === SHT_RELA) throw new Error(`${file.name}: RELA relocations aren't supported`);
      if (rel.type !== SHT_REL) continue;
      const target = file.placed.get(rel.info);
      if (target === undefined) continue; // relocations for sections not loaded (debug info)
      const [buf, from] = bytesAt(target);
      const outside = townObjects.length > 0 && !banked(file, file.sections[rel.info]!);
      const entries = Array.from({ length: rel.size / 8 }, (_, k) => {
        const info = file.data.readUInt32LE(rel.offset + k * 8 + 4);
        return {
          offset: file.data.readUInt32LE(rel.offset + k * 8),
          sym: info >>> 8,
          type: info & 0xff,
        };
      });
      entries.forEach((entry, k) => {
        const sym = file.symbols[entry.sym];
        if (!sym) throw new Error(`${file.name}: bad symbol index ${entry.sym}`);
        if (outside && entry.type !== R_MIPS_NONE) refuseTown(file, sym);
        const at = from + entry.offset;
        const p = target + entry.offset;
        const instr = buf.readUInt32LE(at);
        const resolved = entry.type === R_MIPS_NONE ? 0 : resolve(file, sym);
        const s = resolved ?? 0;
        let out: number;
        switch (entry.type) {
          case R_MIPS_NONE:
            return;
          case R_MIPS_32:
            out = (instr + s) >>> 0;
            break;
          case R_MIPS_26: {
            const value = (((instr & 0x03ffffff) << 2) + s) >>> 0;
            if (resolved !== null && (value & 0xf0000000) !== ((p + 4) & 0xf0000000)) {
              throw new Error(`${file.name}: jump to ${sym.name} leaves the 256 MB segment`);
            }
            out = ((instr & 0xfc000000) | ((value >>> 2) & 0x03ffffff)) >>> 0;
            break;
          }
          case R_MIPS_HI16: {
            // The addend's low half is in the next LO16 against the same symbol.
            let lo: (typeof entries)[number] | undefined;
            for (let j = k + 1; j < entries.length && !lo; j++) {
              const e = entries[j]!;
              if (e.type === R_MIPS_LO16 && e.sym === entry.sym) lo = e;
            }
            if (!lo) throw new Error(`${file.name}: HI16 against ${sym.name} without a LO16`);
            const loInstr = buf.readUInt32LE(from + lo.offset);
            const addend = ((instr & 0xffff) << 16) + ((loInstr << 16) >> 16);
            const value = (s + addend) >>> 0;
            out = ((instr & 0xffff0000) | (((value + 0x8000) >>> 16) & 0xffff)) >>> 0;
            break;
          }
          case R_MIPS_LO16: {
            const value = (s + ((instr << 16) >> 16)) >>> 0;
            out = ((instr & 0xffff0000) | (value & 0xffff)) >>> 0;
            break;
          }
          default:
            throw new Error(`${file.name}: relocation type ${entry.type} isn't supported`);
        }
        buf.writeUInt32LE(out, at);
      });
    }
  }

  const init = globals.get("rf_init");
  if (init === undefined) throw new Error("The blob doesn't define rf_init");
  image.writeUInt32LE(BLOB_MAGIC, HEADER.magic);
  image.writeUInt32LE(image.length, HEADER.size);
  image.writeUInt32LE(init, HEADER.init);
  for (const name of globals.keys()) {
    const hook = HOOK_NAME.exec(name);
    if (hook && Number(hook[1]) >= MAX_HOOKS) {
      throw new Error(`${name}: the blob header has room for rf_hook0…rf_hook${MAX_HOOKS - 1}`);
    }
  }
  for (let k = 0; k < MAX_HOOKS; k++) {
    image.writeUInt32LE(globals.get(`rf_hook${k}`) ?? 0, HEADER.hooks + k * 4);
  }
  if (bankStored) {
    bankStored.writeUInt32LE(TOWN_MAGIC, TOWN_HEADER.magic);
    bankStored.writeUInt32LE(bankStored.length, TOWN_HEADER.stored);
    bankStored.writeUInt32LE(bankBytes, TOWN_HEADER.bytes);
    bankStored.writeUInt32LE(bank!.at, TOWN_HEADER.at);
  }
  const build = buildId(image, bankStored ?? undefined, discBytes);
  image.writeUInt32LE(build, HEADER.build);
  bankStored?.writeUInt32LE(build, TOWN_HEADER.build);
  return {
    image,
    file: Buffer.concat([image, ...(bankStored ? [bankStored] : []), discBytes]),
    symbols: globals,
    build,
    ...(bank &&
      bankStored && {
        town: { at: bank.at, stored: bankStored, bytes: bankBytes, offset: image.length },
      }),
  };
}
