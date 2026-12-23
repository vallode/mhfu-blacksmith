import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMO_OBJECTS } from "./demo-object.js";
import { BLOB_MAGIC, HEADER, decodeObjects, linkBlob } from "../src/blob/link.js";
import type { LoadedOverlay } from "../src/game/load.js";
import {
  BLOB_DEVICE_PATH,
  BLOB_ISO_PATH,
  BLOB_ROOM,
  LoaderRoomError,
  NIDS,
  REASON,
  STATUS,
  addCodeLoader,
  assembleLoader,
  findImports,
  findSites,
  type Imports,
} from "../src/patches/code-loader.js";
import {
  CARD_BYTES,
  CARDS,
  GAME_CARDS,
  KEPT_CARDS,
  prepareGuildCardSpace,
} from "../src/patches/guild-card-space.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import {
  HOOK,
  MENU,
  PAD_READ_SIGNATURE,
  assembleHooks,
  findPadSites,
  type MenuSites,
} from "../src/patches/game-hooks.js";
import { PICKER_SIGNATURE, poogieObjects } from "../src/patches/poogie-luck.js";
import { VADDR, bootBlob, overlayOf } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { saved } from "./save-data.js";
import { BLOB, SAVE, syntheticGame } from "./synthetic-game.js";

const ROOM = 0x400;
const LOADER = 0x08901b8c;
const MEMCPY = 0x0880c084;
const MEMSET = 0x0880c464;
const BOOT_SETUP = 0x08898590;
const ZENNY = 0x696f0;
const IMPORTS: Imports = {
  sceIoOpen: 0x0890de90,
  sceIoRead: 0x0890de60,
  sceIoClose: 0x0890de70,
  sceKernelDcacheWritebackAll: 0x0890e070,
  sceKernelIcacheInvalidateAll: 0x0890e080,
  sceKernelDelayThread: 0x0890e018,
};

const demoObjects = () => decodeObjects(DEMO_OBJECTS);
const demo = () => linkBlob(demoObjects(), BLOB, {}, ROOM);

/**
 * The loader in a CPU whose disc holds each of `files` in turn (null: no file),
 * one a try, and whose memcpy and memset work.
 */
function machine(files: Buffer | (Buffer | null)[], build = demo().build) {
  const tries = Buffer.isBuffer(files) ? [files] : files;
  let file: Buffer | null = null;
  const cpu = new Cpu();
  const loader = assembleLoader(LOADER, {
    saveStruct: SAVE,
    blob: BLOB,
    room: ROOM,
    build,
    bootSetup: BOOT_SETUP,
    memcpy: MEMCPY,
    memset: MEMSET,
    imports: IMPORTS,
  });
  cpu.load(LOADER, loader.code);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.native.set(MEMCPY, (c) => {
    c.write(arg(0), c.bytes(arg(1), arg(2)));
    return arg(0);
  });
  cpu.native.set(MEMSET, (c) => {
    c.fill(arg(0), arg(2), arg(1));
    return arg(0);
  });
  cpu.native.set(BOOT_SETUP, () => 0x77);
  let opens = 0;
  cpu.native.set(IMPORTS.sceIoOpen, (c) => {
    file = tries[Math.min(opens++, tries.length - 1)]!;
    return file && c.string(arg(0)) === BLOB_DEVICE_PATH && arg(1) === 1 ? 3 : -1;
  });
  cpu.native.set(IMPORTS.sceIoRead, (c) => {
    assert.equal(arg(0), 3);
    const n = Math.min(file!.length, arg(2));
    c.write(arg(1), file!.subarray(0, n));
    return n;
  });
  cpu.native.set(IMPORTS.sceIoClose, () => 0);
  cpu.native.set(IMPORTS.sceKernelDcacheWritebackAll, () => 0);
  cpu.native.set(IMPORTS.sceKernelIcacheInvalidateAll, () => 0);
  cpu.native.set(IMPORTS.sceKernelDelayThread, () => 0);
  return { cpu, loader };
}

/** A save's character data with `zenny`, and a received Guild Card in slot 3. */
function saveFile(cpu: Cpu, zenny: number): number {
  const buffer = 0x08b00000;
  cpu.fill(buffer, 0x100, 0);
  cpu.setU32(buffer + ZENNY - 0x4a0, zenny);
  cpu.fill(buffer + CARDS - 0x4a0 + 3 * CARD_BYTES, 64, 0x5a);
  return buffer;
}

const nativeCalls = (cpu: Cpu) =>
  cpu.calls.map(
    (c) =>
      Object.entries({ ...IMPORTS, MEMCPY, MEMSET, BOOT_SETUP }).find(
        ([, a]) => a === c.address,
      )?.[0],
  );

test("at boot the loader makes the game's call, then loads the blob", () => {
  const blob = demo();
  const { cpu, loader } = machine(blob.image);
  assert.equal(cpu.call(loader.afterBoot, [0x08a8c500, 0x83c000]), 0x77, "the call's result");
  assert.deepEqual(nativeCalls(cpu), [
    "BOOT_SETUP",
    "sceIoOpen",
    "sceIoRead",
    "sceIoClose",
    "sceKernelDcacheWritebackAll",
    "sceKernelIcacheInvalidateAll",
  ]);
  assert.deepEqual(cpu.calls[0]!.args.slice(0, 2), [0x08a8c500, 0x83c000]);
  assert.deepEqual(cpu.bytes(BLOB, blob.image.length), blob.image);
  assert.equal(cpu.u32(loader.status + STATUS.reason), REASON.boot);
});

test("at boot rf_init leaves the save and the hooks alone, and its hooks make the game's calls", () => {
  const g = bootBlob({ objects: [] });
  const { cpu, blob } = g;
  cpu.reg[29] = 0x09fff000;
  cpu.fill(SAVE, 0x6af40, 0x5a);
  const save = cpu.bytes(SAVE, 0x6af40);
  g.init(REASON.boot);
  assert.ok(cpu.bytes(SAVE, 0x6af40).equals(save), "the save");
  assert.deepEqual(cpu.bytes(BLOB, blob.image.length), blob.image, "the blob");
  const code = 0x099b0000;
  const call = { call: 0x08810000, target: 0x08840000 };
  const hooks = assembleHooks(code, BLOB, [], undefined, undefined, [], [call]);
  cpu.load(code, hooks.code);
  cpu.native.set(call.target, () => 0x123);
  assert.equal(cpu.call(hooks.calls[0]!, [7, 8, 9]), 0x123);
  assert.deepEqual(cpu.calls.at(-1)!.args.slice(0, 3), [7, 8, 9]);
});

test("a hooked call keeps the game's arguments in $t0-$t3, whatever its callbacks do", () => {
  const g = bootBlob({ objects: [] });
  const { cpu } = g;
  cpu.reg[29] = 0x09fff000;
  const code = 0x099b0000;
  const call = { call: 0x08810000, target: 0x08840000 };
  const hooks = assembleHooks(code, BLOB, [], undefined, undefined, [], [call]);
  cpu.load(code, hooks.code);
  const callback = 0x09990000;
  cpu.setU32(BLOB + HEADER.hooks + HOOK.menu * 4, callback);
  const ran: number[][] = [];
  cpu.native.set(callback, (c) => {
    // `struct rf_menu`'s `more` (`blob/rf.h`), for a callback that makes the call itself.
    const m = c.reg[4]! >>> 0;
    ran.push([40, 44, 48, 52].map((k) => c.u32(m + k)));
    c.reg.fill(-1, 8, 12);
    return 0;
  });
  let got: number[] = [];
  cpu.native.set(call.target, (c) => {
    got = [...c.reg.subarray(8, 12)];
    return 0;
  });
  cpu.reg.set([0x102, 0, 1, 4], 8);
  cpu.call(hooks.calls[0]!, [1, 2, 3, 4]);
  assert.deepEqual(ran, [[0x102, 0, 1, 4]]);
  assert.deepEqual(got, [0x102, 0, 1, 4]);
});

test("after a save load the loader copies the save, then loads the blob and runs it", () => {
  const blob = demo();
  const { cpu, loader } = machine(blob.image);
  cpu.reg[2] = 0;
  const buffer = saveFile(cpu, 8526);
  // The site: memcpy(save + 0x4A0, buffer, 0x6A938), with the loader in its place.
  const v0 = cpu.call(loader.afterLoad, [SAVE + 0x4a0, buffer, 0x6a938]);
  assert.equal(v0, SAVE + 0x4a0, "memcpy's result is passed through");
  assert.equal(cpu.u32(SAVE + ZENNY), 8526 + 1000, "the demo ran after the copy");
  assert.deepEqual(cpu.bytes(BLOB, blob.image.length), blob.image);
  assert.equal(cpu.u32(SAVE + CARDS + 3 * CARD_BYTES), 0x5a5a5a5a, "the cards are left alone");
  assert.deepEqual(nativeCalls(cpu), [
    "MEMCPY",
    "sceIoOpen",
    "sceIoRead",
    "sceIoClose",
    "sceKernelDcacheWritebackAll",
    "sceKernelIcacheInvalidateAll",
  ]);
  assert.deepEqual(cpu.calls[2]!.args, [3, BLOB, ROOM]);
  const status = (k: number) => cpu.u32(loader.status + k);
  assert.equal(status(STATUS.runs), 1);
  assert.equal(status(STATUS.reason), REASON.saveLoaded);
  assert.equal(status(STATUS.open), 3);
  assert.equal(status(STATUS.read), blob.image.length);
  cpu.setU32(loader.status + STATUS.kept, 5);

  // Loading again reads the blob again, its data as the file has it.
  cpu.calls.length = 0;
  cpu.call(loader.afterLoad, [SAVE + 0x4a0, buffer, 0x6a938]);
  assert.equal(cpu.u32(SAVE + ZENNY), 8526 + 1000);
  assert.equal(nativeCalls(cpu).length, 6);
  assert.equal(status(STATUS.runs), 2);
  assert.equal(status(STATUS.kept), 5, "the blob's own word is left alone");
});

test("callee-saved registers and the stack survive the loader", () => {
  const { cpu, loader } = machine(demo().image);
  const buffer = saveFile(cpu, 0);
  for (const r of [16, 17, 18, 19, 20, 21, 22, 23, 30]) cpu.reg[r] = 0x1000 + r;
  cpu.reg[29] = 0x09fff000;
  cpu.call(loader.afterLoad, [SAVE + 0x4a0, buffer, 0x6a938]);
  for (const r of [16, 17, 18, 19, 20, 21, 22, 23, 30]) assert.equal(cpu.reg[r], 0x1000 + r);
  assert.equal(cpu.reg[29], 0x09fff000);
});

test("rf_init may use the O32 argument area in the loader's frame", () => {
  const blob = demo();
  const { cpu, loader } = machine(blob.image);
  const buffer = saveFile(cpu, 0);
  let ran = false;
  // An O32 callee may store $a0-$a3 at its caller's sp+0..15.
  cpu.native.set(blob.image.readUInt32LE(HEADER.init), (c) => {
    const sp = c.reg[29]! >>> 0;
    for (let k = 0; k < 16; k += 4) c.setU32(sp + k, 0xdeadbeef);
    assert.equal(c.reg[7]! >>> 0, loader.status + STATUS.kept, "$a3: the blob's own word");
    ran = true;
    return 0;
  });
  for (const r of [16, 17, 18, 19]) cpu.reg[r] = 0x2000 + r;
  cpu.reg[29] = 0x09fff000;
  cpu.call(loader.afterLoad, [SAVE + 0x4a0, buffer, 0x6a938]);
  assert.ok(ran);
  for (const r of [16, 17, 18, 19]) assert.equal(cpu.reg[r], 0x2000 + r);
  assert.equal(cpu.reg[2]! >>> 0, SAVE + 0x4a0, "memcpy's result is still passed through");
});

test("a new game clears the cards, then loads the blob with its own reason", () => {
  const blob = demo();
  const { cpu, loader } = machine(blob.image);
  cpu.setU32(SAVE + ZENNY, 300);
  cpu.call(loader.afterNewGame, [SAVE + CARDS, 0, GAME_CARDS * CARD_BYTES]);
  assert.equal(cpu.u32(SAVE + ZENNY), 300, "the demo only acts on save loads");
  assert.equal(cpu.u32(BLOB + HEADER.magic), BLOB_MAGIC);
  assert.equal(nativeCalls(cpu)[0], "MEMSET");
  assert.equal(REASON.newGame, 1);
});

test("a missing, stale, cut or oversized file is tried again until the blob is there", () => {
  const blob = demo();
  const cut = blob.image.subarray(0, blob.image.length - 4);
  const stale = Buffer.from(blob.image);
  stale.writeUInt32LE((blob.build ^ 1) >>> 0, HEADER.build);
  const big = Buffer.concat([blob.image, Buffer.alloc(ROOM)]);
  for (const [why, file] of [
    ["missing", null],
    ["stale", stale],
    ["cut", cut],
    ["oversized", big],
  ] as const) {
    const { cpu, loader } = machine([file, file, blob.image], blob.build);
    const buffer = saveFile(cpu, 100);
    cpu.call(loader.afterLoad, [SAVE + 0x4a0, buffer, 0x6a938]);
    const tried = file ? ["sceIoOpen", "sceIoRead", "sceIoClose"] : ["sceIoOpen"];
    assert.deepEqual(
      nativeCalls(cpu),
      [
        "MEMCPY",
        ...[...tried, "sceKernelDelayThread"],
        ...[...tried, "sceKernelDelayThread"],
        ...["sceIoOpen", "sceIoRead", "sceIoClose"],
        ...["sceKernelDcacheWritebackAll", "sceKernelIcacheInvalidateAll"],
      ],
      why,
    );
    assert.equal(cpu.u32(SAVE + ZENNY), 1100, `${why}: rf_init ran once, with the whole blob`);
    assert.deepEqual(cpu.bytes(BLOB, blob.image.length), blob.image, why);
    assert.equal(cpu.u32(loader.status + STATUS.runs), 1, why);
  }
});

test("boot, save load and new game sites are found by their arguments", () => {
  const code = Buffer.alloc(0x100);
  const put = (at: number, words: number[]) =>
    words.forEach((w, k) => code.writeUInt32LE(w >>> 0, at + k * 4));
  const jal = (t: number) => (0x0c000000 | (t >>> 2)) >>> 0;
  put(0x10, [0x24451000, 0x3c020006, jal(MEMCPY), 0x3446a938]); // load
  put(0x30, [0x24441000, 0x3c020006, jal(MEMCPY), 0x3446a938]); // save: a0 is the buffer
  put(0x50, [0x26044a58, 0x00002821, jal(MEMSET), 0x34462d00]); // new game
  put(0x70, [0x24451000, 0x3c020006, jal(MEMCPY), 0x3446a938]);
  put(0x90, [0x3c020083, jal(BOOT_SETUP), 0x3445c000]); // boot
  put(0xb0, [0x3c020083, jal(BOOT_SETUP), 0x3445c010]); // another size
  assert.deepEqual(findSites(code), { boot: [0x94], loads: [0x18, 0x78], newGame: [0x58] });
});

test("imports are found by NID through the module info", () => {
  const elf = Buffer.alloc(0x400);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt32LE(0x100, 0x34 + 12); // p_paddr: the module info's file offset
  const segment = { offset: 0x100, vaddr: VADDR, size: 0x300 };
  const v = (offset: number) => VADDR + offset - 0x100;
  elf.writeUInt32LE(v(0x140), 0x100 + 0x2c); // stub table
  elf.writeUInt32LE(v(0x140 + 2 * 20), 0x100 + 0x30);
  const library = (at: number, nids: number[], nidsAt: number, stubs: number) => {
    elf[at + 8] = 5;
    elf.writeUInt16LE(nids.length, at + 10);
    elf.writeUInt32LE(v(nidsAt), at + 12);
    elf.writeUInt32LE(stubs, at + 16);
    nids.forEach((nid, k) => elf.writeUInt32LE(nid, nidsAt + k * 4));
  };
  library(0x140, [NIDS.sceIoRead, NIDS.sceIoOpen], 0x200, 0x0890de60);
  library(0x154, [NIDS.sceKernelIcacheInvalidateAll], 0x210, 0x0890e080);
  const stubs = findImports(elf, segment);
  assert.equal(stubs.get(NIDS.sceIoRead), 0x0890de60);
  assert.equal(stubs.get(NIDS.sceIoOpen), 0x0890de68);
  assert.equal(stubs.get(NIDS.sceKernelIcacheInvalidateAll), 0x0890e080);
});

test("addCodeLoader patches the sites to load the blob it adds to the disc", () => {
  const g = syntheticGame();
  const report = addCodeLoader(g.elf, g.sub, g.edits, { objects: demoObjects() });
  assert.match(report.summary ?? "", /: on /, report.summary);
  assert.equal(report.applied, true);
  assert.match(report.summary ?? "", new RegExp(` of ${BLOB_ROOM} bytes at 0x9d65500,`));
  const file = g.edits.discFiles.get(BLOB_ISO_PATH)!;
  assert.ok(file, "the blob is added to the disc");

  // The EBOOT's memory ends after the blob's room, in the kernel's 256-byte units.
  const eboot = g.edits.eboot();
  const room = Math.ceil(file.length / 0x100) * 0x100;
  assert.equal(g.VADDR + eboot.readUInt32LE(0x34 + 20), BLOB + room);
  assert.equal(eboot.readUInt32LE(0x34 + 16), g.elf.readUInt32LE(0x34 + 16), "not its file size");

  // The patched EBOOT and game_sub: every card but the last kept everywhere.
  for (let k = 0; k < 7; k++) {
    assert.equal(eboot.readUInt32LE(g.OFFSET + 0x300 + k * 0x20) & 0xffff, KEPT_CARDS);
  }
  assert.equal(eboot.readUInt32LE(g.OFFSET + 0x308) & 0xffff, KEPT_CARDS, "the free count");
  assert.equal(g.edits.files.get(7)!.readUInt32LE(0x10) & 0xffff, KEPT_CARDS, "game_sub's loop");

  // Run the patched code: each site makes the game's call, then loads the blob.
  const cpu = new Cpu();
  cpu.write(g.VADDR, eboot.subarray(g.OFFSET, g.OFFSET + 0x1000));
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.native.set(g.memcpy, (c) => (c.write(arg(0), c.bytes(arg(1), arg(2))), arg(0)));
  cpu.native.set(g.memset, (c) => (c.fill(arg(0), arg(2), arg(1)), arg(0)));
  cpu.native.set(g.stubs.sceIoOpen, (c) => (c.string(arg(0)) === BLOB_DEVICE_PATH ? 3 : -1));
  cpu.native.set(g.stubs.sceIoRead, (c) => {
    assert.equal(arg(2), room, "no more than the room is read");
    c.write(arg(1), file);
    return file.length;
  });
  for (const name of [
    "sceIoClose",
    "sceKernelDcacheWritebackAll",
    "sceKernelIcacheInvalidateAll",
  ]) {
    cpu.native.set(g.stubs[name as keyof Imports], () => 0);
  }

  // The demo adds to the zenny at its save loads only: boot and a new game leave it.
  cpu.native.set(g.bootSetup, () => 0);
  cpu.setU32(SAVE + ZENNY, 500);
  cpu.call(g.bootSite, [0x08a8c500]);
  assert.deepEqual(cpu.calls[0]!.args.slice(0, 2), [0x08a8c500, 0x83c000], "the game's call");
  assert.deepEqual(cpu.bytes(BLOB, file.length), file, "the blob is there from boot");

  for (const site of g.loadSites) {
    const buffer = 0x08b00000;
    cpu.fill(buffer, 0x100, 0);
    cpu.setU32(buffer + 0x1000 + ZENNY - 0x4a0, 500);
    cpu.reg[2] = buffer; // the site adds 0x1000
    cpu.call(site, [SAVE + 0x4a0]);
    assert.equal(cpu.u32(SAVE + ZENNY), 1500, `site 0x${site.toString(16)}`);
  }

  cpu.fill(BLOB, 0x40, 0xff);
  cpu.reg[2] = 0x00060000; // the clear's size comes from v0 | 0x2D00
  cpu.reg[16] = SAVE; // the site's s0
  cpu.call(g.newGameSite);
  assert.equal(cpu.u32(SAVE + CARDS), 0, "the cards were cleared");
  assert.equal(cpu.u32(BLOB), BLOB_MAGIC, "then the blob loaded");
});

test("addCodeLoader patches nothing without the game's setup call", () => {
  const g = syntheticGame();
  g.elf.writeUInt32LE(0x3445c010, g.OFFSET + (g.bootSite - g.VADDR) + 16);
  const before = Buffer.from(g.elf);
  const report = addCodeLoader(g.elf, g.sub, g.edits, { objects: demoObjects() });
  assert.match(report.summary ?? "", /not applied \(this EBOOT's setup code doesn't match\)/);
  assert.equal(g.edits.discFiles.size, 0);
  assert.ok(g.edits.eboot().equals(before));
});

test("addCodeLoader patches nothing unless every save setup call agrees on the arena", () => {
  for (const [why, g] of [
    ["two arenas", syntheticGame([0x08a8c500, 0x08a90000])],
    ["s0 written in between", syntheticGame([0x08a8c500], true)],
  ] as const) {
    const report = addCodeLoader(g.elf, g.sub, g.edits, { objects: demoObjects() });
    assert.match(report.summary ?? "", /not applied/, why);
    assert.equal(g.edits.discFiles.size, 0, why);
    assert.ok(g.edits.eboot().equals(g.elf), why);
  }
});

test("addCodeLoader with only the pad hook and the picker: Poogie's luck needs no HUD code", () => {
  const g = syntheticGame();
  const at = (offset: number) => g.OFFSET + offset;
  PAD_READ_SIGNATURE.forEach((w, k) => g.elf.writeUInt32LE(w, at(0xd80 + k * 4)));
  const ctrlRead = g.VADDR + 0xd00;
  g.elf.writeUInt32LE(0x0c000000 | (ctrlRead >>> 2), at(0xd80 + 0x14)); // padRead's jal
  PICKER_SIGNATURE.forEach((w, k) => g.elf.writeUInt32LE(w, at(0xe00 + k * 4)));
  const pads = findPadSites(g.elf);
  assert.ok(typeof pads !== "string", String(pads));
  assert.equal(pads.ctrlRead, ctrlRead);
  const picker = g.VADDR + 0xe00;
  const report = addCodeLoader(g.elf, g.sub, g.edits, {
    objects: [...decodeObjects(RUNTIME_OBJECTS), ...poogieObjects()],
    hooks: { sites: pads, pick: { picker, prologue: [0x27bdffe0, 0xafbf001c] } },
    externs: {
      rf_pick_rand: 0x088900c4,
      rf_pick_rng: 0x08a631a0,
      rf_poogie_test_rolls: 1,
      rf_poogie_perks: 0,
      rf_poogie_test_bonded: 0,
      rf_poogie_pet_site: 0,
      rf_poogie_pet_word: 0,
      rf_poogie_hunter: 0,
      rf_poogie_hunters: 0,
    },
  });
  assert.equal(report.applied, true, report.summary);
  const eboot = g.edits.eboot();
  const blob = g.edits.discFiles.get(BLOB_ISO_PATH)!;
  const jump = eboot.readUInt32LE(at(0xe00));
  const pickAt = (((jump & 0x03ffffff) << 2) | 0x08000000) >>> 0;
  assert.equal(jump >>> 26, 0x02, "a j");
  assert.equal(eboot.readUInt32LE(at(0xe04)), 0, "nop");
  assert.ok(pickAt >= BLOB && pickAt < BLOB + blob.length, "straight to its stub in the blob");
  // The stub's fallback is the picker's two words, and on at its third.
  const words = Array.from({ length: blob.length / 4 }, (_, k) => blob.readUInt32LE(k * 4));
  const fallback = words.findIndex(
    (w, k) =>
      k * 4 + BLOB > pickAt &&
      w === 0x27bdffe0 &&
      words[k + 1] === (0x08000000 | ((picker + 8) >>> 2)) &&
      words[k + 2] === 0xafbf001c,
  );
  assert.notEqual(fallback, -1, "the stub's fallback runs the replaced words");
  const ctrlCall = eboot.readUInt32LE(at(0xd80 + 0x14));
  assert.equal(ctrlCall >>> 26, 0x03);
  assert.notEqual(
    ((ctrlCall & 0x03ffffff) << 2) | 0x08000000,
    ctrlRead,
    "the pad call goes to a stub",
  );
  assert.equal(g.edits.files.size, 1, "only game_sub (the card loop) changes, not game_task");
});

test("addCodeLoader points every hooked call straight at its stub in the blob", () => {
  const g = syntheticGame();
  const at = (offset: number) => g.OFFSET + offset;
  PAD_READ_SIGNATURE.forEach((w, k) => g.elf.writeUInt32LE(w, at(0xd80 + k * 4)));
  const ctrlRead = g.VADDR + 0xd00;
  g.elf.writeUInt32LE(0x0c000000 | (ctrlRead >>> 2), at(0xd80 + 0x14)); // padRead's jal
  const pads = findPadSites(g.elf);
  assert.ok(typeof pads !== "string", String(pads));
  // Any DATA.BIN file reads as the synthetic game_sub.
  const overlay = (index: number): LoadedOverlay => overlayOf(Buffer.alloc(0), 0, index);
  const [gameTask, lobbyTask, other] = [overlay(8), overlay(9), overlay(10)];
  const fn = (k: number) => 0x09a80000 + k * 0x100;
  const call = (k: number) => ({ call: g.VADDR + 0xe00 + k * 8, target: fn(k) });
  const menus: MenuSites[] = [
    {
      ...{ menu: MENU.quest, entry: 11, placeholder: 0x78 },
      ...{ label: call(0), select: call(1), run: call(2), draw: call(3) },
    },
  ];
  // The EBOOT's, and an overlay's whatever it is.
  const calls = [call(4), { call: 0x20, target: fn(5), overlay: other }];
  const site = g.VADDR + 0xe80;
  const entryHook = { hook: HOOK.draw, site, words: 2, resume: [0x03e00008, 0] } as const;
  const report = addCodeLoader(g.elf, g.sub, g.edits, {
    objects: decodeObjects(RUNTIME_OBJECTS),
    hooks: {
      sites: pads,
      gameTask,
      questLoad: { sites: { loader: fn(6), defaultBuffer: 0, lobby: 0x24, game: 0x24 }, lobbyTask },
      questCard: { call: 0x20, card: fn(7), lobbyTask },
      hit: { call: 0x30, target: fn(8) },
      menus,
      calls,
      entryHooks: [entryHook],
    },
  });
  assert.equal(report.applied, true, report.summary);
  const eboot = g.edits.eboot();
  const blob = g.edits.discFiles.get(BLOB_ISO_PATH)!;
  const target = (w: number) => (((w & 0x03ffffff) << 2) | 0x08000000) >>> 0;
  const inEboot = (vaddr: number) => eboot.readUInt32LE(at(vaddr - g.VADDR));
  const inOverlay = (o: LoadedOverlay, offset: number) => g.edits.overlay(o).readUInt32LE(offset);

  // As at boot: the blob's there, and no save. Each call is made as the game makes it.
  const cpu = new Cpu();
  cpu.reg[29] = 0x09fff000;
  cpu.write(BLOB, blob);
  const reached: number[] = [];
  const games = [ctrlRead, ...Array.from({ length: 9 }, (_, k) => fn(k))];
  games.forEach((game, k) => {
    cpu.native.set(game, () => (reached.push(game), 0x100 + k));
  });
  for (const [why, word, game] of [
    ["the pad", eboot.readUInt32LE(at(0xd80 + 0x14)), ctrlRead],
    ["the menu's label", inEboot(menus[0]!.label.call), fn(0)],
    ["the menu's select", inEboot(menus[0]!.select.call), fn(1)],
    ["the menu's run", inEboot(menus[0]!.run.call), fn(2)],
    ["the menu's draw", inEboot(menus[0]!.draw.call), fn(3)],
    ["an EBOOT call", inEboot(calls[0]!.call), fn(4)],
    ["an overlay's call", inOverlay(other, 0x20), fn(5)],
    ["the quest counter's load", inOverlay(lobbyTask, 0x24), fn(6)],
    ["the departure's load", inOverlay(gameTask, 0x24), fn(6)],
    ["the quest card", inOverlay(lobbyTask, 0x20), fn(7)],
    ["the hit", inOverlay(g.sub, 0x30), fn(8)],
  ] as const) {
    assert.equal(word >>> 26, 0x03, `${why}: a jal`);
    const stub = target(word);
    assert.ok(stub >= BLOB && stub < BLOB + blob.length, `${why}: straight to the blob`);
    reached.length = 0;
    cpu.calls.length = 0;
    assert.equal(cpu.call(stub, [0x08a00000, 1, 2, 3]), 0x100 + games.indexOf(game), why);
    assert.deepEqual(reached, [game], `${why}: the game's call, once`);
    const made = cpu.calls.find((c) => c.address === game)!;
    assert.deepEqual(made.args.slice(0, 2), [0x08a00000, 1], `${why}: its arguments`);
  }
  assert.equal(inEboot(site) >>> 26, 0x02, "an entry hook: a j");
  const entry = target(inEboot(site));
  assert.ok(entry >= BLOB && entry < BLOB + blob.length, "an entry hook: straight to the blob");
});

test("addCodeLoader throws, having changed nothing, when the cave or the blob's room is too small", () => {
  for (const why of ["too few cave words", "too big a blob"]) {
    const g = syntheticGame();
    const space = prepareGuildCardSpace(g.elf, g.sub, g.edits);
    assert.ok(typeof space !== "string");
    space.commit();
    if (why === "too few cave words") space.allocateCave(space.freeCaveWords - 10);
    const data: Record<string, Buffer> =
      why === "too big a blob" ? { rf_big: Buffer.alloc(BLOB_ROOM) } : {};
    const before = Buffer.from(g.edits.eboot());
    const caveWords = space.freeCaveWords;
    assert.throws(
      () => addCodeLoader(g.elf, g.sub, g.edits, { objects: demoObjects(), data }),
      (error) =>
        error instanceof LoaderRoomError &&
        (why === "too big a blob"
          ? /^The blob is \d+ bytes, \d+ past its room \(BLOB_ROOM, \d+\): no disc is made/
          : /^The code loader needs \d+ words of the Guild Card cave, and \d+ are free/
        ).test(error.message),
      why,
    );
    assert.equal(g.edits.discFiles.size, 0, why);
    assert.ok(g.edits.eboot().equals(before), `${why}: the EBOOT is as the other feature left it`);
    assert.equal(space.freeCaveWords, caveWords, why);
  }
});

test("the cave holds the loader alone, whatever the hooks", () => {
  const g = syntheticGame();
  const space = prepareGuildCardSpace(g.elf, g.sub, g.edits);
  assert.ok(typeof space !== "string");
  const imports = Object.fromEntries(
    Object.keys(NIDS).map((name, k) => [name, 0x08900000 + k * 8]),
  ) as unknown as Imports;
  const words = assembleLoader(0, {
    ...{ saveStruct: 0x09999c60, blob: BLOB, room: 0x60000, build: 1 },
    ...{ bootSetup: 0x08898590, memcpy: 0x08800000, memset: 0x08800010, imports },
  }).code.length;
  assert.equal(words, 88);
  assert.equal(space.freeCaveWords, 276);
});

test("rf_init clears the blob an older disc left in Guild Card slots, and only then", () => {
  const SUMMARIES = 0x687d0;
  const TABLE = 0x6a384;
  const MARK = 0x666e0 + CARD_BYTES - 4;
  const RFC1 = 0x31434652;
  for (const [why, oldBlob, marked] of [
    ["an old blob's header", true, false],
    ["a mark, no old blob's header (its load failed)", false, true],
    ["neither: the slots hold cards", false, false],
  ] as const) {
    const g = bootBlob({ objects: [] });
    const { cpu } = g;
    cpu.reg[29] = 0x09fff000;
    cpu.fill(SAVE, 0x6af40, 0x5a);
    if (oldBlob) cpu.setU32(SAVE + CARDS + 3 * CARD_BYTES, BLOB_MAGIC);
    if (marked) {
      cpu.setU32(saved("magic", SAVE), 0x31534652);
      cpu.setU32(SAVE + MARK, RFC1);
    }
    g.init(REASON.saveLoaded);
    const cleared = oldBlob || marked;
    // Cleared with the cards, or with a save data slot that had no magic.
    assert.equal(cpu.u32(SAVE + MARK), 0, `${why}: mark`);
    const slot = (k: number) => cpu.u32(SAVE + CARDS + k * CARD_BYTES);
    assert.equal(slot(2), 0x5a5a5a5a, `${why}: the cards that disc kept stay`);
    for (const k of [3, 50, 94]) {
      assert.equal(slot(k), cleared ? 0 : 0x5a5a5a5a, `${why}: slot ${k}`);
    }
    assert.equal(cpu.u32(SAVE + CARDS + 95 * CARD_BYTES - 4), cleared ? 0 : 0x5a5a5a5a, why);
    assert.equal(cpu.u32(SAVE + SUMMARIES + 2 * 40 + 36), 0x5a5a5a5a, why);
    assert.equal(cpu.u32(SAVE + SUMMARIES + 3 * 40), cleared ? 0 : 0x5a5a5a5a, why);
    assert.equal(cpu.u32(SAVE + SUMMARIES + 95 * 40 - 4), cleared ? 0 : 0x5a5a5a5a, why);
    assert.equal(cpu.u32(SAVE + SUMMARIES + 95 * 40), 0x5a5a5a5a, `${why}: slot 95's summary`);
    assert.equal(cpu.u32(SAVE + TABLE + 2 * 4), 0x5a5a5a5a, why);
    assert.equal(cpu.u32(SAVE + TABLE + 3 * 4), cleared ? 0 : 0x5a5a5a5a, why);
    assert.equal(cpu.u32(SAVE + TABLE + 95 * 4), 0x5a5a5a5a, `${why}: slot 95's entry`);
    assert.equal(cpu.u32(saved("magic", SAVE)), 0x31534652, `${why}: Whetstone's save data`);
  }
});
