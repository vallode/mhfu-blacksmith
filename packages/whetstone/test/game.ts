/**
 * The EU game as the tests fake it: the addresses many tests share, and the
 * blob linked, loaded and hooked into a test CPU in one call.
 */
import assert from "node:assert/strict";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { NET_SHARE_OBJECTS } from "../src/blob/net-share-object.js";
import {
  type BlobStrings,
  decodeObjects,
  linkBlob,
  type LinkedBlob,
  type TownBank,
} from "../src/blob/link.js";
import type { LoadedOverlay } from "../src/game/load.js";
import {
  assembleHooks,
  type EntryHook,
  type HookCall,
  type HookEntries,
  type MenuSites,
  type PickSite,
} from "../src/patches/game-hooks.js";
import { Cpu } from "./mips-cpu.js";

/** Where the loader puts the blob on EU: the first 256-byte unit after the game's memory. */
export const BLOB = 0x09d65500;
/** Where the tests assemble the game hooks. */
export const HOOKS = 0x08901d38;
/** The game's save struct. */
export const SAVE = 0x09999c60;
/** quest_cleared(save, id), and its words: perks-gates' signature with EU's immediates. */
export const QUEST_CLEARED = 0x0884fe80;
export const QUEST_CLEARED_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0e213f71, 0x00808021, 0x304300ff, 0x3402ffff, 0x50620011,
  0x00001021, 0x7c627940, 0x00021080, 0x00501021, 0x8c444428,
];
export const HUD = 0x09a04ba0;
/** The quest object, in the HUD's. */
export const QUEST = HUD + 0x1220;
export const HUNTER = 0x090b3440;
/** The EBOOT's load address, and game_task's (the lobby overlay's). */
export const VADDR = 0x08804000;
export const GAME_TASK = 0x09a5f200;

/** `blob/net.h`'s externs: EU's addresses, but the online word, which is nearer. */
export const NET_EXTERNS_AT = {
  rf_net_state: 0x08a631a0,
  rf_net_online: 0x100,
  rf_net_link: 0x09a1db60,
  rf_net_ether: 0x0890e460,
  rf_net_pdp_create: 0x0890e3f8,
  rf_net_pdp_delete: 0x0890e400,
  rf_net_pdp_send: 0x0890e430,
  rf_net_pdp_recv: 0x0890e440,
};

/**
 * The online features' shared socket (blob/net-share.c): its object, linked with
 * each of them, and its port, which a test's PdpCreate stub numbers its socket by.
 */
export const netShareObjects = () => decodeObjects(NET_SHARE_OBJECTS);
export const SHARED_PORT = 20109;

/** The pad's buttons. */
export const BUTTON = {
  select: 0x1,
  start: 0x8,
  up: 0x10,
  right: 0x20,
  down: 0x40,
  left: 0x80,
  l: 0x100,
  r: 0x200,
  triangle: 0x1000,
  circle: 0x2000,
  cross: 0x4000,
  square: 0x8000,
} as const;

/** The runtime's objects, which every blob links first. */
export const runtimeObjects = () => decodeObjects(RUNTIME_OBJECTS);

export type Objects = readonly { name: string; data: Buffer }[];
export type HookOptions = {
  at?: number;
  originals?: readonly { hook: number; target: number }[];
  questLoader?: number;
  hit?: number;
  menus?: readonly MenuSites[];
  calls?: readonly HookCall[];
  pick?: PickSite;
  entryHooks?: readonly EntryHook[];
  /** The check of who runs a monster, for hook 16. */
  elsewhere?: number;
};
export type BootOptions = {
  /** The features' objects; the runtime's go first unless `runtime` is false. */
  objects: Objects;
  /** Where the blob is linked and loaded: `BLOB` unless a test says otherwise. */
  base?: number;
  runtime?: boolean;
  externs?: Readonly<Record<string, number>>;
  data?: Readonly<Record<string, Buffer | ((at: number) => Buffer)>>;
  maxBytes?: number;
  /** The blob's text in another language, as a translated disc has it. */
  strings?: BlobStrings;
  /** A town bank to link (`linkBlob`); it's left for the blob to read from `blob.file`. */
  town?: TownBank;
  /** Tables that stay on the disc: the reads of them are served from `blob.file` (`BootDisc`). */
  disc?: Readonly<Record<string, Buffer>>;
  /** Assembles the game hooks into memory. */
  hooks?: HookOptions;
  /** Game functions that just return: an address each (returning 0), or address → $v0. */
  stubs?: Iterable<number> | ReadonlyMap<number, number>;
  /** Names for game addresses in error messages; the blob's symbols and externs are named too. */
  names?: Readonly<Record<string, number>>;
  /** Writes the image (default); false leaves memory as a disc without the blob. */
  load?: boolean;
  /** The CPU's strict mode (`mips-cpu.ts`): on unless a test says otherwise. */
  strict?: boolean;
};

/** Stubs each of `addresses` as a game function that returns `value` (or its own, from a map). */
export function stubAll(cpu: Cpu, addresses: Iterable<number> | ReadonlyMap<number, number>) {
  if (addresses instanceof Map) for (const [at, v] of addresses) cpu.native.set(at, () => v);
  else for (const at of addresses as Iterable<number>) cpu.native.set(at, () => 0);
}

/** The file calls and the reader's seek (`blob/disc-page.c`), for a blob with `disc` tables. */
export const DISC_IO = {
  sceIoOpen: 0x0890e200,
  sceIoRead: 0x0890e208,
  sceIoClose: 0x0890e210,
  rf_disc_lseek: 0x0890e218,
};

/** The disc a blob with `disc` tables reads: what's in its file, whether it opens, and the reads of it. */
export interface BootDisc {
  file: Buffer;
  opens: boolean;
  /** Bytes short each read is. */
  short: number;
  reads: { at: number; bytes: number }[];
}

function serveDisc(cpu: Cpu, file: Buffer): BootDisc {
  const disc: BootDisc = { file: Buffer.from(file), opens: true, short: 0, reads: [] };
  const FD = 5;
  let from = 0;
  let open = false;
  cpu.native.set(DISC_IO.sceIoOpen, () => {
    assert.equal(cpu.string(cpu.reg[4]! >>> 0), "disc0:/WHTSTN.BIN");
    assert.ok(!open, "one file at a time");
    open = disc.opens;
    return open ? FD : -1;
  });
  cpu.native.set(DISC_IO.rf_disc_lseek, () => {
    assert.deepEqual([cpu.reg[4], cpu.reg[7]], [FD, 0]);
    return (from = cpu.reg[6]!);
  });
  cpu.native.set(DISC_IO.sceIoRead, () => {
    const bytes = cpu.reg[6]!;
    disc.reads.push({ at: from, bytes });
    const got = disc.file.subarray(from, from + bytes - disc.short);
    cpu.write(cpu.reg[5]! >>> 0, got);
    from += got.length;
    return got.length;
  });
  cpu.native.set(DISC_IO.sceIoClose, () => {
    open = false;
    return 0;
  });
  return disc;
}

/** The loader's word for the blob (`STATUS.kept`), past anything a test puts in memory. */
export const KEPT = 0x09fffff0;

/** The blob linked at `base` (`BLOB` by default), in a CPU, with the hooks assembled if asked; `init` runs rf_init. */
export function bootBlob(o: BootOptions) {
  const base = o.base ?? BLOB;
  const externs = { ...(o.disc && DISC_IO), ...o.externs };
  const blob: LinkedBlob = linkBlob(
    [...(o.runtime === false ? [] : runtimeObjects()), ...o.objects],
    base,
    externs,
    o.maxBytes ?? Infinity,
    o.data ?? {},
    o.town,
    o.strings,
    o.disc,
  );
  const cpu = new Cpu({ strict: o.strict ?? true });
  // A game's stack isn't zeroed: text the blob builds there must end itself.
  cpu.fill(Cpu.STACK - 0x4000, 0x4000, 0x41);
  cpu.nameAll(blob.symbols);
  cpu.nameAll(Object.fromEntries(Object.entries(externs).filter(([, v]) => v >= 0x08000000)));
  if (o.names) cpu.nameAll(o.names);
  if (o.load !== false) cpu.write(base, blob.image);
  let hooks: (HookEntries & { code: number[] }) | undefined;
  if (o.hooks) {
    const h = o.hooks;
    const at = h.at ?? HOOKS;
    hooks = assembleHooks(
      at,
      base,
      h.originals ?? [],
      h.questLoader,
      h.hit,
      h.menus ?? [],
      h.calls ?? [],
      h.pick,
      h.entryHooks ?? [],
      h.elsewhere,
    );
    cpu.load(at, hooks.code);
  }
  if (o.stubs) stubAll(cpu, o.stubs);
  const disc = o.disc && serveDisc(cpu, blob.file);
  const symbol = (name: string) => {
    const at = blob.symbols.get(name);
    if (at === undefined) throw new Error(`the blob has no ${name}`);
    return at;
  };
  return {
    cpu,
    blob,
    hooks,
    /** With `disc` tables. */
    disc,
    symbol,
    /** `$a0`… as a native sees them. */
    arg: (k: number) => cpu.reg[4 + k]! >>> 0,
    /** rf_init(reason, save, base, kept). */
    init: (reason = 0, save = SAVE) => cpu.call(symbol("rf_init"), [reason, save, base, KEPT]),
    /** rf_hook`n`(args…). */
    hook: (n: number, ...args: number[]) => cpu.call(symbol(`rf_hook${n}`), args),
  };
}

type Parts = Iterable<readonly [number, readonly number[] | Buffer | number]>;
const put = (buf: Buffer, base: number, parts: Parts) => {
  for (const [at, what] of parts) {
    const o = at - base;
    if (Buffer.isBuffer(what)) what.copy(buf, o);
    else if (typeof what === "number") buf.writeUInt32LE(what >>> 0, o);
    else what.forEach((w, k) => buf.writeUInt32LE(w >>> 0, o + k * 4));
  }
};

/**
 * An EBOOT ELF with one PT_LOAD at `vaddr` (file offset `offset`, `size` bytes) holding
 * `parts` at their addresses. `paddr` (the module info) and `memsz` stay 0 unless given.
 */
export function elfWith(
  parts: Parts,
  options: { vaddr?: number; offset?: number; size?: number; memsz?: number; paddr?: number } = {},
): Buffer {
  const { vaddr = VADDR, offset = 0x100, size = 0x10000 } = options;
  const { memsz = 0, paddr = 0 } = options;
  const elf = Buffer.alloc(offset + size);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  [1, offset, vaddr, paddr, size, memsz].forEach((v, k) =>
    elf.writeUInt32LE(v >>> 0, 0x34 + k * 4),
  );
  put(elf.subarray(offset), vaddr, parts);
  return elf;
}

/** An overlay loaded at `base`, its `size` bytes holding `parts`: as much of one as finders read. */
export function overlayWith(
  base: number,
  parts: Parts = [],
  { size = 0x10000, index = 0 } = {},
): LoadedOverlay {
  const buf = Buffer.alloc(size);
  put(buf, base, parts);
  return overlayOf(buf, base, index);
}

/** `buf` as an overlay loaded at `base`. */
export const overlayOf = (buf: Buffer, base: number, index = 0) =>
  ({ index, ovl: { reader: { buf }, loadBase: base } }) as unknown as LoadedOverlay;

/**
 * The quest's spawn record lookup (`blob/captured.h`), at `externs`' addresses,
 * with a quest on. Returns `record(monster, state)`, which gives a monster a
 * record in that state (8 once captured); one without has none.
 */
export function spawnRecords(cpu: Cpu, externs: { rf_quest: number; rf_spawn_record: number }) {
  const records = new Map<number, number>();
  cpu.native.set(externs.rf_spawn_record, () => {
    assert.equal(cpu.reg[4]! >>> 0, QUEST);
    return records.get(cpu.reg[5]! >>> 0) ?? 0;
  });
  cpu.setU32(externs.rf_quest, QUEST);
  return (monster: number, state: number) => {
    const at = records.get(monster) ?? 0x09a10000 + records.size * 60;
    cpu.setU16(at + 0x2e, state);
    records.set(monster, at);
  };
}
