import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, type HookSites } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { prepareBareIsle, type BareIsle } from "../src/patches/perks-bare-isle.js";
import { codeSegment, jalTo, JR_RA, li, ORI, R } from "../src/patches/mips.js";
import { bootBlob, elfWith, GAME_TASK, overlayWith } from "./game.js";
import { saved } from "./save-data.js";
import { perkSaveBit } from "./perks-route.js";

const HUNTER = 0x09b30000;
/** The game's checks (src/patches/perks-bare-isle.ts on the EU disc). */
const HAS_SKILL = 0x088d6a1c;
const ROLL = 0x09a8b618;
/** Our calls of hook 8: three has_skill checks, then two calls to the roll's code. */
const SKILL_CALLS = 3;
const ROLL_CALLS = 2;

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
  const calls = [
    ...Array.from({ length: SKILL_CALLS }, (_, k) => ({
      call: 0x09000000 + k * 4,
      target: HAS_SKILL,
    })),
    ...Array.from({ length: ROLL_CALLS }, (_, k) => ({ call: 0x09000100 + k * 4, target: ROLL })),
  ];
  const g = bootBlob({ objects: perksObjects(), externs: EXTERNS, hooks: { calls } });
  const { cpu } = g;
  const hooks = g.hooks!;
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

  g.init();
  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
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

// The finder (src/patches/perks-bare-isle.ts) on a synthetic EU: the real
// addresses, the code in the shapes it reads. The stamina code's two Runner
// calls have a nop in their own delay slot, their $a1 set in a bnel's.
const ADRENALINE_CALL = 0x088d94bc;
const STAMINA_USE = 0x09a6a270;
const STAMINA_BNEL = 0x09a6a2b0;
const STAMINA_LI = 0x09a6a2b4;
const STAMINA_CALL = 0x09a6a2f0;
const DRAIN_LI = 0x09a6a3d8;
const DRAIN_CALL = 0x09a6a40c;
const CARRY_CALL = 0x09a99248;
const ROLL_CALL_SITES = [0x09a8b700, 0x09a8b710];
/** `addiu $sp, $sp, -16`: a function's prologue. */
const PROLOGUE = 0x27bdfff0;
/** `bnel $v1, $zero, +offset`. */
const bnel = (offset: number) => (0x54600000 | offset) >>> 0;
/** `ori $a1, imm`: the other `li` the finder reads. */
const oriA1 = (imm: number) => ((ORI << 26) | (R.a1 << 16) | (imm & 0xffff)) >>> 0;
/** `move $a1, $v0`. */
const MOVE_A1_V0 = 0x00402821;
const nops = (count: number): number[] => Array.from({ length: count }, () => 0);
/** has_skill itself, word for word (its signature in the patch, before masking). */
const HAS_SKILL_WORDS = [
  0x30a300ff, 0x00002821, 0x00851021, 0x90420676, 0x54430003, 0x24a50001, 0x10000005, 0x24020001,
  0x28a20006, 0x5440fff9, 0x00851021, 0x00001021, 0x03e00008, 0x00000000,
];
/** The roll's invincibility, word for word: its Evade +2 call at +0x18 is the
 * usual shape, the `li $a1` in its own delay slot. */
const ROLL_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x30b1ffff, 0x00808021, 0x0e235a87, 0x240500a2,
  0x304400ff, 0x24030001, 0x54830004, 0x02002021, 0x26230006, 0x10000009, 0x3071ffff,
];

/** The finder on the synthetic EU, with stamina_use's Runner check varied:
 * `skill` (0xA8, Runner) is its distant `li $a1`, `between` the words from
 * that `li` to the call, `carryDelay` the carry drain's call's delay slot. */
function findBareIsle(
  stamina: { skill?: number; between?: readonly number[]; carryDelay?: number } = {},
): BareIsle | string {
  const { skill = 0xa8, between = nops(14), carryDelay = li(R.a1, 0xa8) } = stamina;
  assert.equal(between.length, (STAMINA_CALL - STAMINA_LI - 4) / 4);
  const eboot = elfWith(
    [
      [HAS_SKILL, HAS_SKILL_WORDS],
      // The potential code's Adrenaline check: the usual shape.
      [ADRENALINE_CALL, [jalTo(HAS_SKILL), li(R.a1, 0xa3)]],
    ],
    { size: 0xe0000 },
  );
  const gameTask = overlayWith(
    GAME_TASK,
    [
      // stamina_use and the every-other-frame drain: the `li $a1, Runner` in
      // a bnel's delay slot, the call's own delay slot a nop.
      [STAMINA_USE, [PROLOGUE]],
      [STAMINA_BNEL, [bnel(2)]],
      [STAMINA_LI, [li(R.a1, skill)]],
      [STAMINA_LI + 4, between],
      [STAMINA_CALL, [jalTo(HAS_SKILL), 0]],
      [0x09a6a380, [PROLOGUE]],
      [DRAIN_LI - 4, [bnel(2)]],
      [DRAIN_LI, [li(R.a1, 0xa8)]],
      [DRAIN_LI + 4, nops((DRAIN_CALL - DRAIN_LI - 4) / 4)],
      [DRAIN_CALL, [jalTo(HAS_SKILL), 0]],
      [ROLL, ROLL_WORDS],
      // The carry drain's Runner check: the usual shape again.
      [CARRY_CALL, [jalTo(HAS_SKILL), carryDelay]],
      [ROLL_CALL_SITES[0]!, [jalTo(ROLL), li(R.a1, 0x10)]],
      [ROLL_CALL_SITES[1]!, [jalTo(ROLL), li(R.a1, 6)]],
    ],
    { size: 0x40000 },
  );
  const sites = { segment: codeSegment(eboot)! } as unknown as HookSites;
  return prepareBareIsle(eboot, gameTask, sites);
}

test("prepareBareIsle finds the stamina code's Runner calls, their $a1 in a bnel's delay slot", () => {
  const found = findBareIsle();
  assert.ok(typeof found !== "string", String(found));
  // The Adrenaline call in the EBOOT, then game_task's in address order: the
  // two bnel cases, the roll's Evade call and the carry drain's, then the
  // roll's own calls.
  assert.deepEqual(
    found.calls.map((call) => call.call),
    [ADRENALINE_CALL, STAMINA_CALL, DRAIN_CALL, ROLL + 0x18, CARRY_CALL, ...ROLL_CALL_SITES],
  );
  assert.equal(found.externs.rf_perks_bare_isle_skills, 5);
  assert.equal(found.externs.rf_perks_bare_isle_rolls, 2);
  assert.equal(found.externs.rf_has_skill, HAS_SKILL);
  assert.equal(found.externs.rf_roll, ROLL);
  assert.equal(found.externs.rf_perks_bare_isle, 1);
});

test("a stamina call whose $a1 asks another skill isn't found", () => {
  // 0x45 is Bombardier's, no Bare Isle skill's.
  const found = findBareIsle({ skill: 0x45 });
  assert.ok(typeof found !== "string", String(found));
  assert.ok(!found.calls.some((call) => call.call === STAMINA_CALL));
  assert.equal(found.externs.rf_perks_bare_isle_skills, 4);
});

test("a stamina call whose $a1 is set another way isn't found", () => {
  // `move $a1, $v0` as the nearest write of $a1 before the call.
  const found = findBareIsle({ between: [...nops(13), MOVE_A1_V0] });
  assert.ok(typeof found !== "string", String(found));
  assert.ok(!found.calls.some((call) => call.call === STAMINA_CALL));
});

test("a stamina call whose $a1 was set in an earlier function isn't found", () => {
  // A `jr $ra` between the `li` and the call: the `li` is the function before's.
  const returned = findBareIsle({ between: [...nops(12), JR_RA, 0] });
  assert.ok(typeof returned !== "string", String(returned));
  assert.ok(!returned.calls.some((call) => call.call === STAMINA_CALL));
  // And a prologue: the call's own function starts after the `li`.
  const after = findBareIsle({ between: [...nops(13), PROLOGUE] });
  assert.ok(typeof after !== "string", String(after));
  assert.ok(!after.calls.some((call) => call.call === STAMINA_CALL));
});

test("an `ori` li in a delay slot is found too", () => {
  const found = findBareIsle({ carryDelay: oriA1(0xa8) });
  assert.ok(typeof found !== "string", String(found));
  assert.ok(found.calls.some((call) => call.call === CARRY_CALL));
  assert.equal(found.externs.rf_perks_bare_isle_skills, 5);
});
