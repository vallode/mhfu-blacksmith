import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { damageObjects, findKitchenSkill, MODE, NO_KITCHEN_SKILL } from "../src/patches/damage.js";
import {
  ELEMENT_ADD_SIGNATURE,
  findHitSite,
  HOOK,
  type HitSite,
} from "../src/patches/game-hooks.js";
import { lightSensitivityObjects } from "../src/patches/light-sensitivity.js";
import { primerObjects } from "../src/patches/primer.js";
import { HUD_SIZES, ratioObjects } from "../src/patches/ratio.js";
import { GAME_TASK, HUD, HUNTER, bootBlob } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

const CHUNKS = 0x09bb89b0; // game_task's per-species table
const HUD_UPDATE = 0x0883f270;
const GAUGES = 0x088405e4;
const STATUS_BUILDUP = 0x09c44f08;
const OTHER_HUNTER = 0x090b8000;
const COMRADE = 0x090b9000;
const MONSTER = 0x090bd2e0;
const ATTACK = 0x090c0000;
const HITBOX = 0x090c1000;
const ZONE = 0x090c2000;
const PRINTER = 0x08b10000;
const CAMERA = 0x08b20000;
const EMERGENCY_ON = 0x08b50000;
const EXTERNS = {
  rf_game_task: GAME_TASK,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_camera: 0x089cbbe4,
  rf_project: 0x08814674,
  rf_joint_pos: 0x08865f24,
  rf_status_buildup: STATUS_BUILDUP,
  rf_kitchen_skill: 0x088d6a54,
  rf_emergency_on: EMERGENCY_ON,
};
/** The status buildup's counters (s16), by the attack's flag: sleep, poison, paralysis, tranquilizer. */
const COUNTERS: [flag: number, at: number][] = [
  [1, 0x38c],
  [2, 0x390],
  [4, 0x392],
  [8, 0x38e],
];
/** The monster's thresholds: sleep, poison, paralysis, KO. */
const THRESHOLDS = { sleep: 0x444, poison: 0x450, paralysis: 0x456, ko: 0x566 };
/** The game's check of who runs a monster: 1 for another console. */
const ELSEWHERE = 0x09c44ed8;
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
 * `primer` links the Paint Coating primer. `status`: status numbers, off 1 or on 2. `kitchenSkill`: the check's extern, 1 where it wasn't found.
 */
function quest(
  mode: number,
  light = 0,
  size?: number,
  status = 1,
  kitchenSkill = EXTERNS.rf_kitchen_skill,
  comrade = 1,
  primer = false,
) {
  const objects = [...damageObjects()];
  if (primer) objects.push(...primerObjects());
  if (light) objects.push(...lightSensitivityObjects());
  if (size !== undefined) objects.push(...ratioObjects());
  const g = bootBlob({
    objects,
    externs: {
      ...EXTERNS,
      rf_kitchen_skill: kitchenSkill,
      ...(size !== undefined && {
        rf_ratio_sound: 0x08884f74,
        rf_ratio_pins: PIN_SITE,
        rf_ratio_edges: 2,
        rf_hud_width: 1,
        rf_show_mode: 1,
        rf_show_items_place: 1,
        rf_minimap_size: 1,
        rf_hud_size: size + 1,
      }),
      rf_damage_mode: mode,
      rf_damage_status: status,
      rf_damage_comrade: comrade,
      ...(light && { rf_light_sensitivity: light }),
      ...(primer && {
        rf_em_chunks: CHUNKS,
        rf_primer_scroll: 0,
        rf_primer_scroll_site: 1,
        rf_primer_start_site: 2,
      }),
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.hud, target: GAUGES },
      ],
      hit: STATUS_BUILDUP,
      elsewhere: ELSEWHERE,
    },
    stubs: new Map([
      [HUD_UPDATE, 0x1234],
      [GAUGES, 0x5678],
    ]),
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  let emergencyOn = 0;
  cpu.native.set(EMERGENCY_ON, () => emergencyOn);

  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const float = (at: number) => cpu.bytes(at, 4).readFloatLE();
  /**
   * `attackers`: the hit function's `$s4` at each call. `scaled`: as Element
   * by motion value's buildup, which reads who attacked from `$s4`, the
   * hunter's statuses build double (a heavy swing's scaling).
   */
  const buildups = { calls: 0, attackers: [] as number[], scaled: false };
  // As the game's: the attack's value into the counter of each status flag it has.
  cpu.native.set(STATUS_BUILDUP, () => {
    assert.deepEqual([arg(0), arg(1)], [MONSTER, ATTACK], "the call keeps its arguments");
    buildups.calls++;
    const attacker = cpu.reg[20]! >>> 0;
    buildups.attackers.push(attacker);
    const value = cpu.u8(ATTACK + 0x2a) * (buildups.scaled && attacker === HUNTER ? 2 : 1);
    const flags = cpu.u16(ATTACK + 0x28);
    for (const [flag, at] of COUNTERS) {
      if (flags & flag) cpu.setU16(MONSTER + at, cpu.u16(MONSTER + at) + value);
    }
    return 0x77;
  });
  // The kitchen skills the hunter's meal gave.
  const kitchen = new Set<number>();
  cpu.native.set(EXTERNS.rf_kitchen_skill, () => {
    assert.ok([HUNTER, COMRADE].includes(arg(0)), "the check is on whoever hit");
    return kitchen.has(arg(1)) ? 1 : 0;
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
  cpu.setU8(COMRADE + 0x1e8, 12); // a Comrade: kind 0, type 12
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(HUD + 0x1230, 90000);
  cpu.setU16(MONSTER + 0x2e4, 1000);
  cpu.setU32(MONSTER + 0x384, f32(1));
  cpu.setU8(MONSTER + 0x1e9, 1); // a monster's class, not a hunter's 0
  for (const at of Object.values(THRESHOLDS)) cpu.setU16(MONSTER + at, 150);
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
      /** The attack's value (`+0x2A`), which the buildup adds for each status flag. */
      value?: number;
      /** The attack's KO value (`+0x30`), the hitzone's KO (`+9`), and the attack's no-KO byte (`+0xF`). */
      ko?: number;
      koZone?: number;
      noKo?: number;
      /** The hit function's `$s6`, whose low byte 1 lets Felyne Constructor's ×10 apply. */
      s6?: number;
    } = {},
  ) => {
    cpu.setU8(ATTACK + 0x30, o.ko ?? 0);
    cpu.setU8(ZONE + 9, o.koZone ?? 100);
    cpu.setU8(ATTACK + 0xf, o.noKo ?? 0);
    cpu.setU16(MONSTER + 0x3b8 + PART * 2, damage);
    cpu.setU8(ATTACK + 0x74, o.quality ?? 1);
    cpu.setU8(ATTACK + 0x2b, o.crit ?? 0);
    cpu.setU16(ATTACK + 0x28, o.flags ?? 0);
    cpu.setU8(ATTACK + 0x2a, o.value ?? 0);
    cpu.setU8(ZONE + 3, o.shot ?? 0);
    const regs: [number, number][] = [
      [16, ZONE],
      [17, damage],
      [18, HITBOX],
      [19, MONSTER],
      [20, o.by ?? HUNTER],
      [21, ATTACK],
      [22, o.s6 ?? 1],
    ];
    for (const [r, v] of regs) cpu.reg[r] = v;
    cpu.fbits[26] = f32(o.element ?? 0);
    const sp = cpu.reg[29];
    assert.equal(cpu.call(hooks.hit!, [MONSTER, ATTACK]), 0x77, "the call's result is passed back");
    assert.equal(cpu.reg[29], sp, "the stack is as it was");
    for (const [r, v] of regs) assert.equal(cpu.reg[r], v, "saved registers are kept");
    return acc();
  };
  /**
   * A hit as the hit function makes it on a console that may not run the
   * monster (`+0x6DB` 0): it asks, with its sums so far in its registers.
   * `asks` is the check's answer, `power` the attack's, `zone` the hitzone
   * times sharpness, `attack` the hunter's multiplier.
   */
  const hitElsewhere = (
    power: number,
    o: {
      asks?: number;
      by?: number;
      percent?: number;
      zone?: number;
      attack?: number;
      element?: number;
      flags?: number;
      value?: number;
      ko?: number;
      crit?: number;
      quality?: number;
      held?: number;
      paused?: number;
      kind?: number;
      byMonster?: number;
      spent?: number;
    } = {},
  ) => {
    cpu.native.set(ELSEWHERE, () => (assert.equal(arg(0), MONSTER), o.asks ?? 1));
    for (const [at, v] of [
      [0x1e, power],
      [0x1f, o.kind ?? 0],
      [0x77, o.percent ?? 0],
      [0x0f, o.byMonster ?? 0],
      [0x2a, o.value ?? 0],
      [0x2b, o.crit ?? 0],
      [0x30, o.ko ?? 0],
      [0x74, o.quality ?? 1],
    ] as const) {
      cpu.setU8(ATTACK + at, v);
    }
    cpu.setU16(ATTACK + 0x28, o.flags ?? 0);
    cpu.setU8(ZONE + 9, 100);
    cpu.setU8(MONSTER + 0x3cf, o.held ?? 0);
    cpu.setU8(MONSTER + 0x4c0, o.paused ?? 0);
    const regs: [number, number][] = [
      [16, ZONE],
      [17, 0x1111], // the damage isn't worked out yet
      [18, HITBOX],
      [19, MONSTER],
      [20, o.by ?? HUNTER],
      [21, ATTACK],
      [22, 1],
      [30, o.spent ?? 0],
    ];
    for (const [k, v] of regs) cpu.reg[k] = v;
    cpu.fbits[26] = f32(o.element ?? 0);
    cpu.fbits[27] = f32(o.attack ?? 1);
    cpu.fbits[29] = f32(o.zone ?? 1);
    const sp = cpu.reg[29];
    const part = acc();
    assert.equal(cpu.call(hooks.hitElsewhere!, [MONSTER]), o.asks ?? 1, "the answer's passed back");
    assert.equal(cpu.reg[29], sp, "the stack is as it was");
    for (const [k, v] of regs) assert.equal(cpu.reg[k], v, "saved registers are kept");
    assert.equal(acc(), part, "the monster's damage is left to the console that runs it");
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
      g.hook(8, PANEL);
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
  g.init();
  frame();
  /** With ratio.c: camera.c's factor on the aspect, as it passes it. */
  const ratio = (factor: number) => {
    cpu.f[12] = factor;
    cpu.call(g.symbol("rf_ratio_set"), []);
  };
  /**
   * Another feature's hit callback (RF_HOOK_HIT), registered after this one's: it adds `extra`
   * to the hit's part damage, as a Guild perk's second helping or a wound's extra does.
   */
  const adds = (extra: number) => {
    const at = 0x08800f00;
    cpu.native.set(at, () => {
      cpu.setU16(MONSTER + 0x3b8 + PART * 2, acc() + extra);
      return 0;
    });
    cpu.call(g.symbol("rf_on"), [7, at]);
  };
  return {
    cpu,
    hit,
    frame,
    prints,
    ratio,
    buildups,
    kitchen,
    adds,
    hitElsewhere,
    emergency: (on: boolean) => (emergencyOn = on ? 1 : 0),
  };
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

test("the defense multiplier is taken as the game takes it: float product, cut, at least 1", () => {
  const texts = (mode: number, defense: number, ...hits: [number, number?][]) => {
    const q = quest(mode);
    q.cpu.setU32(MONSTER + 0x384, f32(defense));
    for (const [damage, element] of hits) q.hit(damage, { element: element ?? 0, flags: 0x10 });
    return q.frame(3).map((p) => p.text);
  };
  // 10 × 0.7 (a float a hair under 0.7) rounds to 7.0 before it's cut, as the FPU does.
  assert.deepEqual(texts(MODE.total, 0.7, [10]), ["~C007"]);
  assert.deepEqual(texts(MODE.total, 0.9, [20]), ["~C0018"]);
  // A hit the multiplier cuts to nothing still takes 1.
  assert.deepEqual(texts(MODE.total, 0.5, [1]), ["~C001"]);
});

test("split: the two numbers add up to the HP the hit takes", () => {
  const texts = (defense: number, damage: number, element: number) => {
    const q = quest(MODE.split);
    q.cpu.setU32(MONSTER + 0x384, f32(defense));
    q.hit(damage, { element, flags: 0x10 });
    return q.frame(3).map((p) => p.text);
  };
  // 30 × 0.75 takes 22: element 7 × 0.75 is 5, raw the other 17.
  assert.deepEqual(texts(0.75, 30, 7), ["~C0017", "~C195"]);
  // 6 × 0.5 takes 3: element 3 × 0.5 is 1, raw the other 2 (cut apart, 1 and 1).
  assert.deepEqual(texts(0.5, 6, 3), ["~C002", "~C191"]);
  // An element share cut to nothing shows the hit as one number.
  assert.deepEqual(texts(0.5, 10, 1), ["~C005"]);
  // An element share that leaves raw nothing does too.
  assert.deepEqual(texts(0.5, 4, 4), ["~C002"]);
  // No element: one number.
  assert.deepEqual(texts(0.5, 4, 0), ["~C002"]);
});

test("split: Felyne Constructor's ×10 on breakable rocks grows the element's share too", () => {
  const texts = (o: {
    rocks?: boolean;
    skill?: boolean;
    s6?: number;
    large?: boolean;
    found?: boolean;
  }) => {
    const q = quest(MODE.split, 0, undefined, 1, o.found === false ? NO_KITCHEN_SKILL : undefined);
    q.cpu.setU8(MONSTER + 0x1e8, o.rocks === false ? 0x1c : 0x1d);
    q.cpu.setU8(MONSTER + 0x1e9, o.large === false ? 0 : 1);
    if (o.skill !== false) q.kitchen.add(43);
    // Raw 3 and element 2, ten times: 50, of which the element's 20.
    q.hit(50, { element: 2.5, flags: 0x10, s6: o.s6 ?? 0x101 });
    return q.frame(3).map((p) => p.text);
  };
  assert.deepEqual(texts({}), ["~C0030", "~C1920"], "the low byte of $s6 is what counts");
  // Without any one of the game's checks, the 50 is raw 48 and element 2.
  const plain = ["~C0048", "~C192"];
  assert.deepEqual(texts({ s6: 0x100 }), plain, "$s6's low byte isn't 1");
  assert.deepEqual(texts({ skill: false }), plain, "no Felyne Constructor");
  assert.deepEqual(texts({ rocks: false }), plain, "not rocks");
  // A class 0 unit is a hunter: no statuses, but the numbers show.
  assert.deepEqual(texts({ large: false }), plain, "not class 1");
  // A disc whose check wasn't found shows the numbers, unscaled.
  assert.deepEqual(texts({ found: false }), plain, "no check found");
});

test("other hunters' hits show nothing, and nothing shows off screen or behind", () => {
  const q = quest(MODE.total);
  q.hit(40, { by: OTHER_HUNTER });
  assert.deepEqual(q.frame(0), []);
  q.cpu.setU16(HITBOX, 60); // joint 60 projects to x 840
  q.hit(40);
  assert.deepEqual(q.frame(0), []);
});

test("a barrel bomb's blast, which has no attacker, shows as whoever set it, never a critical or weak point", () => {
  const blast = (q: ReturnType<typeof quest>, owner: number, o: { noAttacker?: boolean } = {}) => {
    q.cpu.setU8(ATTACK + 0x0e, o.noAttacker === false ? 0 : 0xff);
    q.cpu.setU32(ATTACK + 0x10, owner);
    // The kitchen checks (Felyne Constructor on rocks, Felyne Knock-Out) are the game's: none without an attacker.
    q.cpu.setU8(MONSTER + 0x1e8, 0x1d);
    q.kitchen.add(43).add(48);
    q.hit(80, { by: 0, crit: 0x80, quality: 3, ko: 20, s6: 1 });
    return q.frame(4).map((p) => p.text);
  };
  assert.deepEqual(blast(quest(MODE.total), HUNTER), ["~C0080"], "the hunter's own");
  // With status numbers, its KO shows, without the meal's tenth.
  assert.deepEqual(blast(quest(MODE.total, 0, undefined, 2), HUNTER), ["~C0080", "~C06+20"]);
  assert.deepEqual(blast(quest(MODE.total), OTHER_HUNTER), [], "another hunter's");
  assert.deepEqual(blast(quest(MODE.total), HUNTER + 2), [], "not a unit's");
  assert.deepEqual(
    blast(quest(MODE.total), HUNTER, { noAttacker: false }),
    [],
    "no owner without 0xFF",
  );
  assert.deepEqual(blast(quest(MODE.total), COMRADE), [], "a Comrade's, with Comrade numbers off");
  assert.deepEqual(blast(comradeQuest(MODE.total), COMRADE), ["~C2080"], "a Comrade's, on");
});

test("hits only show: the part's damage is left as the game made it", () => {
  const q = quest(MODE.split);
  assert.equal(q.hit(40, { quality: 3, element: 9, flags: 0x10 }), 40);
});

test("a dead monster's hits, and a new quest's leftovers, show nothing", () => {
  const q = quest(MODE.total);
  q.hit(40);
  q.cpu.setU32(HUD + 0x1230, 90000); // the clock went up: a new quest
  assert.deepEqual(q.frame(0), []);
  q.cpu.setU16(MONSTER + 0x2e4, 0);
  q.hit(40);
  assert.deepEqual(q.frame(0), []);
});

test("an emergency second hunt's clock going up keeps numbers on screen; a new quest clears them", () => {
  const q = quest(MODE.total);
  q.emergency(true);
  q.hit(40);
  q.cpu.setU32(HUD + 0x1230, 90000); // the clock went up, as a second hunt's does
  assert.deepEqual(
    q.frame(0).map((p) => p.text),
    ["~C1840"],
    "kept on screen",
  );
  q.emergency(false);
  q.cpu.setU32(HUD + 0x1230, 90001); // a new quest
  assert.deepEqual(q.frame(0), [], "cleared");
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
  const setting = saved("damage_numbers"); // struct rf_save_data's damage_numbers
  q.cpu.setU8(setting, 1); // off
  q.hit(50, { element: 12.7, flags: 0x10 });
  assert.deepEqual(q.frame(), [], "off: nothing shows");
  q.cpu.setU8(setting, 2); // total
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

/** A counter's value, signed. */
const counter = (q: ReturnType<typeof quest>, at: number) => (q.cpu.u16(MONSTER + at) << 16) >> 16;

/** A quest with status numbers on. */
const statusQuest = (mode: number) => quest(mode, 0, undefined, 2);

test("status numbers are off unless the disc or the game turns them on", () => {
  const q = quest(MODE.total);
  q.hit(40, { flags: 2, value: 25, ko: 30 });
  assert.deepEqual(
    q.frame(5).map((p) => p.text),
    ["~C0040"],
  );
  assert.equal(q.buildups.calls, 1, "only the game's call");
  q.cpu.setU8(saved("damage_status"), 2); // ON in the START menu
  q.hit(40, { flags: 2, value: 25 });
  assert.deepEqual(
    q.frame(5).map((p) => p.text),
    ["~C0040", "~C0040", "~C23+25"],
  );
  const on = statusQuest(MODE.total);
  on.cpu.setU8(saved("damage_status"), 1); // OFF
  on.hit(40, { flags: 2, value: 25 });
  assert.deepEqual(
    on.frame(5).map((p) => p.text),
    ["~C0040"],
  );
});

test("a status the hit builds follows its number, as + and the amount in its colour", () => {
  const q = statusQuest(MODE.total);
  q.hit(40, { flags: 2, value: 25 }); // poison
  const [number, status] = q.frame(5);
  assert.equal(number!.text, "~C0040");
  assert.equal(status!.text, "~C23+25");
  assert.equal(status!.size, 12, "an element number's size for its amount");
  assert.ok(status!.x > number!.x + number!.size, "right of it");
  assert.equal(q.buildups.calls, 2, "the blob's run, then the game's own");
  assert.equal(counter(q, 0x390), 25, "the counters are put back for the game's call");
  for (const [, at] of COUNTERS.filter(([flag]) => flag !== 2)) assert.equal(counter(q, at), 0);
});

test("a primed coating's status shows with its third more, as much as the monster builds", () => {
  const q = quest(MODE.total, 0, undefined, 2, undefined, 1, true);
  const [table, coatingOf] = [0x090c3000, 0x09b66000];
  q.cpu.setU32(ATTACK, table);
  q.cpu.setU32(table + 0x18, coatingOf);
  q.cpu.setU8(HUNTER + 0x1e8, 10); // a Bow
  q.cpu.setU8(MONSTER + 0x1e8, 6);
  q.cpu.setU8(CHUNKS + 6 * 0x1d0 + 0x14f, 3); // a large monster
  let coating = 6; // Paint, then Poison
  q.cpu.native.set(coatingOf, () => coating);
  q.hit(40);
  q.frame(60);
  coating = 2;
  q.hit(40, { flags: 2, value: 6 });
  assert.equal(q.frame(5).at(-1)!.text, "~C23+8");
  assert.equal(counter(q, 0x390), 8, "the game's own and the primer's");
  q.frame(60);
  for (let k = 0; k < 1660; k++) q.frame(1); // past the mark
  q.hit(40, { flags: 2, value: 6 });
  assert.equal(q.frame(5).at(-1)!.text, "~C23+6");
});

test("a status is what the buildup adds as the game calls it, the attacker in $s4 (Element by motion value)", () => {
  const q = statusQuest(MODE.total);
  q.buildups.scaled = true;
  q.hit(40, { flags: 4, value: 36 }); // paralysis, a heavy swing's double
  assert.equal(q.frame(5)[1]!.text, "~C24+72");
  assert.deepEqual(
    q.buildups.attackers,
    [HUNTER, HUNTER],
    "the blob's run sees who hit, as the game's does",
  );
  assert.equal(counter(q, 0x392), 72, "the counters are put back for the game's call");
  const c = comradeQuest(MODE.total, 2);
  c.buildups.scaled = true;
  c.hit(40, { by: COMRADE, flags: 4, value: 36 });
  assert.equal(c.frame(5)[1]!.text, "~C24+36", "a Comrade's isn't scaled");
  assert.deepEqual(c.buildups.attackers, [COMRADE, COMRADE]);
});

test("a status goes where an element number of its amount would", () => {
  const split = statusQuest(MODE.split);
  split.hit(65, { element: 25.5, flags: 0x10 }); // 40 raw, 25 fire
  const [, element] = split.frame(5);
  const total = statusQuest(MODE.total);
  total.hit(40, { flags: 2, value: 25 });
  const [, status] = total.frame(5);
  assert.equal(element!.text, "~C1925");
  assert.equal(status!.size, element!.size);
  assert.equal(status!.y, element!.y, "the same baseline");
  assert.ok(Math.abs(status!.x - element!.x) <= 2, "starting where it starts");
});

test("each status gets its own colour, one after another", () => {
  const q = statusQuest(MODE.total);
  q.hit(40, { flags: 1, value: 30 });
  q.hit(40, { flags: 4, value: 12 });
  q.hit(40, { flags: 2, value: 20, ko: 40, koZone: 50 }); // a poison hammer on the head
  const texts = q.frame(3).map((p) => p.text);
  assert.deepEqual(texts, [
    "~C0040",
    "~C22+30",
    "~C0040",
    "~C24+12",
    "~C0040",
    "~C23+20",
    "~C06+20",
  ]);
  const prints = q.frame(0);
  assert.ok(prints[6]!.x > prints[5]!.x + prints[5]!.size, "the second status right of the first");
  assert.equal(prints[6]!.y, prints[5]!.y);
});

test("KO is the attack's KO times the hitzone's over 100, as the game's floats round it", () => {
  const ko = (
    o: { ko: number; koZone: number; noKo?: number },
    meal: number[] = [],
    skills: number[] = [],
  ) => {
    const q = statusQuest(MODE.total);
    meal.forEach((skill) => q.kitchen.add(skill));
    skills.forEach((skill, k) => q.cpu.setU8(HUNTER + 0x676 + k, skill));
    q.hit(40, o);
    return q.frame(5).map((p) => p.text);
  };
  assert.deepEqual(ko({ ko: 40, koZone: 75 }), ["~C0040", "~C06+30"]);
  // 0.29 as a float is under 0.29, but 100 times it rounds to 29, as the FPU gives.
  assert.equal(Math.trunc(Math.fround(100 * Math.fround(29 / 100))), 29);
  assert.deepEqual(ko({ ko: 100, koZone: 29 }), ["~C0040", "~C06+29"]);
  assert.deepEqual(ko({ ko: 7, koZone: 10 }), ["~C0040"], "under 1 is none");
  assert.deepEqual(ko({ ko: 40, koZone: 75, noKo: 1 }), ["~C0040"], "an attack that can't KO");
  // Felyne Knock-Out (kitchen skill 48) adds a tenth, cut to a whole number.
  assert.deepEqual(ko({ ko: 40, koZone: 75 }, [48]), ["~C0040", "~C06+33"]);
  assert.deepEqual(ko({ ko: 29, koZone: 100 }, [48]), ["~C0040", "~C06+31"]);
  assert.deepEqual(ko({ ko: 40, koZone: 75 }, [43]), ["~C0040", "~C06+30"], "another meal skill");
  assert.deepEqual(
    ko({ ko: 40, koZone: 75 }, [], [48, 48, 48, 48, 48, 48]),
    ["~C0040", "~C06+30"],
    "armor skill 48 (Heat Res) isn't it",
  );
});

test("with no kitchen skill check found, KO has no tenth", () => {
  const q = quest(MODE.total, 0, undefined, 2, 1);
  q.hit(40, { ko: 40, koZone: 75 });
  assert.deepEqual(
    q.frame(5).map((p) => p.text),
    ["~C0040", "~C06+30"],
  );
});

test("what the monster throws away shows nothing: a status it's in, or any while paused", () => {
  const hit = (set: (q: ReturnType<typeof statusQuest>) => void) => {
    const q = statusQuest(MODE.total);
    set(q);
    q.hit(40, { flags: 1 | 2 | 4, value: 10, ko: 10 });
    return q.frame(5).map((p) => p.text);
  };
  const all = ["~C0040", "~C23+10", "~C24+10", "~C22+10", "~C06+10"];
  assert.deepEqual(
    hit(() => {}),
    all,
  );
  // +0x522: 1 tranquilized, 2 asleep, 4 poisoned, 8 paralysed, 0x10 knocked out.
  assert.deepEqual(
    hit((q) => q.cpu.setU8(MONSTER + 0x522, 2)),
    ["~C0040", "~C23+10", "~C24+10", "~C06+10"],
    "asleep: no sleep",
  );
  assert.deepEqual(
    hit((q) => q.cpu.setU8(MONSTER + 0x522, 8)),
    ["~C0040", "~C23+10", "~C22+10", "~C06+10"],
    "paralysed: no paralysis",
  );
  assert.deepEqual(
    hit((q) => q.cpu.setU8(MONSTER + 0x522, 0x10)),
    ["~C0040", "~C23+10", "~C24+10", "~C22+10"],
    "knocked out: no KO",
  );
  assert.deepEqual(
    hit((q) => q.cpu.setU8(MONSTER + 0x522, 4 | 1)),
    all,
    "poisoned (held under its threshold) or tranquilized: all build",
  );
  assert.deepEqual(
    hit((q) => q.cpu.setU8(MONSTER + 0x4c0, 30)),
    ["~C0040"],
    "paused: none",
  );
  assert.deepEqual(
    hit((q) => q.cpu.setU8(MONSTER + 0x4c0, 0xff)),
    all,
    "a pause below 0 is none",
  );
});

test("a status the monster is immune to shows nothing, KO too", () => {
  const q = statusQuest(MODE.total);
  for (const at of Object.values(THRESHOLDS)) q.cpu.setU16(MONSTER + at, 0xffff);
  q.hit(40, { flags: 1 | 2 | 4, value: 10, ko: 10 });
  assert.deepEqual(
    q.frame(3).map((p) => p.text),
    ["~C0040"],
  );
  q.cpu.setU16(MONSTER + THRESHOLDS.paralysis, 0);
  q.cpu.setU16(MONSTER + THRESHOLDS.sleep, 1);
  q.cpu.setU16(MONSTER + THRESHOLDS.ko, 1);
  q.hit(40, { flags: 1 | 4, value: 10, ko: 10 });
  assert.deepEqual(
    q
      .frame(3)
      .slice(1)
      .map((p) => p.text),
    ["~C0040", "~C22+10", "~C06+10"],
    "a threshold of 0 is immune, of 1 not",
  );
});

test("no status flag, or a hunter's counters, and the buildup isn't run by the blob", () => {
  const q = statusQuest(MODE.total);
  q.hit(40, { flags: 0x10, value: 25 }); // fire only
  assert.equal(q.buildups.calls, 1, "only the game's call");
  q.hit(40, { flags: 8, value: 80 }); // a tranquilizer, which doesn't show
  assert.equal(q.buildups.calls, 2);
  q.cpu.setU8(MONSTER + 0x1e9, 0);
  q.hit(40, { flags: 2, value: 25, ko: 40 });
  assert.equal(q.buildups.calls, 3);
  assert.deepEqual(
    q.frame(3).map((p) => p.text),
    ["~C0040", "~C0040", "~C0040"],
  );
});

test("a hit that takes no HP shows the status it builds on its own (Sleep S)", () => {
  const q = statusQuest(MODE.total);
  q.hit(0, { flags: 1, value: 20 }); // sleep
  const [sleep] = q.frame(5);
  assert.equal(sleep!.text, "~C22+20");
  assert.equal(sleep!.size, 12, "a status number's size");
  const both = statusQuest(MODE.split);
  both.hit(0, { flags: 1 | 4, value: 20 }); // paralysis, then sleep
  const [first, second] = both.frame(5);
  assert.deepEqual([first!.text, second!.text], ["~C24+20", "~C22+20"]);
  assert.ok(second!.x > first!.x + first!.size, "the second right of the first");
});

test("a hit that takes no HP and builds nothing shows nothing, nor with status numbers off", () => {
  const q = statusQuest(MODE.total);
  q.hit(0, { flags: 0x10, value: 20 }); // fire only
  q.hit(0, { flags: 1, value: 0 });
  assert.deepEqual(q.frame(3), []);
  const off = quest(MODE.total);
  off.hit(0, { flags: 1, value: 20 });
  assert.deepEqual(off.frame(3), []);
});

test("a status of 0 shows nothing", () => {
  const q = statusQuest(MODE.total);
  q.hit(40, { flags: 2, value: 0 });
  assert.deepEqual(
    q.frame(3).map((p) => p.text),
    ["~C0040"],
  );
});

test("split, a status follows the element number, and goes with the raw one", () => {
  const q = statusQuest(MODE.split);
  q.hit(50, { element: 12.7, flags: 0x10 | 4, value: 15, crit: 0x80 }); // fire, paralysis
  q.frame(4);
  const [raw, element, status] = q.frame(4); // past its strobe (a frame moves the clock 4 at most)
  assert.deepEqual([raw!.text, element!.text, status!.text], ["~C0038!", "~C1912", "~C24+15"]);
  assert.ok(status!.x > element!.x + element!.size, "right of the element number");
  assert.equal(
    status!.y,
    element!.y + Math.floor(element!.size / 2) - Math.floor(status!.size / 2),
  );
  let frames = 8;
  while (q.frame().length === 3) frames++;
  assert.ok(frames > 40, "the status shows as long as the critical's number");
  // The smaller texts shrink past printing a tick before it.
  assert.equal(q.frame().length, 0, "all three go together");
});

test("the Felyne Constructor check is the jal with 43 in its delay slot, shortly after the element's add", () => {
  const BASE = 0x09c19000;
  const JAL = 0x0c000000 | ((0x088d6a54 >>> 2) & 0x3ffffff);
  const ARG = 0x2405002b; // addiu $a1, $zero, 43
  const nop = 0;
  // Two words, the element's add, the words given, then the hit call at 0x100.
  const HIT_CALL = 0x100;
  const code = (...words: number[]) => {
    const buf = Buffer.alloc(0x200);
    [0, 0, ...ELEMENT_ADD_SIGNATURE, ...words].forEach((w, k) => buf.writeUInt32LE(w >>> 0, k * 4));
    return buf;
  };
  const find = (buf: Buffer, hitCall = HIT_CALL) => findKitchenSkill(buf, BASE, hitCall);
  assert.equal(find(code(nop, JAL, ARG)), 0x088d6a54);
  assert.match(String(find(Buffer.alloc(0x200))), /hit code doesn't match/, "no element add");
  assert.match(
    String(find(code(nop, JAL, ARG), 8)),
    /hit code doesn't match/,
    "hit call before it",
  );
  assert.match(String(find(code(JAL, nop))), /wasn't found/, "another argument");
  assert.match(String(find(code(...Array(32).fill(nop), JAL, ARG))), /wasn't found/, "too far");
  assert.match(String(find(code(JAL, ARG), 0x1c)), /wasn't found/, "past the hit call");
  assert.match(String(find(code(JAL, ARG, JAL, ARG))), /wasn't found/, "two");
  // Anything that writes $s6 between the add and the hook.
  const writers: [string, number][] = [
    ["addu $s6", 0x0000b021],
    ["mul $s6 (SPECIAL2)", 0x7000b002],
    ["seh $s6 (SPECIAL3, rd)", 0x7c00b620],
    ["ext $s6 (SPECIAL3, rt)", 0x7c160000],
    ["addiu $s6", 0x24160001],
    ["lw $s6", 0x8fb60060],
    ["mfc1 $s6", 0x44160000],
  ];
  for (const [name, w] of writers) {
    assert.match(String(find(code(JAL, ARG, w))), /reuses \$s6/, name);
  }
  // Reading it, storing it, or a coprocessor move into the FPU doesn't count.
  for (const w of [
    0x32c300ff /* andi $v1, $s6 */, 0xafb60060 /* sw $s6 */, 0x44960000 /* mtc1 $s6 */,
  ]) {
    assert.equal(find(code(JAL, ARG, w)), 0x088d6a54, w.toString(16));
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: the Felyne Constructor check is found, with $s6 kept to the hook, and who runs a monster`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const sub = game.gameSub.ovl;
      const hit = findHitSite(sub.reader.buf, sub.loadBase);
      assert.equal(typeof hit, "object", String(hit));
      const { elsewhere } = hit as HitSite;
      assert.ok(elsewhere, "the check of who runs the monster is found");
      // It reads +0x6DB of a unit that isn't a hunter: lbu $v0, 0x6db($a0).
      assert.equal(sub.reader.buf.readUInt32LE(elsewhere.target - sub.loadBase + 0xc), 0x908206db);
      const found = findKitchenSkill(sub.reader.buf, sub.loadBase, (hit as { call: number }).call);
      assert.equal(typeof found, "number", String(found));
    },
  );
}

/** A quest with Comrade numbers on, as the disc's default. */
const comradeQuest = (mode: number, status = 1) =>
  quest(mode, 0, undefined, status, EXTERNS.rf_kitchen_skill, 2);

test("Comrade numbers are off unless the disc or the game turns them on", () => {
  const q = quest(MODE.total);
  q.hit(40, { by: COMRADE });
  assert.deepEqual(q.frame(0), []);
  q.cpu.setU8(saved("damage_comrade"), 2); // ON in the START menu
  q.hit(40, { by: COMRADE });
  const on = comradeQuest(MODE.total);
  on.cpu.setU8(saved("damage_comrade"), 1); // OFF
  on.hit(40, { by: COMRADE });
  assert.deepEqual(on.frame(0), []);
});

test("a Comrade's hit is a smaller number in green, with no weak point or critical", () => {
  const q = comradeQuest(MODE.total);
  q.hit(40);
  q.hit(40, { by: COMRADE, quality: 3, crit: 0x80 }); // the Comrade has no sharpness or affinity
  assert.equal(q.frame(0)[1]!.text, "~C0040", "it lands in the same white flash as any");
  const [own, comrade, ...rest] = q.frame(5);
  assert.equal(own!.text, "~C0040");
  assert.equal(comrade!.text, "~C2040");
  assert.equal(comrade!.size, own!.size - 2);
  assert.deepEqual(rest, [], "and no sparks");
});

test("a hit's number has what other features added to it, whenever they registered", () => {
  const q = quest(MODE.total);
  q.adds(20);
  assert.equal(q.hit(40), 60, "the feature added its 20");
  assert.equal(q.frame(0)[0]!.text, "~C1860");
});

test("a Comrade's split hit, status and KO read its attack, and the game's meal check of it", () => {
  const q = comradeQuest(MODE.split, 2);
  q.hit(65, { by: COMRADE, element: 25.5, flags: 0x10 | 2, value: 12, ko: 50 });
  assert.deepEqual(
    q.frame(5).map((p) => p.text),
    ["~C2040", "~C1925", "~C23+12", "~C06+50"],
  );
  q.kitchen.add(48); // the check, asked of the Comrade (the test's check takes either)
  q.hit(65, { by: COMRADE, ko: 50 });
  assert.deepEqual(
    q
      .frame(5)
      .map((p) => p.text)
      .slice(-1),
    ["~C06+55"],
  );
});

test("other units and other hunters' Comrades-by-type don't show; only a Comrade does", () => {
  const q = comradeQuest(MODE.total);
  q.hit(40, { by: OTHER_HUNTER });
  q.cpu.setU8(COMRADE + 0x1e9, 1); // a monster's kind
  q.hit(40, { by: COMRADE });
  assert.deepEqual(q.frame(0), []);
});

test("online, the hunter's hit on a monster another console runs shows, element, critical, status and all", () => {
  const q = quest(MODE.split, 0, undefined, 2);
  q.cpu.setU32(MONSTER + 0x384, f32(0.75));
  const o = { element: 12.7, flags: 0x10 | 2, value: 9, ko: 20, quality: 3, crit: 0x80 };
  q.hitElsewhere(80, { ...o, percent: 50, zone: 0.6, attack: 1.5 }); // 40 x 0.6 x 1.5: 36, and 12
  const here = quest(MODE.split, 0, undefined, 2);
  here.cpu.setU32(MONSTER + 0x384, f32(0.75));
  here.hit(48, o);
  for (const ticks of [0, 1, 6]) {
    const shown = q.frame(ticks);
    assert.ok(shown.length >= 4);
    assert.deepEqual(shown, here.frame(ticks), "as it does on the console that runs it");
  }
});

test("online, a hit the game goes on to work out itself isn't shown twice", () => {
  const q = quest(MODE.total);
  q.hitElsewhere(40, { asks: 0 });
  assert.deepEqual(q.frame(0), []);
  q.hit(40);
  assert.equal(q.frame(0).length, 1);
});

test("online, other hunters' hits stay off this screen", () => {
  const q = quest(MODE.total);
  q.hitElsewhere(40, { by: OTHER_HUNTER });
  assert.deepEqual(q.frame(0), []);
});

test("a hit elsewhere is worked out as the hit function goes on to", () => {
  const shown = (power: number, o: Parameters<ReturnType<typeof quest>["hitElsewhere"]>[1]) => {
    const q = quest(MODE.total);
    q.hitElsewhere(power, o);
    return q.frame(5).map((p) => p.text.slice(4));
  };
  assert.deepEqual(shown(40, {}), ["40"]);
  assert.deepEqual(shown(40, { held: 1 }), ["40"]);
  assert.deepEqual(shown(40, { held: 2 }), ["120"], "asleep: three times");
  assert.deepEqual(shown(40, { held: 2, paused: 30 }), ["40"], "not as it falls asleep");
  assert.deepEqual(shown(40, { held: 3 }), ["44"]);
  assert.deepEqual(shown(40, { held: 4 }), ["44"]);
  assert.deepEqual(shown(3, { zone: 0.1 }), ["1"], "at least 1");
  assert.deepEqual(shown(0, {}), [], "but nothing for no power");
  assert.deepEqual(shown(40, { byMonster: 1 }), ["10"]);
  assert.deepEqual(shown(40, { kind: 0x0b }), []);
  assert.deepEqual(shown(40, { spent: 1 }), [], "a hit that does no damage");
});

test("a hit elsewhere on breakable rocks has Felyne Constructor's ten times, and no quarter", () => {
  const q = quest(MODE.total);
  q.cpu.setU8(MONSTER + 0x1e8, 0x1d);
  q.hitElsewhere(8, { element: 2, byMonster: 1 });
  q.kitchen.add(43);
  q.hitElsewhere(8, { element: 2 });
  assert.deepEqual(
    q.frame(5).map((p) => p.text),
    ["~C0010", "~C00100"],
  );
});
