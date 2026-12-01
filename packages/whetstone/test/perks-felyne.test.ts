import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x099a1820;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const PERKS = SAVE + 0x666e0 + 0x7c4;
/** The calls' game functions (EU): rand, has_skill, the faint's motion check. */
const RAND = 0x089a0000;
const HAS_SKILL = 0x088d6a1c;
const ANIM = 0x08864348;
/** The four sites the Felyne track takes, in `blob/perks-felyne.c`'s order. */
const CALLS = [
  { call: 0x09c1dcd8, target: RAND },
  { call: 0x09a86ab0, target: HAS_SKILL },
  { call: 0x09a86cd8, target: HAS_SKILL },
  { call: 0x09a87154, target: ANIM },
];
const ENTITY = 0x09b40000;
const HUNTER = 0x09b30000;
/** The tree's perks by name, in their order (`blob/perks-chart.h`). */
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

/**
 * The blob, its four calls, and the game's own functions: the meal's rand
 * and the comrade's has_skill and faint check. `found` is the disc's code.
 */
function felyne({ found = true } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...PERKS_OFF,
    rf_perks_site: 0xffff,
    rf_perks_felyne_site: FIRST_CALL_SITE,
    rf_perks_felyne: found ? 1 : 0,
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
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [], undefined, undefined, [], CALLS);
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[k]! >>> 0;

  let rand = 0x1234;
  let randCalls = 0;
  cpu.native.set(RAND, () => {
    randCalls++;
    return rand;
  });
  let skill = 0;
  const skillArgs: number[] = [];
  let skillCalls = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillCalls++;
    skillArgs.push(arg(5));
    assert.equal(arg(4), HUNTER);
    return skill;
  });
  let motion = 0;
  let animCalls = 0;
  cpu.native.set(ANIM, () => {
    animCalls++;
    return motion;
  });

  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
    }
  };

  /** The meal roll's rand() call: what the hook answered. */
  const kitchen = () => cpu.call(hooks.calls[0]!, [0x08a631a0, 1]) >>> 0;
  /** A comrade's has_skill(owner, skill). */
  const hasSkill = (which = 0) =>
    cpu.call(hooks.calls[1 + which]!, [HUNTER, which ? 0xc1 : 0xc0]) >>> 0;
  /** The faint check: the comrade's downed motion, or another actor's. */
  const faint = (species = 0x0c) => {
    cpu.setU8(ENTITY + 0x1e8, species);
    return cpu.call(hooks.calls[3]!, [ENTITY + 0x80, 0]) >>> 0;
  };
  return {
    cpu,
    own,
    kitchen,
    hasSkill,
    faint,
    rand: (value: number) => (rand = value),
    randCalls: () => randCalls,
    skill: (value: number) => (skill = value),
    skillCalls: () => skillCalls,
    skillArgs,
    motion: (value: number) => (motion = value),
    animCalls: () => animCalls,
  };
}

test("unowned: the meal and the comrade run the game's own calls", () => {
  const f = felyne();
  f.rand(0x00004d2);
  assert.equal(f.kitchen(), 0x4d2, "the game's rand");
  assert.equal(f.randCalls(), 1);

  f.skill(0);
  assert.equal(f.hasSkill(0), 0);
  assert.equal(f.hasSkill(1), 0);
  assert.deepEqual(f.skillArgs, [0xc0, 0xc1]);
  assert.equal(f.skillCalls(), 2);

  f.motion(0);
  assert.equal(f.faint(), 0, "the game's faint check");
  assert.equal(f.animCalls(), 1);
});

test("the Kitchen scales the meal's roll, or always triggers", () => {
  const f = felyne();
  f.rand(0x0000ffff); // the game's value: the hooks answer with it modulo the scale
  f.own("Kitchen Hand");
  assert.equal(f.kitchen(), 0xffff % 6666, "x1.5: a roll under 10000 / 1.5");
  f.own("Sous Chef");
  assert.equal(f.kitchen(), 0xffff % 5000, "x2: a roll under 10000 / 2");
  f.own("Head Chef");
  assert.equal(f.kitchen(), 0, "always: chance >= 0");
  assert.equal(f.randCalls(), 2, "the game's rand isn't asked when it always triggers");
});

test("the comrade's Attack and Defense answer its own skill checks", () => {
  const f = felyne();
  f.skill(0);
  f.own("Comrade Attack Up");
  assert.equal(f.hasSkill(0), 1, "Attack Up");
  assert.equal(f.skillCalls(), 0, "the game's check didn't run");
  assert.equal(f.hasSkill(1), 0, "Defense Up isn't owned");
  assert.equal(f.skillCalls(), 1);
  f.own("Comrade Defense Up");
  assert.equal(f.hasSkill(1), 1, "Defense Up");
  assert.equal(f.skillCalls(), 1);
});

test("the Comrade's Bell ends a comrade's faint, not another actor's", () => {
  const f = felyne();
  f.motion(0);
  f.own("Comrade's Bell");
  assert.equal(f.faint(0x0c), 1, "a comrade: the downed motion is done");
  assert.equal(f.animCalls(), 0, "the game's check didn't run");
  assert.equal(f.faint(0x0a), 0, "another actor: the game's answer");
  assert.equal(f.animCalls(), 1);
});

test("without the disc's code the Felyne perks leave every call alone", () => {
  const f = felyne({ found: false });
  f.own("Comrade's Bell", "Comrade Attack Up", "Comrade Defense Up", "Head Chef");
  f.rand(0x00004d2);
  assert.equal(f.kitchen(), 0x4d2);
  assert.equal(f.randCalls(), 1);
  f.skill(0);
  assert.equal(f.hasSkill(0), 0);
  assert.equal(f.hasSkill(1), 0);
  assert.equal(f.skillCalls(), 2);
  f.motion(0);
  assert.equal(f.faint(), 0);
  assert.equal(f.animCalls(), 1);
});
