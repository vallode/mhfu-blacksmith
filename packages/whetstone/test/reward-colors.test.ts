import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks, type HookSites } from "../src/patches/game-hooks.js";
import { FILL_SIGNATURE, WINDOW_SIGNATURE } from "../src/patches/hud-text.js";
import { ADDIU, LUI, hi16, jalTo } from "../src/patches/mips.js";
import { PICKER_SIGNATURE, QUEST_REWARD_SIGNATURE } from "../src/patches/poogie-luck.js";
import { prepareRewardColors, rewardColorsObjects } from "../src/patches/reward-colors.js";
import { REWARD_DRAW_SIGNATURE } from "../src/patches/send-all.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const HUD_UPDATE = 0x0883f270;
const GAUGES = 0x088405e4;
const CTRL_READ = 0x0890e120;
const CTRL = 0x09fe0000;
const HUD = 0x09a04ba0;
const SAVE = 0x09999c60;
const REWARDS = SAVE + 0x390;
const GAME_TASK = 0x09a5f200;
const QUEST_GLOBAL = 0x08a62c7c;
const QUEST = 0x09b20000;
const TABLES = 0x09b21000;
const BREAK_PROB = 0x089a7f64;
const CAP_PROB = BREAK_PROB + 0x10;
const RAND = 0x088900c4;
const CAP_BREAK = 0x08872444;
const PICKER = 0x0887265c;
const ICON_BATCH = 0x08832b98;
const FILL = 0x0882d8dc;
const WINDOW = 0x0882fc50;

const S0 = 16;
const S2 = 18;

const ROLL_SITE = FIRST_CALL_SITE;
const CAP_BREAK_SITE = FIRST_CALL_SITE + 1;
const CAP_PICK_SITE = FIRST_CALL_SITE + 2;
const GRID_SITE = FIRST_CALL_SITE + 3;

const EXTERNS = {
  rf_game_task: GAME_TASK,
  rf_fill: FILL,
  rf_window: WINDOW,
  rf_reward_quest: QUEST_GLOBAL,
  rf_reward_cap_prob: CAP_PROB,
  rf_reward_roll_site: ROLL_SITE,
  rf_reward_cap_break_site: CAP_BREAK_SITE,
  rf_reward_cap_pick_site: CAP_PICK_SITE,
  rf_reward_grid_site: GRID_SITE,
};

interface FillCall {
  hud: number;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

interface WindowCall {
  hud: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  alpha: number;
}

function readCString(cpu: Cpu, addr: number): string {
  const bytes: number[] = [];
  for (let i = 0; i < 64; i++) {
    const b = cpu.u8(addr + i);
    if (b === 0) break;
    bytes.push(b);
  }
  return Buffer.from(bytes).toString("utf8");
}

/** The game's exact selection sort on `save + 0x390` (EU 0x0887004C..0x08870160). */
function gameSort(cpu: Cpu, from: number, to: number) {
  for (let i = from; i + 1 < to; i++) {
    for (let j = i + 1; j < to; j++) {
      const aj = cpu.u16(REWARDS + j * 4);
      if (aj === 0) continue;
      const ai = cpu.u16(REWARDS + i * 4);
      if (aj < ai) {
        const qj = cpu.u16(REWARDS + j * 4 + 2);
        const qi = cpu.u16(REWARDS + i * 4 + 2);
        cpu.setU16(REWARDS + i * 4, aj);
        cpu.setU16(REWARDS + i * 4 + 2, qj);
        cpu.setU16(REWARDS + j * 4, ai);
        cpu.setU16(REWARDS + j * 4 + 2, qi);
      }
    }
  }
}

function harness() {
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...rewardColorsObjects()],
    BLOB,
    EXTERNS,
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);

  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [
      { hook: HOOK.questFrame, target: HUD_UPDATE },
      { hook: HOOK.hud, target: GAUGES },
      { hook: HOOK.pad, target: CTRL_READ },
    ],
    undefined,
    undefined,
    [],
    [
      { call: 0x0886fefc, target: RAND },
      { call: 0x08870044, target: CAP_BREAK },
      { call: 0x088725f4, target: PICKER },
      { call: 0x088256a4, target: ICON_BATCH },
    ],
  );
  cpu.load(HOOKS, hooks.code);

  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const fills: FillCall[] = [];
  const windows: WindowCall[] = [];
  let randQueue: number[] = [];
  let capDraws: { slot: number; item: number; qty: number; capture: boolean }[] = [];
  let iconBatchCalls = 0;

  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(GAUGES, () => 0);
  cpu.native.set(CTRL_READ, () => 1);
  cpu.native.set(RAND, () => randQueue.shift() ?? 0);
  cpu.native.set(PICKER, () => 0);
  cpu.native.set(CAP_BREAK, () => {
    const savedRa = cpu.reg[31]!;
    for (const d of capDraws) {
      cpu.reg[S2] = d.capture ? CAP_PROB : BREAK_PROB;
      cpu.call(hooks.calls[2]!, [0x09ce0000, REWARDS + d.slot * 4 + 2]);
      cpu.setU16(REWARDS + d.slot * 4, d.item);
      cpu.setU16(REWARDS + d.slot * 4 + 2, d.qty);
    }
    cpu.reg[31] = savedRa;
    return 0;
  });
  cpu.native.set(ICON_BATCH, () => {
    iconBatchCalls++;
    return 0;
  });
  cpu.native.set(FILL, () => {
    const sp = cpu.reg[29]! >>> 0;
    fills.push({
      hud: arg(0),
      x: arg(1),
      y: arg(2),
      w: arg(3),
      h: cpu.reg[8]! >>> 0,
      r: cpu.reg[9]! >>> 0,
      g: cpu.reg[10]! >>> 0,
      b: cpu.reg[11]! >>> 0,
      alpha: cpu.u32(sp),
    });
    return 0;
  });
  cpu.native.set(WINDOW, () => {
    const rect = arg(1);
    windows.push({
      hud: arg(0),
      x: cpu.u16(rect),
      y: cpu.u16(rect + 2),
      w: cpu.u16(rect + 4),
      h: cpu.u16(rect + 6),
      text: readCString(cpu, arg(2)),
      alpha: arg(3),
    });
    return 0;
  });

  // Load game_task marker ("game_tas") and quest tables pointer.
  const setGameTask = (loaded: boolean) => {
    cpu.write(GAME_TASK + 0x20, Buffer.from(loaded ? "game_tas" : "lobby_ta"));
  };
  setGameTask(true);
  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU32(QUEST + 0x5c, TABLES);
  cpu.setU16(TABLES, 0x8000);

  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const rollDraw = (slot: number, threshold: number, randVal: number, item?: number) => {
    randQueue = [randVal];
    cpu.reg[S0] = threshold & 0xff;
    cpu.reg[S2] = slot * 4;
    const out = cpu.call(hooks.calls[0]!, [0x08a631a0, 0]);
    assert.equal(out, randVal);
    if (item !== undefined) {
      cpu.setU16(REWARDS + slot * 4, item);
      cpu.setU16(REWARDS + slot * 4 + 2, 1);
    }
  };

  const finishRoll = (draws: typeof capDraws) => {
    capDraws = draws;
    cpu.call(hooks.calls[1]!, [QUEST]);
    gameSort(cpu, 0, 16);
    gameSort(cpu, 16, 32);
  };

  const tag = (slot: number, item: number, category: number) => {
    cpu.setU16(REWARDS + slot * 4, item);
    cpu.setU16(REWARDS + slot * 4 + 2, 1);
    cpu.call(blob.symbols.get("rf_reward_tag")!, [slot, category]);
  };

  const drawGrid = (state: number, cursor: number, comrade = 0) => {
    fills.length = 0;
    windows.length = 0;
    cpu.setU8(HUD + 0x120a, state);
    cpu.setU8(HUD + 0x120c, cursor);
    cpu.setU8(HUD + 0x1218, comrade);
    cpu.call(hooks.calls[3]!, [HUD, 1]);
  };

  const stepPad = () => cpu.call(hooks.stubs[2]!, [CTRL, 1]);

  return {
    cpu,
    fills,
    windows,
    rollDraw,
    finishRoll,
    tag,
    drawGrid,
    stepPad,
    setGameTask,
    iconBatchCalls: () => iconBatchCalls,
  };
}

test("tints Quest, Bonus, Capture, Break and Pact slots accurately across sorting and draws the hovered source label", () => {
  const h = harness();
  // Main table (0x8000): items 300 (slot 0) and 100 (slot 1), then threshold 0 ends main table.
  h.rollDraw(0, 32, 5, 300);
  h.rollDraw(1, 32, 7, 100);
  h.rollDraw(2, 0, 0); // roll (0) >= threshold (0) -> main_done = 1
  // Extra table (0x8001): items 200 (slot 2) and duplicate 100 (slot 3).
  h.rollDraw(2, 32, 1, 200);
  h.rollDraw(3, 32, 2, 100);
  h.rollDraw(4, 0, 0);

  // Capture/break slots 16..18: Break 500, Capture 400, Break 400 (duplicate).
  h.finishRoll([
    { slot: 16, item: 500, qty: 1, capture: false },
    { slot: 17, item: 400, qty: 1, capture: true },
    { slot: 18, item: 400, qty: 1, capture: false },
  ]);

  // Mod-added Pact reward in slot 4 (after sort).
  h.tag(4, 600, 5);

  // After exact selection sort:
  // Slots 0..4: 100(Quest), 100(Bonus), 200(Bonus), 300(Quest), 600(Pact)
  // Slots 16..18: 400(Capture), 400(Break), 500(Break)
  h.drawGrid(1, 16); // state 1 (Take reward), hovering slot 16 (Capture)
  assert.equal(h.iconBatchCalls(), 1, "game's icon batch setup still runs");

  // 8 cell fills + 1 swatch fill for the hovered label box.
  const cellFills = h.fills.filter((f) => f.w === 22 && f.h === 22);
  assert.equal(cellFills.length, 8);
  const bySlot = new Map(
    cellFills.map((f) => [((f.y - 0x2c) / 0x18) * 8 + (f.x - 0xe8) / 0x1c, f]),
  );
  const rgb = (slot: number) => {
    const f = bySlot.get(slot)!;
    return [f.r, f.g, f.b, f.alpha];
  };
  assert.deepEqual(rgb(0), [0x40, 0x80, 0xd0, 0x68], "slot 0: Quest (blue)");
  assert.deepEqual(rgb(1), [0xd8, 0xa8, 0x20, 0x68], "slot 1: Bonus (gold, duplicate item ID)");
  assert.deepEqual(rgb(2), [0xd8, 0xa8, 0x20, 0x68], "slot 2: Bonus (gold)");
  assert.deepEqual(rgb(3), [0x40, 0x80, 0xd0, 0x68], "slot 3: Quest (blue)");
  assert.deepEqual(rgb(4), [0xb8, 0x38, 0xd8, 0x68], "slot 4: Pact (purple)");
  assert.deepEqual(rgb(16), [0x30, 0xb8, 0x60, 0x68], "slot 16: Capture (green)");
  assert.deepEqual(rgb(17), [0xe0, 0x68, 0x20, 0x68], "slot 17: Break (orange, duplicate item ID)");
  assert.deepEqual(rgb(18), [0xe0, 0x68, 0x20, 0x68], "slot 18: Break (orange)");

  // Source label box for hovered slot 16 (Capture).
  assert.equal(h.windows.length, 1);
  assert.deepEqual(h.windows[0], {
    hud: HUD,
    x: 216,
    y: 4,
    w: 140,
    h: 24,
    text: "~C03Capture Reward~C00",
    alpha: 0xff,
  });
  const swatch = h.fills.find((f) => f.w === 8 && f.h === 8)!;
  assert.deepEqual(swatch, {
    hud: HUD,
    x: 224,
    y: 12,
    w: 8,
    h: 8,
    r: 0x30,
    g: 0xb8,
    b: 0x60,
    alpha: 0xff,
  });

  // Hovering slot 4 (Pact) in state 3 (pouch swap) dims both cells and label.
  h.drawGrid(3, 4);
  assert.equal(h.fills.find((f) => f.w === 22)!.alpha, 0x28);
  assert.equal(h.windows[0]!.text, "~C16Pact Reward~C00");
  assert.equal(h.windows[0]!.alpha, 0x60);

  // Hovering slot 0 (Quest) and slot 17 (Break) show their labels too.
  h.drawGrid(1, 0);
  assert.equal(h.windows[0]!.text, "~C22Quest Reward~C00");
  h.drawGrid(2, 17);
  assert.equal(h.windows[0]!.text, "~C11Break Reward~C00");

  // State 4 (Sell remaining items?): cells stay tinted, no hovered source label.
  h.drawGrid(4, 0);
  assert.equal(h.fills.filter((f) => f.w === 22).length, 8);
  assert.equal(h.windows.length, 0);

  // Taking slot 16 (zeroing it) removes its tint and label; swapping slot 4's item clears its tag.
  h.cpu.setU16(REWARDS + 16 * 4, 0);
  h.cpu.setU16(REWARDS + 4 * 4, 999);
  h.drawGrid(1, 16);
  assert.equal(h.fills.filter((f) => f.w === 22).length, 6);
  assert.equal(h.windows.length, 0);

  // Comrade's screen (HUD+0x1218 = 1) draws no tints or labels.
  h.drawGrid(1, 0, 1);
  assert.equal(h.fills.length, 0);
  assert.equal(h.windows.length, 0);

  // Returning to village (lobby_task) clears active so town/Trenya screens stay untouched.
  h.setGameTask(false);
  h.stepPad();
  h.drawGrid(1, 0, 0);
  assert.equal(h.fills.length, 0);
  assert.equal(h.windows.length, 0);
});

test("Treasure Hunting quests (no 0x8000 main table) tag quest slots as Bonus", () => {
  const h = harness();
  h.cpu.setU16(TABLES, 0x10c); // Treasure score tier table, not 0x8000
  h.rollDraw(0, 32, 0, 150);
  h.rollDraw(1, 0, 0);
  h.finishRoll([]);
  h.drawGrid(1, 0);
  const cell = h.fills.find((f) => f.w === 22)!;
  assert.deepEqual([cell.r, cell.g, cell.b], [0xd8, 0xa8, 0x20]);
  assert.equal(h.windows[0]!.text, "~C05Bonus Reward~C00");
});

/** Synthetic EBOOT with every signature and checked word for `prepareRewardColors`. */
function syntheticEboot() {
  const VADDR = 0x08804000;
  const OFFSET = 0x100;
  const SIZE = 0x4000;
  const elf = Buffer.alloc(OFFSET + SIZE);
  const write = (vaddr: number, w: number) => elf.writeUInt32LE(w >>> 0, OFFSET + (vaddr - VADDR));
  const writeSeq = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => write(vaddr + k * 4, w));

  const fillAt = VADDR + 0x100;
  const windowAt = VADDR + 0x200;
  const pickerAt = VADDR + 0x300;
  const drawAt = VADDR + 0x500;
  const gridAt = VADDR + 0xb00;
  const rewardWalkAt = VADDR + 0x1200;
  const capBreakAt = VADDR + 0x1600;
  const iconBatchAt = VADDR + 0x1a00;
  const randAt = VADDR + 0x1b00;
  const opaqueFillAt = VADDR + 0x1c00;

  writeSeq(fillAt, FILL_SIGNATURE);
  writeSeq(windowAt, WINDOW_SIGNATURE);
  writeSeq(pickerAt, PICKER_SIGNATURE);
  writeSeq(drawAt, REWARD_DRAW_SIGNATURE);
  for (const off of [0x2ec, 0x34c, 0x3f0, 0x450]) write(drawAt + off, jalTo(gridAt));

  write(gridAt + 0x54, 0x92a21218);
  write(gridAt + 0x60, 0x240200e8);
  write(gridAt + 0x68, 0x2402002c);
  write(gridAt + 0x70, 0x24020004);
  write(gridAt + 0x74, 0x24140008);
  write(gridAt + 0x200, 0x24070016);
  write(gridAt + 0x21c, jalTo(opaqueFillAt));
  write(gridAt + 0x224, 0x2622001c);
  write(gridAt + 0x234, 0x26c20018);
  write(gridAt + 0x248, jalTo(iconBatchAt));
  write(gridAt + 0x24c, 0x24050001);

  writeSeq(rewardWalkAt, QUEST_REWARD_SIGNATURE);
  const luiV0 = (addr: number) => ((LUI << 26) | (2 << 16) | hi16(addr)) >>> 0;
  const lwA0 = (addr: number) => ((0x23 << 26) | (2 << 21) | (4 << 16) | (addr & 0xffff)) >>> 0;
  write(rewardWalkAt - 0xd8, luiV0(QUEST_GLOBAL));
  write(rewardWalkAt - 0xd4, lwA0(QUEST_GLOBAL));
  write(rewardWalkAt - 0xc4, luiV0(QUEST_GLOBAL));
  write(rewardWalkAt - 0xc0, lwA0(QUEST_GLOBAL));
  write(rewardWalkAt - 0x2c, jalTo(randAt));
  write(rewardWalkAt - 0x28, 0x00002821);
  write(rewardWalkAt - 0x24, 0x3043ffff);
  write(rewardWalkAt - 0x0c, 0x0050082a);
  write(rewardWalkAt + 0x118, 0x02a02021);
  write(rewardWalkAt + 0x11c, jalTo(capBreakAt));
  write(rewardWalkAt + 0x120, 0x00000000);
  write(rewardWalkAt + 0x130, 0x246a0390);
  write(rewardWalkAt + 0x148, 0x28e10010);
  write(rewardWalkAt + 0x164, 0x00a4082a);
  write(rewardWalkAt + 0x1bc, 0x246a03d0);
  write(rewardWalkAt + 0x1d4, 0x28e10020);
  write(rewardWalkAt + 0x1f0, 0x00a4082a);

  const luiS2 = (addr: number) => ((LUI << 26) | (S2 << 16) | hi16(addr)) >>> 0;
  const addiuS2 = (addr: number) =>
    ((ADDIU << 26) | (S2 << 21) | (S2 << 16) | (addr & 0xffff)) >>> 0;
  write(capBreakAt + 0x108, luiS2(BREAK_PROB));
  write(capBreakAt + 0x110, addiuS2(BREAK_PROB));
  write(capBreakAt + 0x158, luiS2(CAP_PROB));
  write(capBreakAt + 0x168, addiuS2(CAP_PROB));
  write(capBreakAt + 0x1b0, jalTo(PICKER ? pickerAt : 0));
  write(capBreakAt + 0x1b4, 0x24450392);

  const sites = { segment: { offset: OFFSET, vaddr: VADDR, size: SIZE } } as HookSites;
  return {
    elf,
    sites,
    fillAt,
    windowAt,
    pickerAt,
    gridAt,
    rewardWalkAt,
    capBreakAt,
    iconBatchAt,
    randAt,
  };
}

test("prepareRewardColors finds all externs and calls, and rejects mismatched EBOOTs", () => {
  const s = syntheticEboot();
  const found = prepareRewardColors(s.elf, s.sites, { loadBase: GAME_TASK });
  assert.equal(typeof found, "object");
  if (typeof found === "string") return;
  assert.deepEqual(found.externs, {
    rf_game_task: GAME_TASK,
    rf_fill: s.fillAt,
    rf_window: s.windowAt,
    rf_reward_quest: QUEST_GLOBAL,
    rf_reward_cap_prob: CAP_PROB,
  });
  assert.deepEqual(found.calls, {
    roll: { call: s.rewardWalkAt - 0x2c, target: s.randAt, site: "rf_reward_roll_site" },
    capBreak: {
      call: s.rewardWalkAt + 0x11c,
      target: s.capBreakAt,
      site: "rf_reward_cap_break_site",
    },
    capPick: { call: s.capBreakAt + 0x1b0, target: s.pickerAt, site: "rf_reward_cap_pick_site" },
    grid: { call: s.gridAt + 0x248, target: s.iconBatchAt, site: "rf_reward_grid_site" },
  });

  // Corrupting a checked grid layout constant rejects cleanly.
  const broken = Buffer.from(s.elf);
  broken.writeUInt32LE(
    0x24070018,
    s.sites.segment.offset + (s.gridAt + 0x200 - s.sites.segment.vaddr),
  );
  assert.match(
    String(prepareRewardColors(broken, s.sites, { loadBase: GAME_TASK })),
    /reward grid layout/,
  );
});
