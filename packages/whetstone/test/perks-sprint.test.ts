import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { RUN_ACTION_SIGNATURE, RUN_WORDS } from "../src/patches/perks-motion.js";
import { SPRINT_CALL, SPRINT_CALL_WORDS, findSprintCall } from "../src/patches/perks-sprint.js";
import { perksObjects } from "../src/patches/perks.js";
import { GAME_TASK, SAVE, bootBlob, overlayOf, spawnRecords } from "./game.js";
import { PERKS_OFF } from "./perks-externs.js";
import { perkIndex, perkSaveBit } from "./perks-route.js";
import { openDisc, realDisc } from "./real-discs.js";

const MONSTERS_GLOBAL = 0x08a10008;
const MANAGER = 0x09b60000;
const CHUNKS = 0x09bb89b0;
const CAPTURE = { rf_quest: 0x08a1000c, rf_spawn_record: 0x0886d000 };
const HUNTER = 0x09b30000;
const OTHER_HUNTER = 0x090b8000;
const MONSTER = 0x090bdfd0;
/** The dash's call (hook 8's) and the game's routine it calls. */
const DASH_CALL = 0x09a9e270;
const ROUTINE = 0x09a6a380;

/** Fields (blob/game.h, blob/perks-sprint.c). */
const UNIT = {
  flags: 0x4,
  hunterIndex: 0x1e6,
  type: 0x1e8,
  kind: 0x1e9,
  hp: 0x2e4,
  area: 0x29a,
  engaged: 0x503,
  rateA: 0x94,
  rateB: 0xd4,
} as const;
const SAVE_HUNTER = 0x28;
/** Rates as IEEE-754 words: the dash's and Sprinter's, and each 1.3 times as fast. */
const DASH = 0x40200000; // 2.5
const SPRINTER = 0x40480000; // 3.125
const DASH_SPRINT = 0x40500000; // 3.25
const SPRINTER_SPRINT = 0x40820000; // 4.0625
const KUTKU = 6;
const VELOCIPREY = 16;
const LAO_SHAN = 7;
const AREA = 3;

const BASE_EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: 0xffff,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0,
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

/** The perks blob with the dash's call as hook 8's, `before` other calls ahead of it. */
function world({ capture = false, before = 0, owned = true, vitals = true } = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...BASE_EXTERNS,
      rf_perks_sprint: 1,
      rf_perks_sprint_site: FIRST_CALL_SITE + before,
      rf_perks_vitals: vitals ? 1 : 0,
      rf_perks_vitals_monsters: vitals ? MONSTERS_GLOBAL : 0,
      rf_perks_vitals_em_chunks: vitals ? CHUNKS : 0,
      ...(capture ? CAPTURE : {}),
    },
    hooks: {
      calls: [
        ...Array.from({ length: before }, (_, k) => ({
          call: 0x09b90000 + k * 4,
          target: ROUTINE,
        })),
        { call: DASH_CALL, target: ROUTINE },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  /** The game's routine: what it was called with, and the rates it saw. */
  const routine: { args: number[]; rates: number[] }[] = [];
  cpu.native.set(ROUTINE, (c) => {
    const h = c.reg[4]! >>> 0;
    routine.push({
      args: [h, c.reg[5]! >>> 0],
      rates: h ? [cpu.u32(h + UNIT.rateA) >>> 0, cpu.u32(h + UNIT.rateB) >>> 0] : [],
    });
    return 0;
  });
  g.init();
  const sprintBit = perkSaveBit(perkIndex("Sprint"));
  const setOwned = (on: boolean) => {
    const cur = cpu.u32(sprintBit.at);
    cpu.setU32(sprintBit.at, on ? (cur | sprintBit.mask) >>> 0 : (cur & ~sprintBit.mask) >>> 0);
  };
  setOwned(owned);
  cpu.setU8(SAVE + SAVE_HUNTER, 0);
  cpu.setU32(MONSTERS_GLOBAL, MANAGER);
  // Kut-Ku and Lao-Shan Lung have stat sets (large); Velociprey none.
  cpu.setU8(CHUNKS + KUTKU * 0x1d0 + 0x14f, 3);
  cpu.setU8(CHUNKS + LAO_SHAN * 0x1d0 + 0x14f, 3);
  const record = capture ? spawnRecords(cpu, CAPTURE) : () => {};
  /** Hunter `h`, player `index`, in AREA, dashing: its rates as the dash stored them. */
  const dashing = (h: number, index: number, rate = DASH) => {
    cpu.setU16(h + UNIT.hunterIndex, index);
    cpu.setU16(h + UNIT.area, AREA);
    cpu.setU32(h + UNIT.rateA, rate);
    cpu.setU32(h + UNIT.rateB, rate);
  };
  dashing(HUNTER, 0);
  dashing(OTHER_HUNTER, 1);
  /** A monster of `type` in slot 0 of the manager, in `area`, engaged with `engaged`'s bits. */
  const monster = (type: number, engaged: number, { area = AREA, hp = 500, active = 1 } = {}) => {
    cpu.setU32(MANAGER + 0x1220, MONSTER);
    cpu.setU8(MONSTER + UNIT.flags, active);
    cpu.setU8(MONSTER + UNIT.type, type);
    cpu.setU8(MONSTER + UNIT.kind, 1);
    cpu.setU16(MONSTER + UNIT.area, area);
    cpu.setU16(MONSTER + UNIT.hp, hp);
    cpu.setU8(MONSTER + UNIT.engaged, engaged);
  };
  /** Hunter `h`'s dash makes its call (number `call` of hook 8's). */
  const dash = (h = HUNTER, call = before) => cpu.call(hooks.calls[call]!, [h, 0xffffffff, 0, 0]);
  const rates = (h = HUNTER) => [cpu.u32(h + UNIT.rateA) >>> 0, cpu.u32(h + UNIT.rateB) >>> 0];
  return { cpu, record, setOwned, dashing, monster, dash, rates, routine };
}

test("without the Sprint perk, the dash keeps its rate", () => {
  const w = world({ owned: false });
  w.dash();
  assert.deepEqual(w.rates(), [DASH, DASH]);
  assert.deepEqual(w.routine, [{ args: [HUNTER, 0xffffffff], rates: [DASH, DASH] }]);
});

test("with the Sprint perk, an unseen hunter's dash gets 3.25 before the game's routine runs", () => {
  const w = world();
  w.dash();
  assert.deepEqual(w.rates(), [DASH_SPRINT, DASH_SPRINT]);
  assert.deepEqual(w.routine, [{ args: [HUNTER, 0xffffffff], rates: [DASH_SPRINT, DASH_SPRINT] }]);
});

test("with Sprinter's 3.125 the sprint is 4.0625", () => {
  const w = world();
  w.dashing(HUNTER, 0, SPRINTER);
  w.dash();
  assert.deepEqual(w.rates(), [SPRINTER_SPRINT, SPRINTER_SPRINT]);
});

test("a rate that's neither the dash's nor Sprinter's is left as it is", () => {
  const w = world();
  w.dashing(HUNTER, 0, 0x40000000);
  w.cpu.setU32(HUNTER + UNIT.rateB, DASH);
  w.dash();
  assert.deepEqual(w.rates(), [0x40000000, DASH_SPRINT], "each rate on its own");
});

test("a large monster engaged with the hunter in their area keeps the dash's rate", () => {
  const w = world();
  w.monster(KUTKU, 1);
  w.dash();
  assert.deepEqual(w.rates(), [DASH, DASH]);
  assert.equal(w.routine.length, 1, "the game's routine still runs");
});

test("the moment one engages, the next frame's dash is the dash again", () => {
  const w = world();
  w.dash();
  assert.deepEqual(w.rates(), [DASH_SPRINT, DASH_SPRINT]);
  w.monster(KUTKU, 1);
  w.dashing(HUNTER, 0); // the dash stores its own rate every frame
  w.dash();
  assert.deepEqual(w.rates(), [DASH, DASH]);
});

test("monsters that haven't spotted this hunter leave the sprint", () => {
  const cases: [string, (w: ReturnType<typeof world>) => void][] = [
    ["engaged with another hunter", (w) => w.monster(KUTKU, 2)],
    ["in another area", (w) => w.monster(KUTKU, 1, { area: AREA + 1 })],
    ["not active", (w) => w.monster(KUTKU, 1, { active: 0 })],
    ["dead", (w) => w.monster(KUTKU, 1, { hp: 0 })],
    ["small", (w) => w.monster(VELOCIPREY, 1)],
    ["no manager", (w) => w.cpu.setU32(MONSTERS_GLOBAL, 0)],
  ];
  for (const [what, set] of cases) {
    const w = world();
    set(w);
    w.dash();
    assert.deepEqual(w.rates(), [DASH_SPRINT, DASH_SPRINT], what);
  }
});

test("a captured monster hasn't spotted anyone", () => {
  const w = world({ capture: true });
  w.monster(KUTKU, 1);
  w.record(MONSTER, 8);
  w.dash();
  assert.deepEqual(w.rates(), [DASH_SPRINT, DASH_SPRINT]);
  const caught = world({ capture: true });
  caught.monster(KUTKU, 1);
  caught.record(MONSTER, 1);
  caught.dash();
  assert.deepEqual(caught.rates(), [DASH, DASH]);
});

test("a siege monster in the area is always a fight", () => {
  const w = world();
  w.monster(LAO_SHAN, 0);
  w.dash();
  assert.deepEqual(w.rates(), [DASH, DASH]);
});

test("Sprint applies only to the local hunter, not other hunters online", () => {
  const w = world();
  w.dash(HUNTER);
  w.dash(OTHER_HUNTER);
  assert.deepEqual(w.rates(HUNTER), [DASH_SPRINT, DASH_SPRINT]);
  assert.deepEqual(w.rates(OTHER_HUNTER), [DASH, DASH]);
});

test("without the vitals externs, Sprint leaves the dash alone", () => {
  const w = world({ vitals: false });
  w.dash();
  assert.deepEqual(w.rates(), [DASH, DASH]);
});

test("another call of hook 8 is left alone", () => {
  const w = world({ before: 1 });
  w.dash(HUNTER, 0);
  assert.deepEqual(w.rates(), [DASH, DASH]);
  assert.equal(w.routine.length, 1);
  w.dash(HUNTER, 1);
  assert.deepEqual(w.rates(), [DASH_SPRINT, DASH_SPRINT], "its own call, the second");
});

test("a call with no hunter in RAM writes nothing", () => {
  const w = world();
  w.dash(0);
  assert.deepEqual(w.rates(), [DASH, DASH]);
  assert.deepEqual(w.routine[0]!.args, [0, 0xffffffff], "the game's routine still runs");
});

/** Where the stand-in `game_task` has the dash's code. */
const AT = 0x400;
const CALL_WORD = 0x0e69a8e0; // jal 0x09A6A380

/** A `game_task` with the dash's code at AT: its signature, the six run words, and its call. */
function gameTask(): Buffer {
  const file = Buffer.alloc(0x1000);
  RUN_ACTION_SIGNATURE.forEach((word, k) => file.writeUInt32LE(word, AT + k * 4));
  for (const [at, word] of RUN_WORDS) file.writeUInt32LE(word, AT + at);
  for (const [at, word] of SPRINT_CALL_WORDS) file.writeUInt32LE(word, AT + at);
  file.writeUInt32LE(CALL_WORD, AT + SPRINT_CALL);
  return file;
}
const found = (file: Buffer) => findSprintCall(overlayOf(file, GAME_TASK));

test("the dash's call is found after its rates", () => {
  const call = found(gameTask());
  assert.notEqual(typeof call, "string");
  if (typeof call === "string") return;
  assert.equal(call.call, GAME_TASK + AT + SPRINT_CALL);
  assert.equal(call.target, ROUTINE);
});

test("no dash, or a dash without its call, isn't found", () => {
  assert.equal(found(Buffer.alloc(0x1000)), "this game's dash code doesn't match");
  const notJal = gameTask();
  notJal.writeUInt32LE(0, AT + SPRINT_CALL);
  assert.equal(found(notJal), "this game's dash code doesn't match");
  for (const [at] of SPRINT_CALL_WORDS) {
    const file = gameTask();
    file.writeUInt32LE(0, AT + at);
    assert.equal(found(file), "this game's dash code doesn't match", `+0x${at.toString(16)}`);
  }
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the dash's call is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const call = findSprintCall(game.gameTask);
    assert.notEqual(typeof call, "string", String(call));
    if (region === "EU" && typeof call !== "string") {
      assert.equal(call.call, DASH_CALL);
      assert.equal(call.target, ROUTINE);
    }
  });
}
