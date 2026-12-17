import assert from "node:assert/strict";
import { test } from "node:test";
import { type CaveRoom, Edits } from "../src/edits.js";
import { PatchableImage } from "../src/disc/image.js";
import { type GameData, type LoadedOverlay, loadGame } from "../src/game/load.js";
import {
  type Sites,
  dataInstallReport,
  findMenu,
  findOptions,
  patchDataInstall,
} from "../src/patches/data-install.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { applyMods } from "../src/mods.js";
import { JR_RA, branchTarget, imm, jalTo, jumpTarget, rt } from "../src/patches/mips.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { type CodeImage, ebootImages, overlayImage, referencesInto } from "./dead-code.js";
import { VADDR, elfWith, overlayOf, overlayWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const CODE = 0x100;
const at = (vaddr: number) => CODE + vaddr - VADDR;
const LOAD_OPTION = 0x8042adde;
const OFF = 0x34020000;
const NOP = 0;

/** The EBOOT's reads of the option, as EU has them (EU's offsets in the loads). */
const SITES = {
  // The loader's read of the install option (EU 0x0884DEDC).
  loader: [0x3c020007, 0x00621021, LOAD_OPTION, 0x54400004, 0x24020001, 0x24020007],
  // The Options toggle's read (EU 0x08839C80).
  toggle: [0x8c63c438, 0x00621021, LOAD_OPTION, 0x5040000d, 0xafa00000],
} as const;
type Site = keyof typeof SITES;
const NAMES = Object.keys(SITES) as Site[];
const PLACE: Record<Site, number> = { loader: VADDR + 0x100, toggle: VADDR + 0x200 };
const SPARE = VADDR + 0x600;

// The download's code: its first function's first words, and the next
// function's after its last, 17278 words on (EU's offsets).
const DOWNLOAD_FIRST = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c830014, 0x2462ff33, 0x2c410002, 0x10200017, 0x00808021,
  0x92020040, 0x54400015, 0x240200cf, 0x8e030078, 0x8e020060, 0x0062082b,
];
const DOWNLOAD_NEXT = [
  0x27bdffe0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0xc4820198, 0xc4810194, 0xc4800190,
  0x00a08821, 0x00809021, 0x26450090, 0x00c08021, 0xf38380a0, 0xf8a00000,
];
const DOWNLOAD_WORDS = 17278;
const DOWNLOAD = VADDR + 0x800;

type Layout = Partial<Record<Site, readonly number[]>> & {
  fuc?: boolean;
  /** Where the download's first and next functions are, if anywhere. */
  download?: { first?: readonly number[]; next?: readonly number[] };
};

function eboot(layout: Layout = {}): Buffer {
  const parts: [number, readonly number[] | Buffer][] = [];
  for (const name of NAMES) {
    for (const site of layout[name] ?? [PLACE[name]]) parts.push([site, SITES[name]]);
  }
  if (layout.fuc) parts.push([VADDR + 0x700, Buffer.from("disc0:/FUC/PRELOAD.BIN\0")]);
  for (const place of layout.download?.first ?? []) parts.push([place, DOWNLOAD_FIRST]);
  for (const place of layout.download?.next ?? []) parts.push([place, DOWNLOAD_NEXT]);
  return elfWith(parts, { size: layout.download ? 0x800 + DOWNLOAD_WORDS * 4 + 0x800 : 0x800 });
}

/** A branch word (`op` with its offset zero) at `from` to `to`. */
const br = (op: number, from: number, to: number) => (op | (((to - from - 4) >> 2) & 0xffff)) >>> 0;

// The Game Menu (`demo_task`), as EU has it, each piece at its own place.
const DEMO = 0x09a5f200;
const MENU = {
  up: [0x8c420498, 0x04410000, NOP, 0x24020005, 0x10000000, 0xac620000],
  down: [0x8c420498, 0x28420006, 0x14400000, NOP, 0x10000000, 0xac600000],
  confirm: [0x8c420498, 0x2c410006, 0x10200000, NOP],
  top: [0x3c11089b, 0x00009021, 0x2631caec, 0x24100046],
  draw: [0x26520001, 0x2a430006, 0x26310002, 0x14600000, 0x26100020],
};
type MenuSite = keyof typeof MENU;
const MENU_AT: Record<MenuSite, number> = {
  up: DEMO + 0x100,
  down: DEMO + 0x200,
  confirm: DEMO + 0x300,
  top: DEMO + 0x380,
  draw: DEMO + 0x400,
};

// Options (`option_task`), as EU has it: eight rows, the install row 6.
const OPT = 0x09a5f200;
const DONE = OPT + 0x1000;
const DEFAULTS = OPT + 0x1100;
const UP = OPT + 0x100;
const DOWN = OPT + 0x200;
const START = OPT + 0x300;
const TOP = OPT + 0x380;
const STEP = OPT + 0x400;
const optionsUp = (last: number) => [
  0x8e020020, // lw $v0, 0x20($s0)
  0x2442ffff, // addiu $v0, -1
  br(0x04410000, UP + 8, DONE), // bgez $v0, done
  0xae020020, // sw $v0, 0x20($s0)
  0x24020000 | last, // li $v0, last
  br(0x14420000, UP + 20, DONE), // bne $v0, $v0, done
  0xae020020,
  jalTo(DEFAULTS),
  0x02002021, // move $a0, $s0
  0x304300ff, // andi $v1, $v0, 0xFF
  0x24020001, // li $v0, 1
  br(0x14620000, UP + 44, DONE), // bne $v1, $v0, done
  NOP,
  0x8e020020,
  0x2442ffff,
  br(0x10000000, UP + 60, DONE), // b done
  0xae020020,
];
const optionsDown = (last: number) => [
  0x8e020020, // lw $v0, 0x20($s0)
  0x24430001, // addiu $v1, $v0, 1
  0x28620000 | (last + 1), // slti $v0, $v1, rows
  br(0x14400000, DOWN + 12, DOWN + 28), // bnez $v0, +3
  0xae030020, // sw $v1, 0x20($s0)
  br(0x10000000, DOWN + 20, DONE),
  0xae000020, // sw $zero, 0x20($s0)
  0x24020000 | last, // li $v0, last
  br(0x14620000, DOWN + 32, DONE), // bne $v1, $v0, done
  NOP,
  jalTo(DEFAULTS),
  0x02002021,
  0x304300ff,
  0x24020001,
  br(0x14620000, DOWN + 56, DONE),
  NOP,
  br(0x10000000, DOWN + 64, DONE),
  0xae000020,
];
const installStart = () => [
  br(0x14620000, START, DONE), // bne $v1, $v0, done
  NOP,
  0x3c02089d,
  0x8c43c438,
  0x3c020007,
  0x00621021,
  LOAD_OPTION,
  br(0x10400000, START + 28, DONE),
  NOP,
  0x24020002,
  0xae02001c,
  0x3c0209a4,
  0x8c444c60,
  0x24050080,
  jalTo(0x088ba760),
  0x00003021,
  0x3c0209a4,
  jalTo(0x088bfbec),
  0x8c444c60,
  br(0x10000000, START + 76, DONE),
  NOP,
];
const drawStep = (rows: number) => [
  0x26f70001, // addiu $s7, 1
  0x2ae20000 | rows, // slti $v0, $s7, rows
  0x27de0002, // addiu $fp, 2
  0x26310004, // addiu $s1, 4
  0x26730001, // addiu $s3, 1
  br(0x14400000, STEP + 20, TOP), // bnez $v0, top
  0x26940010, // addiu $s4, 0x10
];
type OptionSite = "up" | "down" | "start" | "draw";
const OPTION_AT: Record<OptionSite, number> = { up: UP, down: DOWN, start: START, draw: STEP };

interface Game {
  eboot: Buffer;
  demoTask: LoadedOverlay;
  optionTask: LoadedOverlay;
}

function game(
  layout: {
    eboot?: Layout;
    menu?: Partial<Record<MenuSite, readonly number[]>>;
    options?: Partial<Record<OptionSite, readonly number[]>>;
    last?: number;
  } = {},
): Game {
  const last = layout.last ?? 7;
  const code: Record<OptionSite, number[]> = {
    up: optionsUp(last),
    down: optionsDown(last),
    start: installStart(),
    draw: drawStep(last + 1),
  };
  const menu = (Object.keys(MENU) as MenuSite[]).flatMap((name) =>
    (layout.menu?.[name] ?? [MENU_AT[name]]).map((place) => [place, MENU[name]] as const),
  );
  const options = (Object.keys(code) as OptionSite[]).flatMap((name) =>
    (layout.options?.[name] ?? [OPTION_AT[name]]).map((place) => [place, code[name]] as const),
  );
  return {
    eboot: eboot(layout.eboot),
    demoTask: overlayWith(DEMO, menu, { size: 0x2000, index: 63 }),
    optionTask: overlayWith(OPT, options, { size: 0x2000, index: 66 }),
  };
}

/** `patchDataInstall` on copies, as `Edits` would hand them out. */
function patched(g: Game) {
  const files = new Map<number, Buffer>();
  const ebootCopy = Buffer.from(g.eboot);
  const overlay = (o: LoadedOverlay) => {
    let buf = files.get(o.index);
    if (!buf) files.set(o.index, (buf = Buffer.from(o.ovl.reader.buf)));
    return buf;
  };
  const edits = { eboot: () => ebootCopy, overlay, caveRooms: [] as CaveRoom[] };
  const result = patchDataInstall(g, edits as never);
  return {
    result,
    edits,
    eboot: ebootCopy,
    demo: files.get(g.demoTask.index) ?? g.demoTask.ovl.reader.buf,
    options: files.get(g.optionTask.index) ?? g.optionTask.ovl.reader.buf,
  };
}

/** The words that differ, by vaddr. */
function changes(source: Buffer, copy: Buffer, base: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < source.length; i += 4) {
    if (source.readUInt32LE(i) !== copy.readUInt32LE(i)) {
      out[(base + i).toString(16)] = copy.readUInt32LE(i);
    }
  }
  return out;
}

/** Thrown by a stop, to end a run wherever the code got to. */
class Stop extends Error {
  constructor(readonly at: number) {
    super(`stop at ${at.toString(16)}`);
  }
}
/** Runs `cpu` from `entry` until it reaches one of its stops; returns which. */
function runToStop(cpu: Cpu, entry: number): number {
  try {
    cpu.call(entry, [], 10_000);
  } catch (e) {
    if (e instanceof Stop) return e.at;
    throw e;
  }
  throw new Error("returned without reaching a stop");
}

/**
 * Runs patched Options code on the CPU: the cursor's up and down from each row, and the
 * drawing loop's step after each row, with the game's defaults check answering `allDefault`.
 */
class OptionsRun {
  readonly install: number;
  readonly last: number;
  private readonly sites;

  constructor(
    private readonly optionTask: LoadedOverlay,
    private readonly buf: Buffer,
  ) {
    const sites = findOptions(optionTask);
    assert.equal(typeof sites, "object", String(sites));
    this.sites = sites as Exclude<typeof sites, string>;
    this.install = this.sites.install;
    this.last = this.install + 1;
  }

  private cpu(allDefault: boolean, stops: number[]): Cpu {
    const cpu = new Cpu({ strict: true });
    cpu.write(this.optionTask.ovl.loadBase, this.buf);
    const defaults = jumpTarget(this.word(this.sites.up + 28), this.sites.up + 28);
    cpu.native.set(defaults, () => (allDefault ? 1 : 0));
    for (const stop of stops)
      cpu.native.set(stop, () => {
        throw new Stop(stop);
      });
    return cpu;
  }

  /** The patched overlay's word at `vaddr`. */
  private word(vaddr: number): number {
    return this.buf.readUInt32LE(vaddr - this.optionTask.ovl.loadBase);
  }

  /** The cursor after a press of up (`-1`) or down (`1`) on `row`. */
  move(row: number, by: -1 | 1, allDefault = false): number {
    const branch = this.sites.up + 8;
    const done = branchTarget(this.word(branch), branch);
    // The new code's own jump to `done` is what this patch put there, so stop at the game's.
    const original = this.optionTask.ovl.reader.buf.readUInt32LE(
      branch - this.optionTask.ovl.loadBase,
    );
    const gameDone = branchTarget(original, branch);
    assert.notEqual(done, gameDone, "up now goes through the new code");
    const cpu = this.cpu(allDefault, [gameDone]);
    const task = 0x09f00000;
    cpu.reg[16] = task;
    cpu.write(task + 0x20, Buffer.from(Uint32Array.of(row).buffer));
    assert.equal(runToStop(cpu, by < 0 ? this.sites.up : this.sites.down), gameDone);
    return cpu.bytes(task + 0x20, 4).readInt32LE(0);
  }

  /**
   * The rows the drawing loop draws, from the first, and the line each is on. Its other
   * counters (the labels' and values' pointers, a second row number) must keep in step with
   * the row: each is checked against it.
   */
  drawn(): { row: number; line: number }[] {
    const { at: step, words } = this.sites.draw;
    const counter = rt(words[0]!);
    const others = [words[2]!, words[3]!, words[4]!].map((w) => ({ reg: rt(w), by: imm(w) }));
    const lineReg = rt(words[6]!);
    const height = imm(words[6]!);
    const top = branchTarget(words[5]!, step + 20);
    const out = [{ row: 0, line: 0 }];
    // The step after the last row leaves the loop, by falling through: not run here.
    while (out.at(-1)!.row !== this.last) {
      const { row, line } = out.at(-1)!;
      const cpu = this.cpu(false, [top]);
      cpu.reg[counter] = row;
      for (const { reg, by } of others) cpu.reg[reg] = 0x1000 + row * by;
      cpu.reg[lineReg] = line * height;
      assert.equal(runToStop(cpu, step), top);
      const next = cpu.reg[counter]!;
      for (const { reg, by } of others) assert.equal(cpu.reg[reg], 0x1000 + next * by);
      out.push({ row: next, line: cpu.reg[lineReg]! / height });
    }
    return out;
  }
}

function checkOptions(run: OptionsRun) {
  const { install, last } = run;
  const rows = [...Array(last + 1).keys()].filter((r) => r !== install);
  // Down through every row and round again, then up.
  for (const [k, row] of rows.entries()) {
    assert.equal(run.move(row, 1), rows[(k + 1) % rows.length], `down from ${row}`);
    assert.equal(run.move(row, -1), rows.at(k - 1), `up from ${row}`);
  }
  // DEFAULT SETTINGS skipped when every setting is its default: past it both ways.
  assert.equal(run.move(install - 1, 1, true), 0);
  assert.equal(run.move(0, -1, true), install - 1);
  assert.deepEqual(
    run.drawn(),
    rows.map((row, line) => ({ row, line })),
  );
}

test("the install option is never read, and the title has no DOWNLOAD or DATA INSTALL", () => {
  const g = game();
  const { result, eboot: copy, demo, options, edits } = patched(g);
  assert.deepEqual(result, { done: "patched", room: null });
  assert.deepEqual(edits.caveRooms, []);
  const load = (site: Site) => (PLACE[site] + 8).toString(16);
  assert.deepEqual(changes(g.eboot, copy, VADDR - CODE), {
    [load("loader")]: OFF,
    [load("toggle")]: OFF,
  });
  assert.equal(copy.readUInt32LE(at(PLACE.loader + 12)), 0x54400004);
  // The Game Menu: four entries, from y 88 and 40 apart, as FUComplete has them.
  assert.deepEqual(changes(g.demoTask.ovl.reader.buf, demo, DEMO), {
    [(MENU_AT.up + 12).toString(16)]: 0x24020003,
    [(MENU_AT.down + 4).toString(16)]: 0x28420004,
    [(MENU_AT.confirm + 4).toString(16)]: 0x2c410004,
    [(MENU_AT.top + 12).toString(16)]: 0x24100058,
    [(MENU_AT.draw + 4).toString(16)]: 0x2a430004,
    [(MENU_AT.draw + 16).toString(16)]: 0x26100028,
  });
  checkOptions(new OptionsRun(g.optionTask, options));
  assert.match(dataInstallReport(result).summary ?? "", /off/);
  assert.match(dataInstallReport(result).notes[0]!, /no DOWNLOAD or DATA INSTALL/);
  assert.match(dataInstallReport(result).notes[1]!, /wasn't found/);
});

const NEXT = DOWNLOAD + DOWNLOAD_WORDS * 4;
test("the download's EBOOT code becomes room for the cave, untouched until it's taken", () => {
  const g = game({ eboot: { download: { first: [DOWNLOAD], next: [NEXT] } } });
  const { result, eboot: copy, edits } = patched(g);
  const room = { from: DOWNLOAD, to: NEXT };
  assert.deepEqual(result, { done: "patched", room });
  assert.deepEqual(edits.caveRooms, [{ ...room, next: DOWNLOAD }]);
  assert.ok(copy.subarray(at(DOWNLOAD), at(NEXT)).equals(g.eboot.subarray(at(DOWNLOAD), at(NEXT))));
  assert.match(dataInstallReport(result).notes[1]!, /17278 words at 0x/);
});

for (const [why, download] of [
  ["no first function", { next: [NEXT] }],
  ["no next function", { first: [DOWNLOAD] }],
  ["two first functions", { first: [DOWNLOAD, DOWNLOAD + 0x100], next: [NEXT] }],
  ["two next functions", { first: [DOWNLOAD], next: [NEXT, NEXT + 0x100] }],
  ["another size", { first: [DOWNLOAD], next: [NEXT - 4] }],
] as const) {
  test(`with ${why}, the menus still lose both entries, and no room is given`, () => {
    const g = game({ eboot: { download } });
    const { result, edits } = patched(g);
    assert.deepEqual(result, { done: "patched", room: null });
    assert.deepEqual(edits.caveRooms, []);
  });
}

test("JP's Options, without LANGUAGE, skip their install row as well", () => {
  const g = game({ last: 6 });
  const { result, options } = patched(g);
  assert.deepEqual(result, { done: "patched", room: null });
  const run = new OptionsRun(g.optionTask, options);
  assert.equal(run.install, 5);
  checkOptions(run);
});

test("the EBOOT's loads are found whatever offsets they have (JP's differ)", () => {
  const g = game();
  g.eboot.writeUInt32LE(0x8c637508, at(PLACE.toggle));
  const { result, eboot: copy } = patched(g);
  assert.deepEqual(result, { done: "patched", room: null });
  assert.equal(copy.readUInt32LE(at(PLACE.toggle + 8)), OFF);
});

test("FUComplete, which already has all of it, is left as it is", () => {
  const g = game({ eboot: { fuc: true } });
  const { result, eboot: copy, demo, options } = patched(g);
  assert.deepEqual(result, { done: "fucomplete" });
  assert.ok(copy.equals(g.eboot));
  assert.ok(demo.equals(g.demoTask.ovl.reader.buf));
  assert.ok(options.equals(g.optionTask.ovl.reader.buf));
  assert.match(dataInstallReport(result).notes[0]!, /FUComplete/);
});

/** Nothing changed anywhere, and `result` says why, matching `why`. */
function assertUnchanged(g: Game, why: RegExp) {
  const { result, eboot: copy, demo, options } = patched(g);
  assert.equal(typeof result, "string");
  assert.match(result as string, why);
  assert.ok(copy.equals(g.eboot));
  assert.ok(demo.equals(g.demoTask.ovl.reader.buf));
  assert.ok(options.equals(g.optionTask.ovl.reader.buf));
  assert.match(dataInstallReport(result).summary ?? "", /not turned off/);
}

test("an EBOOT that isn't an ELF is reported, not changed", () => {
  const g = game();
  g.eboot = Buffer.from("nothing here".padEnd(64, "\0"));
  assertUnchanged(g, /isn't an ELF/);
});

test("without the title's overlays nothing is changed", () => {
  const g = game();
  const copy = Buffer.from(g.eboot);
  const result = patchDataInstall({ eboot: g.eboot, demoTask: g.demoTask, optionTask: null }, {
    eboot: () => copy,
  } as never);
  assert.match(result as string, /overlays couldn't be read/);
  assert.ok(copy.equals(g.eboot));
});

const EBOOT_WHY: Record<Site, RegExp> = { loader: /loader/, toggle: /Options toggle/ };
const MENU_WHY = /demo_task\.ovl: the Game Menu's six entries/;
const OPTION_WHY: Record<OptionSite, RegExp> = {
  up: /option_task\.ovl: the Options cursor's moves/,
  down: /option_task\.ovl: the Options cursor's moves/,
  start: /option_task\.ovl: the Options install's start/,
  draw: /option_task\.ovl: the Options drawing loop/,
};
const missingOrTwice = (place: number, spare: number) =>
  [
    ["missing", []],
    ["found twice", [place, spare]],
  ] as const;

for (const site of NAMES) {
  for (const [name, places] of missingOrTwice(PLACE[site], SPARE)) {
    test(`EBOOT ${site} ${name}: reported, and nothing is changed`, () => {
      assertUnchanged(game({ eboot: { [site]: places } }), EBOOT_WHY[site]);
    });
  }
}
for (const site of Object.keys(MENU) as MenuSite[]) {
  for (const [name, places] of missingOrTwice(MENU_AT[site], DEMO + 0x800)) {
    test(`Game Menu ${site} ${name}: reported, and nothing is changed`, () => {
      assertUnchanged(game({ menu: { [site]: places } }), MENU_WHY);
    });
  }
}
for (const site of Object.keys(OPTION_AT) as OptionSite[]) {
  for (const [name, places] of missingOrTwice(OPTION_AT[site], OPT + 0x800)) {
    test(`Options ${site} ${name}: reported, and nothing is changed`, () => {
      assertUnchanged(game({ options: { [site]: places } }), OPTION_WHY[site]);
    });
  }
}

test("Options whose rows don't add up are reported, and nothing is changed", () => {
  const g = game();
  // `slti $v0, $v1, 9`: a row count that isn't the last row's plus one.
  g.optionTask.ovl.reader.buf.writeUInt32LE(0x28620009, DOWN + 8 - OPT);
  assertUnchanged(g, /option_task\.ovl: the Options rows weren't as expected/);
});

/** Each real disc, loaded once for every test that reads it. */
const loadedDiscs = new Map<string, Promise<GameData>>();
function loadDisc(path: string): Promise<GameData> {
  let loaded = loadedDiscs.get(path);
  if (!loaded) {
    const source = openDisc(path);
    loadedDiscs.set(path, (loaded = loadGame(source, new PatchableImage(source).iso)));
  }
  return loaded;
}

/** Where each disc's download code is, `[from, to)`. */
const DOWNLOAD_CODE = {
  EU: [0x088dee1c, 0x088efc14],
  US: [0x088dee1c, 0x088efc14],
  JP: [0x088e2104, 0x088f2efc],
} as const;

/**
 * The function round `vaddr` in the EBOOT's code: from the word after the
 * last `jr $ra` and its delay slot before it, to the word after the next.
 */
function functionAround(image: CodeImage, vaddr: number): [number, number] {
  const w = (v: number) => image.buf.readUInt32LE(v - image.base);
  let from = vaddr;
  while (w(from - 8) !== JR_RA) from -= 4;
  let to = vaddr;
  while (w(to) !== JR_RA) to += 4;
  return [from, to + 8];
}

for (const region of ["EU", "US", "JP"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the title's menus lose DOWNLOAD and DATA INSTALL, and Options' cursor and rows skip DATA INSTALL`,
    { skip: disc.skip },
    async () => {
      const loaded = await loadDisc(disc.path);
      const edits = new Edits(loaded);
      const [from, to] = DOWNLOAD_CODE[region];
      assert.deepEqual(patchDataInstall(loaded, edits), { done: "patched", room: { from, to } });
      assert.deepEqual(edits.caveRooms, [{ from, to, next: from }]);
      const demo = edits.overlay(loaded.demoTask!);
      const menu = findMenu(overlayOf(demo, loaded.demoTask!.ovl.loadBase));
      // Patched, the six-entry signatures no longer match.
      assert.equal(typeof menu, "string");
      assert.equal(typeof findMenu(loaded.demoTask!), "object");
      const run = new OptionsRun(loaded.optionTask!, edits.overlay(loaded.optionTask!));
      assert.equal(run.last, region === "JP" ? 6 : 7);
      checkOptions(run);
    },
  );

  test(
    `${region}: nothing but download_task and install_task reaches the download's EBOOT code`,
    { skip: disc.skip },
    async () => {
      const loaded = await loadDisc(disc.path);
      const [from, to] = DOWNLOAD_CODE[region];
      const eboot = ebootImages(loaded.eboot);
      const images = [...eboot];
      for (const [index, name] of loadFileList(loaded.region)) {
        if (!name.endsWith(".ovl") || index >= loaded.dataBin.fileCount) continue;
        if (name === "overlay/download_task.ovl" || name === "overlay/install_task.ovl") continue;
        images.push(overlayImage(name, loaded.dataBin.read(index)));
      }
      // The only ones from outside are a function just before it, which
      // itself is reached only from inside it.
      const outside = referencesInto(from, to, images);
      const callers = new Set<string>();
      for (const ref of outside) {
        const site = /^EBOOT 0x([0-9a-f]+): jumps to/.exec(ref);
        assert.ok(site, `only jumps from the EBOOT: ${ref}`);
        callers.add(functionAround(eboot[0]!, parseInt(site[1]!, 16)).join());
      }
      assert.equal(callers.size, 1);
      const [caller] = [...callers].map((c) => c.split(",").map(Number) as [number, number]);
      const intoCaller = referencesInto(caller![0], caller![1], images);
      assert.ok(intoCaller.length > 0);
      for (const ref of intoCaller) {
        const site = /^EBOOT 0x([0-9a-f]+): jumps to/.exec(ref);
        const v = site ? parseInt(site[1]!, 16) : 0;
        assert.ok(
          v >= from && v < to,
          `the function before is called from the download code only: ${ref}`,
        );
      }
    },
  );
}

const [jp, fuc] = [realDisc("JP"), realDisc("FUC")];
test(
  "JP's Game Menu ends up as FUComplete's, but for the confirm's count, which FUComplete leaves at six",
  { skip: jp.skip ?? fuc.skip },
  async () => {
    const [loaded, fucLoaded] = [await loadDisc(jp.path), await loadDisc(fuc.path)];
    const edits = new Edits(loaded);
    patchDataInstall(loaded, edits);
    const { loadBase } = loaded.demoTask!.ovl;
    const { confirm } = findMenu(loaded.demoTask!) as Sites["menu"];
    assert.deepEqual(
      changes(edits.overlay(loaded.demoTask!), fucLoaded.demoTask!.ovl.reader.buf, loadBase),
      { [(confirm + 4).toString(16)]: 0x2c410006 },
    );
  },
);

const eu = realDisc("EU");
test(
  "EU: with Whetstone's defaults, no patch writes into the download's code, and the loader stays in the cave",
  { skip: eu.skip },
  async () => {
    const loaded = await loadDisc(eu.path);
    const edits = new Edits(loaded);
    applyMods(loaded, edits, defaultWhetstoneSettings(), {});
    const [from, to] = DOWNLOAD_CODE.EU;
    const [image] = ebootImages(loaded.eboot);
    const [built] = ebootImages(edits.eboot());
    const words = (i: CodeImage) => i.buf.subarray(from - i.base, to - i.base);
    assert.ok(words(built!).equals(words(image!)));
    assert.deepEqual(edits.caveRooms, [{ from, to, next: from }]);
  },
);
