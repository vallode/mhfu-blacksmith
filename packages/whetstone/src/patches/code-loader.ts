/**
 * Code loader: room in memory for Whetstone's own code and data, a "blob"
 * read from a file Whetstone adds to the disc. See `docs/code-loader.md` for
 * the design.
 *
 * What the game does (found on the EU and JP discs):
 *
 * - The EBOOT is a fixed-address ELF whose one segment the kernel loads at
 *   boot into a block as big as its header says (`p_memsz`), zeroing what the
 *   file doesn't fill. The game's arenas are all in it, and the memory after
 *   it is mostly free.
 * - Loading a save copies the character's persistent part into the struct
 *   with `memcpy(save + 0x4A0, buffer + 0x1000 + slot × 0x6B100, 0x6A938)`,
 *   at two sites in the EBOOT. Creating a character clears all 96 Guild
 *   Cards with `memset(save + 0x4A58, 0, 0x62D00)`, in an EBOOT function
 *   `edit_task.ovl` calls.
 * - The game's setup, the main loop's first call, sets up an arena with
 *   `(arena, 0x83C000)` (EU 0x0888FF0C) right after it has waited for the
 *   disc and opened DATA.BIN, and before anything is drawn or a button read.
 * - The EBOOT imports `sceIoOpen`, `sceIoRead` and `sceIoClose` (it opens
 *   `disc0:/PSP_GAME/USRDIR/DATA.BIN` with them) and the cache calls
 *   `sceKernelDcacheWritebackAll` and `sceKernelIcacheInvalidateAll`, and
 *   `sceKernelDelayThread`, with which it waits to try its own file again.
 *   Their stubs are found by NID through the module info.
 *
 * The patch grows the segment's size in memory by the blob's, so the blob has
 * its own room right after the game's at an address known here, which it's
 * linked to run at. It adds `WHTSTN.BIN` to the disc's root and puts a loader
 * in the Guild Card cave (`guild-card-space.ts`). The arena call and the three
 * save calls above go to the loader instead; it makes the game's call, then
 * reads the file into the room, checks its header (its size, and the build id
 * the patch baked in, which hashes the rest of the image), syncs the caches
 * and calls the blob's `rf_init(reason, save, blob)`. If the file can't be
 * read or doesn't match, it waits and tries again, as the game does with
 * DATA.BIN.
 *
 * So the blob is in memory before any hooked call can be made, and game calls
 * are pointed straight at it (`game-hooks.ts`). It has to be there from boot,
 * not from the first save: the title's Gallery plays its monster scenes with
 * `game_task`, the quests' overlay.
 *
 * Everything is found by code signatures, which match the EU and JP (FUC)
 * EBOOTs, and nothing is patched if one doesn't match.
 */
import {
  findLibrary,
  type MoreImports,
  moreImportsCode,
  moreImportsWords,
  moreStubs,
  onePerLibrary,
  writeMoreImports,
} from "./more-imports.js";
import { type BlobStrings, type BlobTable, HEADER, linkBlob, TownRoomError } from "../blob/link.js";
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import {
  HOOK,
  assembleHooks,
  hookCode,
  writeHitCalls,
  writeMenuCalls,
  writeHookCalls,
  writePickHook,
  writeEntryHook,
  type EntryHook,
  writeQuestLoadCalls,
  type HitSite,
  type HookCall,
  type HookEntries,
  type MenuSites,
  type HookSites,
  type PadSites,
  type PickSite,
  type QuestLoadSites,
} from "./game-hooks.js";
import { GAME_CARDS, KEPT_CARDS, prepareGuildCardSpace } from "./guild-card-space.js";
import { TOWN_GUARDED, TOWN_OBJECTS, townRoom } from "./town-bank.js";
import {
  ADDIU,
  ADDU,
  Assembler,
  BEQ,
  BLTZ,
  BNE,
  JALR,
  JR,
  LUI,
  LW,
  ORI,
  P_MEMSZ,
  R,
  RA,
  REGIMM,
  S,
  SP,
  SW,
  codeSegment,
  hi16,
  jalTo,
  jumpTarget,
  type Segment,
  word,
  segmentOffset,
} from "./mips.js";

/** The blob's file on the disc, and the path the loader opens. */
export const BLOB_ISO_PATH = "/WHTSTN.BIN";
export const BLOB_DEVICE_PATH = "disc0:/WHTSTN.BIN";

/** `rf_init`'s first argument. */
export const REASON = { saveLoaded: 0, newGame: 1, boot: 2 } as const;

/** Import NIDs, as this game's EBOOT has them. */
export const NIDS = {
  sceIoOpen: 0x109f50bc,
  sceIoRead: 0x6a638d83,
  sceIoClose: 0x810c4bc3,
  sceKernelDcacheWritebackAll: 0x79d1c3fa,
  sceKernelIcacheInvalidateAll: 0x920f104a,
  sceKernelDelayThread: 0xceadeb47,
} as const;
export type Imports = Record<keyof typeof NIDS, number>;

/** The most the blob may take after the game's own memory. */
export const BLOB_ROOM = 0x1e0000;
/** The kernel hands out memory in 256-byte units. */
const BLOCK_ALIGN = 0x100;

const PSP_O_RDONLY = 1;
/** Microseconds before the loader tries the file again: what the game waits for DATA.BIN. */
const RETRY_DELAY = 10_000;

/**
 * The loader's status words, in the cave after the path: how many times it
 * ran, the last reason, and what `sceIoOpen` and `sceIoRead` returned (−1
 * before a read). A savestate shows from these why a blob didn't load. The
 * last, `kept`, is the blob's: 0 as the game starts, and the only word of the
 * blob's that a save load, which reads the blob in anew, leaves as it was.
 */
export const STATUS = { runs: 0, reason: 4, open: 8, read: 12, kept: 16 } as const;
const STATUS_WORDS = 5;

/** `sceKernelGetSystemTimeLow`'s NID: the microsecond clock blob code seeds and times with. */
export const SYSTEM_TIME_LOW_NID = 0x369ed59d;

/**
 * Every imported function's stub, by NID. The module info's file offset is
 * the first program header's `p_paddr`; its stub table lists each library's
 * NIDs and stubs.
 */
export function findImports(elf: Buffer, segment: Segment): Map<number, number> {
  const stubs = new Map<number, number>();
  const phoff = elf.readUInt32LE(0x1c);
  const info = elf.readUInt32LE(phoff + 12);
  if (info + 0x34 > elf.length) return stubs;
  const offsetOf = segmentOffset(segment);
  const inSegment = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr < segment.vaddr + segment.size;
  const top = word(elf, info + 0x2c);
  const bottom = word(elf, info + 0x30);
  if (!inSegment(top) || !inSegment(bottom - 1)) return stubs;
  for (let at = top; at < bottom;) {
    const o = offsetOf(at);
    const size = elf[o + 8]!;
    const count = elf.readUInt16LE(o + 10);
    const nids = word(elf, o + 12);
    const first = word(elf, o + 16);
    if (size === 0 || !inSegment(nids)) break;
    for (let k = 0; k < count; k++) stubs.set(word(elf, offsetOf(nids) + k * 4), first + k * 8);
    at += size * 4;
  }
  return stubs;
}

/** The game's calls the loader takes. */
export interface Sites {
  /** The `jal` to the arena's setup at boot (offsets into the ELF). */
  boot: number[];
  /** `jal memcpy` at each save load. */
  loads: number[];
  /** `jal memset` clearing the Guild Cards for a new character. */
  newGame: number[];
}

/**
 * Boot: `lui $v0, 0x83; jal setup; ori $a1, $v0, 0xC000`. Save load: `addiu $a1, $v0, 0x1000; lui $v0, 6; jal memcpy; ori $a2, $v0,
 * 0xA938`. New character: `addiu $a0, $sX, 0x4A58; move $a1, $zero; jal
 * memset; ori $a2, $v0, 0x2D00`. Offsets of the `jal`s in `code`.
 */
export function findSites(code: Buffer): Sites {
  const boot: number[] = [];
  const loads: number[] = [];
  const newGame: number[] = [];
  for (let at = 8; at + 8 <= code.length; at += 4) {
    if (word(code, at) >>> 26 !== 0x03) continue;
    const before2 = word(code, at - 8);
    const before = word(code, at - 4);
    const after = word(code, at + 4);
    if (before === 0x3c020083 && after === 0x3445c000) boot.push(at);
    if (before2 === 0x24450000 + 0x1000 && before === 0x3c020006 && after === 0x3446a938) {
      loads.push(at);
    }
    if ((before2 & 0xfc1fffff) === 0x24044a58 && before === 0x00002821 && after === 0x34462d00) {
      newGame.push(at);
    }
  }
  return { boot, loads, newGame };
}

export interface LoaderAddresses {
  /** The save struct (fixed). */
  saveStruct: number;
  /** Where the blob goes (fixed): its header's address. */
  blob: number;
  /** The most the loader reads. */
  room: number;
  /** The blob's build id, which its header must carry. */
  build: number;
  /** The game's functions the loader's calls replace. */
  bootSetup: number;
  memcpy: number;
  memset: number;
  imports: Imports;
}

/**
 * The loader at `at`: the path string, the status words, then the three entry
 * points the game's call sites jump to instead of its own functions. Each
 * makes the game's call, then loads in the same frame: it reads the file into
 * the blob's room until it's all there, and runs `rf_init`.
 *
 * Nothing else can run the blob meanwhile: every call into it, like these
 * three, is made by the game's main thread, and `sceIoRead` holds that up.
 */
export function assembleLoader(
  at: number,
  addresses: LoaderAddresses,
): {
  code: number[];
  afterBoot: number;
  afterLoad: number;
  afterNewGame: number;
  status: number;
} {
  const a = new Assembler();
  const { zero, v0, a0, a1, a2, t0, t1, t8, t9 } = R;
  const [s0, s1, s2, s3] = S;
  const move = (rd: number, rs: number) => a.r(rs, zero, rd, 0, ADDU);
  const nop = () => a.emit(0);
  const la = (reg: number, address: number) => {
    a.i(LUI, zero, reg, hi16(address));
    a.i(ADDIU, reg, reg, address & 0xffff);
  };
  const { imports } = addresses;

  // The path, NUL-terminated and word-padded, first so its address is known.
  const path = Buffer.alloc(Math.ceil((BLOB_DEVICE_PATH.length + 1) / 4) * 4);
  path.write(BLOB_DEVICE_PATH, "latin1");
  for (let k = 0; k < path.length; k += 4) a.emit(path.readUInt32LE(k));
  a.label("status");
  for (let k = 0; k < STATUS_WORDS; k++) a.emit(0);
  const status = at + a.offsetOf("status") * 4;

  // Entry points: the game's function in $t9 and the reason in $t8.
  for (const [label, original, reason] of [
    ["afterBoot", addresses.bootSetup, REASON.boot],
    ["afterLoad", addresses.memcpy, REASON.saveLoaded],
    ["afterNewGame", addresses.memset, REASON.newGame],
  ] as const) {
    a.label(label);
    la(t9, original);
    a.branch(BEQ, zero, zero, "load");
    a.i(ADDIU, zero, t8, reason);
  }

  // The game's call with its arguments as they came, then the load. The frame
  // keeps the call's $v0 for the caller and leaves sp+0..15 free: blob code
  // is O32, whose callees may store their arguments in the caller's frame.
  const frame = { v0: 16, s3: 20, s2: 24, s1: 28, s0: 32, ra: 36, size: 48 } as const;
  const saved = [
    [RA, frame.ra],
    [s0, frame.s0],
    [s1, frame.s1],
    [s2, frame.s2],
    [s3, frame.s3],
  ] as const;
  a.label("load");
  a.i(ADDIU, SP, SP, -frame.size);
  for (const [reg, offset] of saved) a.i(SW, SP, reg, offset);
  a.r(t9, zero, RA, 0, JALR);
  move(s2, t8);
  a.i(SW, SP, v0, frame.v0);
  la(s0, status);
  la(s1, addresses.blob);
  a.i(LW, s0, t1, STATUS.runs);
  a.i(ADDIU, t1, t1, 1);
  a.i(SW, s0, t1, STATUS.runs);
  a.i(SW, s0, s2, STATUS.reason);
  a.label("open");
  a.i(ADDIU, zero, t1, -1);
  a.i(SW, s0, t1, STATUS.read);
  la(a0, at);
  a.i(ADDIU, zero, a1, PSP_O_RDONLY);
  a.jal(imports.sceIoOpen);
  move(a2, zero);
  a.i(SW, s0, v0, STATUS.open);
  a.branch(REGIMM, v0, BLTZ, "wait");
  move(s3, v0);
  move(a0, s3);
  move(a1, s1);
  a.i(LUI, zero, a2, addresses.room >>> 16);
  a.jal(imports.sceIoRead);
  a.i(ORI, a2, a2, addresses.room & 0xffff);
  a.i(SW, s0, v0, STATUS.read);
  move(a0, s3);
  a.jal(imports.sceIoClose);
  move(s3, v0);
  // The whole file, from this build: the build id hashes the rest of the image.
  a.i(LW, s1, t0, HEADER.size);
  a.branch(BNE, s3, t0, "wait");
  a.i(LW, s1, t0, HEADER.build);
  a.i(LUI, zero, t1, addresses.build >>> 16);
  a.i(ORI, t1, t1, addresses.build & 0xffff);
  a.branch(BEQ, t0, t1, "ready");
  nop();
  // Without it the game's calls would have nowhere to go, so wait and try again.
  a.label("wait");
  a.jal(imports.sceKernelDelayThread);
  a.i(ADDIU, zero, a0, RETRY_DELAY);
  a.branch(BEQ, zero, zero, "open");
  nop();
  // New code: write the data cache back, then drop stale instructions.
  a.label("ready");
  a.jal(imports.sceKernelDcacheWritebackAll);
  nop();
  a.jal(imports.sceKernelIcacheInvalidateAll);
  nop();
  a.i(LW, s1, t9, HEADER.init);
  move(a0, s2);
  la(a1, addresses.saveStruct);
  a.i(ADDIU, s0, R.a3, STATUS.kept);
  a.r(t9, zero, RA, 0, JALR);
  move(a2, s1);
  a.i(LW, SP, v0, frame.v0);
  for (const [reg, offset] of saved) a.i(LW, SP, reg, offset);
  a.r(RA, zero, zero, 0, JR);
  a.i(ADDIU, SP, SP, frame.size);

  return {
    code: a.link(at),
    afterBoot: at + a.offsetOf("afterBoot") * 4,
    afterLoad: at + a.offsetOf("afterLoad") * 4,
    afterNewGame: at + a.offsetOf("afterNewGame") * 4,
    status,
  };
}

const TITLE = "Code loader";

export interface CodeLoaderOptions {
  /** The blob's relocatable objects (see `src/blob/`). */
  objects: readonly { name: string; data: Buffer }[];
  /**
   * The game hooks (`game-hooks.ts`) the blob's `rf_hookN` run on, found in
   * `game_task` by the caller; `questLoad` also hooks the quest loader's calls
   * (hook 3) in `lobby_task` and `game_task`, and `hit` the monster hit
   * function's call (hook 7) in `game_sub`.
   */
  hooks?: {
    /** Every hook's sites, or the pad hook's alone (`findPadSites`). */
    sites: HookSites | PadSites;
    /** `game_task`, which every hook but the pad's (and the picker) patches. */
    gameTask?: LoadedOverlay;
    questLoad?: { sites: QuestLoadSites; lobbyTask: LoadedOverlay };
    /** The game's picker, for a blob that defines `rf_hook5` (hook 5). */
    pick?: PickSite;
    /** `lobby_task`'s call to the quest card (hook 6): its file offset and the card. */
    questCard?: { call: number; card: number; lobbyTask: LoadedOverlay };
    hit?: HitSite;
    /** The START menus' calls (hook 8), for Whetstone's own entry. */
    menus?: readonly MenuSites[];
    /** Other calls through hook 8's stub, as its sites from 8 on (`CALL_SITE`). */
    calls?: readonly HookCall[];
    /** Hooks on code that isn't a call (`ratio.ts`). */
    entryHooks?: readonly EntryHook[];
  };
  /** The blob's externs that are found per disc. */
  externs?: Readonly<Record<string, number>>;
  /** System calls to give the blob, where the game's imports can take them (`more-imports.ts`): its externs for them are weak. */
  imports?: readonly MoreImports[];
  /** Tables built per disc, linked after the code under these names (`linkBlob`). */
  data?: Readonly<Record<string, BlobTable>>;
  /** Tables that stay on the disc, read a page at a time (`disc-page.ts`). */
  disc?: Readonly<Record<string, Buffer>>;
  /** Localized replacements for C blob string literals (`linkBlob`). */
  strings?: BlobStrings;
  /**
   * The town bank (`town-bank.ts`): with it, the objects' `.town` sections
   * and `tables` go in the memory `lobby_task` leaves free. The caller hooks
   * the overlay loader's call the blob reads it after (`findTownSites`), and
   * gives its externs.
   */
  town?: { lobbyTask: LoadedOverlay; tables: Readonly<Record<string, BlobTable>> };
}

/** The hook code (`assembleHooks`) in the blob, which the game's calls go to. */
const HOOK_CODE = "rf_hook_code";

export interface CodeLoaderReport extends Report {
  applied: boolean;
}

/**
 * A blob past `BLOB_ROOM`, or a loader past the cave's free words: no disc is
 * made, rather than one that leaves features out. See "Room" in
 * `docs/code-loader.md`.
 */
export class LoaderRoomError extends Error {
  override name = "LoaderRoomError";
}

/**
 * Adds the loader to the EBOOT and the linked blob to the disc. The report
 * says whether it was applied: it isn't when the EBOOT wasn't loaded or any
 * code doesn't match. A blob or loader too big for its room throws
 * (`LoaderRoomError`), having changed nothing.
 */
export function addCodeLoader(
  vanillaEboot: Buffer | null,
  gameSub: LoadedOverlay,
  edits: Edits,
  options: CodeLoaderOptions,
): CodeLoaderReport {
  const skipped = (why: string): CodeLoaderReport => ({
    applied: false,
    title: TITLE,
    notes: [`The code loader isn't in this image: ${why}.`],
    lines: [],
    summary: `${TITLE}: not applied (${why})`,
  });
  if (!vanillaEboot) return skipped("the EBOOT wasn't loaded");
  const segment = codeSegment(vanillaEboot);
  if (!segment) return skipped("the EBOOT isn't an ELF");

  const code = vanillaEboot.subarray(0, segment.offset + segment.size);
  const sites = findSites(code);
  if (sites.loads.length !== 2 || sites.newGame.length !== 1) {
    return skipped("this EBOOT's save loading code doesn't match");
  }
  if (sites.boot.length !== 1) return skipped("this EBOOT's setup code doesn't match");
  const vaddrOf = (offset: number) => segment.vaddr + (offset - segment.offset);
  const targets = (offsets: number[]) => [
    ...new Set(offsets.map((o) => jumpTarget(word(code, o), vaddrOf(o)))),
  ];
  const [memcpy, ...otherCopies] = targets(sites.loads);
  const [memset] = targets(sites.newGame);
  const bootSetup = targets(sites.boot)[0]!;
  if (memcpy === undefined || otherCopies.length > 0 || memset === undefined) {
    return skipped("this EBOOT's save loading code doesn't match");
  }

  const stubs = findImports(vanillaEboot, segment);
  const imports = Object.fromEntries(
    Object.entries(NIDS).map(([name, nid]) => [name, stubs.get(nid)]),
  ) as Partial<Imports>;
  if (Object.values(imports).some((stub) => stub === undefined)) {
    return skipped("this EBOOT doesn't import the file, cache and delay calls");
  }

  const { hooks } = options;
  const space = prepareGuildCardSpace(vanillaEboot, gameSub, edits);
  if (typeof space === "string") return skipped(space);
  // The blob goes right after the game's own memory, which grows by its size.
  const memoryEnd = segment.vaddr + word(vanillaEboot, segment.header + P_MEMSZ);
  const blobAddress = Math.ceil(memoryEnd / BLOCK_ALIGN) * BLOCK_ALIGN;
  const calls: { hook: number; target: number }[] = [
    ...(hooks ? hookCode(hooks.sites) : []),
    ...(hooks?.questCard ? [{ hook: HOOK.questCard, target: hooks.questCard.card }] : []),
  ];
  const entryHooks = hooks?.entryHooks ?? [];
  // The hook code goes in the blob: the linker says where, and the game's
  // calls are pointed at its entries below.
  let entries: HookEntries | undefined;
  const placeHookCode = (at: number) => {
    const placed = assembleHooks(
      at,
      blobAddress,
      calls,
      hooks?.questLoad?.sites.loader,
      hooks?.hit?.target,
      hooks?.menus,
      hooks?.calls,
      hooks?.pick,
      entryHooks,
      hooks?.hit?.elsewhere?.target,
    );
    entries = placed;
    const out = Buffer.alloc(placed.code.length * 4);
    placed.code.forEach((w, k) => out.writeUInt32LE(w, k * 4));
    return out;
  };
  const bank = options.town && townRoom(options.town.lobbyTask, gameSub);
  // A disc without the library goes without those calls: every supported one
  // has it (test/more-imports.test.ts), so no report says so.
  const added = onePerLibrary(options.imports ?? []).flatMap((more) => {
    const found = findLibrary(vanillaEboot, more, segment);
    if (typeof found === "string") return [];
    const words = moreImportsWords(found, more);
    if (space.freeCaveWords < words) {
      throw new LoaderRoomError(
        `The Guild Card cave has ${space.freeCaveWords} free words, and the calls added to ` +
          `${more.library} take ${words}: no disc is made.`,
      );
    }
    return [{ more, found, at: space.allocateCave(words) }];
  });
  let blob: ReturnType<typeof linkBlob>;
  try {
    blob = linkBlob(
      options.objects,
      blobAddress,
      {
        ...(imports as Imports),
        ...options.externs,
        ...Object.assign({}, ...added.map((a) => moreStubs(a.found, a.more, a.at))),
        ...(bank && { rf_town_region: bank.region }),
      },
      Infinity,
      { ...options.data, ...(hooks && { [HOOK_CODE]: placeHookCode }) },
      bank &&
        options.town && {
          at: bank.at,
          room: bank.room,
          tables: options.town.tables,
          objects: TOWN_OBJECTS,
          guarded: TOWN_GUARDED,
        },
      options.strings,
      options.disc,
    );
  } catch (error) {
    // A bank too big for its room is a blob too big for its own.
    if (!(error instanceof TownRoomError)) throw error;
    throw new LoaderRoomError(
      `${error.message}: no disc is made. Turn options off, or see "The town bank" in ` +
        `Whetstone's docs/code-loader.md.`,
    );
  }
  if (blob.image.length > BLOB_ROOM) {
    throw new LoaderRoomError(
      `The blob is ${blob.image.length} bytes, ${blob.image.length - BLOB_ROOM} past its room ` +
        `(BLOB_ROOM, ${BLOB_ROOM}): no disc is made. Turn options off, or see "Room" in ` +
        `Whetstone's docs/code-loader.md.`,
    );
  }
  const room = Math.ceil(blob.image.length / BLOCK_ALIGN) * BLOCK_ALIGN;
  const addresses: LoaderAddresses = {
    saveStruct: space.saveStruct,
    blob: blobAddress,
    room,
    build: blob.build,
    bootSetup,
    memcpy,
    memset,
    imports: imports as Imports,
  };
  const words = assembleLoader(0, addresses).code.length;
  const caveFree = space.freeCaveWords;
  if (words > caveFree) {
    throw new LoaderRoomError(
      `The code loader needs ${words} words of the Guild Card cave, and ${caveFree} are free: ` +
        `no disc is made. See "If the cave runs out" in Whetstone's docs/code-loader.md.`,
    );
  }
  space.commit();
  const at = space.allocateCave(words);
  const loader = assembleLoader(at, addresses);
  space.writeCave(at, loader.code);

  const out = edits.eboot();
  for (const { more, found, at: cave } of added) {
    space.writeCave(cave, moreImportsCode(found, more));
    writeMoreImports(out, segment, found, more, cave);
  }
  out.writeUInt32LE(blobAddress + room - segment.vaddr, segment.header + P_MEMSZ);
  for (const site of sites.boot) out.writeUInt32LE(jalTo(loader.afterBoot), site);
  for (const site of sites.loads) out.writeUInt32LE(jalTo(loader.afterLoad), site);
  for (const site of sites.newGame) out.writeUInt32LE(jalTo(loader.afterNewGame), site);
  edits.discFile(BLOB_ISO_PATH, blob.file);

  const hex = (n: number) => `0x${n.toString(16)}`;
  const { town } = blob;
  if (hooks && entries) {
    const { stubs, questLoad, hit, hitElsewhere, menus, calls: callEntries, pick } = entries;
    for (const [k, entry] of entryHooks.entries()) {
      writeEntryHook(out, segment, entry, entries.entryHooks[k]!);
    }
    const gameTask = hooks.gameTask ? edits.overlay(hooks.gameTask) : null;
    writeHookCalls(out, gameTask, hooks.sites, stubs);
    if (hooks.questCard) {
      const lobbyTask = edits.overlay(hooks.questCard.lobbyTask);
      lobbyTask.writeUInt32LE(jalTo(stubs[calls.length - 1]!), hooks.questCard.call);
    }
    if (hooks.questLoad && questLoad) {
      if (!gameTask) throw new Error("The quest load hook needs game_task");
      const lobbyTask = edits.overlay(hooks.questLoad.lobbyTask);
      writeQuestLoadCalls(lobbyTask, gameTask, hooks.questLoad.sites, questLoad);
    }
    if (hooks.hit && hit !== undefined) {
      writeHitCalls(edits.overlay(gameSub), hooks.hit, { hit, hitElsewhere });
    }
    for (const [k, menu] of (hooks.menus ?? []).entries()) {
      writeMenuCalls(out, segment, menu, menus[k]!);
    }
    for (const [k, call] of (hooks.calls ?? []).entries()) {
      const entry = callEntries[k]!;
      if (call.overlay) {
        const file = edits.overlay(call.overlay);
        file.writeUInt32LE(jalTo(entry), call.call - call.overlay.ovl.loadBase);
      } else {
        out.writeUInt32LE(jalTo(entry), segment.offset + (call.call - segment.vaddr));
      }
    }
    if (hooks.pick && pick !== undefined) writePickHook(out, segment, hooks.pick, pick);
  }
  return {
    applied: true,
    title: TITLE,
    notes: [
      `A ${blob.image.length}-byte blob from ${BLOB_ISO_PATH} is loaded at ${hex(blobAddress)}, after the game's own memory, at boot and again after every save load and new game. The game keeps up to ${KEPT_CARDS} received Guild Cards: the last ${GAME_CARDS - KEPT_CARDS} of its ${GAME_CARDS} slots hold Whetstone's save data.`,
      ...(town && bank
        ? [
            `A ${town.bytes}-byte town bank (${town.stored.length} of them from the file, after the blob) is read in at ${hex(town.at)} each time the town loads, into memory only a quest uses.`,
          ]
        : []),
    ],
    lines: [],
    summary: `${TITLE}: on (blob ${blob.image.length} of ${BLOB_ROOM} bytes at ${hex(blobAddress)}, ${town && bank ? `town bank ${town.bytes} of ${bank.room} bytes at ${hex(town.at)}, ` : ""}loader ${hex(at)}, status ${hex(loader.status)}, build ${hex(blob.build)}, cave ${words} of ${caveFree} words)`,
  };
}
