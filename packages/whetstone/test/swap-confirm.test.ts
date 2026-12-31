import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame, type GameData } from "../src/game/load.js";
import { applyMods } from "../src/mods.js";
import {
  hasDelaySlot,
  isSwapSite,
  readSwapSites,
  SWAP_STEP_MAX,
  swapConfirmObjects,
  swapConfirmReport,
  swapSiteOffsets,
  swapSites,
} from "../src/patches/swap-confirm.js";
import { SWAP_SITE_FILES, SWAP_SITES, SWAP_SITES_US } from "../src/patches/swap-confirm-sites.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { bootBlob, elfWith, overlayOf } from "./game.js";
import { readInits } from "./inits.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";
import { saved } from "./save-data.js";

/* --- The sites' table and the patch (src/patches/swap-confirm.ts). --- */

/** Sites a disc, by file: the same in both families but the title's (the EU boot notice, Options' second back) and the Veggie Elder's. */
const COUNTS = {
  "EBOOT.BIN": [261, 261],
  "game_sub.ovl": [40, 40],
  "game_task.ovl": [9, 8],
  "lobby_task.ovl": [262, 262],
  "edit_task.ovl": [29, 29],
  "arcade_task.ovl": [76, 76],
  "demo_task.ovl": [7, 6],
  "option_task.ovl": [3, 2],
  "download_task.ovl": [34, 34],
  "install_task.ovl": [19, 19],
} as const;
const TOTAL = { eu: 740, jp: 737 };
/** Those in a branch's delay slot, on every disc. */
const SLOTS = 282;

test("swap × and ○'s table has each file's sites in order, as many in both families", () => {
  for (const family of ["eu", "jp"] as const) {
    for (const file of SWAP_SITE_FILES) {
      const offsets = swapSiteOffsets(SWAP_SITES[family][file]);
      assert.equal(offsets.length, COUNTS[file][family === "eu" ? 0 : 1], `${family} ${file}`);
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
function fakeGame(
  o: { arcade?: boolean; spoil?: string; fuc?: boolean; distinct?: number } = {},
): GameData {
  const files: Record<string, Buffer> = {};
  let n = 0;
  for (const file of SWAP_SITE_FILES) {
    const offsets = swapSiteOffsets(SWAP_SITES.eu[file]);
    const buf = Buffer.alloc(offsets.at(-1)! + 0x100);
    // `distinct` words, from the immediate's low bits: andi $2, $3, 0x4000 | k.
    for (const at of offsets) buf.writeUInt32LE(SITE | (o.distinct ? n++ % o.distinct : 0), at);
    if (o.spoil === file) buf.writeUInt32LE(0, offsets[Math.min(3, offsets.length - 1)]!);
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
    demoTask: overlay("demo_task.ovl", OVERLAY_BASE),
    optionTask: overlay("option_task.ovl", OVERLAY_BASE),
    downloadTask: overlay("download_task.ovl", OVERLAY_BASE),
    installTask: overlay("install_task.ovl", OVERLAY_BASE),
  } as unknown as GameData;
}

test("swap × and ○ gives the blob each site's address and the disc's button, a file at a time", () => {
  const table = swapSites(fakeGame());
  assert.ok(Buffer.isBuffer(table));
  const all = readSwapSites(table);
  assert.equal(all.length, TOTAL.eu);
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
    all.slice(261 + 40 + 9, 261 + 40 + 9 + 262).map((s) => s.address),
    lobby.map((o) => OVERLAY_BASE + o),
    "every site, gaps past an entry's reach included",
  );
  assert.ok(
    lobby.some((o, k) => k && (o - lobby[k - 1]!) / 4 > SWAP_STEP_MAX),
    "the table has such a gap",
  );
  assert.ok(
    all.every((s) => s.word === SITE),
    "each site's word, from the list after the groups",
  );
  assert.equal(table.readUInt32LE(table.length - 8), 0, "the groups end, and one word follows");
  assert.ok(table.length < 2500, `${table.length} bytes`);
  assert.ok(
    all.every((s) => s.branch === undefined),
    "none in a delay slot",
  );
});

test("swap × and ○ gives each site the disc's whole word, each word once", () => {
  const game = fakeGame({ distinct: 100 });
  const table = swapSites(game) as Buffer;
  const all = readSwapSites(table);
  assert.equal(new Set(all.map((s) => s.word)).size, 100);
  assert.deepEqual(
    all.slice(0, 3).map((s) => s.word),
    [SITE, SITE | 1, SITE | 2],
  );
  assert.equal(all[260]!.word, SITE | 60, "the list goes on from file to file");
  assert.equal(all[739]!.word, SITE | (739 % 100));
});

test("swap × and ○ refuses a disc with more words in its tests than the table tells apart", () => {
  assert.ok(Buffer.isBuffer(swapSites(fakeGame({ distinct: 128 }))), "128 fit");
  assert.equal(
    swapSites(fakeGame({ distinct: 129 })),
    "its tests have more words than the table can tell apart",
  );
});

test("swap × and ○ marks which sites have ○ on the disc", () => {
  const game = fakeGame();
  const at = swapSiteOffsets(SWAP_SITES.eu["edit_task.ovl"]);
  game.editTask!.ovl.reader.buf.writeUInt32LE(0x30622000, at[1]!); // andi ○
  const table = swapSites(game) as Buffer;
  const edit = readSwapSites(table).slice(261 + 40 + 9 + 262, 261 + 40 + 9 + 262 + 29);
  assert.deepEqual(
    edit.map((s) => s.cross),
    edit.map((_, k) => k !== 1),
  );
  assert.equal(edit[1]!.word, 0x30622000, "its word, ○ and all");
});

test("swap × and ○ gives the blob the branch before each site in a delay slot", () => {
  const game = fakeGame();
  const beqzl = 0x5040000f;
  const jal = 0x0e220e62;
  const [first, , third] = swapSiteOffsets(SWAP_SITES.eu["EBOOT.BIN"]);
  game.eboot.writeUInt32LE(beqzl, first! - 4);
  game.eboot.writeUInt32LE(0x00621021, third! - 4); // addu: no delay slot
  const edit = swapSiteOffsets(SWAP_SITES.eu["edit_task.ovl"]);
  game.editTask!.ovl.reader.buf.writeUInt32LE(jal, edit[1]! - 4);
  const all = readSwapSites(swapSites(game) as Buffer);
  assert.equal(all.length, TOTAL.eu, "the groups after one with branches are still found");
  assert.ok(all.every((s) => s.word === SITE));
  assert.deepEqual(
    all.flatMap((s, k) => (s.branch === undefined ? [] : [[k, s.branch]])),
    [
      [0, beqzl],
      [261 + 40 + 9 + 262 + 1, jal],
    ],
  );
});

test("swap × and ○ knows a branch, which has a delay slot, from other instructions", () => {
  const branches = {
    j: 0x0a220e62,
    jal: 0x0e220e62,
    "jr $ra": 0x03e00008,
    "jalr $v0": 0x0040f809,
    beq: 0x10400004,
    bne: 0x14400004,
    blez: 0x18400004,
    bgtz: 0x1c400004,
    beql: 0x50400004,
    bnel: 0x54400004,
    blezl: 0x58400004,
    bgtzl: 0x5c400004,
    bltz: 0x04400004,
    bgezl: 0x04430004,
    bgezal: 0x04510004,
    bc1t: 0x45010004,
    bvf: 0x49000004,
  };
  for (const [name, word] of Object.entries(branches)) assert.ok(hasDelaySlot(word), name);
  const others = {
    nop: 0,
    addu: 0x00621021,
    syscall: 0x0000000c,
    "tgei (regimm, no branch)": 0x04480004,
    addiu: 0x24020001,
    andi: 0x30622000,
    lui: 0x3c0208a6,
    lw: 0x8c440000,
    "mtc1 (no branch)": 0x44820000,
    "mtv (no branch)": 0x48e20000,
  };
  for (const [name, word] of Object.entries(others)) assert.ok(!hasDelaySlot(word), name);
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
  assert.equal(fuc.length, TOTAL.eu - 2);
  // The EBOOT's 261 and game_sub's 40, then game_task's and lobby_task's, one fewer each.
  assert.ok(!fuc.slice(301, 309).includes(task), "game_task's");
  assert.ok(!fuc.slice(309, 309 + 261).includes(lobby), "lobby_task's");
  assert.equal(addresses(false).length, TOTAL.eu, "another disc's loader rewrites nothing");
});

test("swap × and ○ leaves out a site in a delay slot whose branch FUComplete's loader rewrites", () => {
  const offsets = swapSiteOffsets(SWAP_SITES.eu["lobby_task.ovl"]);
  const [slot, plain] = [OVERLAY_BASE + offsets[5]!, OVERLAY_BASE + offsets[8]!];
  const game = fakeGame({ fuc: true });
  game.lobbyTask!.ovl.reader.buf.writeUInt32LE(0x5040000f, offsets[5]! - 4); // beqzl
  const writes = new Map([[50, [slot - 4, plain - 4]]]);
  const all = readSwapSites(swapSites(game, writes) as Buffer).map((s) => s.address);
  assert.equal(all.length, TOTAL.eu - 1);
  // The overlays share addresses: lobby_task's sites are after the EBOOT's, game_sub's and game_task's.
  const lobby = all.slice(310, 310 + 261);
  assert.ok(!lobby.includes(slot), "the blob would put the branch back");
  assert.ok(lobby.includes(plain), "the word before one that isn't in a delay slot is left alone");
});

test("swap × and ○ leaves out an overlay the disc doesn't have", () => {
  const table = swapSites(fakeGame({ arcade: false }));
  assert.ok(Buffer.isBuffer(table));
  assert.equal(readSwapSites(table).length, TOTAL.eu - 76);
});

test("swap × and ○ has the title's overlays, each at its own sites, and leaves one the disc lacks", () => {
  const titles = [
    "demo_task.ovl",
    "option_task.ovl",
    "download_task.ovl",
    "install_task.ovl",
  ] as const;
  const all = readSwapSites(swapSites(fakeGame()) as Buffer);
  let first = TOTAL.eu - 63;
  for (const file of titles) {
    const offsets = swapSiteOffsets(SWAP_SITES.eu[file]);
    assert.deepEqual(
      all.slice(first, first + offsets.length).map((s) => s.address),
      offsets.map((o) => OVERLAY_BASE + o),
      file,
    );
    first += offsets.length;
  }
  assert.equal(first, TOTAL.eu, "they are the table's last");
  for (const [file, key, count] of [
    ["demo_task.ovl", "demoTask", 7],
    ["option_task.ovl", "optionTask", 3],
    ["download_task.ovl", "downloadTask", 34],
    ["install_task.ovl", "installTask", 19],
  ] as const) {
    const game = { ...fakeGame(), [key]: null } as unknown as GameData;
    assert.equal(readSwapSites(swapSites(game) as Buffer).length, TOTAL.eu - count, `no ${file}`);
    const spoiled = fakeGame({ spoil: file });
    assert.equal(swapSites(spoiled), `this disc's ${file} doesn't match`);
  }
});

test("swap × and ○ has a US disc's title menu at its own offsets, and the rest as the EU disc has them", () => {
  const eu = fakeGame();
  const us = swapSiteOffsets(SWAP_SITES_US["demo_task.ovl"]!);
  assert.equal(us.length, 7);
  assert.notDeepEqual(us, swapSiteOffsets(SWAP_SITES.eu["demo_task.ovl"]));
  const demo = eu.demoTask!.ovl.reader.buf;
  for (const at of us) demo.writeUInt32LE(SITE, at);
  const addresses = (region: string) =>
    readSwapSites(swapSites({ ...eu, region } as unknown as GameData) as Buffer).map(
      (s) => s.address,
    );
  const first = TOTAL.eu - 63;
  assert.deepEqual(
    addresses("us").slice(first, first + 7),
    us.map((o) => OVERLAY_BASE + o),
  );
  assert.equal(addresses("us").length, TOTAL.eu);
  assert.deepEqual(
    addresses("eu").slice(first, first + 7),
    swapSiteOffsets(SWAP_SITES.eu["demo_task.ovl"]).map((o) => OVERLAY_BASE + o),
  );
  // A US disc whose title menu has the EU's offsets isn't what the table has.
  const wrong = fakeGame();
  wrong.demoTask!.ovl.reader.buf.writeUInt32LE(0, us[0]!);
  assert.equal(
    swapSites({ ...wrong, region: "us" } as unknown as GameData),
    "this disc's demo_task.ovl doesn't match",
  );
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
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const table = swapSites(game);
      assert.ok(Buffer.isBuffer(table), String(table));
      const all = readSwapSites(table);
      const jp = region === "JP" || region === "FUC";
      assert.equal(
        all.length,
        jp ? TOTAL.jp : TOTAL.eu,
        "none is a word FUComplete's loader rewrites",
      );
      // More of them test confirm than back: × on EU and US, ○ on JP and FUC.
      const crosses = all.filter((s) => s.cross).length;
      assert.ok(
        jp ? crosses < all.length / 2 : crosses > all.length / 2,
        `${crosses} of ${all.length} with ×`,
      );
      assert.ok(
        all.every((s) => isSwapSite(s.word) && !(s.word & 0x4000) === !s.cross),
        "each site's word a test, with its button",
      );
      const slots = all.filter((s) => s.branch !== undefined);
      assert.equal(slots.length, SLOTS, "sites in a delay slot");
      assert.ok(slots.every((s) => hasDelaySlot(s.branch!)));
    },
  );
}

/** Each file's vanilla code, to compare with what the mods made of it. */
const OVERLAYS = {
  "game_sub.ovl": "gameSub",
  "game_task.ovl": "gameTask",
  "lobby_task.ovl": "lobbyTask",
  "edit_task.ovl": "editTask",
  "arcade_task.ovl": "arcadeTask",
  "demo_task.ovl": "demoTask",
  "option_task.ovl": "optionTask",
  "download_task.ovl": "downloadTask",
  "install_task.ovl": "installTask",
} as const;

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  // Where PPSSPP's own word hides one of these, the blob writes the disc's: another mod's would go.
  test(
    `no other mod changes a word swap × and ○ may write on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const edits = new Edits(game);
      applyMods(game, edits, defaultWhetstoneSettings());
      const jp = region === "JP" || region === "FUC";
      const changed: string[] = [];
      let compared = 0;
      for (const file of SWAP_SITE_FILES) {
        const overlay = file === "EBOOT.BIN" ? null : game[OVERLAYS[file]];
        if (file !== "EBOOT.BIN" && !overlay) continue;
        const before = overlay ? overlay.ovl.reader.buf : game.eboot;
        const after = overlay ? edits.overlay(overlay) : edits.eboot();
        const table =
          (region === "US" && SWAP_SITES_US[file]) || SWAP_SITES[jp ? "jp" : "eu"][file];
        for (const at of swapSiteOffsets(table)) {
          const slot = hasDelaySlot(before.readUInt32LE(at - 4));
          for (const word of slot ? [at - 4, at] : [at]) {
            compared++;
            if (before.readUInt32LE(word) !== after.readUInt32LE(word)) {
              changed.push(`${file} +0x${word.toString(16)}`);
            }
          }
        }
      }
      assert.deepEqual(changed, []);
      assert.equal(compared, (jp ? TOTAL.jp : TOTAL.eu) + SLOTS);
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

/** The disc's words, each once: a site's u8 is its place here. */
const DISC_WORDS = [0x30624000, 0x34634008, 0x30822000, 0x24044000, 0x30622000];

/**
 * A file's group, as swapSites has it: {first, entries, how many are in a delay slot, the
 * entries, the places, those slots' branches}. A site with a branch is in its delay slot. An entry is
 * the words from the site before, shifted left once, and 1 where the disc has ×; padded to an
 * even count with a step with no site (0xffff). A site's place is its word's in `DISC_WORDS`.
 */
function group(first: number, sites: [entry: number, place: number, branch?: number][]): number[] {
  const e = sites.map(([entry]) => entry);
  const p = sites.map(([, place, branch]) => place | (branch === undefined ? 0 : 0x80));
  const branches = sites.flatMap(([, , branch]) => (branch === undefined ? [] : [branch]));
  if (e.length % 2) (e.push(0xffff), p.push(0));
  const out = [first, e.length, branches.length];
  for (let k = 0; k < e.length; k += 2) out.push((e[k]! | (e[k + 1]! << 16)) >>> 0);
  for (let k = 0; k < p.length; k += 4) {
    out.push(p.slice(k, k + 4).reduce((w, v, j) => (w | (v << (8 * j))) >>> 0, 0));
  }
  return [...out, ...branches];
}

/** The groups, 0, then the disc's words. */
function table(...groups: number[][]): Buffer {
  return Buffer.from(new Uint32Array([...groups.flat(), 0, ...DISC_WORDS]).buffer);
}

/** A word PPSSPP before 2.0 puts over a block's first instruction once it has compiled it. */
const JIT = 0x68000123;

function setup(on: boolean, boot = false) {
  const sites = table(
    group(CODE, [
      [1, 0],
      [(2 << 1) | 1, 1],
      [1 << 1, 2],
      [(1 << 1) | 1, 3],
    ]),
    group(SECOND, [
      [1, 0],
      [0x10 << 1, 4],
    ]),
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
  if (boot) g.init(2, 0);
  else g.init(0, SAVE);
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
  assert.equal(flushes(), 4, "the data cache written back and the code's dropped, twice");
  frame();
  assert.deepEqual(code(), TRADED);
  assert.equal(flushes(), 4, "nothing more to write");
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
  const skip: [number, number] = [0x7fff << 1, 0];
  const sites = table(group(CODE, [[1, 0], skip, skip, skip, [(0x10 << 1) | 1, 0]]));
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

test("swap × and ○ writes the traded word over a JIT's word, from the disc's", () => {
  const { cpu, code, frame, flushes } = setup(true);
  cpu.setU32(CODE + 0xc, JIT); // the disc's ○ there
  cpu.setU32(SECOND, JIT);
  frame();
  assert.deepEqual(code(), TRADED);
  assert.equal(flushes(), 4);
});

test("swap × and ○ off makes sure of a JIT's words once after a load, then leaves them", () => {
  const { cpu, code, frame, flushes } = setup(false);
  cpu.setU32(CODE + 0xc, JIT); // compiled from who knows which word
  frame();
  assert.deepEqual(code(), WORDS);
  const after = flushes();
  for (let k = 0; k < 2; k++) {
    cpu.setU32(CODE + 0xc, JIT);
    frame();
    assert.deepEqual(code(), [WORDS[0], WORDS[1], JIT, ...WORDS.slice(3)]);
  }
  assert.equal(flushes(), after);
});

test("swap × and ○ takes a JIT's word in a file it has made for what it wrote", () => {
  const { cpu, code, frame, flushes } = setup(true);
  frame();
  cpu.setU32(CODE + 0xc, JIT); // compiled from the traded word
  frame();
  assert.deepEqual(code(), [TRADED[0], TRADED[1], JIT, ...TRADED.slice(3)]);
  assert.equal(flushes(), 4, "nothing written since the first frame");
});

test("swap × and ○ writes over a JIT's word again when the file was loaded again", () => {
  const { cpu, code, frame } = setup(true);
  frame();
  // Loaded again, and a block compiled from the disc's word before this frame.
  cpu.setU32(CODE, WORDS[0]!);
  cpu.setU32(CODE + 0xc, JIT);
  frame();
  assert.deepEqual(code(), TRADED);
});

test("swap × and ○ writes over a JIT's word again when the setting changes", () => {
  const { cpu, setting, code, frame } = setup(true);
  frame();
  cpu.setU32(CODE + 8, JIT);
  cpu.call(cpu.u32(setting() + 20), [0]);
  frame();
  assert.deepEqual(code(), WORDS, "the disc's word over it");
});

test("swap × and ○ writes over a JIT's word again after the next load", () => {
  const { g, cpu, code, frame } = setup(true);
  frame();
  cpu.setU32(CODE + 8, JIT);
  g.init(0, SAVE);
  frame();
  assert.deepEqual(code(), TRADED);
});

/**
 * PPSSPP's JIT before 2.0, as far as it matters here. Running a block compiles it once: its
 * words as they are then, delay slot included, and an emuhack over its first. Dropping the code
 * cache drops only blocks whose words changed, and it doesn't look at the delay slot of a
 * block's last branch (its size leaves it out). A dropped block's first word goes back only
 * where its emuhack still is.
 */
function oldJit(cpu: ReturnType<typeof setup>["cpu"]) {
  type Block = { at: number; size: number; first: number; seen: number[]; compiled: number[] };
  const blocks = new Map<number, Block>();
  let made = 0;
  const words = (at: number, n: number) => Array.from({ length: n }, (_, k) => cpu.u32(at + k * 4));
  const jit = (word: number) => word >>> 26 === 0x1a;
  return {
    /** Runs the block at `at`, `size` words without its delay slot: the words it does. */
    run(at: number, size: number): number[] {
      const known = blocks.get(at);
      if (known && jit(cpu.u32(at))) return known.compiled;
      const compiled = words(at, size + 1);
      // One that starts at a word inside this one is compiled from the game's.
      compiled.forEach((w, k) => {
        if (jit(w)) compiled[k] = blocks.get(at + k * 4)!.first;
      });
      cpu.setU32(at, 0x68000000 | ++made);
      blocks.set(at, { at, size, first: compiled[0]!, seen: words(at, size), compiled });
      return compiled;
    },
    drop() {
      for (const b of [...blocks.values()]) {
        const now = words(b.at, b.size);
        if (now.every((w, k) => w === b.seen[k])) continue;
        blocks.delete(b.at);
        if (now[0] === b.seen[0]) cpu.setU32(b.at, b.first);
      }
    },
  };
}

test("swap × and ○ reaches a test in a delay slot that PPSSPP before 2.0 has already compiled", () => {
  const beqzl = 0x5040000f;
  const bgtzl = 0x5c400007;
  // A START menu's back: andi $v0, $v1, 8; beqzl; andi $v0, $v1, 0x2000 in its delay slot.
  const MENU = CODE;
  // One whose branch starts the block, as after a call.
  const CALL = CODE + 0x40;
  const lines = [0x30620008, beqzl, 0x30622000];
  const sites = table(
    group(MENU + 8, [
      [0, 4, beqzl],
      [((CALL + 4 - MENU - 8) / 4) << 1, 4, bgtzl],
    ]),
  );
  const g = bootBlob({
    objects: swapConfirmObjects(),
    externs: {
      rf_add_setting: ADD_SETTING,
      rf_swap_confirm: 1,
      sceKernelDcacheWritebackAll: CACHE,
      sceKernelIcacheInvalidateAll: CACHE + 8,
    },
    data: { rf_swap_sites: sites },
  });
  const { cpu } = g;
  const jit = oldJit(cpu);
  cpu.native.set(ADD_SETTING, () => 0);
  cpu.native.set(CACHE, () => 0);
  cpu.native.set(CACHE + 8, () => (jit.drop(), 0));
  cpu.fill(SAVE, 0x6af40, 0);
  lines.forEach((w, k) => cpu.setU32(MENU + k * 4, w));
  cpu.setU32(CALL, bgtzl);
  cpu.setU32(CALL + 4, 0x30622000);
  g.init(0, SAVE);
  const menus = () => [jit.run(MENU, 2), jit.run(CALL, 1)];
  const with_ = (test: number) => [
    [0x30620008, beqzl, test],
    [bgtzl, test],
  ];
  const frame = () => g.hook(2, 0x09310000);
  frame();
  assert.deepEqual(menus(), with_(0x30622000), "opened with it off");
  for (const [choice, test] of [
    [2, 0x30624000],
    [1, 0x30622000],
    [2, 0x30624000],
  ] as const) {
    cpu.fill(SAVED, 1, choice);
    frame();
    assert.deepEqual(menus(), with_(test), choice === 2 ? "switched on" : "switched off");
    frame();
    assert.deepEqual(menus(), with_(test), "and it stays");
  }
});

test("swap × and ○ puts the branches before its delay slots back as they were", () => {
  const branch = 0x5040000f;
  const g = bootBlob({
    objects: swapConfirmObjects(),
    externs: {
      rf_add_setting: ADD_SETTING,
      rf_swap_confirm: 2,
      sceKernelDcacheWritebackAll: CACHE,
      sceKernelIcacheInvalidateAll: CACHE,
    },
    data: { rf_swap_sites: table(group(CODE, [[0, 4, branch]]), group(SECOND, [[0, 4]])) },
  });
  g.cpu.native.set(CACHE, () => 0);
  g.cpu.native.set(ADD_SETTING, () => 0);
  g.cpu.fill(SAVE, 0x6af40, 0);
  const other = 0x54400003; // a branch another feature changed
  g.cpu.setU32(CODE - 4, other);
  g.cpu.setU32(SECOND - 4, 0x00621021);
  g.cpu.setU32(CODE, 0x30622000);
  g.cpu.setU32(SECOND, 0x30622000);
  g.init(0, SAVE);
  g.hook(2, 0x09310000);
  assert.deepEqual(
    [CODE - 4, CODE, SECOND - 4, SECOND].map((at) => g.cpu.u32(at)),
    [other, 0x30624000, 0x00621021, 0x30624000],
  );
});

test("swap × and ○ counts a file as loaded without its JIT's words, and not with only those", () => {
  const { cpu, code, frame } = setup(true);
  // The first file: three of four a JIT's, the one left a test. The second: both a JIT's.
  cpu.setU32(CODE, JIT);
  cpu.setU32(CODE + 8, JIT);
  cpu.setU32(CODE + 0x10, JIT);
  cpu.setU32(SECOND, JIT);
  cpu.setU32(SECOND + 0x40, JIT);
  frame();
  assert.deepEqual(code(), [...TRADED.slice(0, 4), JIT, JIT]);
  // A JIT's word and another overlay's code: not this file.
  cpu.setU32(SECOND + 0x40, 0x8c620010);
  frame();
  assert.deepEqual(code().slice(4), [JIT, 0x8c620010]);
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

test("swap × and ○ trades at boot, before a save, as the build has it, and follows the save when it loads", () => {
  // On in the build: the title's tests trade with no save yet (rf_save_data is 0).
  const on = setup(true, true);
  on.frame();
  assert.deepEqual(on.code(), TRADED);
  // A save with it off: the next load puts the disc's words back, though it doesn't remember trading them.
  assert.equal(on.setting(), 0, "the setting isn't added at boot");
  on.cpu.fill(SAVE, 0x6af40, 0);
  on.g.init(0, SAVE);
  on.cpu.fill(SAVED, 1, 1);
  on.frame();
  assert.deepEqual(on.code(), WORDS, "the save has it off");
  // Off in the build: nothing at boot.
  const off = setup(false, true);
  off.frame();
  assert.deepEqual(off.code(), WORDS);
  assert.equal(off.flushes(), 0);
  // On in the build and in the save: stays traded across the load.
  const kept = setup(true, true);
  kept.frame();
  kept.g.init(0, SAVE);
  kept.frame();
  assert.deepEqual(kept.code(), TRADED);
});

test("swap × and ○ puts the disc's words back for a character with it off, after one with it on", () => {
  // The build has it off; the first character has it on, by the save.
  const { g, cpu, code, frame, flushes } = setup(false);
  cpu.fill(SAVED, 1, 2);
  frame();
  assert.deepEqual(code(), TRADED);
  // Another character: the blob is read again and remembers nothing, but the EBOOT stays as it is.
  g.init(0, SAVE);
  cpu.fill(SAVED, 1, 0);
  frame();
  assert.deepEqual(code(), WORDS);
  frame();
  const after = flushes();
  frame();
  assert.equal(flushes(), after, "then no more work");
});

test("swap × and ○'s report says what trades and that the icons follow only when Button icons went in", () => {
  const text = (icons: boolean) => swapConfirmReport(icons).notes.join(" ");
  assert.match(text(true), /menus and prompts/);
  assert.match(text(true), /keep theirs/);
  assert.match(text(true), /icons in the game's text and HUD follow/);
  assert.match(text(false), /icons in the game's text and HUD stay as they are/);
  assert.match(text(true), /from boot/);
});

test("rf_init registers the pad callback and, after the menu's init, the setting", () => {
  const calls = readInits();
  const at = (name: string) => calls.indexOf(name);
  assert.ok(at("rf_swap_confirm_init") >= 0);
  // menu.c's init empties the list of settings, so a setting added before it is lost.
  assert.ok(at("rf_menu_init") >= 0);
  assert.ok(at("rf_swap_confirm_menu_init") > at("rf_menu_init"));
});
