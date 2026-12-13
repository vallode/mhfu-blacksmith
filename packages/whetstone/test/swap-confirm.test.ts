import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame, type GameData } from "../src/game/load.js";
import {
  isSwapSite,
  readSwapSites,
  SWAP_STEP_MAX,
  swapConfirmObjects,
  swapConfirmReport,
  swapSiteOffsets,
  swapSites,
} from "../src/patches/swap-confirm.js";
import { SWAP_SITE_FILES, SWAP_SITES } from "../src/patches/swap-confirm-sites.js";
import { memorySource } from "./fixtures.js";
import { bootBlob, elfWith, overlayOf } from "./game.js";
import { realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

/* --- The sites' table and the patch (src/patches/swap-confirm.ts). --- */

/** Sites a disc, by file: the same in both families. */
const COUNTS = {
  "EBOOT.BIN": 261,
  "game_sub.ovl": 40,
  "game_task.ovl": 8,
  "lobby_task.ovl": 262,
  "edit_task.ovl": 29,
  "arcade_task.ovl": 76,
};

test("swap × and ○'s table has each file's sites in order, as many in both families", () => {
  for (const family of ["eu", "jp"] as const) {
    for (const file of SWAP_SITE_FILES) {
      const offsets = swapSiteOffsets(SWAP_SITES[family][file]);
      assert.equal(offsets.length, COUNTS[file], `${family} ${file}`);
      for (let k = 1; k < offsets.length; k++) assert.ok(offsets[k]! > offsets[k - 1]!);
    }
  }
});

test("swap × and ○ takes andi, ori, xori and li with one of the two bits as a site, and nothing else", () => {
  const andi = (imm: number) => (0x30620000 | imm) >>> 0; // andi $2, $3, imm
  assert.ok(isSwapSite(andi(0x4000)));
  assert.ok(isSwapSite(andi(0x2000)));
  assert.ok(isSwapSite(andi(0x2008)), "with START");
  assert.ok(isSwapSite(0x34622000), "ori");
  assert.ok(isSwapSite(0x38624000), "xori");
  assert.ok(isSwapSite(0x24024000), "addiu $2, $zero");
  assert.ok(!isSwapSite(0x24624000), "addiu from another register: an address or a count");
  assert.ok(!isSwapSite(andi(0x6000)), "both bits: nothing to trade");
  assert.ok(!isSwapSite(andi(0x1000)), "neither");
  assert.ok(!isSwapSite(0x8c624000), "lw");
});

const EBOOT_OFFSET = 0x25b4;
const VADDR = 0x08804000;
const OVERLAY_BASE = 0x09a5f200;
const GAME_SUB_BASE = 0x09c19000;
const SITE = 0x30624000; // andi $2, $3, 0x4000
/** DATA.BIN indexes, as FUComplete's load writes are keyed. */
const INDEX: Record<string, number> = { "lobby_task.ovl": 50, "game_task.ovl": 51 };

/** A game with an andi at every EU site, and the overlays at their EU addresses. */
function fakeGame(o: { arcade?: boolean; spoil?: string; fuc?: boolean } = {}): GameData {
  const files: Record<string, Buffer> = {};
  for (const file of SWAP_SITE_FILES) {
    const offsets = swapSiteOffsets(SWAP_SITES.eu[file]);
    const buf = Buffer.alloc(offsets.at(-1)! + 0x100);
    for (const at of offsets) buf.writeUInt32LE(SITE, at);
    if (o.spoil === file) buf.writeUInt32LE(0, offsets[3]!);
    files[file] = buf;
  }
  const code = files["EBOOT.BIN"]!.subarray(EBOOT_OFFSET);
  const eboot = elfWith([], { vaddr: VADDR, offset: EBOOT_OFFSET, size: code.length });
  code.copy(eboot, EBOOT_OFFSET);
  // FUComplete's EBOOT loads its PRELOAD.BIN (fucomplete.ts).
  const marked = o.fuc ? Buffer.concat([eboot, Buffer.from("disc0:/FUC/PRELOAD.BIN\0")]) : eboot;
  const overlay = (file: string, base: number) => overlayOf(files[file]!, base, INDEX[file]);
  return {
    region: "eu",
    eboot: marked,
    gameSub: overlay("game_sub.ovl", GAME_SUB_BASE),
    gameTask: overlay("game_task.ovl", OVERLAY_BASE),
    lobbyTask: overlay("lobby_task.ovl", OVERLAY_BASE),
    editTask: overlay("edit_task.ovl", OVERLAY_BASE),
    arcadeTask: o.arcade === false ? null : overlay("arcade_task.ovl", OVERLAY_BASE),
  } as unknown as GameData;
}

test("swap × and ○ gives the blob each site's address and the disc's button, a file at a time", () => {
  const table = swapSites(fakeGame());
  assert.ok(Buffer.isBuffer(table));
  const all = readSwapSites(table);
  assert.equal(all.length, 676);
  assert.ok(
    all.every((s) => s.cross),
    "the disc's tests have ×",
  );
  const ebootFirst = swapSiteOffsets(SWAP_SITES.eu["EBOOT.BIN"])[0]!;
  assert.equal(all[0]!.address, VADDR + ebootFirst - EBOOT_OFFSET, "the EBOOT's by its segment");
  const subFirst = swapSiteOffsets(SWAP_SITES.eu["game_sub.ovl"])[0]!;
  assert.equal(all[261]!.address, GAME_SUB_BASE + subFirst, "an overlay's from its load address");
  const lobby = swapSiteOffsets(SWAP_SITES.eu["lobby_task.ovl"]);
  assert.deepEqual(
    all.slice(261 + 40 + 8, 261 + 40 + 8 + 262).map((s) => s.address),
    lobby.map((o) => OVERLAY_BASE + o),
    "every site, gaps past an entry's reach included",
  );
  assert.ok(
    lobby.some((o, k) => k && (o - lobby[k - 1]!) / 4 > SWAP_STEP_MAX),
    "the table has such a gap",
  );
  assert.ok(table.length < 1600, `${table.length} bytes`);
});

test("swap × and ○ marks which sites have ○ on the disc", () => {
  const game = fakeGame();
  const at = swapSiteOffsets(SWAP_SITES.eu["edit_task.ovl"]);
  game.editTask!.ovl.reader.buf.writeUInt32LE(0x30622000, at[1]!); // andi ○
  const table = swapSites(game) as Buffer;
  const edit = readSwapSites(table).slice(261 + 40 + 8 + 262, 261 + 40 + 8 + 262 + 29);
  assert.deepEqual(
    edit.map((s) => s.cross),
    edit.map((_, k) => k !== 1),
  );
});

test("swap × and ○ leaves out a site FUComplete's loader rewrites, on a FUComplete disc only", () => {
  const lobby = OVERLAY_BASE + swapSiteOffsets(SWAP_SITES.eu["lobby_task.ovl"])[5]!;
  const task = OVERLAY_BASE + swapSiteOffsets(SWAP_SITES.eu["game_task.ovl"])[2]!;
  const writes = new Map([
    [50, [lobby]],
    [51, [task]],
  ]);
  const addresses = (fuc: boolean) =>
    readSwapSites(swapSites(fakeGame({ fuc }), writes) as Buffer).map((s) => s.address);
  const fuc = addresses(true);
  assert.equal(fuc.length, 676 - 2);
  // The EBOOT's 261 and game_sub's 40, then game_task's and lobby_task's, one fewer each.
  assert.ok(!fuc.slice(301, 308).includes(task), "game_task's");
  assert.ok(!fuc.slice(308, 308 + 261).includes(lobby), "lobby_task's");
  assert.equal(addresses(false).length, 676, "another disc's loader rewrites nothing");
});

test("swap × and ○ leaves out an overlay the disc doesn't have", () => {
  const table = swapSites(fakeGame({ arcade: false }));
  assert.ok(Buffer.isBuffer(table));
  assert.equal(readSwapSites(table).length, 676 - 76);
});

test("swap × and ○ says which file doesn't match when a site isn't one", () => {
  assert.equal(swapSites(fakeGame({ spoil: "EBOOT.BIN" })), "this disc's EBOOT.BIN doesn't match");
  assert.equal(
    swapSites(fakeGame({ spoil: "lobby_task.ovl" })),
    "this disc's lobby_task.ovl doesn't match",
  );
  const game = fakeGame();
  assert.equal(
    swapSites({ ...game, eboot: Buffer.alloc(8) }),
    "the EBOOT isn't an ELF",
    "an EBOOT with no segment",
  );
  const short = { ...game, eboot: Buffer.from(game.eboot.subarray(0, EBOOT_OFFSET + 0x10)) };
  short.eboot.writeUInt32LE(0x10, 0x34 + 16); // the segment ends before the sites
  assert.equal(swapSites(short), "this disc's EBOOT.BIN doesn't match", "a site past the code");
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(
    `swap × and ○'s sites are all there on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(memorySource(readFileSync(disc.path)));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const table = swapSites(game);
      assert.ok(Buffer.isBuffer(table), String(table));
      const all = readSwapSites(table);
      assert.equal(all.length, 676, "none is a word FUComplete's loader rewrites");
      // More of them test confirm than back: × on EU and US, ○ on JP and FUC.
      const crosses = all.filter((s) => s.cross).length;
      const jp = region === "JP" || region === "FUC";
      assert.ok(jp ? crosses < 676 / 2 : crosses > 676 / 2, `${crosses} of 676 with ×`);
    },
  );
}

/* --- The blob (blob/swap-confirm.c) on the CPU. --- */

const SAVE = 0x09200000;
const SAVED = saved("swap_confirm", SAVE);
const ADD_SETTING = 0x08900010;
const CACHE = 0x08900020;
const CODE = 0x09a60000;
/** Six tests, two files: four in the first (○ in its third), two in the second (○ in its last). */
const WORDS = [0x30624000, 0x34634008, 0x30822000, 0x24044000, 0x30624000, 0x30622000];
const TRADED = [0x30622000, 0x34632008, 0x30824000, 0x24042000, 0x30622000, 0x30624000];
const SECOND = CODE + 0x100;
const ADDRESSES = [CODE, CODE + 8, CODE + 0xc, CODE + 0x10, SECOND, SECOND + 0x40];

/** u16 entries packed two a word, padded with a step with no site (0xffff). */
function entries(...e: number[]): number[] {
  const out: number[] = [];
  for (let k = 0; k < e.length; k += 2) out.push((e[k]! | ((e[k + 1] ?? 0xffff) << 16)) >>> 0);
  return out;
}

function setup(on: boolean) {
  // The patch's format (swapSites): {first, entries, the entries} a file, then 0. An entry is
  // the words from the site before, shifted left once, and 1 where the disc has ×.
  const sites = Buffer.from(
    new Uint32Array([
      ...[CODE, 4, ...entries(1, (2 << 1) | 1, 1 << 1, (1 << 1) | 1)],
      ...[SECOND, 2, ...entries(1, 0x10 << 1)],
      0,
    ]).buffer,
  );
  const g = bootBlob({
    objects: swapConfirmObjects(),
    externs: {
      rf_add_setting: ADD_SETTING,
      rf_swap_confirm: on ? 2 : 1,
      sceKernelDcacheWritebackAll: CACHE,
      sceKernelIcacheInvalidateAll: CACHE,
    },
    data: { rf_swap_sites: sites },
  });
  let setting = 0;
  let flushes = 0;
  g.cpu.native.set(ADD_SETTING, (c) => {
    setting = c.reg[4]! >>> 0;
    return 0;
  });
  g.cpu.native.set(CACHE, () => {
    flushes++;
    return 0;
  });
  g.cpu.fill(SAVE, 0x6af40, 0);
  ADDRESSES.forEach((at, k) => g.cpu.setU32(at, WORDS[k]!));
  g.init(0, SAVE);
  const code = () => ADDRESSES.map((at) => g.cpu.u32(at));
  const frame = () => g.hook(2, 0x09310000);
  return { g, cpu: g.cpu, setting: () => setting, flushes: () => flushes, code, frame };
}

test("swap × and ○ off leaves the game's code as it is", () => {
  const { code, frame, flushes } = setup(false);
  frame();
  assert.deepEqual(code(), WORDS);
  assert.equal(flushes(), 0);
});

test("swap × and ○ on trades the two bits of every site, once", () => {
  const { code, frame, flushes } = setup(true);
  frame();
  assert.deepEqual(code(), TRADED);
  assert.equal(flushes(), 2, "the data cache written back and the code's dropped");
  frame();
  assert.deepEqual(code(), TRADED);
  assert.equal(flushes(), 2, "nothing more to write");
});

test("swap × and ○ trades an overlay's sites again when it's loaded again", () => {
  const { cpu, code, frame } = setup(true);
  frame();
  cpu.setU32(CODE, WORDS[0]!); // the overlay, read from the disc again
  frame();
  assert.deepEqual(code(), TRADED);
});

test("swap × and ○ trades a file whose sites are far apart, past an entry's reach", () => {
  // Two sites with three steps with no site between them, and the padding: six entries.
  const FAR = CODE + (3 * 0x7fff + 0x10) * 4;
  const steps = entries(1, 0x7fff << 1, 0x7fff << 1, 0x7fff << 1, (0x10 << 1) | 1);
  const sites = Buffer.from(new Uint32Array([CODE, 6, ...steps, 0]).buffer);
  const g = bootBlob({
    objects: swapConfirmObjects(),
    externs: {
      rf_add_setting: ADD_SETTING,
      rf_swap_confirm: 2,
      sceKernelDcacheWritebackAll: CACHE,
      sceKernelIcacheInvalidateAll: CACHE,
    },
    data: { rf_swap_sites: sites },
  });
  g.cpu.native.set(CACHE, () => 0);
  g.cpu.native.set(ADD_SETTING, () => 0);
  g.cpu.fill(SAVE, 0x6af40, 0);
  g.cpu.setU32(CODE, WORDS[0]!);
  g.cpu.setU32(FAR, WORDS[0]!);
  g.init(0, SAVE);
  g.hook(2, 0x09310000);
  assert.deepEqual([g.cpu.u32(CODE), g.cpu.u32(FAR)], [TRADED[0], TRADED[0]]);
});

test("swap × and ○ off stops looking once every word is the disc's again", () => {
  const { cpu, setting, code, frame, flushes } = setup(true);
  frame();
  cpu.call(cpu.u32(setting() + 20), [0]);
  frame();
  assert.deepEqual(code(), WORDS);
  frame(); // nothing to put back: off has no more work
  const after = flushes();
  cpu.setU32(CODE, TRADED[0]!);
  frame();
  assert.equal(cpu.u32(CODE), TRADED[0], "not looked at");
  assert.equal(flushes(), after);
});

test("swap × and ○ leaves a file that isn't loaded, and a site another feature changed", () => {
  const { cpu, code, frame } = setup(true);
  const lw = 0x8c620010; // not a test
  cpu.setU32(SECOND, lw); // half the second file's sites: another overlay's code
  cpu.setU32(CODE + 8, 0x0c000000); // a jal where one of the first file's four was
  frame();
  assert.deepEqual(code(), [TRADED[0], 0x0c000000, TRADED[2], TRADED[3], lw, WORDS[5]]);
});

test("swap × and ○ follows the setting in the save and the START menu", () => {
  const { g, cpu, setting, code, frame } = setup(false);
  const struct = setting();
  assert.ok(struct, "the setting was added");
  const get = cpu.u32(struct + 16);
  const set = cpu.u32(struct + 20);
  assert.equal(cpu.call(get, []), 0);
  assert.equal(cpu.call(g.symbol("rf_swap_confirm_on"), []), 0);

  cpu.call(set, [1]);
  assert.equal(cpu.u8(SAVED), 2);
  assert.equal(cpu.call(get, []), 1);
  assert.equal(cpu.call(g.symbol("rf_swap_confirm_on"), []), 1);
  frame();
  assert.deepEqual(code(), TRADED);

  // Off again: the game's words back.
  cpu.call(set, [0]);
  assert.equal(cpu.u8(SAVED), 1);
  frame();
  assert.deepEqual(code(), WORDS);

  // The save is kept in the next load.
  cpu.call(set, [1]);
  g.init(0, SAVE);
  frame();
  assert.deepEqual(code(), TRADED);

  // A choice out of range changes nothing.
  cpu.call(set, [2]);
  assert.equal(cpu.u8(SAVED), 2);
});

test("swap × and ○'s report says what trades and that the icons follow only when Button icons went in", () => {
  const text = (icons: boolean) => swapConfirmReport(icons).notes.join(" ");
  assert.match(text(true), /menus and prompts/);
  assert.match(text(true), /keep theirs/);
  assert.match(text(true), /icons in the game's text and HUD follow/);
  assert.match(text(false), /icons in the game's text and HUD stay as they are/);
  assert.match(text(true), /once the save loads/);
});

test("rf_init registers the pad callback and, after the menu's init, the setting", () => {
  const runtime = readFileSync(new URL("../blob/runtime.c", import.meta.url), "utf8");
  const body = /^void rf_init\(u32 [^)]*\) \{\n([\s\S]*?)\n\}\n/m.exec(runtime)![1]!;
  const calls = [...body.matchAll(/^\s*if \((rf_\w+_init)\)/gm)].map((m) => m[1]!);
  const at = (name: string) => calls.indexOf(name);
  assert.ok(at("rf_swap_confirm_init") >= 0);
  // menu.c's init empties the list of settings, so a setting added before it is lost.
  assert.ok(at("rf_menu_init") >= 0);
  assert.ok(at("rf_swap_confirm_menu_init") > at("rf_menu_init"));
});
