/**
 * Code loader (prototype): turns the save space freed by capping Guild Cards
 * (`guild-card-space.ts`) into room for Whetstone's own code and data, a
 * "blob" read from a file Whetstone adds to the disc. See
 * `docs/code-loader.md` for the design.
 *
 * What the game does (found on the EU and JP discs):
 *
 * - The save struct sits at a fixed address (see `guild-card-space.ts`), so
 *   the freed slots do too, and blob code is linked to run there.
 * - Loading a save copies the character's persistent part into the struct
 *   with `memcpy(save + 0x4A0, buffer + 0x1000 + slot × 0x6B100, 0x6A938)`,
 *   at two sites in the EBOOT. Creating a character clears all 96 Guild
 *   Cards with `memset(save + 0x4A58, 0, 0x62D00)`, in an EBOOT function
 *   `edit_task.ovl` calls. Both overwrite the freed slots, so the blob is
 *   gone after either.
 * - The EBOOT imports `sceIoOpen`, `sceIoRead` and `sceIoClose` (it opens
 *   `disc0:/PSP_GAME/USRDIR/DATA.BIN` with them) and the cache calls
 *   `sceKernelDcacheWritebackAll` and `sceKernelIcacheInvalidateAll`. Their
 *   stubs are found by NID through the module info.
 *
 * The patch adds `WHTSTN.BIN` to the disc's root and puts a loader in
 * the Guild Card cave. Each of the three sites above calls the loader instead
 * of `memcpy`/`memset`; the loader makes the game's call, then reads the file
 * over the freed slots, checks its header (its size, and the build id the
 * patch baked in, which hashes the rest of the image, magic included), syncs
 * the caches and calls the blob's `rf_init(reason,
 * save, blob)`. A file that's missing or doesn't match leaves the header's
 * magic zeroed, so game hooks into the blob can tell it isn't there.
 *
 * In memory (`memory`, a prototype), the blob goes in user memory the
 * loader allocates instead (see `docs/code-loader.md`, "Memory"): the game's
 * arenas are static and leave the kernel's user partition mostly free, and
 * the EBOOT imports `sceKernelAllocPartitionMemory` and
 * `sceKernelGetBlockHeadAddr`. The loader takes a block at a fixed address
 * (`BLOB_MEMORY_ADDRESS`) the first time it runs, so blob code is still
 * linked to one address. Guild Cards keep 95 of their 96 slots, the last
 * being Whetstone's save data.
 *
 * Everything is found by code signatures, which match the EU and JP (FUC)
 * EBOOTs, and nothing is patched if one doesn't match.
 */
import { BLOB_MAGIC, HEADER, linkBlob } from "../blob/link.js";
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import {
  HOOK,
  assembleHookGate,
  assembleHooks,
  hookCode,
  writeHitCall,
  writeMenuCalls,
  writeHookCalls,
  writePickHook,
  writeEntryHook,
  type EntryHook,
  writeQuestLoadCalls,
  type HitSite,
  type HookCall,
  type MenuSites,
  type HookSites,
  type PadSites,
  type PickSite,
  type QuestLoadSites,
} from "./game-hooks.js";
import { GAME_CARDS, SAVE_DATA, prepareGuildCardSpace } from "./guild-card-space.js";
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
  R,
  RA,
  REGIMM,
  S,
  SP,
  SW,
  codeSegment,
  hi16,
  jumpTarget,
  type Segment,
} from "./mips.js";

/** The blob's file on the disc, and the path the loader opens. */
export const BLOB_ISO_PATH = "/WHTSTN.BIN";
export const BLOB_DEVICE_PATH = "disc0:/WHTSTN.BIN";

/** `rf_init`'s first argument. */
export const REASON = { saveLoaded: 0, newGame: 1 } as const;

/** Import NIDs, as this game's EBOOT has them. */
export const NIDS = {
  sceIoOpen: 0x109f50bc,
  sceIoRead: 0x6a638d83,
  sceIoClose: 0x810c4bc3,
  sceKernelDcacheWritebackAll: 0x79d1c3fa,
  sceKernelIcacheInvalidateAll: 0x920f104a,
} as const;
export type Imports = Record<keyof typeof NIDS, number>;

/** Import NIDs the loader needs for its memory, in memory alone. */
export const MEMORY_NIDS = {
  sceKernelAllocPartitionMemory: 0x237dbd4f,
  sceKernelGetBlockHeadAddr: 0x9d9a5ba1,
} as const;
export type MemoryImports = Record<keyof typeof MEMORY_NIDS, number>;

/**
 * Where the blob goes in memory: inside the one large free block of the user
 * partition, which the EBOOT's image (to 0x09D65480 EU, 0x09D60400 JP) and
 * the kernel's allocations from the top (thread stacks, `sceFont`, the
 * network and audio modules) leave between them (0x09DB2A00–0x09FE1C00 in
 * game on EU), away from both ends, where later allocations come from.
 */
export const BLOB_MEMORY_ADDRESS = 0x09e00000;
/** The most the blob may take there. */
export const BLOB_MEMORY_ROOM = 0x80000;
/** The block's name, as the kernel lists it. */
export const BLOCK_NAME = "WHTSTN";
/** Guild Cards kept with the blob in memory: all but the last, Whetstone's save data. */
export const MEMORY_KEPT_CARDS = GAME_CARDS - 1;
const PSP_USER_PARTITION = 2;
const PSP_SMEM_ADDR = 2;
/** Blocks are handed out in 256-byte units. */
const BLOCK_ALIGN = 0x100;

const PSP_O_RDONLY = 1;

/**
 * The loader's status words, in the cave after the path: how many times it
 * ran, the last reason, and what `sceIoOpen` and `sceIoRead` returned (−1
 * before a read). A savestate shows from these why a blob didn't load.
 */
export const STATUS = { runs: 0, reason: 4, open: 8, read: 12 } as const;
const STATUS_WORDS = 4;
/**
 * With the blob in memory alone, three more: the block's UID once it's taken
 * (0 before it's asked for; negative when it couldn't be: the kernel's
 * error, asked again at the next load, or −1 for good when it's somewhere
 * else), its address, and the blob's magic once a load has checked it (0 at
 * boot and after a failed load), which the hooks' gate looks for.
 */
export const MEMORY_STATUS = { block: 16, head: 20, loaded: 24 } as const;
const MEMORY_STATUS_WORDS = 3;
const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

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
  const offsetOf = (vaddr: number) => segment.offset + (vaddr - segment.vaddr);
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

/** Where the game copies a loaded character into the save, and its `memcpy`. */
export interface Sites {
  /** `jal memcpy` at each save load (offsets into the ELF). */
  loads: number[];
  /** `jal memset` clearing the Guild Cards for a new character. */
  newGame: number[];
}

/**
 * Save load: `addiu $a1, $v0, 0x1000; lui $v0, 6; jal memcpy; ori $a2, $v0,
 * 0xA938`. New character: `addiu $a0, $sX, 0x4A58; move $a1, $zero; jal
 * memset; ori $a2, $v0, 0x2D00`. Offsets of the `jal`s in `code`.
 */
export function findSites(code: Buffer): Sites {
  const loads: number[] = [];
  const newGame: number[] = [];
  for (let at = 8; at + 8 <= code.length; at += 4) {
    if (word(code, at) >>> 26 !== 0x03) continue;
    const before2 = word(code, at - 8);
    const before = word(code, at - 4);
    const after = word(code, at + 4);
    if (before2 === 0x24450000 + 0x1000 && before === 0x3c020006 && after === 0x3446a938) {
      loads.push(at);
    }
    if ((before2 & 0xfc1fffff) === 0x24044a58 && before === 0x00002821 && after === 0x34462d00) {
      newGame.push(at);
    }
  }
  return { loads, newGame };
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
  memcpy: number;
  memset: number;
  imports: Imports;
  /** In memory: the stubs to take the blob's block with (`blob` is its address). */
  memory?: MemoryImports;
}

/**
 * The loader at `at`: the path string, the status words, then the two entry
 * points the game's call sites jump to instead of `memcpy` and `memset`.
 * Each makes the game's call, then loads in the same frame: it reads the file
 * over the blob's room, checks it, and runs `rf_init`. In memory, the first
 * run takes the room as a block at the blob's address first; a refused block
 * is asked for again at the next run, and until one is had nothing reads the
 * file or writes where the blob would be.
 */
export function assembleLoader(
  at: number,
  addresses: LoaderAddresses,
): { code: number[]; afterLoad: number; afterNewGame: number; status: number } {
  const a = new Assembler();
  const { zero, v0, a0, a1, a2, a3, t0, t1, t2, t8, t9 } = R;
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
  const { memory } = addresses;
  if (memory) {
    a.label("name");
    const name = Buffer.alloc(Math.ceil((BLOCK_NAME.length + 1) / 4) * 4);
    name.write(BLOCK_NAME, "latin1");
    for (let k = 0; k < name.length; k += 4) a.emit(name.readUInt32LE(k));
  }
  a.label("status");
  for (let k = 0; k < STATUS_WORDS + (memory ? MEMORY_STATUS_WORDS : 0); k++) a.emit(0);
  const status = at + a.offsetOf("status") * 4;

  // Entry points: the game's function in $t9 and the reason in $t8.
  for (const [label, original, reason] of [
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
  a.i(LW, s0, t1, STATUS.runs);
  a.i(ADDIU, t1, t1, 1);
  a.i(SW, s0, t1, STATUS.runs);
  a.i(SW, s0, s2, STATUS.reason);
  a.i(ADDIU, zero, t1, -1);
  a.i(SW, s0, t1, STATUS.read);
  la(s1, addresses.blob);
  if (memory) {
    // The block: taken at the blob's address, asked for again after the
    // kernel refused it, and never read into when it was put elsewhere (−1).
    a.i(LW, s0, t1, MEMORY_STATUS.block);
    a.i(ADDIU, t1, t2, 1);
    a.branch(BEQ, t2, zero, "noBlock");
    nop();
    a.branch(REGIMM, t1, BLTZ, "alloc");
    nop();
    a.branch(BNE, t1, zero, "read");
    nop();
    a.label("alloc");
    a.i(ADDIU, zero, a0, PSP_USER_PARTITION);
    la(a1, at + a.offsetOf("name") * 4);
    a.i(ADDIU, zero, a2, PSP_SMEM_ADDR);
    a.i(LUI, zero, a3, addresses.room >>> 16);
    a.i(ORI, a3, a3, addresses.room & 0xffff);
    a.jal(memory.sceKernelAllocPartitionMemory);
    move(t0, s1); // EABI's fifth argument: the address
    a.i(SW, s0, v0, MEMORY_STATUS.block);
    a.branch(REGIMM, v0, BLTZ, "noBlock");
    move(a0, v0);
    a.jal(memory.sceKernelGetBlockHeadAddr);
    nop();
    a.i(SW, s0, v0, MEMORY_STATUS.head);
    a.branch(BEQ, v0, s1, "read");
    a.i(ADDIU, zero, t1, -1);
    a.branch(BEQ, zero, zero, "noBlock");
    a.i(SW, s0, t1, MEMORY_STATUS.block);
    a.label("read");
  }
  if (memory) {
    // Disarm hook gates while reloading blob memory so other threads can't enter mid-read.
    a.i(SW, s0, zero, MEMORY_STATUS.loaded);
  } else {
    a.i(SW, s1, zero, HEADER.magic);
  }
  la(a0, at);
  a.i(ADDIU, zero, a1, PSP_O_RDONLY);
  a.jal(imports.sceIoOpen);
  move(a2, zero);
  a.i(SW, s0, v0, STATUS.open);
  a.branch(REGIMM, v0, BLTZ, "missing");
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
  // The whole file, from this build: the build id hashes the rest of the
  // image, magic included, so a file whose id matches carries the magic.
  a.i(LW, s1, t0, HEADER.size);
  a.branch(BNE, s3, t0, "missing");
  a.i(LW, s1, t0, HEADER.build);
  a.i(LUI, zero, t1, addresses.build >>> 16);
  a.i(ORI, t1, t1, addresses.build & 0xffff);
  a.branch(BNE, t0, t1, "missing");
  nop();
  if (!memory) {
    // Keep magic cleared until caches are synced so hooks can't jump into stale I-cache.
    a.i(SW, s1, zero, HEADER.magic);
  }
  // New code: write the data cache back, then drop stale instructions.
  a.jal(imports.sceKernelDcacheWritebackAll);
  nop();
  a.jal(imports.sceKernelIcacheInvalidateAll);
  nop();
  // Publish magic only after both cache flushes complete.
  a.i(LUI, zero, t1, BLOB_MAGIC >>> 16);
  a.i(ORI, t1, t1, BLOB_MAGIC & 0xffff);
  if (memory) {
    a.i(SW, s0, t1, MEMORY_STATUS.loaded);
  } else {
    a.i(SW, s1, t1, HEADER.magic);
  }
  a.i(LW, s1, t9, HEADER.init);
  move(a0, s2);
  la(a1, addresses.saveStruct);
  a.r(t9, zero, RA, 0, JALR);
  move(a2, s1);
  a.branch(BEQ, zero, zero, "done");
  a.i(LW, SP, v0, frame.v0);
  a.label("missing");
  a.i(SW, s1, zero, HEADER.magic);
  if (memory) {
    a.i(SW, s0, zero, MEMORY_STATUS.loaded);
    a.label("noBlock");
  }
  a.i(LW, SP, v0, frame.v0);
  a.label("done");
  for (const [reg, offset] of saved) a.i(LW, SP, reg, offset);
  a.r(RA, zero, zero, 0, JR);
  a.i(ADDIU, SP, SP, frame.size);

  return {
    code: a.link(at),
    afterLoad: at + a.offsetOf("afterLoad") * 4,
    afterNewGame: at + a.offsetOf("afterNewGame") * 4,
    status,
  };
}

const TITLE = "Code loader";

export interface CodeLoaderOptions {
  /** The blob's relocatable objects (see `src/blob/`). */
  objects: readonly { name: string; data: Buffer }[];
  /** Guild Cards to keep (with the blob in memory, `MEMORY_KEPT_CARDS` alone). */
  keptCards?: number;
  /**
   * Prototype: the blob in user memory the loader allocates, not in freed
   * Guild Card slots, so 95 cards are kept.
   */
  memory?: boolean;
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
    /**
     * `lobby_task`, the village's: it runs only once a save is loaded or a new
     * game started, so its calls skip the cave's gate as `game_task`'s do.
     */
    lobbyTask?: LoadedOverlay;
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
    /** Hooks on code that isn't a call, through the gate (`ratio.ts`). */
    entryHooks?: readonly EntryHook[];
  };
  /** The blob's externs that are found per disc. */
  externs?: Readonly<Record<string, number>>;
  /** Tables built per disc, linked after the code under these names (`linkBlob`). */
  data?: Readonly<Record<string, Buffer>>;
}

/** The blob's table of the hook code (`assembleHooks`), behind the cave's gate. */
const HOOK_CODE = "rf_hook_code";

export interface CodeLoaderReport extends Report {
  applied: boolean;
  /** Guild Cards kept, when applied. */
  kept?: number;
}

/**
 * Adds the loader to the EBOOT and the linked blob to the disc. The report
 * says whether it was applied: it isn't when the EBOOT wasn't loaded or any
 * code doesn't match.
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
  const vaddrOf = (offset: number) => segment.vaddr + (offset - segment.offset);
  const targets = (offsets: number[]) => [
    ...new Set(offsets.map((o) => jumpTarget(word(code, o), vaddrOf(o)))),
  ];
  const [memcpy, ...otherCopies] = targets(sites.loads);
  const [memset] = targets(sites.newGame);
  if (memcpy === undefined || otherCopies.length > 0 || memset === undefined) {
    return skipped("this EBOOT's save loading code doesn't match");
  }

  const stubs = findImports(vanillaEboot, segment);
  const imports = Object.fromEntries(
    Object.entries(NIDS).map(([name, nid]) => [name, stubs.get(nid)]),
  ) as Partial<Imports>;
  if (Object.values(imports).some((stub) => stub === undefined)) {
    return skipped("this EBOOT doesn't import the file and cache calls");
  }

  const { hooks } = options;
  let memory: MemoryImports | undefined;
  if (options.memory) {
    if (options.keptCards !== undefined && options.keptCards !== MEMORY_KEPT_CARDS) {
      throw new Error(`With the blob in memory, ${MEMORY_KEPT_CARDS} Guild Cards are kept`);
    }
    const found = Object.fromEntries(
      Object.entries(MEMORY_NIDS).map(([name, nid]) => [name, stubs.get(nid)]),
    ) as Partial<MemoryImports>;
    if (Object.values(found).some((stub) => stub === undefined)) {
      return skipped("this EBOOT doesn't import the memory calls");
    }
    memory = found as MemoryImports;
  }

  const kept = memory ? MEMORY_KEPT_CARDS : options.keptCards;
  const space = prepareGuildCardSpace(vanillaEboot, gameSub, edits, kept);
  if (typeof space === "string") return skipped(space);
  // Check that the loader and blob fit what other features left, before taking any.
  // The last slot is Whetstone's save data in every build, so the blob never covers it.
  const free = space.freeSlots;
  let room = BLOB_MEMORY_ROOM;
  let blobAddress = BLOB_MEMORY_ADDRESS;
  if (!memory) {
    room = free ? Math.min(free.end, SAVE_DATA) - free.start : 0;
    if (!free || room <= 0) return skipped("other features took every freed Guild Card slot");
    blobAddress = space.saveStruct + free.start;
  }
  const calls: { hook: number; target: number }[] = [
    ...(hooks ? hookCode(hooks.sites) : []),
    ...(hooks?.questCard ? [{ hook: HOOK.questCard, target: hooks.questCard.card }] : []),
  ];
  const questLoader = hooks?.questLoad?.sites.loader;
  const hit = hooks?.hit?.target;
  const hookArgs = [calls, questLoader, hit, hooks?.menus, hooks?.calls, hooks?.pick] as const;
  const entryHooks = hooks?.entryHooks ?? [];
  // Calls in game_task go straight to their entry in the blob, without the
  // cave's gate: game_task only runs in a quest, after a save load has loaded
  // the blob, so they save the cave up to three words each. So do calls in the
  // village's lobby_task, which runs only with a save loaded too, and calls
  // marked `afterSave`, which the game makes only with a save loaded.
  const afterSave = (call: HookCall) =>
    call.afterSave ||
    (call.overlay !== undefined &&
      (call.overlay === hooks?.gameTask || call.overlay === hooks?.lobbyTask));
  const direct = new Set((hooks?.calls ?? []).flatMap((call, k) => (afterSave(call) ? [k] : [])));
  let blobCalls: number[] = [];
  // The hook code goes in the blob, its entries by site after it; the cave
  // keeps only the gate to it.
  let hookTable = 0;
  const hookCodeTable = (at: number) => {
    const { code, sites, calls: entries } = assembleHooks(at, blobAddress, ...hookArgs, entryHooks);
    hookTable = at + code.length * 4;
    blobCalls = entries;
    const words = [...code, ...sites];
    const out = Buffer.alloc(words.length * 4);
    words.forEach((w, k) => out.writeUInt32LE(w, k * 4));
    return out;
  };
  const blob = linkBlob(
    options.objects,
    blobAddress,
    { ...(imports as Imports), ...options.externs },
    Infinity,
    { ...options.data, ...(hooks && { [HOOK_CODE]: hookCodeTable }) },
  );
  if (blob.image.length > room) {
    return skipped(`the blob is ${blob.image.length} bytes, and ${room} are free`);
  }
  // In memory, the block is as big as the blob.
  if (memory) room = Math.ceil(blob.image.length / BLOCK_ALIGN) * BLOCK_ALIGN;
  const addresses: LoaderAddresses = {
    saveStruct: space.saveStruct,
    blob: blobAddress,
    room,
    build: blob.build,
    memcpy,
    memset,
    imports: imports as Imports,
    ...(memory && { memory }),
  };
  const words = assembleLoader(0, addresses).code.length;
  // In memory, the gate looks for the magic in the loader's status, which a
  // reboot clears, not at the blob's address, which it doesn't.
  const gateMagic = (status: number) => (memory ? status + MEMORY_STATUS.loaded : undefined);
  const hookWords = hooks
    ? assembleHookGate(0, blobAddress, 0, ...hookArgs, entryHooks, direct, gateMagic(0)).code.length
    : 0;
  const caveWords = words + hookWords;
  const caveFree = space.freeCaveWords;
  if (caveWords > space.freeCaveWords) {
    return skipped(`the loader needs ${caveWords} cave words, and ${space.freeCaveWords} are free`);
  }
  space.commit();
  space.reserveSaveData();
  if (!memory) space.allocateSlots(null);
  const at = space.allocateCave(words);
  const loader = assembleLoader(at, addresses);
  space.writeCave(at, loader.code);

  const out = edits.eboot();
  const jal = (target: number) => ((0x03 << 26) | ((target >>> 2) & 0x03ffffff)) >>> 0;
  for (const site of sites.loads) out.writeUInt32LE(jal(loader.afterLoad), site);
  for (const site of sites.newGame) out.writeUInt32LE(jal(loader.afterNewGame), site);
  edits.discFile(BLOB_ISO_PATH, blob.image);

  const hex = (n: number) => `0x${n.toString(16)}`;
  let hooksAt = "";
  if (hooks) {
    const hookAt = space.allocateCave(hookWords);
    const hookStubs = assembleHookGate(
      hookAt,
      blobAddress,
      hookTable,
      ...hookArgs,
      entryHooks,
      direct,
      gateMagic(loader.status),
    );
    space.writeCave(hookAt, hookStubs.code);
    for (const [k, entry] of entryHooks.entries()) {
      writeEntryHook(out, segment, entry, hookStubs.entryHooks[k]!);
    }
    const gameTask = hooks.gameTask ? edits.overlay(hooks.gameTask) : null;
    writeHookCalls(out, gameTask, hooks.sites, hookStubs.stubs);
    if (hooks.questCard) {
      const lobbyTask = edits.overlay(hooks.questCard.lobbyTask);
      lobbyTask.writeUInt32LE(jal(hookStubs.stubs[calls.length - 1]!), hooks.questCard.call);
    }
    if (hooks.questLoad && hookStubs.questLoad) {
      if (!gameTask) throw new Error("The quest load hook needs game_task");
      const lobbyTask = edits.overlay(hooks.questLoad.lobbyTask);
      writeQuestLoadCalls(lobbyTask, gameTask, hooks.questLoad.sites, hookStubs.questLoad);
    }
    if (hooks.hit && hookStubs.hit !== undefined) {
      writeHitCall(edits.overlay(gameSub), hooks.hit, hookStubs.hit);
    }
    for (const [k, menu] of (hooks.menus ?? []).entries()) {
      writeMenuCalls(out, segment, menu, hookStubs.menus[k]!);
    }
    for (const [k, call] of (hooks.calls ?? []).entries()) {
      const entry = direct.has(k) ? blobCalls[k]! : hookStubs.calls[k]!;
      if (call.overlay) {
        const file = edits.overlay(call.overlay);
        file.writeUInt32LE(jal(entry), call.call - call.overlay.ovl.loadBase);
      } else {
        out.writeUInt32LE(jal(entry), segment.offset + (call.call - segment.vaddr));
      }
    }
    hooksAt = `, hooks ${hex(hookAt)}`;
    if (hooks.pick && hookStubs.pick !== undefined) {
      writePickHook(out, segment, hooks.pick, hookStubs.pick);
      hooksAt += `, picker ${hex(hookStubs.pick)}`;
    }
  }
  return {
    applied: true,
    kept: space.kept,
    title: TITLE,
    notes: [
      memory
        ? `Guild Cards are capped at ${space.kept}. A ${blob.image.length}-byte blob from ${BLOB_ISO_PATH} is loaded after every save load and new game, into a block of memory the loader takes at ${hex(blobAddress)} the first time.`
        : `Guild Cards are capped at ${space.kept}. A ${blob.image.length}-byte blob from ${BLOB_ISO_PATH} is loaded at ${hex(blobAddress)} after every save load and new game.`,
    ],
    lines: [],
    summary: `${TITLE}: on (blob ${blob.image.length} of ${room} bytes at ${hex(blobAddress)}${memory ? " in memory" : ""}, loader ${hex(at)}${hooksAt}, status ${hex(loader.status)}, build ${hex(blob.build)}, cave ${caveWords} of ${caveFree} words)`,
  };
}
