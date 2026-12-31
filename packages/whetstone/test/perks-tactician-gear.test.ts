import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { bootBlob } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { perkSaveBit } from "./perks-route.js";

const HAS_SKILL = 0x088d6a1c;
const STATUS_BUILDUP = 0x09c44f08;
const QUICK_CALL = 0x08910000;
const PAD_READ = 0x0890e124;
const HUNTER = 0x09b30000;
const OTHER_HUNTER = 0x09b30004;
const MONSTER = 0x09b40000;
const ATTACK = 0x09b50000;
const HITBOX = 0x09b60000;
const ZONE = 0x09b70000;
const BOMB_MANAGER_GLOBAL = 0x08a62d00;
const BOMB_MANAGER = 0x09b80000;
const CAMERA_GLOBAL = 0x08a62d04;
const CAMERA = 0x09b81000;
const CTRL = 0x09b82000;
const BOMB1 = 0x09b83000;
const BOMB2 = 0x09b83100;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PART = 2;

const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};

const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE + 50,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0x08a62c64,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
  rf_perks_tactician_gear: 1,
  rf_perks_tactician_gear_quick: 1,
  rf_perks_tactician_gear_knives: 1,
  rf_perks_tactician_gear_bombs: 1,
  rf_perks_tactician_gear_bomb_manager: BOMB_MANAGER_GLOBAL,
  rf_perks_tactician_gear_camera: CAMERA_GLOBAL,
  rf_perks_tactician_gear_site: FIRST_CALL_SITE,
  rf_perks_tactician_gear_calls: 1,
};

/** The blob on a MIPS CPU, with the trap tool's check and the hit hook. */
function world() {
  const g = bootBlob({
    objects: perksObjects(),
    externs: EXTERNS,
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      hit: STATUS_BUILDUP,
      calls: [{ call: QUICK_CALL, target: HAS_SKILL }],
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;

  let skillChecks = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillChecks++;
    assert.equal(cpu.reg[4]! >>> 0, HUNTER, "the hunter");
    assert.equal(cpu.reg[5]! >>> 0, 0xc2, "Trap Master");
    return 0;
  });
  // The game's own status buildup: the attack's value to the counter its flag
  // names.
  cpu.native.set(STATUS_BUILDUP, () => {
    const m = cpu.reg[4]! >>> 0;
    const attack = cpu.reg[5]! >>> 0;
    const flags = cpu.u16(attack + 0x28);
    const value = cpu.u8(attack + 0x2a);
    const add = (off: number) => cpu.setU16(m + off, (cpu.u16(m + off) + value) & 0xffff);
    if (flags & 0x01) add(0x38c);
    if (flags & 0x02) add(0x390);
    if (flags & 0x04) add(0x392);
    return 1;
  });

  cpu.setU32(BOMB_MANAGER_GLOBAL, BOMB_MANAGER);
  cpu.setU32(CAMERA_GLOBAL, CAMERA);
  cpu.setU32(CAMERA + 0xa84, HUNTER);
  cpu.setU32(BOMB_MANAGER + 0x502c, 0);

  g.init();
  const own = (name: string) => {
    const k = at(name);
    {
      const b = perkSaveBit(k);
      cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
    }
  };
  const quick = (tool: number) => {
    cpu.setU16(HUNTER + 0x694, tool);
    return cpu.call(hooks.calls[0]!, [HUNTER, 0xc2]) >>> 0;
  };
  /**
   * A knife hit as the game's hit function makes it: the damage already on
   * the part, then the status buildup's call.
   */
  const hit = (
    item: number,
    o: { damage?: number; flags?: number; value?: number; part?: number } = {},
  ) => {
    const damage = o.damage ?? 40;
    const part = o.part ?? PART;
    cpu.setU16(MONSTER + 0x3b8 + part * 2, damage);
    cpu.setU16(ATTACK + 0x18, item);
    cpu.setU16(ATTACK + 0x28, o.flags ?? 0);
    cpu.setU8(ATTACK + 0x2a, o.value ?? 0);
    cpu.setU8(MONSTER + 0x1e9, 1);
    cpu.setU16(HITBOX + 6, part);
    const regs: [number, number][] = [
      [16, ZONE],
      [17, damage],
      [18, HITBOX],
      [19, MONSTER],
      [20, HUNTER],
      [21, ATTACK],
    ];
    for (const [r, v] of regs) cpu.reg[r] = v;
    cpu.call(hooks.hit!, [MONSTER, ATTACK]);
  };
  const partDamage = (part = PART) => cpu.u16(MONSTER + 0x3b8 + part * 2);
  const counter = (off: number) => cpu.u16(MONSTER + off);
  /** A bomb in the manager's list: its fields, then what links it. */
  const bomb = (
    at: number,
    o: {
      subtype?: number;
      owner?: number;
      setOff?: number;
      active?: number;
      kind?: number;
      hit?: number;
      state?: number;
      next?: number;
    } = {},
  ) => {
    cpu.setU8(at + 0x0c, o.kind ?? 0x0a);
    cpu.setU8(at + 0x140, o.active ?? 1);
    // A placed bomb as the game has it at rest: +0x3C and +0x76 are 0, +0x0D
    // is the spawner's subtype (a Lg Barrel-Bomb 0 or 1) and +0x18 the area it
    // was placed in, not an item (seen on the EU disc, headless).
    cpu.setU8(at + 0x3c, o.setOff ?? 0);
    cpu.setU8(at + 0x0d, o.subtype ?? 1);
    cpu.setU16(at + 0x18, 36);
    cpu.setU32(at + 0x10, o.owner ?? HUNTER);
    cpu.setU8(at + 0x76, o.hit ?? 0);
    cpu.setU8(at + 0x14, o.state ?? 9);
    cpu.setU32(at + 0x4, o.next ?? 0);
  };
  const link = (head: number) => cpu.setU32(BOMB_MANAGER + 0x502c, head);
  /** One frame's pad read: the buttons the game is then left with. */
  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU16(CTRL + 8, 0x8080); // the stick at rest
    cpu.call(hooks.stubs[0]!, [CTRL]);
    return cpu.u32(CTRL + 4);
  };
  return {
    cpu,
    own,
    quick,
    hit,
    partDamage,
    counter,
    bomb,
    link,
    pad,
    skillChecks: () => skillChecks,
  };
}

test("Quick Trapper answers Trap Master only for traps", () => {
  const w = world();
  assert.equal(w.quick(78), 0, "unowned: the game's check");
  assert.equal(w.skillChecks(), 1);

  w.own("Quick Trapper");
  for (const trap of [78, 79, 868, 871]) {
    assert.equal(w.quick(trap), 1, `trap ${trap}`);
  }
  assert.equal(w.skillChecks(), 1, "the game's check didn't run for a trap");

  for (const tool of [77, 84, 88, 58]) {
    assert.equal(w.quick(tool), 0, `tool ${tool}`);
  }
  assert.equal(w.skillChecks(), 5, "the game's check ran for everything else");
});

test("Weighted Knives makes a knife's hit 1.5 times the damage", () => {
  const w = world();
  w.hit(59, { damage: 40 });
  assert.equal(w.partDamage(), 40, "unowned: as the game had it");

  w.own("Weighted Knives");
  w.hit(59, { damage: 40 });
  assert.equal(w.partDamage(), 60);
  w.hit(61, { damage: 11 });
  assert.equal(w.partDamage(), 17, "11 and half of it, rounded");
});

test("Weighted Knives builds 1.5 times the status", () => {
  const w = world();
  w.own("Weighted Knives");
  w.hit(59, { damage: 10, flags: 0x02, value: 20 });
  assert.equal(w.counter(0x390), 30, "poison: the game's 20 and half again");
  w.hit(60, { damage: 10, flags: 0x01, value: 10 });
  assert.equal(w.counter(0x38c), 15, "sleep");
  w.hit(61, { damage: 10, flags: 0x04, value: 12 });
  assert.equal(w.counter(0x392), 18, "paralysis");
});

test("Weighted Knives leaves other hits alone", () => {
  const w = world();
  w.own("Weighted Knives");
  w.hit(0, { damage: 40, flags: 0x02, value: 20 });
  assert.equal(w.partDamage(), 40, "a melee attack keeps +0x18 0");
  assert.equal(w.counter(0x390), 20, "and the game's status only");
  w.hit(84, { damage: 40, flags: 0x02, value: 20 });
  assert.equal(w.partDamage(), 40, "a barrel bomb isn't a knife");
  assert.equal(w.counter(0x390), 40);
});

/** SELECT pressed twice, a frame apart: what the game saw each frame. */
const SELECT = 0x0001;
function double(w: ReturnType<typeof world>) {
  return [w.pad(SELECT), w.pad(0), w.pad(SELECT), w.pad(0)];
}

test("Remote Detonation sets off the hunter's barrel bombs on SELECT twice", () => {
  const w = world();
  w.bomb(BOMB1);
  w.link(BOMB1);
  assert.deepEqual(double(w), [SELECT, 0, SELECT, 0], "unowned: the game's kick");
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 0, "unowned: untouched");

  w.own("Remote Detonation");
  assert.equal(w.pad(SELECT), 0, "the first press is held back");
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 0, "one press isn't enough");
  w.pad(0);
  assert.equal(w.pad(SELECT), 0, "nor the second: no kick");
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1, "set off, which the bomb's update acts on");
  assert.equal(w.cpu.u8(BOMB1 + 0x76), 1, "and the hit flag the game's own trigger sets with it");
  assert.equal(w.cpu.u8(BOMB1 + 0x14), 9, "its own state is left alone");
  assert.equal(w.cpu.u16(BOMB1 + 0x18), 36, "and its area");
});

test("Remote Detonation sets off both Large Barrel-Bomb subtypes, and only those", () => {
  for (const [subtype, expected] of [
    [0, 1], // a Lg Barrel-Bomb without Bomb Strength Up's check
    [1, 1], // the + one, and the supply Lg Barrel-Bomb
    [4, 0], // a trap
    [5, 0], // an Anti-Dragon Bomb
    [6, 0], // a Polytan Bomb
    [7, 0], // a JUMP Barrel-Bomb
  ] as const) {
    const w = world();
    w.own("Remote Detonation");
    w.bomb(BOMB1, { subtype });
    w.link(BOMB1);
    const seen = double(w);
    assert.equal(w.cpu.u8(BOMB1 + 0x3c), expected, `subtype ${subtype}`);
    assert.deepEqual(
      seen.map((b) => b & SELECT),
      expected ? [0, 0, 0, 0] : [SELECT, 0, SELECT, 0],
      `subtype ${subtype}: SELECT ${expected ? "kept from" : "left to"} the game`,
    );
  }
});

test("Remote Detonation gives a single SELECT back as the kick", () => {
  const w = world();
  w.own("Remote Detonation");
  w.bomb(BOMB1);
  w.link(BOMB1);
  const seen = [w.pad(SELECT)];
  for (let k = 0; k < 14; k++) seen.push(w.pad(0));
  assert.deepEqual(
    seen.map((b) => b & SELECT),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, SELECT, SELECT],
    "after the window, two frames of SELECT",
  );
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 0, "and no blast");
  assert.equal(w.pad(SELECT), 0, "a new press is held back again");
});

test("Remote Detonation leaves SELECT alone with no bomb down", () => {
  const w = world();
  w.own("Remote Detonation");
  assert.deepEqual(double(w), [SELECT, 0, SELECT, 0]);
  w.bomb(BOMB1, { owner: OTHER_HUNTER });
  w.link(BOMB1);
  assert.deepEqual(double(w), [SELECT, 0, SELECT, 0], "another hunter's bomb");
});

test("Remote Detonation leaves other bombs, objects and hunters alone", () => {
  const w = world();
  w.own("Remote Detonation");
  w.bomb(BOMB1, { next: BOMB2 });
  w.bomb(BOMB2, { owner: OTHER_HUNTER });
  w.link(BOMB1);
  double(w);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1, "the hunter's Large Barrel-Bomb");
  assert.equal(w.cpu.u8(BOMB2 + 0x3c), 0, "another hunter's");
  assert.equal(w.cpu.u8(BOMB2 + 0x76), 0);

  for (const o of [{ setOff: 1 }, { active: 0 }, { kind: 0x09 }] as {
    setOff?: number;
    active?: number;
    kind?: number;
  }[]) {
    w.bomb(BOMB1, o);
    w.link(BOMB1);
    w.cpu.setU8(BOMB1 + 0x76, 0);
    const seen = double(w);
    assert.equal(w.cpu.u8(BOMB1 + 0x76), 0, JSON.stringify(o));
    assert.deepEqual(
      seen.map((b) => b & SELECT),
      [SELECT, 0, SELECT, 0],
      `${JSON.stringify(o)}: no bomb to set off, so the game's SELECT`,
    );
  }
});

test("Remote Detonation counts a bomb at rest whatever area it was placed in", () => {
  const w = world();
  w.own("Remote Detonation");
  w.bomb(BOMB1);
  w.cpu.setU16(BOMB1 + 0x18, 84); // an area that is also a barrel bomb's item id
  w.link(BOMB1);
  double(w);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1);
  w.bomb(BOMB1);
  w.cpu.setU16(BOMB1 + 0x18, 9);
  w.link(BOMB1);
  double(w);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1);
});

test("Remote Detonation wants two presses, not a held button", () => {
  const w = world();
  w.own("Remote Detonation");
  w.bomb(BOMB1);
  w.link(BOMB1);
  w.pad(SELECT);
  w.pad(SELECT);
  w.pad(SELECT);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 0, "held");
  w.pad(0);
  w.pad(SELECT);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1, "let go, then pressed again");
});

test("Remote Detonation sets every bomb at rest, not one already set off", () => {
  const w = world();
  w.own("Remote Detonation");
  w.bomb(BOMB1, { next: BOMB2 });
  w.bomb(BOMB2, { subtype: 0 });
  w.link(BOMB1);
  double(w);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1);
  assert.equal(w.cpu.u8(BOMB2 + 0x3c), 1);
  assert.equal(w.cpu.u8(BOMB2 + 0x76), 1);
});

test("Remote Detonation gives SELECT back once the bombs have gone off", () => {
  const w = world();
  w.own("Remote Detonation");
  w.bomb(BOMB1);
  w.link(BOMB1);
  double(w);
  assert.equal(w.cpu.u8(BOMB1 + 0x3c), 1);
  assert.deepEqual(
    double(w),
    [SELECT, 0, SELECT, 0],
    "a bomb already set off isn't one to wait for",
  );
});
