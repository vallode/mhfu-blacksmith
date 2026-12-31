import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { jalTo } from "../src/patches/mips.js";
import {
  findComradeDespawn,
  prepareTwoComrades,
  twoComradesObjects,
  findComradePlate,
} from "../src/patches/two-comrades.js";
import { BLOB, SAVE, bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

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
const CALLS = Array.from({ length: 19 }, (_, k) => ({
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
  INFO,
  INFO_MARK,
  HORN_HEAL,
  HORN_BIG_HEAL,
  HORN_DEMON,
  HORN_ARMOR,
  HORN_CURE,
  TOWN,
] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const NAMES = ["Wanamaker", "Remy", "Satin"];
/** The save's one coloration, after its one name. */
const COLOR = NAME + 20;
const TOWN_OBJECT = 0x09b28040;
const GAME_TASK = 0x09a5f200;
const COLOR_TEXT = 0x09b28028;
const GLOW = 0x09b28030;
const HEAL = 0x09b28038;
const VTABLE = 0x09b32000;
const COLORS = 0x09b05480;
const COLOR_NAMES = ["Blk & Wht", "Black", "Tea Felyne"];
const COLOR_STRINGS = 0x09b31000;

function setup() {
  const originals = [{ hook: HOOK.questFrame, target: HUD_UPDATE }];
  const h = bootBlob({
    objects: twoComradesObjects(),
    hooks: { originals, calls: CALLS },
    externs: {
      rf_comrades_site: FIRST_CALL_SITE,
      rf_comrades_units: UNITS_GLOBAL,
      rf_comrades_award_tail: TAIL,
      rf_two_comrades_owned: OWNED,
      rf_game_task: GAME_TASK,
      rf_comrades_color_text: COLOR_TEXT,
      rf_comrades_colors: COLORS,
      rf_comrades_effect: GLOW,
      rf_comrades_town: CALLS[TOWN]!.target,
      rf_comrades_name_rows: NAME_ROWS,
      rf_comrades_list_y: LIST_Y,
      rf_comrades_help_y: HELP_Y,
      sceKernelDcacheWritebackAll: WRITEBACK,
      sceKernelIcacheInvalidateAll: INVALIDATE,
    },
  });
  const { cpu, blob } = h;
  const hooks = h.hooks!;
  cpu.native.set(HUD_UPDATE, () => 0);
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
  // Town's messages: record i's coloration is number i, message 100 + i.
  COLOR_NAMES.forEach((text, i) => {
    cpu.setU8(COLORS + i * 2, 100 + i);
    cpu.write(COLOR_STRINGS + i * 0x20, Buffer.from(`${text}\0`));
  });
  const lookups: number[] = [];
  cpu.native.set(COLOR_TEXT, () => {
    lookups.push(arg(1));
    return COLOR_STRINGS + (arg(1) - 100) * 0x20;
  });
  /** What each page of Comrade Info was drawn with. */
  const pages: {
    x: number;
    mark: number;
    record: number;
    name: string;
    color: string;
    unit: number;
  }[] = [];
  let mark = 0;
  cpu.native.set(CALLS[INFO_MARK]!.target, () => ((mark = arg(1)), 0));
  cpu.native.set(CALLS[INFO]!.target, () => {
    const [x, r] = [arg(1), arg(3)];
    const registers = Int32Array.from(cpu.reg);
    cpu.reg[29]! -= 0x200;
    cpu.call(hooks.calls[INFO_MARK]!, [0, 0x9a, 16, 76]);
    cpu.reg.set(registers);
    pages.push({
      x,
      mark,
      record: (r - ROSTER) / 0x70,
      name: cpu.string(NAME),
      color: cpu.string(COLOR),
      unit: cpu.u32(UNITS + 0x10),
    });
    return 0;
  });
  /** Comrade Info, as the game draws it: for the first Comrade coming along. */
  const info = () => {
    pages.length = 0;
    cpu.call(hooks.calls[INFO]!, [0, 16, 2, record(coming()[0]!)]);
    return [...pages];
  };
  /** A frame of the town, whose state is 0 with the hunter free. */
  cpu.native.set(CALLS[TOWN]!.target, () => 0);
  const town = (state = 0) => {
    cpu.setU32(TOWN_OBJECT, state);
    cpu.call(hooks.calls[TOWN]!, [TOWN_OBJECT]);
  };
  const quest = () => cpu.write(GAME_TASK + 0x20, Buffer.from("game_task.ovl\0"));
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  for (let i = 0; i < 3; i++) {
    cpu.setU8(record(i), 0x48);
    cpu.setU8(record(i) + 1, 0xba + i);
    cpu.setU8(record(i) + 2, i);
  }
  const frame = () => cpu.call(hooks.calls[LIST_INPUT]!, [0, 0, 0]);
  /** A frame of the list in which the game takes the pick of record `i`. */
  const pick = (i: number) => {
    frame();
    for (let k = 0; k < 3; k++) cpu.setU8(record(k), 0x48 | (k === i ? 2 : 0));
    cpu.write(NAME, Buffer.from(`${NAMES[i]}\0`));
    cpu.write(COLOR, Buffer.from(`${COLOR_NAMES[i]}\0`));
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
  return {
    cpu,
    hooks,
    record,
    coming,
    pick,
    frame,
    seen,
    printed,
    refund,
    swap,
    draw,
    info,
    town,
    quest,
    lookups,
  };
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

/** Two Comrades on a quest, in area 1, and what a horn gives the one that doesn't play it. */
function duet() {
  const s = setup();
  const { cpu, hooks, pick } = s;
  pick(0);
  pick(1);
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  const given: string[] = [];
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const who = () => (arg(0) === FIRST ? "first" : "second");
  cpu.setU32(VTABLE + 0x68, HEAL);
  cpu.native.set(HEAL, () => (given.push(`${who()} healed ${arg(1)}`), 0));
  cpu.native.set(GLOW, () => (given.push(`${who()} glow ${arg(2)}`), 0));
  for (const unit of [FIRST, SECOND]) {
    cpu.setU32(unit, VTABLE);
    cpu.setU8(unit + 0x29a, 1);
    cpu.setU8(unit + 0x2e4, 50);
  }
  /** A frame of `unit`'s horn, whose step goes from `from` to `to`. */
  const play = (horn: number, unit: number, from = 1, to = 2) => {
    given.length = 0;
    cpu.setU8(unit + 0x120c, from);
    cpu.native.set(CALLS[horn]!.target, () => (cpu.setU8(unit + 0x120c, to), 0));
    cpu.call(hooks.calls[horn]!, [unit, horn === HORN_BIG_HEAL ? 1 : 0]);
    assert.equal(cpu.u8(unit + 0x120c), to, "the game's own song ran");
    return [...given];
  };
  const half = (a: number) => cpu.u8(a) | (cpu.u8(a + 1) << 8);
  return { ...s, play, half };
}

test("a Comrade's horn helps the other Comrade, either way round", () => {
  const { cpu, play, half } = duet();
  assert.deepEqual(play(HORN_HEAL, FIRST), ["second healed 20", "second glow 0"]);
  assert.deepEqual(play(HORN_BIG_HEAL, SECOND), ["first healed 40", "first glow 0"]);
  assert.deepEqual(play(HORN_DEMON, FIRST), ["second glow 2"]);
  assert.deepEqual([cpu.u8(SECOND + 0x3d4), half(SECOND + 0x3d6)], [10, 5400]);
  assert.equal(cpu.u8(FIRST + 0x3d4), 0, "the player's is the game's to give");

  cpu.setU8(SECOND + 0x110e, 9);
  assert.deepEqual(play(HORN_ARMOR, FIRST), ["second glow 3"]);
  assert.deepEqual(
    [half(SECOND + 0x110e), cpu.u8(SECOND + 0x3d8)],
    [0, 0],
    "clears a defense down",
  );
  play(HORN_ARMOR, FIRST);
  assert.deepEqual([cpu.u8(SECOND + 0x3d8), half(SECOND + 0x3da)], [40, 5400]);

  cpu.setU8(FIRST + 0x388, 50);
  cpu.setU32(FIRST + 0x111c, 0x8001);
  assert.deepEqual(play(HORN_CURE, SECOND), ["first glow 1"]);
  assert.deepEqual([half(FIRST + 0x388), cpu.u32(FIRST + 0x111c)], [0, 1]);
});

test("a Comrade's horn reaches the other only as it sounds, in its area, and not underground or beaten", () => {
  const { cpu, play } = duet();
  assert.deepEqual(play(HORN_HEAL, FIRST, 0, 1), []);
  assert.deepEqual(play(HORN_HEAL, FIRST, 1, 1), []);
  assert.deepEqual(play(HORN_HEAL, FIRST, 2, 2), []);
  cpu.setU8(SECOND + 0x29a, 2);
  assert.deepEqual(play(HORN_HEAL, FIRST), []);
  cpu.setU8(SECOND + 0x29a, 1);
  cpu.setU32(SECOND + 0x111c, 0x400);
  assert.deepEqual(play(HORN_HEAL, FIRST), []);
  cpu.setU32(SECOND + 0x111c, 0);
  assert.equal(play(HORN_HEAL, FIRST).length, 2);
  cpu.setU8(SECOND + 0x2e4, 0);
  assert.deepEqual(play(HORN_HEAL, FIRST), [], "beaten, it still goes down");
  cpu.setU8(SECOND + 0x2e4, 50);
  cpu.setU32(UNITS + 0x14, 0);
  assert.deepEqual(play(HORN_HEAL, FIRST), [], "alone");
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

test("Comrade Info has a page for each, side by side, with its own name, coloration and unit", () => {
  const { cpu, hooks, pick, info, town, quest } = setup();
  pick(0);
  pick(1);
  assert.equal(cpu.string(COLOR), "Black", "the game's pick writes its own");
  town();
  assert.deepEqual([cpu.string(NAME), cpu.string(COLOR)], ["Wanamaker", "Blk & Wht"]);
  quest();
  cpu.call(hooks.calls[SPAWN]!, [UNITS]);
  assert.deepEqual(info(), [
    { x: 16, mark: 0x9a, record: 0, name: "Wanamaker", color: "Blk & Wht", unit: FIRST },
    { x: 240, mark: 0x9a + 224, record: 1, name: "Remy", color: "Black", unit: SECOND },
  ]);
  assert.deepEqual([cpu.string(NAME), cpu.string(COLOR)], ["Wanamaker", "Blk & Wht"], "put back");
  assert.deepEqual([cpu.u32(UNITS + 0x10), cpu.u32(UNITS + 0x14)], [FIRST, SECOND]);
});

test("Comrade Info in town isn't another hunter's in the Comrade's slot", () => {
  const { cpu, pick, info } = setup();
  const units = () => info().map((p) => p.unit);
  const HUNTER = 0x090b3440;
  cpu.setU32(UNITS + 0x10, HUNTER);
  pick(0);
  assert.deepEqual(units(), [0], "nor with one Comrade");
  assert.equal(cpu.u32(UNITS + 0x10), HUNTER);
  pick(1);
  assert.deepEqual(units(), [0, 0]);
  assert.equal(cpu.u32(UNITS + 0x10), HUNTER);
});

test("Comrade Info keeps this hunter's own unit, whose skills count, in the slot", () => {
  const { cpu, pick, info, quest } = setup();
  const units = () => info().map((p) => p.unit);
  const HUNTER = 0x090b3440;
  cpu.setU32(UNITS + 0x10, HUNTER);
  cpu.setU32(SAVE + 0x28, 1); // the second in a hall
  pick(0);
  assert.deepEqual(units(), [HUNTER]);
  pick(1);
  assert.deepEqual(units(), [HUNTER, HUNTER]);
  quest();
  assert.deepEqual(units(), [HUNTER, HUNTER]);
});

test("Comrade Info in a quest the second isn't in draws it from its record", () => {
  const { cpu, pick, info, quest } = setup();
  pick(0);
  pick(1);
  quest();
  cpu.setU32(UNITS + 0x10, FIRST);
  assert.deepEqual(
    info().map((p) => p.unit),
    [FIRST, 0],
  );
  assert.equal(cpu.u32(UNITS + 0x10), FIRST);
  cpu.setU32(UNITS_GLOBAL, 0);
  assert.equal(info().length, 2, "no units at all");
});

test("colorations are read once the hunter is free in town, and again as those coming change", () => {
  const { cpu, record, info, town, swap, frame, lookups } = setup();
  for (const i of [0, 1]) cpu.setU8(record(i), 0x4a);
  cpu.write(COLOR, Buffer.from("Black\0"));
  const colors = () => info().map((p) => p.color);
  assert.deepEqual(colors(), ["- - - -", "- - - -"], "the save's may be either's");
  town(1);
  assert.deepEqual(lookups, [], "the town's text may not be read in yet");
  town();
  town();
  assert.deepEqual(lookups, [100, 101], "each once");
  assert.deepEqual(colors(), ["Blk & Wht", "Black"]);
  // The roster rearranged, away from the Comrade list.
  swap(0, 1);
  cpu.setU8(record(0) + 2, 1);
  cpu.setU8(record(1) + 2, 0);
  town();
  assert.deepEqual(colors(), ["Black", "Blk & Wht"]);
  lookups.length = 0;
  frame();
  town();
  assert.deepEqual(lookups, [101, 100], "and after the list, where a pick writes the save's");
});

test("a Comrade with no coloration has dashes", () => {
  const { cpu, pick, info, town, record } = setup();
  cpu.setU8(record(1) + 2, 0xff);
  town();
  pick(0);
  pick(1);
  town();
  assert.deepEqual(
    info().map((p) => p.color),
    ["Blk & Wht", "- - - -"],
  );
  // Nor is the first one's the second's, which the game's pick left in the save.
  cpu.setU8(record(0) + 2, 0xff);
  cpu.setU8(record(1) + 2, 1);
  cpu.write(COLOR, Buffer.from("Black\0"));
  town();
  assert.deepEqual(
    info().map((p) => p.color),
    ["- - - -", "Black"],
  );
});

test("the save's name is the first one's after the first leaves the roster", () => {
  const { cpu, pick, town, swap, record } = setup();
  pick(0);
  pick(1);
  town();
  // Out of the Active Roster, away from the Comrade list; both of one coloration.
  cpu.setU8(record(1) + 2, 0);
  town();
  swap(0, 2);
  cpu.setU8(record(0), 0x48);
  town();
  assert.deepEqual([cpu.string(NAME), cpu.string(COLOR)], ["Remy", "Blk & Wht"]);
});

test("back to one Comrade, the save's coloration is its own", () => {
  const { cpu, pick, frame, refund, town } = setup();
  pick(0);
  pick(1);
  refund();
  frame();
  town();
  assert.deepEqual([cpu.string(NAME), cpu.string(COLOR)], ["Wanamaker", "Blk & Wht"]);
});

test("Comrade Info is the game's with one Comrade, or without the perk", () => {
  const { cpu, pick, info, quest, refund } = setup();
  pick(1);
  assert.deepEqual(
    info().map((p) => [p.x, p.mark, p.record]),
    [[16, 0x9a, 1]],
  );
  quest();
  cpu.setU32(UNITS + 0x10, FIRST);
  assert.equal(info()[0]!.unit, FIRST);
  pick(2);
  assert.equal(info().length, 2);
  refund();
  assert.equal(info().length, 1);
});

const DISCS = {
  EU: realDisc("EU"),
  US: realDisc("US"),
  JP: realDisc("JP"),
  FUC: realDisc("FUC"),
};
/** The quest end's call of the Comrade's despawn, and the despawn, per disc. */
const DESPAWNS = {
  EU: [0x09a61d6c, 0x088dc8dc],
  US: [0x09a61e6c, 0x088dc8dc],
  JP: [0x09a5d0dc, 0x088df224],
  FUC: [0x09a5d0dc, 0x088df224],
} as const;

const loadDisc = async (path: string) => {
  const source = openDisc(path);
  return loadGame(source, new PatchableImage(source).iso);
};

for (const [name, disc] of Object.entries(DISCS) as [
  keyof typeof DISCS,
  ReturnType<typeof realDisc>,
][]) {
  test(`${name}: the quest end's Comrade despawn is found`, { skip: disc.skip }, async () => {
    const game = await loadDisc(disc.path);
    const found = findComradeDespawn(game);
    assert.deepEqual(found && [found.call, found.target], [...DESPAWNS[name]]);
    assert.equal(found!.overlay, game.gameTask);
  });
}

/** Comrade Info's page and its paw mark's call, town's coloration lookup and its frame, per disc. */
const INFOS = {
  EU: [0x08833290, 0x08833444, 0x09a7b790, 0x09b05480, 0x09a7a578],
  US: [0x08833290, 0x08833444, 0x09a7b890, 0x09b05580, 0x09a7a678],
  JP: [0x088333c4, 0x08833534, 0x09a769c8, 0x09b001c0, 0x09a75800],
  FUC: [0x088333c4, 0x08833534, 0x09a769c8, 0x09b001c0, 0x09a75800],
} as const;

for (const [name, disc] of Object.entries(DISCS) as [
  keyof typeof DISCS,
  ReturnType<typeof realDisc>,
][]) {
  test(`${name}: Comrade Info is found`, { skip: disc.skip }, async () => {
    const found = prepareTwoComrades(await loadDisc(disc.path));
    assert.ok(typeof found !== "string", String(found));
    const { calls, externs } = found;
    assert.deepEqual(
      [
        calls[INFO]!.target,
        calls[INFO_MARK]!.call,
        externs.rf_comrades_color_text,
        externs.rf_comrades_colors,
        found.town.target,
      ],
      [...INFOS[name]],
    );
  });
}

/** The horns' songs, in the blob's order, and the glow they give, per disc. */
const HORNS = {
  EU: [0x09a79b00, 0x09a79b00, 0x09a79cd0, 0x09a79e28, 0x09a7a0e8, 0x09c60ca0],
  US: [0x09a79c00, 0x09a79c00, 0x09a79dd0, 0x09a79f28, 0x09a7a1e8, 0x09c60da0],
  JP: [0x09a74e00, 0x09a74e00, 0x09a74fd0, 0x09a75128, 0x09a753e8, 0x09c5bc90],
  FUC: [0x09a74e00, 0x09a74e00, 0x09a74fd0, 0x09a75128, 0x09a753e8, 0x09c5bc90],
} as const;

for (const [name, disc] of Object.entries(DISCS) as [
  keyof typeof DISCS,
  ReturnType<typeof realDisc>,
][]) {
  test(`${name}: the Comrade's horns are found`, { skip: disc.skip }, async () => {
    const found = prepareTwoComrades(await loadDisc(disc.path));
    assert.ok(typeof found !== "string", String(found));
    const horns = found.calls.slice(HORN_HEAL, HORN_CURE + 1).map((c) => c.target);
    assert.deepEqual([...horns, found.externs.rf_comrades_effect], [...HORNS[name]]);
  });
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

for (const [name, disc] of Object.entries(DISCS) as [
  keyof typeof DISCS,
  ReturnType<typeof realDisc>,
][]) {
  test(`${name}: what a Comrade's quest name plate fits`, { skip: disc.skip }, async () => {
    const found = findComradePlate((await loadDisc(disc.path)).eboot!);
    assert.ok(typeof found !== "string", String(found));
    const japanese = name === "JP" || name === "FUC";
    assert.deepEqual([found.text, found.columns], japanese ? [0x08841e28, 14] : [0x08841df8, 11]);
  });
}
