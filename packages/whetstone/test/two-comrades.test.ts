import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { jalTo } from "../src/patches/mips.js";
import { findComradeDespawn, twoComradesObjects } from "../src/patches/two-comrades.js";
import { memorySource } from "./fixtures.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const ROSTER = SAVE + 0x69bec;
const NAME = SAVE + 0x6a210;
const UNITS = 0x09a4f07c;
const UNITS_GLOBAL = 0x09a4f0c4;
const FIRST = 0x090bdfd0;
const SECOND = 0x090c1e90;
const GAME = 0x09b20000;
const TAIL = 0x08879b5c;
const HUD_UPDATE = 0x09b28018;
/** perks-felyne.c's, stood in for: whether Second Comrade is owned. */
const OWNED = 0x09b28000;
const WRITEBACK = 0x09b28008;
const INVALIDATE = 0x09b28010;
const NAME_ROWS = 0x09cd06ea;
const LIST_Y = 0x09cd06fa;
const HELP_Y = 0x09c25dd8;
/** The calls, in the blob's order, each to a made-up target. */
const CALLS = Array.from({ length: 11 }, (_, k) => ({
  call: 0x09a60000 + k * 8,
  target: GAME + k * 8,
}));
const [
  SPAWN,
  COAT,
  PLATE,
  PLATE_TEXT,
  AWARD,
  TAUGHT,
  LIST_INPUT,
  LIST_NAME,
  LIST_DRAW,
  LIST_NONE,
  LIST_FIRST,
] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const NAMES = ["Wanamaker", "Remy", "Satin"];

function setup() {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...twoComradesObjects()], BLOB, {
    rf_comrades_site: FIRST_CALL_SITE,
    rf_comrades_units: UNITS_GLOBAL,
    rf_comrades_award_tail: TAIL,
    rf_two_comrades_owned: OWNED,
    rf_comrades_name_rows: NAME_ROWS,
    rf_comrades_list_y: LIST_Y,
    rf_comrades_help_y: HELP_Y,
    sceKernelDcacheWritebackAll: WRITEBACK,
    sceKernelIcacheInvalidateAll: INVALIDATE,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const frameHook = [{ hook: HOOK.questFrame, target: HUD_UPDATE }];
  const hooks = assembleHooks(HOOKS, BLOB, frameHook, undefined, undefined, [], CALLS);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const record = (i: number) => ROSTER + i * 0x70;
  const coming = () => [0, 1, 2].filter((i) => cpu.u8(record(i)) & 2);
  /** What the game's routines saw as the Comrade each time they ran. */
  const seen: Record<string, number[][]> = { spawn: [], coat: [], award: [], taught: [] };
  const printed: string[] = [];
  cpu.setU32(UNITS_GLOBAL, UNITS);
  let owned = true;
  cpu.native.set(OWNED, () => (owned ? 1 : 0));
  cpu.native.set(CALLS[SPAWN]!.target, () => {
    const unit = seen.spawn!.length === 0 ? FIRST : SECOND;
    assert.equal(cpu.u32(UNITS + 0x10), 0, "slot 1 is empty as a unit spawns");
    seen.spawn!.push(coming());
    cpu.setU32(UNITS + 0x10, unit);
    cpu.setU8(unit + 0x1e8, 12);
    cpu.setU8(unit + 0x1e4, 1);
    return 0;
  });
  cpu.native.set(CALLS[AWARD]!.target, () => (seen.award!.push(coming()), 0));
  cpu.native.set(TAIL, () => {
    // The tail's epilogue frees the frame the blob made.
    cpu.reg[29]! += 0x30;
    seen.award!.push(coming());
    return 0;
  });
  cpu.native.set(CALLS[COAT]!.target, () => (seen.coat!.push(coming()), 0));
  cpu.native.set(CALLS[TAUGHT]!.target, () => (seen.taught!.push([arg(1)]), 0));
  cpu.native.set(CALLS[PLATE_TEXT]!.target, () => (printed.push(cpu.string(arg(1))), 0));
  cpu.native.set(CALLS[PLATE]!.target, () => {
    // A call inside a call: on a stack of its own, the registers put back after.
    const registers = Int32Array.from(cpu.reg);
    cpu.reg[29]! -= 0x200;
    cpu.call(hooks.calls[PLATE_TEXT]!, [0, NAME]);
    cpu.reg.set(registers);
    return 0;
  });
  cpu.native.set(CALLS[LIST_INPUT]!.target, () => 0);
  cpu.native.set(CALLS[LIST_NAME]!.target, () => 0);
  cpu.setU32(HELP_Y, 0x2410003e);
  let flushes = 0;
  cpu.native.set(WRITEBACK, () => 0);
  cpu.native.set(INVALIDATE, () => (flushes++, 0));
  cpu.native.set(CALLS[LIST_DRAW]!.target, () => 0);
  const lines: [number, string][] = [];
  for (const print of [LIST_NONE, LIST_FIRST]) {
    cpu.native.set(CALLS[print]!.target, () => (lines.push([arg(2), cpu.string(arg(3))]), 0));
  }
  /** A frame's draw of the list: its layouts, then the name box's print. */
  const draw = (print = LIST_FIRST, text = "Wanamaker") => {
    lines.length = 0;
    cpu.call(hooks.calls[LIST_DRAW]!, [0]);
    cpu.write(NAME + 0x100, Buffer.from(`${text}\0`));
    cpu.call(hooks.calls[print]!, [0, 352, 32, NAME + 0x100]);
    const half = (a: number) => cpu.u8(a) | (cpu.u8(a + 1) << 8);
    return {
      rows: half(NAME_ROWS),
      list: half(LIST_Y),
      help: cpu.u32(HELP_Y) & 0xffff,
      lines: [...lines],
      flushes,
    };
  };
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  for (let i = 0; i < 3; i++) {
    cpu.setU8(record(i), 0x48);
    cpu.setU8(record(i) + 1, 0xba + i);
  }
  const frame = () => cpu.call(hooks.calls[LIST_INPUT]!, [0, 0, 0]);
  /** A frame of the list in which the game takes the pick of record `i`. */
  const pick = (i: number) => {
    frame();
    for (let k = 0; k < 3; k++) cpu.setU8(record(k), 0x48 | (k === i ? 2 : 0));
    cpu.write(NAME, Buffer.from(`${NAMES[i]}\0`));
    cpu.call(hooks.calls[LIST_NAME]!, [NAME, 0]);
    frame();
  };
  const refund = () => (owned = false);
  /** Records `a` and `b` trade places, as the Active Roster is rearranged. */
  const swap = (a: number, b: number) => {
    const bytes = (i: number) => [0, 1].map((k) => cpu.u8(record(i) + k));
    const [first, second] = [bytes(a), bytes(b)];
    for (const k of [0, 1]) {
      cpu.setU8(record(a) + k, second[k]!);
      cpu.setU8(record(b) + k, first[k]!);
    }
  };
  return { cpu, hooks, record, coming, pick, frame, seen, printed, refund, swap, draw };
}

test("the list keeps the Comrade picked before, and a third replaces the older", () => {
  const { cpu, record, coming, pick, frame } = setup();
  pick(0);
  assert.deepEqual(coming(), [0]);
  pick(1);
  assert.deepEqual(coming(), [0, 1]);
  assert.equal(cpu.string(NAME), "Wanamaker", "the save's name is the first one's");
  pick(2);
  assert.deepEqual(coming(), [1, 2]);
  assert.equal(cpu.string(NAME), "Remy");
  // Dismiss clears every bit, and none comes back.
  for (let k = 0; k < 3; k++) cpu.setU8(record(k), 0x48);
  frame();
  frame();
  assert.deepEqual(coming(), []);
  pick(0);
  assert.deepEqual(coming(), [0]);
});

test("a quest spawns, names and rewards both Comrades", () => {
  const { cpu, hooks, record, coming, pick, seen, printed } = setup();
  pick(0);
  pick(2);
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  assert.deepEqual(seen.spawn, [[0, 2], [2]]);
  assert.deepEqual([cpu.u32(UNITS + 0x10), cpu.u32(UNITS + 0x14)], [FIRST, SECOND]);
  assert.equal(cpu.u8(SECOND + 0x1e4), 2);
  for (const unit of [FIRST, SECOND]) cpu.call(hooks.calls[PLATE]!, [0, unit, 8, 0x38]);
  assert.deepEqual(printed, ["Wanamaker", "Satin"]);
  cpu.call(hooks.calls[AWARD]!, [0]);
  assert.deepEqual(seen.award, [[0, 2], [2]]);
  cpu.call(hooks.calls[TAUGHT]!, [0, record(0)]);
  assert.deepEqual(seen.taught, [[record(0)], [record(2)]]);
  assert.deepEqual(coming(), [0, 2]);
});

test("a Comrade keeps its name when the roster is rearranged", () => {
  const { cpu, hooks, pick, swap, printed } = setup();
  pick(0);
  pick(1);
  swap(0, 1);
  // Record 1 is Wanamaker now: a third replaces the older, then it's picked again.
  const names = [...NAMES];
  [NAMES[0], NAMES[1]] = [names[1]!, names[0]!];
  try {
    pick(2);
    pick(1);
  } finally {
    NAMES.splice(0, NAMES.length, ...names);
  }
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  for (const unit of [FIRST, SECOND]) cpu.call(hooks.calls[PLATE]!, [0, unit, 8, 0x38]);
  assert.deepEqual(printed, ["Wanamaker", "Satin"]);
});

test("only the quest's second unit takes the second record's coat", () => {
  const { cpu, hooks, pick, seen } = setup();
  pick(0);
  pick(1);
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  cpu.call(hooks.calls[COAT]!, [SECOND]);
  // The quest over, its slot emptied: another unit at that address is the game's.
  cpu.setU32(UNITS + 0x14, 0);
  cpu.call(hooks.calls[COAT]!, [SECOND]);
  assert.deepEqual(seen.coat, [[1], [0, 1]]);
});

test("an overlapping second Comrade is pushed toward the hunter, on the hunter's level", () => {
  const { cpu, hooks, pick } = setup();
  pick(0);
  pick(1);
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  const HUNTER = 0x090b3440;
  cpu.setU32(UNITS + 0xc, HUNTER);
  const bits = new DataView(new ArrayBuffer(4));
  const put = (unit: number, x: number, y: number, z: number) =>
    [x, y, z].forEach((v, k) => {
      bits.setFloat32(0, v, true);
      cpu.setU32(unit + 0x200 + k * 4, bits.getUint32(0, true));
    });
  const at = (unit: number) =>
    [0, 2].map((k) => {
      bits.setUint32(0, cpu.u32(unit + 0x200 + k * 4), true);
      return Math.round(bits.getFloat32(0, true));
    });
  put(FIRST, 1000, 0, 1000);
  put(SECOND, 1000, 0, 1000);
  put(HUNTER, 1000, 0, 400);
  const frame = () => cpu.call(hooks.stubs[0]!, [0]);
  frame();
  assert.deepEqual(at(SECOND), [1000, 995]);
  put(HUNTER, 1000, 500, 400);
  frame();
  assert.deepEqual(at(SECOND), [1000, 995]);
});

test("one Comrade is left to the game", () => {
  const { cpu, hooks, pick, seen } = setup();
  pick(1);
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  cpu.call(hooks.calls[AWARD]!, [0]);
  assert.deepEqual(seen.spawn, [[1]]);
  assert.deepEqual(seen.award, [[1]]);
  assert.equal(cpu.u32(UNITS + 0x14), 0);
});

test("without the perk the game takes its one Comrade", () => {
  const { cpu, hooks, pick, frame, coming, seen, refund } = setup();
  pick(0);
  pick(1);
  refund();
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  cpu.call(hooks.calls[AWARD]!, [0]);
  assert.deepEqual(seen.spawn, [[0, 1]]);
  assert.deepEqual(seen.award, [[0, 1]]);
  // The list leaves only the first marked.
  frame();
  assert.deepEqual(coming(), [0]);
  assert.equal(cpu.string(NAME), "Wanamaker");
  pick(2);
  assert.deepEqual(coming(), [2]);
});

test("the list's name box has a line for each, over windows moved down", () => {
  const { cpu, pick, draw, refund, record } = setup();
  for (let k = 0; k < 3; k++) cpu.setU8(record(k), 0x48);
  assert.deepEqual(draw(LIST_NONE, "- - - -").lines, [
    [32, "- - - -"],
    [48, "- - - -"],
  ]);
  pick(0);
  assert.deepEqual(draw().lines, [[32, "Wanamaker"]]);
  pick(2);
  const owned = draw();
  assert.deepEqual([owned.rows, owned.list, owned.help], [2, 118, 78]);
  assert.deepEqual(owned.lines, [
    [32, "Wanamaker"],
    [48, "Satin"],
  ]);
  assert.equal(owned.flushes, 1, "the caches are flushed only as the instruction changes");
  refund();
  const without = draw();
  assert.deepEqual([without.rows, without.list, without.help], [1, 102, 62]);
  assert.deepEqual(without.lines, [[32, "Wanamaker"]]);
});

const PSP = "/Applications/Games/PSP/";
/** The EU disc: `MHFU_DISC`, or the one the extract cache was unpacked from, or the usual place. */
function euDisc(): string {
  if (process.env.MHFU_DISC) return process.env.MHFU_DISC;
  const manifest = new URL("../../mhfu-extract/.cache/mhfu/manifest.json", import.meta.url);
  if (existsSync(manifest)) {
    const { isoPath } = JSON.parse(readFileSync(manifest, "utf8")) as { isoPath?: string };
    if (isoPath && /Europe|ULES/i.test(isoPath)) return isoPath;
  }
  return PSP + "Monster Hunter Freedom Unite (Europe) (En,Fr,De,Es,It).iso";
}
const DISCS = {
  EU: euDisc(),
  US: PSP + "Monster Hunter Freedom Unite (USA) (En,Fr,De,Es,It).iso",
  JP: PSP + "Monster Hunter Portable 2nd G (Japan, Asia).iso",
  FUC: PSP + "Monster Hunter Portable 2nd G_FUC.iso",
};
/** The quest end's call of the Comrade's despawn, and the despawn, per disc. */
const DESPAWNS = {
  EU: [0x09a61d6c, 0x088dc8dc],
  US: [0x09a61e6c, 0x088dc8dc],
  JP: [0x09a5d0dc, 0x088df224],
  FUC: [0x09a5d0dc, 0x088df224],
} as const;

const loadDisc = async (path: string) => {
  const source = new OverlaySource(memorySource(readFileSync(path)));
  return loadGame(source, new PatchableImage(source).iso);
};

for (const [name, path] of Object.entries(DISCS) as [keyof typeof DISCS, string][]) {
  test(
    `${name}: the quest end's Comrade despawn is found`,
    { skip: !existsSync(path) },
    async () => {
      const game = await loadDisc(path);
      const found = findComradeDespawn(game);
      assert.deepEqual(found && [found.call, found.target], [...DESPAWNS[name]]);
      assert.equal(found!.overlay, game.gameTask);
    },
  );
}

/** EU's despawn, its first words (DESPAWN_SIGNATURE unmasked). */
const DESPAWN_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x8c900010, 0x00808821, 0x0e236d27, 0x02002821,
  0x02202021, 0x02002821, 0x0e2371db, 0xae200010, 0x3c0208a6, 0x8e0501c4, 0x8e0401c8, 0x14a0000d,
];
const EBOOT_VADDR = 0x08804000;
const EBOOT_CODE = 0x100;
const DESPAWN_AT = EBOOT_VADDR + 0x800;
const TASK_BASE = 0x09a00000;
const QUEST_END = TASK_BASE + 0x200;

/** An EBOOT with `code` at DESPAWN_AT and a game_task with a `jal` to it at each of `calls`. */
function despawnGame(
  code: readonly number[] = DESPAWN_CODE,
  calls: readonly number[] = [QUEST_END],
) {
  const eboot = Buffer.alloc(EBOOT_CODE + 0x1000);
  eboot.writeUInt32LE(0x464c457f, 0);
  eboot.writeUInt32LE(0x34, 0x1c); // program headers
  eboot.writeUInt16LE(1, 0x2c);
  eboot.writeUInt32LE(1, 0x34); // PT_LOAD
  eboot.writeUInt32LE(EBOOT_CODE, 0x38);
  eboot.writeUInt32LE(EBOOT_VADDR, 0x3c);
  eboot.writeUInt32LE(0x1000, 0x44);
  code.forEach((w, k) =>
    eboot.writeUInt32LE(w >>> 0, EBOOT_CODE + DESPAWN_AT - EBOOT_VADDR + k * 4),
  );
  const ovl = Buffer.alloc(0x400);
  ovl.write("MWo3", 0, "latin1");
  ovl.writeUInt32LE(TASK_BASE, 0x08);
  ovl.writeUInt32LE(TASK_BASE + ovl.length, 0x1c);
  ovl.write("game_task.ovl", 0x20, "latin1");
  for (const at of calls) ovl.writeUInt32LE(jalTo(DESPAWN_AT), at - TASK_BASE);
  return { eboot, gameTask: { index: 1, ovl: parseOvl(ovl) } };
}

test("the Comrade despawn's call is found where the code matches", () => {
  const game = despawnGame();
  const found = findComradeDespawn(game);
  assert.deepEqual(found, { call: QUEST_END, target: DESPAWN_AT, overlay: game.gameTask });
});

test("the Comrade despawn isn't found on code that doesn't match", () => {
  const { gameTask } = despawnGame();
  assert.equal(findComradeDespawn({ eboot: null as never, gameTask }), null, "no EBOOT");
  assert.equal(findComradeDespawn({ eboot: Buffer.alloc(0x40), gameTask }), null, "no code in it");
  const other = DESPAWN_CODE.map((w, k) => (k === 5 ? 0x00a08821 : w));
  assert.equal(findComradeDespawn(despawnGame(other)), null, "another routine");
  // `lw $s0, 0x14($a0)`: slot 2's.
  const slot2 = DESPAWN_CODE.map((w, k) => (k === 4 ? 0x8c900014 : w));
  assert.equal(findComradeDespawn(despawnGame(slot2)), null, "another slot");
  assert.equal(findComradeDespawn(despawnGame(DESPAWN_CODE, [])), null, "no call");
  // Two calls: which is the quest end's isn't known.
  assert.equal(findComradeDespawn(despawnGame(DESPAWN_CODE, [QUEST_END, QUEST_END + 0x40])), null);
});
