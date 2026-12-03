import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUNTER = 0x09b30000;
/** The game's checks (src/patches/perks-bare-isle.ts on the EU disc). */
const HAS_SKILL = 0x088d6a1c;
const ROLL = 0x09a8b618;
/** Our calls of hook 8: three has_skill checks, then two calls to the roll's code. */
const SKILL_CALLS = 3;
const ROLL_CALLS = 2;
const HAS_SKILL_SKILLS = [0xa8, 0xa3, 0xa2] as const;

/** The EU addresses the blob needs (the rest of the tree's externs, unused here). */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 1000,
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
  rf_perks_bare_isle: 1,
  rf_perks_bare_isle_site: FIRST_CALL_SITE,
  rf_perks_bare_isle_skills: SKILL_CALLS,
  rf_perks_bare_isle_rolls: ROLL_CALLS,
  rf_has_skill: HAS_SKILL,
  rf_roll: ROLL,
};
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = SAVE + 0x666e0 + 0x7c4;
/** The tree's perks by name (`blob/perks-chart.h`). */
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

function bareIsle() {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, EXTERNS);
  const calls = [
    ...Array.from({ length: SKILL_CALLS }, (_, k) => ({
      call: 0x09000000 + k * 4,
      target: HAS_SKILL,
    })),
    ...Array.from({ length: ROLL_CALLS }, (_, k) => ({ call: 0x09000100 + k * 4, target: ROLL })),
  ];
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [], undefined, undefined, [], calls);
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[k]! >>> 0;

  let gameSkill = 0;
  let skillChecks = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillChecks++;
    assert.equal(arg(4), HUNTER);
    return gameSkill;
  });
  let rollChecks = 0;
  cpu.native.set(ROLL, () => {
    rollChecks++;
    assert.equal(arg(4), HUNTER);
    // Evade +2: the base plus six frames; the blob raises it for Skin and Bone.
    cpu.setU16(HUNTER + 0x35e, (arg(5) + 6) & 0xffff);
    return 0;
  });

  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
    }
  };
  /** Wears armor: a piece's ID in a slot (`n` 0 head to 4 legs). */
  const wear = (n: number, id: number) => cpu.setU16(HUNTER + 0x4f6 + n * 12, id);
  const strip = () => {
    for (let n = 0; n < 5; n++) cpu.setU16(HUNTER + 0x4f6 + n * 12, 0);
  };
  return {
    cpu,
    own,
    wear,
    strip,
    /** has_skill's check at `site`, asking `skill`: what the blob answered, or the game's. */
    skill(site: number, skill: number) {
      return cpu.call(hooks.calls[site]!, [HUNTER, skill, 0, 0]) >>> 0;
    },
    /** The roll's code at `site`, with its base frames: the timer it left. */
    roll(site: number, base: number) {
      cpu.call(hooks.calls[SKILL_CALLS + site]!, [HUNTER, base, 0, 0]);
      return cpu.u16(HUNTER + 0x35e);
    },
    game(answer: number) {
      gameSkill = answer;
    },
    skillChecks: () => skillChecks,
    rollChecks: () => rollChecks,
  };
}

test("Light Feet grants Runner when unarmored; unowned leaves the game's check", () => {
  const h = bareIsle();
  h.game(0);
  h.own("Light Feet");
  assert.equal(h.skill(0, 0xa8), 1, "Runner");
  assert.equal(h.skillChecks(), 0, "the game's check didn't run");
  assert.equal(h.skill(1, 0xa3), 0, "Nothing to Lose isn't owned");
  assert.equal(h.skillChecks(), 1, "the game's own check");

  h.own("Nothing to Lose");
  assert.equal(h.skill(1, 0xa3), 1, "Adrenaline +1");
  assert.equal(h.skillChecks(), 1);
});

test("Bare Instinct and Skin and Bone grant Evade +2; unowned leaves the game's check", () => {
  const h = bareIsle();
  h.game(0);
  h.own("Bare Instinct");
  assert.equal(h.skill(2, 0xa2), 1, "Evade +2");
  assert.equal(h.skillChecks(), 0);

  const g = bareIsle();
  g.game(0);
  g.own("Skin and Bone");
  assert.equal(g.skill(2, 0xa2), 1, "Skin and Bone is at least Evade +2");

  const u = bareIsle();
  u.game(0);
  assert.equal(u.skill(2, 0xa2), 0);
  assert.equal(u.skillChecks(), 1);
});

test("with any armor on, the game's own checks run", () => {
  const h = bareIsle();
  h.own("Light Feet", "Nothing to Lose", "Bare Instinct", "Skin and Bone");
  h.wear(0, 372); // a helm
  h.game(0);
  assert.equal(h.skill(0, 0xa8), 0);
  assert.equal(h.skill(1, 0xa3), 0);
  assert.equal(h.skill(2, 0xa2), 0);
  assert.equal(h.skillChecks(), 3);
  h.strip();
  assert.equal(h.skill(0, 0xa8), 1, "and no armor again: the grant");
});

test("Skin and Bone raises the roll's invincibility to base + 8; others don't", () => {
  const h = bareIsle();
  h.own("Skin and Bone");
  assert.equal(h.roll(0, 0x10), 0x18, "16 + 6 + 2 frames");
  assert.equal(h.roll(1, 6), 14, "6 + 6 + 2 frames");
  assert.equal(h.rollChecks(), 2, "the game's roll code ran first");

  const g = bareIsle();
  g.own("Bare Instinct");
  assert.equal(g.roll(0, 0x10), 0x16, "Evade +2's base + 6 as the game sets it");

  const n = bareIsle();
  assert.equal(n.roll(0, 0x10), 0x16, "unowned: the game's own write");

  h.wear(2, 371); // vambraces
  assert.equal(h.roll(0, 0x10), 0x16, "armored: no extra frames");
});
