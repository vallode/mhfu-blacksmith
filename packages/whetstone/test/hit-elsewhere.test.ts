/**
 * Online, a hit on a monster another console runs (hook 16, `blob/damage.c`):
 * the blob finishes the sum the game's hit function stops short of. This runs
 * the disc's own hit function both ways, on the console that runs the monster
 * and on one that doesn't, and checks both make the same damage.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { damageObjects, MODE } from "../src/patches/damage.js";
import { findHitSite, HOOK, writeHitCalls } from "../src/patches/game-hooks.js";
import { jumpTarget } from "../src/patches/mips.js";
import { bootBlob, GAME_TASK, HUD, HUNTER } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const HUD_UPDATE = 0x0883f270;
const JOINT_POS = 0x08865f24;
const KITCHEN = 0x088d6a54;
const MONSTER = 0x090b0000;
const ATTACK = 0x090c0000;
const HITBOX = 0x090c1000;
const ZONE = 0x090c2000;
const POSITION = 0x090c3000;
const QUEST = 0x090c4000;
const PART = 2;
/** What the hit function reads on EU: the quest's global, and the species' hitzone tables. */
const QUEST_GLOBAL = 0x08a62c7c;
const SPECIES = 0x09bb8abc;
/** On EU: the hit function, and the attack's flag check. */
const HIT = 0x09c43458;
const ATTACK_FLAG = 0x09b67628;

const f32 = (value: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value);
  return b.readUInt32LE();
};
/** The same numbers every run. */
const random = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const eu = realDisc("EU");
test(
  "EU: a hit makes the same damage on another console as on the monster's own",
  { skip: eu.skip },
  async () => {
    const source = openDisc(eu.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const { reader, loadBase } = game.gameSub.ovl;
    const site = findHitSite(reader.buf, loadBase);
    assert.ok(typeof site === "object" && site.elsewhere, "the sites are found");
    const { cpu, hooks, init } = bootBlob({
      objects: damageObjects(),
      externs: {
        rf_game_task: GAME_TASK,
        rf_printer: 0x08a631a8,
        rf_print: 0x08891474,
        rf_camera: 0x089cbbe4,
        rf_project: 0x08814674,
        rf_joint_pos: JOINT_POS,
        rf_status_buildup: site.target,
        rf_kitchen_skill: KITCHEN,
        rf_damage_mode: MODE.total,
        rf_damage_status: 1,
        rf_damage_comrade: 1,
      },
      hooks: {
        originals: [{ hook: HOOK.questFrame, target: HUD_UPDATE }],
        hit: site.target,
        elsewhere: site.elsewhere.target,
      },
      stubs: [HUD_UPDATE, JOINT_POS],
    });
    const sub = Buffer.from(reader.buf);
    writeHitCalls(sub, site, { hit: hooks!.hit!, hitElsewhere: hooks!.hitElsewhere });
    cpu.write(loadBase, sub);
    const ours = [hooks!.hit!, hooks!.hitElsewhere!];
    // The hit function's calls out of game_sub do nothing here.
    for (let at = HIT; at < site.elsewhere.target; at += 4) {
      const w = cpu.u32(at);
      if (w >>> 26 !== 3) continue;
      const target = jumpTarget(w, at);
      const inside = target >= loadBase && target < loadBase + sub.length;
      if (!inside && !ours.includes(target)) cpu.native.set(target, () => 0);
    }
    /** The attack's flags, as its check gives them: 0x40 a weapon's swing, 8 a shot. */
    let flags = 0;
    cpu.native.set(ATTACK_FLAG, () => ((cpu.reg[5]! & flags) !== 0 ? 1 : 0));
    let constructor = false;
    cpu.native.set(KITCHEN, () => (cpu.reg[5] === 43 && constructor ? 1 : 0));

    cpu.write(GAME_TASK + 0x20, Buffer.from("game_task\0"));
    cpu.setU32(QUEST_GLOBAL, QUEST);
    cpu.setU32(HUD + 0x530, HUNTER);
    cpu.setU32(HUD + 0x1230, 90000);
    cpu.setU16(HITBOX + 6, PART);
    init();
    cpu.call(hooks!.stubs[0]!, [HUD]);

    const next = random(7);
    const below = (n: number) => Math.floor(next() * n);
    const pick = <T>(list: readonly T[]) => list[below(list.length)]!;
    const seen = { melee: 0, shot: 0, asleep: 0, rocks: 0, element: 0, bomb: 0 };
    /** `struct rf_hit`'s damage in hook 16's frame, as the blob left it: under the hit function's own. */
    const DAMAGE = Cpu.STACK - 0x90 - 80 + 16 + 20;
    cpu.native.set(site.target, () => 0); // the status buildup isn't the test's
    for (let k = 0; k < 600; k++) {
      const melee = below(3) > 0;
      const rocks = below(8) === 0;
      const bomb = below(6) === 0; // a blast: no attacker, neither a swing nor a shot
      flags = bomb ? 0 : melee ? 0x40 : 0x08;
      constructor = below(2) === 0;
      const held = pick([0, 0, 1, 2, 2, 3, 4]);
      const elementFlag = pick([0, 0x10, 0x20, 0x40, 0x80, 0x100]);
      cpu.fill(ATTACK, 0x100, 0);
      cpu.fill(MONSTER, 0x800, 0);
      cpu.fill(HUNTER, 0x1200, 0);
      cpu.setU8(ATTACK + 0x1e, below(256));
      cpu.setU8(ATTACK + 0x1f, below(bomb ? 4 : 20) === 0 ? 0x0b : 0);
      cpu.setU8(ATTACK + 0x0e, bomb ? 0xff : 0);
      cpu.setU32(ATTACK + 0x10, bomb ? HUNTER : 0);
      cpu.setU8(ATTACK + 0x27, 0xff);
      cpu.setU8(ATTACK + 0x2a, below(120));
      cpu.setU16(ATTACK + 0x28, elementFlag);
      cpu.setU8(ATTACK + 0x77, pick([0, 0, 0, 70, 110, 150]));
      cpu.setU8(MONSTER + 0x1e8, rocks ? 0x1d : 6);
      cpu.setU8(MONSTER + 0x1e9, 1);
      cpu.setU16(MONSTER + 0x2e4, 5000);
      cpu.setU32(MONSTER + 0x384, f32(1));
      cpu.setU8(MONSTER + 0x3cf, held);
      cpu.setU8(MONSTER + 0x4c0, pick([0, 0, 12]));
      cpu.setU8(HUNTER + 0x1e8, pick([0, 1, 3, 5]));
      cpu.setU32(HUNTER + 0x380, f32(1 + below(400) / 100));
      cpu.setU32(HUNTER + 0x1114, f32(1));
      cpu.setU8(HUNTER + 0x5f2, below(7));
      cpu.setU8(HUNTER + 0x10f0, 100);
      cpu.setU8(HUNTER + 0x10f1, below(100));
      cpu.setU32(SPECIES + (rocks ? 0x1d : 6) * 464, MONSTER + 0x700);
      cpu.setU32(MONSTER + 0x700, ZONE);
      for (let n = 0; n < 10; n++) cpu.setU8(ZONE + n, below(100));

      const before = Buffer.from(cpu.bytes(ATTACK, 0x100));
      const run = (mine: number) => {
        cpu.write(ATTACK, before);
        cpu.setU8(MONSTER + 0x6db, mine);
        cpu.setU16(MONSTER + 0x3b8 + PART * 2, 0);
        cpu.setU32(HUNTER + 0x1114, f32(1));
        cpu.reg[8] = HITBOX; // the EABI's fifth and sixth
        cpu.reg[9] = POSITION;
        cpu.call(HIT, [ATTACK, bomb ? 0 : HUNTER, MONSTER, 0]);
        return (cpu.u16(MONSTER + 0x3b8 + PART * 2) << 16) >> 16;
      };
      const here = run(1);
      cpu.setU32(DAMAGE, 0x55555555);
      assert.equal(run(0), 0, "nothing is taken off the monster there");
      const there = cpu.u32(DAMAGE) | 0;
      assert.equal(there, here, `hit ${k}`);
      if (here > 1) {
        seen[bomb ? "bomb" : melee ? "melee" : "shot"]++;
        if (held === 2) seen.asleep++;
        if (rocks) seen.rocks++;
        if (elementFlag) seen.element++;
      }
    }
    for (const [what, n] of Object.entries(seen)) assert.ok(n > 20, `${what}: ${n}`);
  },
);
