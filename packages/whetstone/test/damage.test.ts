import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { damageObjects, MODE } from "../src/patches/damage.js";
import { HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { lightSensitivityObjects } from "../src/patches/light-sensitivity.js";
import { HUD_SIZES, ratioObjects } from "../src/patches/ratio.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const HUD_UPDATE = 0x0883f270;
const GAUGES = 0x088405e4;
const STATUS_BUILDUP = 0x09c44f08;
const HUD = 0x09a04ba0;
const HUNTER = 0x090b3440;
const OTHER_HUNTER = 0x090b8000;
const MONSTER = 0x090bd2e0;
const ATTACK = 0x090c0000;
const HITBOX = 0x090c1000;
const ZONE = 0x090c2000;
const PRINTER = 0x08b10000;
const CAMERA = 0x08b20000;
const EXTERNS = {
  rf_game_task: 0x09a5f200,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_camera: 0x089cbbe4,
  rf_project: 0x08814674,
  rf_joint_pos: 0x08865f24,
};
const JOINT = 3;
const PART = 2;

const f32 = (value: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value);
  return b.readUInt32LE();
};

interface Print {
  x: number;
  y: number;
  /** With the printer's colour, as the code for it. */
  text: string;
  /** The glyphs' height and width. */
  size: number;
  width: number;
  layer: number;
}

/** The printer's queue for layer 0, what the HUD's call to the panel passes the blob, and its site. */
const TEXTS = 0x08b30000;
const PANEL = 0x08b40000;
const PIN_SITE = 8;

/**
 * The blob, the hooks and a quest with a monster in a CPU; `light` links light sensitivity, off 1 or on 2.
 * With a HUD `size`, the hook runs inside the panel's call, and what's printed is as the call leaves it queued.
 */
function quest(mode: number, light = 0, size?: number) {
  const objects = [...decodeObjects(RUNTIME_OBJECTS), ...damageObjects()];
  if (light) objects.push(...lightSensitivityObjects());
  if (size !== undefined) objects.push(...ratioObjects());
  const blob = linkBlob(objects, BLOB, {
    ...EXTERNS,
    ...(size !== undefined && {
      rf_ratio_sound: 0x08884f74,
      rf_ratio_pins: PIN_SITE,
      rf_ratio_edges: 2,
      rf_minimap_size: 1,
      rf_hud_size: size + 1,
    }),
    rf_damage_mode: mode,
    ...(light && { rf_light_sensitivity: light }),
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [
      { hook: HOOK.questFrame, target: HUD_UPDATE },
      { hook: HOOK.hud, target: GAUGES },
    ],
    undefined,
    STATUS_BUILDUP,
  );
  cpu.load(HOOKS, hooks.code);

  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const float = (at: number) => cpu.bytes(at, 4).readFloatLE();
  cpu.native.set(HUD_UPDATE, () => 0x1234);
  cpu.native.set(GAUGES, () => 0x5678);
  cpu.native.set(STATUS_BUILDUP, () => {
    assert.deepEqual([arg(0), arg(1)], [MONSTER, ATTACK], "the call keeps its arguments");
    return 0x77;
  });
  // A joint sits 10 units along x per joint number; the screen is the world, flipped in y.
  cpu.native.set(EXTERNS.rf_joint_pos, () => {
    cpu.load(arg(1), [f32(arg(2) * 10), f32(20), f32(0)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_project, () => {
    assert.equal(arg(0), CAMERA);
    assert.equal(arg(1) & 15, 0, "the out vector is 16-aligned");
    assert.equal(arg(2) & 15, 0, "the in vector is 16-aligned");
    const [x, y] = [float(arg(2)), float(arg(2) + 4)];
    cpu.load(arg(1), [f32(240 + x), f32(136 - y), f32(0.5), f32(1)]);
    return 0;
  });
  const prints: Print[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(arg(0), PRINTER);
    assert.equal(cpu.string(arg(3)), "%s");
    const text = cpu.string(cpu.reg[8]! >>> 0);
    assert.ok(!text.includes("~"), "the printer's colour, not a code, which costs a run");
    if (size !== undefined) {
      const at = TEXTS + prints.length * 12;
      cpu.setU16(at, arg(1));
      cpu.setU16(at + 2, arg(2));
      [0x12c, 0x12d].forEach((k, n) => cpu.setU8(at + 4 + n, cpu.u8(PRINTER + k)));
      cpu.setU8(PRINTER + 0x134, prints.length + 1);
    }
    prints.push({
      x: arg(1),
      y: arg(2),
      text: `~C${String(cpu.u8(PRINTER + 0x12e)).padStart(2, "0")}${text}`,
      size: cpu.u8(PRINTER + 0x12d),
      width: cpu.u8(PRINTER + 0x12c),
      layer: cpu.u8(PRINTER + 0x12f),
    });
    return 0;
  });
  cpu.write(EXTERNS.rf_game_task + 0x20, Buffer.from("game_task\0"));
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_camera, CAMERA);
  cpu.setU8(PRINTER + 0x12c, 14);
  cpu.setU8(PRINTER + 0x12d, 14);
  cpu.setU8(PRINTER + 0x15f, 16);
  cpu.setU8(PRINTER + 0x12f, 3);
  cpu.setU8(PRINTER + 0x12e, 5);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(HUD + 0x1230, 90000);
  cpu.setU16(MONSTER + 0x2e4, 1000);
  cpu.setU32(MONSTER + 0x384, f32(1));
  cpu.setU16(HITBOX, JOINT);
  cpu.setU16(HITBOX + 6, 8 + PART); // only the low three bits are the part
  const acc = () => (cpu.u16(MONSTER + 0x3b8 + PART * 2) << 16) >> 16;
  /**
   * A hit as the game's hit function makes it: it has added the damage to
   * the part's, and calls the status buildup with its registers set.
   */
  const hit = (
    damage: number,
    o: {
      quality?: number;
      element?: number;
      flags?: number;
      shot?: number;
      by?: number;
      /** Affinity's roll, the attack's `+0x2B`: 0x80 a critical, 0x40 a negative one. */
      crit?: number;
    } = {},
  ) => {
    cpu.setU16(MONSTER + 0x3b8 + PART * 2, damage);
    cpu.setU8(ATTACK + 0x74, o.quality ?? 1);
    cpu.setU8(ATTACK + 0x2b, o.crit ?? 0);
    cpu.setU16(ATTACK + 0x28, o.flags ?? 0);
    cpu.setU8(ZONE + 3, o.shot ?? 0);
    const regs: [number, number][] = [
      [16, ZONE],
      [17, damage],
      [18, HITBOX],
      [19, MONSTER],
      [20, o.by ?? HUNTER],
      [21, ATTACK],
    ];
    for (const [r, v] of regs) cpu.reg[r] = v;
    cpu.fbits[26] = f32(o.element ?? 0);
    const sp = cpu.reg[29];
    assert.equal(cpu.call(hooks.hit!, [MONSTER, ATTACK]), 0x77, "the call's result is passed back");
    assert.equal(cpu.reg[29], sp, "the stack is as it was");
    for (const [r, v] of regs) assert.equal(cpu.reg[r], v, "saved registers are kept");
    return acc();
  };
  /** A frame, `ticks` of the quest clock on: the quest frame, then the HUD. */
  const frame = (ticks = 1) => {
    cpu.setU32(HUD + 0x1230, cpu.u32(HUD + 0x1230) - ticks);
    prints.length = 0;
    cpu.call(hooks.stubs[0]!, [HUD]);
    if (size === undefined) {
      assert.equal(cpu.call(hooks.stubs[1]!, [HUD]), 0x5678);
    } else {
      cpu.setU8(PRINTER + 0x134, 0);
      cpu.setU32(PRINTER + 0x140, TEXTS);
      cpu.load(PANEL, [HUD, 0, 0, 0, 0, 0, PIN_SITE, hooks.stubs[1]!, 0]);
      cpu.call(blob.symbols.get("rf_hook8")!, [PANEL]);
      assert.equal(cpu.u32(PANEL + 32), 1, "the blob made the call");
      prints.forEach((p, k) => {
        const at = TEXTS + k * 12;
        p.x = (cpu.u16(at) << 16) >> 16;
        p.y = (cpu.u16(at + 2) << 16) >> 16;
        p.width = cpu.u8(at + 4);
        p.size = cpu.u8(at + 5);
      });
    }
    assert.deepEqual(
      [0x12c, 0x12d, 0x15f, 0x12f, 0x12e].map((k) => cpu.u8(PRINTER + k)),
      [14, 14, 16, 3, 5],
      "the printer is put back",
    );
    // Each number is four prints: its shadow twice, then itself twice (bold). A spark is one.
    const spark = (p: Print) => p.text.endsWith("+");
    return [
      ...prints.filter((p) => !spark(p)).filter((_, k) => k % 4 === 2),
      ...prints.filter(spark),
    ].map((p) => ({ ...p }));
  };
  cpu.call(blob.symbols.get("rf_init")!, [0, 0x09999c60, BLOB]);
  frame();
  /** With ratio.c: camera.c's factor on the aspect, as it passes it. */
  const ratio = (factor: number) => {
    cpu.f[12] = factor;
    cpu.call(blob.symbols.get("rf_ratio_set")!, []);
  };
  return { cpu, hit, frame, prints, ratio };
}

test("a hit pops its damage at the joint it struck, big, then settling and rising", () => {
  const q = quest(MODE.total);
  q.hit(40);
  const [first] = q.frame(0);
  // The joint is at (30, 20): on screen at 270, 116, less the pop's spread and
  // rise, and half the text (two digits, each half a glyph 29 wide).
  assert.deepEqual(first, { x: 248, y: 85, text: "~C1840", size: 26, width: 29, layer: 0 });
  const sizes = [first!.size];
  const ys = [first!.y];
  for (let k = 0; k < 5; k++) {
    const [p] = q.frame();
    sizes.push(p!.size);
    ys.push(p!.y);
  }
  assert.deepEqual(sizes, [26, 23, 20, 17, 14, 14], "it settles to its size");
  assert.ok(
    ys.every((y, k) => k === 0 || y + sizes[k]! / 2 < ys[k - 1]! + sizes[k - 1]! / 2),
    "and rises",
  );
  let frames = 5;
  while (q.frame().length) frames++;
  assert.equal(frames, 35, "it's gone after its life");
});

test("on a smaller HUD the numbers keep their size and place", () => {
  const pops = (size?: number) => {
    const q = quest(MODE.split, 0, size);
    q.hit(50, { element: 12.7, flags: 0x10 });
    return [q.frame(0), q.frame(3), q.frame(10)];
  };
  const alone = pops();
  assert.equal(alone[1]!.length, 2);
  for (const [k, size] of HUD_SIZES.entries()) assert.deepEqual(pops(k), alone, `${size}%`);
});

test("weak points are orange; the defense multiplier scales what's shown", () => {
  const q = quest(MODE.total);
  q.cpu.setU32(MONSTER + 0x384, 0x3f400000); // 0.75
  q.hit(40, { quality: 3 });
  q.hit(40, { quality: 0, shot: 45 }); // a shot at a part whose shot hitzone is 45
  q.hit(40, { quality: 0, shot: 44 });
  assert.deepEqual(
    q.frame(3).map((p) => p.text),
    ["~C1130", "~C1130", "~C0030"],
  );
});

test("split, the element's share is a second, smaller number in its colour", () => {
  const q = quest(MODE.split);
  q.hit(50, { element: 12.7, flags: 0x10 }); // fire
  q.hit(50, { element: 12.7, flags: 0x80 | 1 }); // ice, with poison
  const prints = q.frame(3);
  assert.deepEqual(
    prints.map((p) => p.text),
    ["~C0038", "~C1912", "~C0038", "~C0412"],
  );
  assert.ok(prints[1]!.size < prints[0]!.size);
  assert.ok(prints[1]!.x > prints[0]!.x, "to the right of the raw number");
});

test("total shows one number a hit", () => {
  const q = quest(MODE.total);
  q.hit(50, { element: 12.7, flags: 0x10 });
  assert.deepEqual(
    q.frame(3).map((p) => p.text),
    ["~C0050"],
  );
});

test("other hunters' hits show nothing, and nothing shows off screen or behind", () => {
  const q = quest(MODE.total);
  q.hit(40, { by: OTHER_HUNTER });
  assert.deepEqual(q.frame(0), []);
  q.cpu.setU16(HITBOX, 60); // joint 60 projects to x 840
  q.hit(40);
  assert.deepEqual(q.frame(0), []);
});

test("hits only show: the part's damage is left as the game made it", () => {
  const q = quest(MODE.split);
  assert.equal(q.hit(40, { quality: 3, element: 9, flags: 0x10 }), 40);
});

test("a dead monster's hits, and a new quest's leftovers, show nothing", () => {
  const q = quest(MODE.total);
  q.hit(40);
  assert.equal(q.frame(0).length, 1);
  q.cpu.setU32(HUD + 0x1230, 90000); // the clock went up: a new quest
  assert.deepEqual(q.frame(0), []);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.hit(40);
  assert.deepEqual(q.frame(0), []);
});

test("numbers are bold over a drop shadow", () => {
  const q = quest(MODE.total);
  q.hit(40);
  q.frame(0);
  const at = (k: number) => [q.prints[k]!.x, q.prints[k]!.y, q.prints[k]!.text];
  // Size 26: the shadow drops two pixels.
  assert.deepEqual([0, 1, 2, 3].map(at), [
    [250, 87, "~C0140"],
    [251, 87, "~C0140"],
    [248, 85, "~C1840"],
    [249, 85, "~C1840"],
  ]);
  assert.deepEqual(
    q.prints.map((p) => [p.size, p.width]),
    Array(4).fill([26, 29]),
    "glyphs a little wider than high",
  );
});

test("numbers flash as they land: white ones yellow, coloured ones white", () => {
  const q = quest(MODE.split);
  q.hit(50, { quality: 3, element: 12.7, flags: 0x10 });
  const texts = () => q.frame().map((p) => p.text);
  assert.deepEqual(texts(), ["~C0038", "~C0012"]);
  assert.deepEqual(texts(), ["~C0038", "~C0012"]);
  assert.deepEqual(texts(), ["~C1138", "~C1912"]);
  const r = quest(MODE.total);
  r.hit(40);
  assert.deepEqual(
    r.frame(0).map((p) => p.text),
    ["~C1840"],
  );
});

test("a weak point's number shakes as it lands; others don't", () => {
  const xs = (quality: number) => {
    const q = quest(MODE.total);
    q.hit(40, { quality });
    return [q.frame(0)[0]!.x, ...Array.from({ length: 9 }, () => q.frame()[0]!.x)];
  };
  const steady = xs(1);
  assert.equal(new Set(steady.slice(4)).size, 1, "a plain hit stays put once it's settled");
  const shaking = xs(3);
  assert.ok(new Set(shaking.slice(4, 8)).size > 1, "a weak hit shakes after it settles");
  assert.equal(new Set(shaking.slice(8)).size, 1, "then stops");
});

test("the mode chosen in game, kept in Whetstone's save data, wins over the disc's", () => {
  const q = quest(MODE.split);
  const saved = 0x09999c60 + 0x666e0 + 13; // struct rf_save_data's damage_numbers
  q.cpu.setU8(saved, 1); // off
  q.hit(50, { element: 12.7, flags: 0x10 });
  assert.deepEqual(q.frame(), [], "off: nothing shows");
  q.cpu.setU8(saved, 2); // total
  q.hit(50, { element: 12.7, flags: 0x10 });
  assert.equal(q.frame().length, 1, "total: one number, element and all");
});

test("defense scaling keeps 24-bit precision, bounces/shells aren't weak points, and Quest Clear fades numbers", () => {
  const q = quest(MODE.total);
  q.cpu.setU32(MONSTER + 0x384, f32(0.8)); // 0.80f: 10 * 0.80 = 8 (15-bit truncation gave 7)
  q.hit(10, { quality: 1 });
  // Blademaster bounce (hunter +0x4e9 == 5, quality == 0) on a 45 shot hitzone is NOT a weak point.
  q.cpu.setU8(HUNTER + 0x4e9, 5);
  q.hit(10, { quality: 0, shot: 45 });
  // Gunner fixed-damage attack (attack +0x1f == 0x0b) is NOT a weak point.
  q.cpu.setU8(HUNTER + 0x4e9, 1);
  q.cpu.setU8(ATTACK + 0x1f, 0x0b);
  q.hit(10, { quality: 0, shot: 45 });
  q.cpu.setU8(ATTACK + 0x1f, 0);
  assert.deepEqual(
    q.frame(3).map((p) => p.text),
    ["~C008", "~C008", "~C008"],
  );

  // Quest Clear freezes Q_TIME while HUD still draws: numbers fade out instead of freezing.
  let frames = 0;
  while (q.frame(0).length && frames < 60) frames++;
  assert.ok(frames < 60, `numbers faded on frozen quest clock (${frames} frames)`);
});

test('a critical hit slams in with a "!", strobing, hopping, with sparks', () => {
  const q = quest(MODE.total);
  q.hit(40, { crit: 0x80 });
  const frames = [q.frame(0), ...Array.from({ length: 11 }, () => q.frame())];
  const numbers = frames.map((f) => f[0]!);
  assert.ok(
    numbers.every((p) => p.text.endsWith("40!")),
    "it says so",
  );
  // One size up from a plain hit's 14, slammed in, squashed under, bounced, settled.
  assert.deepEqual(
    numbers.slice(0, 6).map((p) => p.size),
    [36, 25, 12, 19, 15, 16],
  );
  assert.deepEqual(
    numbers.slice(0, 7).map((p) => p.text.slice(0, 4)),
    ["~C18", "~C19", "~C18", "~C19", "~C18", "~C19", "~C00"],
    "it strobes yellow and red, then shows its colour",
  );
  const centre = (p: Print) => p.y + p.size / 2;
  assert.ok(centre(numbers[3]!) < centre(numbers[0]!) - 8, "it hops up");
  assert.ok(centre(numbers[11]!) > centre(numbers[5]!) - 8, "and comes back down");
  // Four sparks for eight ticks, flying out from its corners, shrinking.
  const sparks = frames.map((f) => f.slice(1));
  assert.deepEqual(
    sparks.map((s) => s.length),
    [4, 4, 4, 4, 4, 4, 4, 4, 0, 0, 0, 0],
  );
  assert.ok(sparks[0]!.every((s) => s.text === "~C18+"));
  const [left, right] = [sparks[0]![0]!, sparks[0]![1]!];
  assert.ok(left.x < numbers[0]!.x && right.x > numbers[0]!.x + numbers[0]!.width, "either side");
  assert.ok(sparks[7]![0]!.x < left.x && sparks[7]![0]!.size < left.size, "flying out, shrinking");
});

test('a big critical, 100 or more, has "!!" and only a little more of it all', () => {
  const land = (damage: number, crit = 0x80) => {
    const q = quest(MODE.total);
    q.hit(damage, { crit });
    const frames = [q.frame(0), ...Array.from({ length: 5 }, () => q.frame())];
    return {
      text: frames[0]![0]!.text.slice(4),
      sizes: frames.map((f) => f[0]!.size),
      sparks: frames[0]!.length - 1,
    };
  };
  assert.deepEqual(land(99), { text: "99!", sizes: [38, 27, 14, 21, 17, 18], sparks: 4 });
  assert.deepEqual(land(100), { text: "100!!", sizes: [44, 33, 16, 23, 19, 20], sparks: 6 });
  assert.equal(land(9999).text, "9999!!", "the longest fits");
  assert.equal(land(100, 0).text, "100", "a plain big hit has none");
  assert.equal(land(100, 0x40).text, "100", "nor has a negative one");
});

test("a critical stays ten ticks longer, its element's share with it", () => {
  const life = (crit: number) => {
    const q = quest(MODE.split);
    q.hit(50, { element: 12.7, flags: 0x10, crit });
    const counts = [q.frame(0).length];
    while (counts.at(-1)) counts.push(q.frame().length);
    // The element's share, smaller, is too small to draw in its last frame.
    assert.deepEqual(counts.slice(-3), [2, 1, 0], "they go together");
    return counts.length - 1;
  };
  assert.equal(life(0), 36);
  assert.equal(life(0x80), 46);
});

test("a critical on a weak point stays orange once it settles, and still shakes", () => {
  const q = quest(MODE.total);
  q.hit(40, { crit: 0x80, quality: 3 });
  const numbers = Array.from({ length: 8 }, (_, k) => q.frame(k ? 1 : 0)[0]!);
  assert.equal(numbers[6]!.text, "~C1140!");
  assert.equal(numbers[6]!.size, 18);
  assert.notEqual(numbers[6]!.x, numbers[7]!.x);
});

test("a negative critical is grey, quiet, and sinks", () => {
  const q = quest(MODE.total);
  q.hit(40, { crit: 0x40, quality: 3 });
  const frames = Array.from({ length: 10 }, (_, k) => q.frame(k ? 1 : 0));
  assert.ok(
    frames.every((f) => f.length === 1),
    "no sparks",
  );
  assert.ok(
    frames.every((f) => f[0]!.text === "~C0940"),
    'grey, no flash, no "!"',
  );
  const centres = frames.slice(4).map((f) => f[0]!.y + f[0]!.size / 2);
  assert.ok(centres.at(-1)! > centres[0]!, "it sinks");
});

test("split, a critical's element share doesn't celebrate, and sits right of the \"!\"", () => {
  const q = quest(MODE.split);
  q.hit(50, { element: 12.7, flags: 0x10, crit: 0x80 });
  // While the raw number's sparks fly: its four, and none of the element's.
  const [, landing, ...sparks] = q.frame(0);
  assert.deepEqual([landing!.text, landing!.size], ["~C0012", 22], "its usual size and flash");
  assert.equal(sparks.length, 4);
  assert.ok(sparks.every((p) => p.text.endsWith("+")));
  q.frame(4);
  const [raw, element] = q.frame(4);
  assert.equal(raw!.text, "~C0038!");
  assert.equal(element!.text, "~C1912");
  // Three glyphs half a glyph wide each, centred: the "!" ends a quarter glyph right of its x.
  assert.ok(element!.x > raw!.x + (3 * raw!.width) / 2, 'clear of the "!"');
});

test("fixed-damage attacks never show a critical", () => {
  const q = quest(MODE.total);
  q.cpu.setU8(ATTACK + 0x1f, 0x0b);
  q.hit(40, { crit: 0x80 });
  q.frame(4);
  assert.deepEqual(
    q.frame(4).map((p) => p.text),
    ["~C0040"],
  );
});

test("split, a critical's two numbers move together, sinking or hopping", () => {
  for (const crit of [0x40, 0x80]) {
    const q = quest(MODE.split);
    q.hit(50, { element: 12.7, flags: 0x10, crit });
    const apart = Array.from({ length: 20 }, (_, k) => {
      const [raw, element] = q.frame(k ? 1 : 0);
      return element!.y + (element!.size >> 1) - (raw!.y + (raw!.size >> 1));
    });
    assert.equal(new Set(apart).size, 1, `crit ${crit}: ${apart}`);
  }
});

test('a critical is big by the whole hit, so "!!" shows in total and split alike', () => {
  for (const mode of [MODE.total, MODE.split]) {
    const q = quest(mode);
    q.hit(110, { element: 20, flags: 0x10, crit: 0x80 });
    const prints = q.frame(0);
    assert.match(prints[0]!.text, /\d!!$/);
    assert.equal(prints.filter((p) => p.text.endsWith("+")).length, 6);
  }
});

test("a screenful of big criticals stays well under the printer's 128 runs a layer", () => {
  const q = quest(MODE.total);
  for (let k = 0; k < 20; k++) q.hit(200, { crit: 0x80 });
  const prints = q.frame(0);
  assert.equal(prints.filter((p) => p.text.endsWith("!!")).length, 16, "every number shows");
  assert.equal(q.prints.length, 16 * 4 + 4 * 6, "four of them with sparks");
});

test("a critical by the left or top edge is kept on screen as it slams in", () => {
  const q = quest(MODE.total);
  q.cpu.native.set(EXTERNS.rf_project, () => {
    q.cpu.load(q.cpu.reg[5]! >>> 0, [f32(10), f32(10), f32(0.5), f32(1)]);
    return 0;
  });
  q.hit(100, { crit: 0x80 });
  for (let k = 0; k < 10; k++) {
    const [p] = q.frame(k ? 1 : 0);
    assert.ok(p!.text.endsWith("100!!") && p!.x >= 0 && p!.y >= 0, `age ${k}`);
  }
});

/**
 * A quest whose every joint projects to (x, y). With a screen ratio `factor`,
 * ratio.c is linked, as every disc with its sites has it, even at 1.
 */
function questAt(mode: number, x: number, y: number, factor?: number) {
  const q = quest(mode, 0, factor === undefined ? undefined : 0);
  if (factor !== undefined) q.ratio(factor);
  q.cpu.native.set(EXTERNS.rf_project, () => {
    q.cpu.load(q.cpu.reg[5]! >>> 0, [f32(x), f32(y), f32(0.5), f32(1)]);
    return 0;
  });
  // Where the text lands: the frame squashes it towards the middle.
  const [kx, ky] = !factor ? [1, 1] : factor > 1 ? [1 / factor, 1] : [1, factor];
  const frame = (ticks?: number) =>
    q.frame(ticks).map((p) => ({
      ...p,
      x: 240 + (p.x - 240) * kx,
      y: 136 + (p.y - 136) * ky,
      size: p.size * ky,
    }));
  return { ...q, frame };
}

/** No ratio.c, then ratio.c at the PSP's ratio, a narrower and a wider screen. */
const FACTORS = [undefined, 1, 0.75, 1.5];

const onScreen = (p: Print) => p.x >= 0 && p.y >= 0 && p.y + p.size <= 272;

test("a hit on a part over the top or under the bottom starts on screen, with room to rise", () => {
  for (const factor of FACTORS) {
    for (const [y, split] of [
      [-400, false],
      [-20, true],
      [20, false],
      [600, true],
    ] as const) {
      const what = `y ${y}, ${factor === undefined ? "no ratio.c" : `ratio ${factor}`}`;
      const q = questAt(split ? MODE.split : MODE.total, 240, y, factor);
      q.hit(80, { element: 30, flags: 0x10 });
      for (let k = 0; k < 36; k++) {
        const prints = q.frame(k ? 1 : 0);
        // The last ticks' text is too small to print.
        if (k < 34)
          assert.equal(prints.length, split ? 2 : 1, `${what}, age ${k}: every number shows`);
        for (const p of prints) assert.ok(onScreen(p), `${what}, age ${k}: on screen at ${p.y}`);
        // Until it starts to shrink away, it rises in full view, not pressed against the top.
        if (k < 26) assert.ok(prints[0]!.y > 0, `${what}, age ${k}: pressed against the top`);
      }
    }
  }
});

test("a critical far over the top rises in full view for its longer life", () => {
  for (const factor of FACTORS) {
    const what = factor === undefined ? "no ratio.c" : `ratio ${factor}`;
    const q = questAt(MODE.total, 240, -1000, factor);
    q.hit(100, { crit: 0x80 });
    for (let k = 0; k < 46; k++) {
      const prints = q.frame(k ? 1 : 0);
      assert.ok(prints[0]!.text.endsWith("100!!"), `${what}, age ${k}`);
      for (const p of prints) assert.ok(onScreen(p), `${what}, age ${k}: on screen at ${p.y}`);
      if (k < 36) assert.ok(prints[0]!.y > 0, `${what}, age ${k}: pressed against the top`);
    }
  }
});

test("by the left edge, a split's element number is moved with its raw number", () => {
  for (const factor of FACTORS) {
    for (const crit of [0, 0x80]) {
      const what = `${factor === undefined ? "no ratio.c" : `ratio ${factor}`}, crit ${crit}`;
      // Five hits fan out across the whole spread; the gaps are the same hits' in the middle.
      const pairs = (x: number) => {
        const q = questAt(MODE.split, x, 136, factor);
        for (let k = 0; k < 5; k++) q.hit(300, { element: 100, flags: 0x10, crit });
        return Array.from({ length: 30 }, (_, k) =>
          q.frame(k ? 1 : 0).filter((p) => !p.text.endsWith("+")),
        );
      };
      const middle = pairs(240);
      pairs(-20).forEach((prints, k) => {
        assert.equal(prints.length, 10, `${what}, age ${k}`);
        for (let n = 0; n < 10; n += 2) {
          const [raw, element] = [prints[n]!, prints[n + 1]!];
          const gap = middle[k]![n + 1]!.x - middle[k]![n]!.x;
          assert.ok(onScreen(raw) && onScreen(element), `${what}, age ${k}: on screen`);
          assert.ok(
            element.x - raw.x >= gap - 1e-6,
            `${what}, age ${k}: ${element.x - raw.x} < ${gap}`,
          );
        }
      });
    }
  }
});

test("in light sensitivity mode a critical doesn't strobe", () => {
  const colours = (light: number) => {
    const q = quest(MODE.total, light);
    q.hit(40, { crit: 0x80 });
    const frames = Array.from({ length: 6 }, (_, k) => q.frame(k ? 1 : 0));
    return new Set(frames.flat().map((p) => p.text.slice(0, 4)));
  };
  assert.deepEqual(colours(2), new Set(["~C18"]), "on: one colour, sparks too");
  assert.deepEqual(colours(1), new Set(["~C18", "~C19", "~C00"]), "off: it strobes");
});
