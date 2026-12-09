import { Edits } from "../src/edits.js";
import type { GameData, LoadedOverlay } from "../src/game/load.js";
import { NIDS, type Imports } from "../src/patches/code-loader.js";
import {
  CARD_BYTES,
  CARDS,
  COMPACT_SIGNATURE,
  COMPACT_WORDS,
  SAVE_INIT_SIGNATURE,
} from "../src/patches/guild-card-space.js";

import { BLOB, SAVE } from "./game.js";

/** The game's save struct, which `syntheticGame`'s EBOOT sets up, and where the blob goes. */
export { BLOB, SAVE };
/** Where its memory ends, as EU's does: the blob goes in the next 256-byte unit. */
const MEMORY_END = 0x09d65480;

/**
 * A small EBOOT with everything the patch looks for, laid out as the game's:
 * the compaction, the save's setup and its one caller, seven card loops (one
 * with the free count), the arena's setup at boot, the two save loads, the
 * new character's clear, and the imports. `arenas` gives each caller of the save setup its arena.
 */
export function syntheticGame(arenas: number[] = [0x08a8c500], s0Between = false) {
  const VADDR = 0x08804000;
  const OFFSET = 0x100;
  const elf = Buffer.alloc(OFFSET + 0x1000);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34); // PT_LOAD
  elf.writeUInt32LE(OFFSET, 0x34 + 4);
  elf.writeUInt32LE(VADDR, 0x34 + 8);
  elf.writeUInt32LE(OFFSET + 0x100, 0x34 + 12); // p_paddr: the module info
  elf.writeUInt32LE(0x1000, 0x34 + 16);
  elf.writeUInt32LE(MEMORY_END - VADDR, 0x34 + 20); // p_memsz
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, OFFSET + at + k * 4));
  const vaddr = (at: number) => VADDR + at;
  const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x03ffffff)) >>> 0;
  const memcpy = vaddr(0x0);
  const memset = vaddr(0x10);
  const bootSetup = vaddr(0x20);

  // Imports: one library with the loader's NIDs.
  const names = Object.keys(NIDS);
  const nids = Object.values(NIDS);
  put(0x100 + 0x2c, [vaddr(0x140), vaddr(0x154)]);
  elf[OFFSET + 0x140 + 8] = 5;
  elf.writeUInt16LE(nids.length, OFFSET + 0x140 + 10);
  put(0x140 + 12, [vaddr(0x160), vaddr(0x180)]);
  put(0x160, nids);
  const stubs = Object.fromEntries(names.map((name, k) => [name, vaddr(0x180 + k * 8)])) as Imports;

  // The save setup stores its argument in the save pointer global.
  const savePointer = 0x089cc438;
  const saveInit = vaddr(0x200);
  const init = [...SAVE_INIT_SIGNATURE];
  init[4] = 0x3c020000 | ((savePointer + 0x8000) >>> 16);
  init[5] = 0xac500000 | (savePointer & 0xffff);
  put(0x200, init);
  arenas.forEach((arena, k) => {
    const inArena = SAVE - 0x08a8c500;
    put(0x240 + k * 0x20, [
      0x3c100000 | ((arena + 0x8000) >>> 16), // lui s0
      0x26100000 | (arena & 0xffff), // addiu s0, s0
      s0Between ? 0x02208021 : 0, // move s0, s1
      0x3c010000 | (inArena >>> 16), // lui at
      0x34210000 | (inArena & 0xffff), // ori at, at
      jal(saveInit),
      0x02012021, // addu a0, s0, at
    ]);
  });
  // A caller of another shape (its pointer in a register) is passed over.
  put(0x2e0, [0x02202021, jal(saveInit), 0]); // move a0, s1; jal; nop

  // Seven card loops; the first has the free count after it.
  for (let k = 0; k < 7; k++) {
    put(0x300 + k * 0x20, [0x2a020060, 0x26731078]); // slti v0, s0, 96; addiu s3, s3, 4216
  }
  put(0x308, [0x24020060]); // addiu v0, zero, 96

  // The sites, each in a function of its own that keeps $ra on the stack.
  const fn = (at: number, site: number[]) =>
    put(at, [
      0x27bdfff8, // addiu sp, sp, -8
      0xafbf0004, // sw ra, 4(sp)
      ...site,
      0x8fbf0004, // lw ra, 4(sp)
      0x03e00008, // jr ra
      0x27bd0008, // addiu sp, sp, 8
    ]);
  const loadSites = [0x400, 0x440];
  for (const at of loadSites) fn(at, [0x24451000, 0x3c020006, jal(memcpy), 0x3446a938]);
  fn(0x4c0, [0x3c020083, jal(bootSetup), 0x3445c000]);
  fn(0x480, [0x26044a58, 0x00002821, jal(memset), 0x34462d00]);

  // The compaction: its signature, then its last two words.
  put(0x800, COMPACT_SIGNATURE);
  put(0x800 + (COMPACT_WORDS - 2) * 4, [0x03e00008, 0x27bd0040]);

  const gameSub = Buffer.alloc(0x40);
  gameSub.writeUInt32LE(0x2a020060, 0x10);
  gameSub.writeUInt32LE(0x26731078, 0x14);
  const sub: LoadedOverlay = { index: 7, ovl: {} as LoadedOverlay["ovl"] };
  const game = { eboot: elf, dataBin: { read: () => gameSub } } as unknown as GameData;
  return {
    elf,
    edits: new Edits(game),
    sub,
    VADDR,
    OFFSET,
    memcpy,
    memset,
    bootSetup,
    stubs,
    loadSites: loadSites.map(vaddr),
    newGameSite: vaddr(0x480),
    bootSite: vaddr(0x4c0),
  };
}
