import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks, type HookSites } from "../src/patches/game-hooks.js";
import { AMBIENT_SET_SIGNATURE } from "../src/patches/photo.js";
import { perksObjects } from "../src/patches/perks.js";
import { POISON_NEGATED_SKILL, prepareMithridatism } from "../src/patches/perks-mithridatism.js";
import { Cpu } from "./mips-cpu.js";
import { PERKS_OFF } from "./perks-externs.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUNTER = 0x090b3440;
const STAGE = 0x09a4f060;
const MANAGER = 0x09c10f20;
const HAS_SKILL = 0x088d6a1c;
const CALL_EBOOT = 0x08810000;
const CALL_TASK = 0x09aa0000;
const CALL_SUB = 0x09c40000;
/** `struct rf_save_data`'s mithridatism (`blob/rf.h`). */
const MITHRIDATISM = SAVE + 0x666e0 + 0xbc5;

const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0x8000,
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
};

const jal = (target: number) => (0x03 << 26) | ((target >>> 2) & 0x03ffffff);
const addiuA1 = (imm: number) => (0x09 << 26) | (5 << 16) | (imm & 0xffff);
const oriA1 = (imm: number) => (0x0d << 26) | (5 << 16) | (imm & 0xffff);
const lui = (rt: number, imm: number) => (0x0f << 26) | (rt << 16) | (imm & 0xffff);
const sw = (rt: number, base: number, off: number) =>
  (0x2b << 26) | (base << 21) | (rt << 16) | (off & 0xffff);

function writeWords(buf: Buffer, at: number, words: readonly number[]) {
  for (let i = 0; i < words.length; i++) buf.writeUInt32LE(words[i]! >>> 0, at + i * 4);
}

function fakeOverlay(name: string, loadBase: number, buf: Buffer): LoadedOverlay {
  return {
    ovl: {
      name,
      loadBase,
      reader: { buf } as LoadedOverlay["ovl"]["reader"],
    } as LoadedOverlay["ovl"],
  } as LoadedOverlay;
}

function fakeEboot(withStage = true, withSkill = true): { eboot: Buffer; sites: HookSites } {
  const codeOff = 0x100;
  const size = 0x20000;
  const vaddr = 0x08804000;
  const eboot = Buffer.alloc(codeOff + size);
  eboot.writeUInt32LE(0x464c457f, 0);
  eboot.writeUInt32LE(0x34, 0x1c);
  eboot.writeUInt16LE(1, 0x2c);
  eboot.writeUInt32LE(1, 0x34);
  eboot.writeUInt32LE(codeOff, 0x38);
  eboot.writeUInt32LE(vaddr, 0x3c);
  eboot.writeUInt32LE(size, 0x44);
  if (withStage) {
    const hi = (STAGE >>> 16) + (STAGE & 0x8000 ? 1 : 0);
    const lo = STAGE & 0xffff;
    writeWords(eboot, codeOff + 0x1000, [
      lui(2, hi),
      sw(4, 2, lo),
      ...AMBIENT_SET_SIGNATURE.slice(2),
    ]);
  }
  if (withSkill) {
    writeWords(eboot, codeOff + (CALL_EBOOT - vaddr), [
      jal(HAS_SKILL),
      addiuA1(POISON_NEGATED_SKILL),
    ]);
  }
  const sites = { segment: { offset: codeOff, vaddr, size } } as HookSites;
  return { eboot, sites };
}

test("prepareMithridatism finds has_skill(0x0B) across EBOOT, game_task and game_sub", () => {
  const { eboot, sites } = fakeEboot();
  const task = Buffer.alloc(0x1000);
  writeWords(task, 0x100, [jal(HAS_SKILL), oriA1(POISON_NEGATED_SKILL)]);
  const sub = Buffer.alloc(0x1000);
  writeWords(sub, 0x200, [jal(HAS_SKILL), addiuA1(POISON_NEGATED_SKILL)]);
  // Other skills are ignored.
  writeWords(sub, 0x300, [jal(HAS_SKILL), addiuA1(0x5a)]);

  const prep = prepareMithridatism(
    eboot,
    fakeOverlay("game_task.ovl", CALL_TASK, task),
    fakeOverlay("game_sub.ovl", CALL_SUB, sub),
    sites,
    HAS_SKILL,
  );
  assert.ok(typeof prep !== "string", String(prep));
  assert.deepEqual(
    prep.calls.map((c) => c.call),
    [CALL_EBOOT, CALL_TASK + 0x100, CALL_SUB + 0x200],
  );
  assert.equal(prep.externs.rf_perks_mithridatism, 1);
  assert.equal(prep.externs.rf_perks_mithridatism_calls, 3);
  assert.equal(prep.externs.rf_perks_mithridatism_stage, STAGE);
});

test("prepareMithridatism reports when stage manager or poison skill check is missing", () => {
  const empty = Buffer.alloc(0x1000);
  const { eboot: noStage, sites: s1 } = fakeEboot(false, true);
  assert.equal(
    typeof prepareMithridatism(
      noStage,
      fakeOverlay("game_task.ovl", CALL_TASK, empty),
      fakeOverlay("game_sub.ovl", CALL_SUB, empty),
      s1,
      HAS_SKILL,
    ),
    "string",
  );
  const { eboot: noSkill, sites: s2 } = fakeEboot(true, false);
  assert.equal(
    typeof prepareMithridatism(
      noSkill,
      fakeOverlay("game_task.ovl", CALL_TASK, empty),
      fakeOverlay("game_sub.ovl", CALL_SUB, empty),
      s2,
      HAS_SKILL,
    ),
    "string",
  );
});

function quest({ map = 4, built = 1 } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...EXTERNS,
    rf_perks_mithridatism: built,
    rf_perks_mithridatism_site: FIRST_CALL_SITE,
    rf_perks_mithridatism_calls: 2,
    rf_perks_mithridatism_stage: STAGE,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [
      { call: CALL_TASK, target: HAS_SKILL },
      { call: CALL_SUB, target: HAS_SKILL },
    ],
  );
  cpu.load(HOOKS, hooks.code);
  let gameSkillCalls = 0;
  cpu.native.set(HAS_SKILL, () => {
    gameSkillCalls++;
    return 0;
  });
  cpu.setU32(STAGE, MANAGER);
  cpu.setU32(MANAGER + 0x284, map);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const own = (on: boolean) => cpu.setU8(MITHRIDATISM, on ? 1 : 0);
  const setMap = (m: number) => cpu.setU32(MANAGER + 0x284, m);
  const check = (site = 0, skill = POISON_NEGATED_SKILL) =>
    cpu.call(hooks.calls[site]!, [HUNTER, skill]) >>> 0;
  const gameCalls = () => gameSkillCalls;
  return { own, setMap, check, gameCalls };
}

test("Mithridatism grants Poison Negated in Swamp day and night when owned", () => {
  const q = quest({ map: 4 });
  assert.equal(q.check(0), 0, "not owned yet");
  assert.equal(q.gameCalls(), 1);

  q.own(true);
  assert.equal(q.check(0), 1, "Swamp day, first site");
  assert.equal(q.check(1), 1, "Swamp day, second site");
  assert.equal(q.gameCalls(), 1, "game has_skill skipped when granted");

  q.setMap(18);
  assert.equal(q.check(0), 1, "Swamp night");
  assert.equal(q.gameCalls(), 1);
});

test("Mithridatism leaves other maps, town, and other skills to the game", () => {
  const q = quest({ map: 2 });
  q.own(true);
  assert.equal(q.check(0), 0, "Forest and Hills");
  q.setMap(3);
  assert.equal(q.check(0), 0, "Desert");
  q.setMap(0);
  assert.equal(q.check(0), 0, "Town");
  q.setMap(4);
  assert.equal(q.check(0, 0x5a), 0, "other skill ID");
  assert.equal(q.gameCalls(), 4);
});

test("when Mithridatism is unbuilt, it never intercepts has_skill", () => {
  const q = quest({ map: 4, built: 0 });
  q.own(true);
  assert.equal(q.check(0), 0);
  assert.equal(q.gameCalls(), 1);
});
