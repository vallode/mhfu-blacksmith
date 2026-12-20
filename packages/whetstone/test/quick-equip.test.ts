import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import {
  CONFIRM_OPEN,
  FADE_STEPS,
  HIDE,
  HIDE_STEP,
  QUEUE_CASES,
  ROW_SWITCH,
  STEP_SWITCH,
  WAIT_STEP,
  prepareQuickEquip,
  quickEquipObjects,
} from "../src/patches/quick-equip.js";
import { swapConfirmObjects } from "../src/patches/swap-confirm.js";
import { BUTTON, GAME_TASK as LOBBY, bootBlob, overlayOf } from "./game.js";

// ---------------------------------------------------------------- the finder

const CASES = LOBBY + 0x100;
const STEP = LOBBY + 0x400;
const HANDLERS = STEP + 0x100;
const TABLE = LOBBY + 0x800;
const ROWS = LOBBY + 0x900;
const ROW_TABLE = LOBBY + 0xa00;
const GRID = LOBBY + 0x1000;
const OPEN = GRID + 0x100;
const CONFIRM = BUTTON.cross;
const FADE = FADE_STEPS.reduce((bits, s) => bits | (1 << s), 0);

/** A synthetic `lobby_task` with the rebuild's step and Change Equipment's grid, as EU has them. */
function lobbyTask() {
  const buf = Buffer.alloc(0x2000);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - LOBBY + k * 4));
  const set = (at: number, w: number) => words(at, [w]);

  words(CASES, QUEUE_CASES);
  set(CASES + 0x20, jalTo(LOBBY + 0x1f00));
  set(CASES + 0x30, jalTo(STEP));
  words(STEP + 0x48, STEP_SWITCH);
  set(STEP + 0x48 + 0x10, 0x3c040000 | hi16(TABLE));
  set(STEP + 0x48 + 0x14, 0x24840000 | (TABLE & 0xffff));
  for (let s = 0; s < 24; s++) {
    const handler = HANDLERS + s * 0x10;
    set(TABLE + s * 4, handler);
    if ((FADE >> s) & 1) words(handler, [WAIT_STEP[0], 0x10000010, WAIT_STEP[2]]);
    else if (s === HIDE) words(handler, HIDE_STEP);
  }

  words(ROWS, ROW_SWITCH);
  set(ROWS + 0xc, 0x3c030000 | hi16(ROW_TABLE));
  set(ROWS + 0x14, 0x24630000 | (ROW_TABLE & 0xffff));
  set(ROWS + 0x2c, jalTo(GRID));
  for (let k = 0; k < 6; k++) set(ROW_TABLE + k * 4, ROWS + 0x28 + k * 0x10);
  words(GRID + 0x20, [0x24020002, 0xa2420035]);
  words(OPEN, CONFIRM_OPEN);
  set(OPEN + 4, 0x30420000 | CONFIRM);
  set(OPEN + 0x158, 0x32020000 | CONFIRM);

  const find = (): ReturnType<typeof prepareQuickEquip> => prepareQuickEquip(overlayOf(buf, LOBBY));
  return { words, set, find };
}

const REBUILD = "this game's hunter rebuild in town doesn't match";
const CHANGE = "this game's Change Equipment doesn't match";

test("finds the rebuild's step call and the grid's call, with the fade's steps and the confirm button", () => {
  const found = lobbyTask().find();
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, {
    rf_quick_waits: 0x71c000,
    rf_quick_hide: HIDE + 1,
    rf_quick_confirm: CONFIRM,
  });
  assert.deepEqual(
    found.calls.map(({ call, target, site }) => ({ call, target, site })),
    [
      { call: CASES + 0x30, target: STEP, site: "rf_quick_rebuild_site" },
      { call: ROWS + 0x2c, target: GRID, site: "rf_quick_change_site" },
    ],
  );
});

test("JP's confirm button (○) is read from the grid", () => {
  const t = lobbyTask();
  t.set(OPEN + 4, 0x30422000);
  t.set(OPEN + 0x158, 0x32022000);
  const found = t.find();
  assert.ok(typeof found !== "string");
  assert.equal(found.externs.rf_quick_confirm, 0x2000);
});

test("the rebuild's guards", () => {
  const refused = (change: (t: ReturnType<typeof lobbyTask>) => void, why = REBUILD) => {
    const t = lobbyTask();
    change(t);
    assert.equal(t.find(), why);
  };
  // No queue frame, or two.
  refused((t) => t.set(CASES, 0));
  refused((t) => t.words(LOBBY + 0x1800, QUEUE_CASES));
  // The step's switch: not there, another field, or another count of steps.
  refused((t) => t.set(STEP + 0x48 + 0x24, 0x00800008));
  refused((t) => t.set(STEP + 0x48, 0x8e050424));
  refused((t) => t.set(STEP + 0x48 + 4, 0x2ca10019));
  // A step's code before the step or past the overlay.
  refused((t) => t.set(TABLE + 3 * 4, STEP - 4));
  refused((t) => t.set(TABLE + 3 * 4, LOBBY + 0x2000));
  // A part's step that only moves on, or a fade step that doesn't.
  refused((t) => t.words(HANDLERS + 5 * 0x10, [WAIT_STEP[0], 0x10000010, WAIT_STEP[2]]));
  refused((t) => t.set(HANDLERS + 15 * 0x10, 0));
  // A wait whose second word isn't a branch.
  refused((t) => t.set(HANDLERS + 21 * 0x10 + 4, 0x14000010));
  // No hide, two, or another step's.
  refused((t) => t.set(HANDLERS + HIDE * 0x10, 0));
  refused((t) => t.words(HANDLERS + 19 * 0x10, HIDE_STEP));
  refused((t) => {
    t.set(HANDLERS + HIDE * 0x10, 0);
    t.words(HANDLERS + 18 * 0x10, HIDE_STEP);
  });
});

test("Change Equipment's guards", () => {
  const refused = (change: (t: ReturnType<typeof lobbyTask>) => void) => {
    const t = lobbyTask();
    change(t);
    assert.equal(t.find(), CHANGE);
  };
  // No row switch, or two.
  refused((t) => t.set(ROWS, 0));
  refused((t) => t.words(LOBBY + 0x1c00, ROW_SWITCH));
  // The table's first row isn't the grid's case.
  refused((t) => t.set(ROW_TABLE, ROWS + 0x38));
  // No confirmation in the grid, or two, or one past its reach.
  refused((t) => t.set(OPEN + 0x54, 0));
  refused((t) => t.words(GRID + 0x300, CONFIRM_OPEN));
  refused((t) => {
    t.words(
      OPEN,
      CONFIRM_OPEN.map(() => 0),
    );
    t.words(GRID + 0x800, CONFIRM_OPEN);
  });
  // A confirm button of 0, or the confirmation testing another.
  refused((t) => t.set(OPEN + 4, 0x30420000));
  refused((t) => t.set(OPEN + 0x158, 0x32022000));
  // No weapon of another kind before the confirmation, or two.
  refused((t) => t.set(GRID + 0x24, 0));
  refused((t) => t.words(GRID + 0x40, [0x24020002, 0xa2420035]));
  refused((t) => {
    t.words(GRID + 0x20, [0, 0]);
    t.words(OPEN + 0x200, [0x24020002, 0xa2420035]);
  });
});

// ---------------------------------------------------------------- the blob

const QUEUE = 0x09b23268;
const MENU = 0x09b1a848;
const CALLS = [
  { call: 0x09a7c96c, target: 0x09a7d900 },
  { call: 0x09adfa1c, target: 0x09adfb30 },
];
const CIRCLE = BUTTON.circle;
const RESULT = 0x55;

/** Swap × and ○ on, with no sites of its own: the grid below then has the two traded. */
const SWAPPED = {
  externs: {
    rf_swap_confirm: 2,
    sceKernelDcacheWritebackAll: 0x08800100,
    sceKernelIcacheInvalidateAll: 0x08800100,
  },
  data: { rf_swap_sites: Buffer.alloc(4) },
};

function game(swapped = false) {
  const g = bootBlob({
    objects: swapped ? [...quickEquipObjects(), ...swapConfirmObjects()] : quickEquipObjects(),
    externs: {
      rf_quick_rebuild_site: FIRST_CALL_SITE,
      rf_quick_change_site: FIRST_CALL_SITE + 1,
      rf_quick_waits: FADE,
      rf_quick_hide: HIDE + 1,
      rf_quick_confirm: CONFIRM,
      ...(swapped ? SWAPPED.externs : {}),
    },
    data: swapped ? SWAPPED.data : undefined,
    hooks: { calls: CALLS },
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;

  // The rebuild's step: the parts move on two when loaded, else ask for the
  // file and move on one, and wait for it; 23 ends the request, and a step
  // past the table does nothing.
  const stepAt = QUEUE + 0x420;
  const loading = new Set<number>();
  let fileReady = true;
  const ran: number[] = [];
  cpu.native.set(CALLS[0]!.target, () => {
    assert.equal(arg(0), QUEUE);
    const s = cpu.u32(stepAt);
    ran.push(s);
    if (s >= 24) return RESULT;
    if (s === 23) cpu.setU32(stepAt, 0);
    else if (s < 14 && s % 2 === 0) cpu.setU32(stepAt, s + (loading.has(s) ? 1 : 2));
    else if (s < 14) {
      if (fileReady) cpu.setU32(stepAt, s + 1);
    } else cpu.setU32(stepAt, s + 1);
    return RESULT;
  });

  // The grid: the confirm button opens the confirmation on a piece (falling
  // into its code without the button); there it equips, ○ goes back. Step 2
  // waits for the queue, then works out the stats (+0x3B 1), and the frame
  // after goes back to the grid. In the grid, ○ closes Change Equipment
  // (step 7 here, standing for the parent's close). With Swap × and ○ on,
  // the game's tests have the two traded.
  const [CONFIRM_TEST, BACK_TEST] = swapped ? [CIRCLE, CONFIRM] : [CONFIRM, CIRCLE];
  const equipped: number[] = [];
  const pressed: { step: number; buttons: number }[] = [];
  let busy = false;
  let stats = 0;
  cpu.native.set(CALLS[1]!.target, () => {
    assert.equal(arg(0), MENU);
    const buttons = arg(1);
    const step = cpu.u8(MENU + 0x3a);
    pressed.push({ step, buttons });
    if (step === 0 && buttons & CONFIRM_TEST) cpu.setU8(MENU + 0x3a, 1);
    else if (step === 0 && buttons & BACK_TEST) cpu.setU8(MENU + 0x3a, 7);
    else if (step === 1 && buttons & CONFIRM_TEST) {
      equipped.push(cpu.u32(MENU + 0x50));
      cpu.setU8(MENU + 0x3a, 2);
      cpu.setU8(MENU + 0x3b, 0);
    } else if (step === 1 && buttons & BACK_TEST) cpu.setU8(MENU + 0x3a, 0);
    else if (step === 2 && cpu.u8(MENU + 0x3b) === 0) {
      if (!busy) {
        stats++;
        cpu.setU8(MENU + 0x3b, 1);
      }
      return 0;
    } else if (step === 2) {
      cpu.setU8(MENU + 0x3a, 0);
      return 0;
    }
    return RESULT;
  });

  g.init();

  return {
    cpu,
    symbol: g.symbol,
    ran,
    equipped,
    pressed,
    loading,
    setFileReady: (ready: boolean) => (fileReady = ready),
    setBusy: (b: boolean) => (busy = b),
    stats: () => stats,
    step: () => cpu.u32(stepAt),
    /** A frame of the rebuild queue. */
    rebuild: () => cpu.call(hooks.calls[0]!, [QUEUE, 0, 0, 0]) >>> 0,
    /** A frame of Change Equipment's grid, the cursor on `piece` (0 for none) of `kind`. */
    grid: (buttons: number, piece = 7, kind = 0) => {
      cpu.setU32(MENU + 0x50, piece);
      cpu.setU8(MENU + 0x35, kind);
      return cpu.call(hooks.calls[1]!, [MENU, buttons, 0, 0]) >>> 0;
    },
    gridStep: () => cpu.u8(MENU + 0x3a),
    /** The buttons each call of the grid saw, with its step. */
    seen: () => pressed.map(({ step, buttons }) => [step, buttons]),
  };
}

test("a rebuild with nothing to load takes two frames, without the fade's", () => {
  const g = game();
  assert.equal(g.rebuild(), RESULT);
  // The parts and the weapon, the fade out skipped, then the hide: the frame ends.
  assert.deepEqual(g.ran, [0, 2, 4, 6, 8, 10, 12, 17]);
  assert.equal(g.step(), 18);
  g.ran.length = 0;
  g.rebuild();
  // Built and shown, the fade in skipped, and the end.
  assert.deepEqual(g.ran, [18, 19, 23]);
  assert.equal(g.step(), 0);
});

test("a rebuild stops at a file's wait and goes on when it's loaded", () => {
  const g = game();
  g.loading.add(4);
  g.setFileReady(false);
  g.rebuild();
  assert.deepEqual(g.ran, [0, 2, 4, 5]);
  assert.equal(g.step(), 5);
  g.ran.length = 0;
  g.rebuild();
  assert.deepEqual(g.ran, [5]);
  g.ran.length = 0;
  g.setFileReady(true);
  g.rebuild();
  assert.deepEqual(g.ran, [5, 6, 8, 10, 12, 17]);
});

test("a step past the table runs as the game's, once", () => {
  const g = game();
  g.cpu.setU32(QUEUE + 0x420, 30);
  g.rebuild();
  assert.deepEqual(g.ran, [30]);
});

test("the confirm button on a piece puts it on in the same frame", () => {
  const g = game();
  assert.equal(g.grid(CONFIRM, 7), RESULT);
  assert.deepEqual(g.equipped, [7]);
  assert.equal(g.gridStep(), 2);
  assert.deepEqual(
    g.pressed.map((p) => p.buttons),
    [CONFIRM, CONFIRM],
  );
});

test("with Swap × and ○ on, ○ on a piece puts it on: the confirmation gets ○ too", () => {
  const g = game(true);
  g.grid(CIRCLE, 7);
  assert.deepEqual(g.equipped, [7]);
  assert.equal(g.gridStep(), 2);
  assert.deepEqual(
    g.pressed.map((p) => p.buttons),
    [CIRCLE, CIRCLE],
  );
});

test("taking a piece off still asks, and ○ goes back", () => {
  const g = game();
  g.grid(CONFIRM, 0);
  assert.equal(g.gridStep(), 1);
  assert.deepEqual(g.equipped, []);
  g.grid(CIRCLE, 0);
  assert.equal(g.gridStep(), 0);
  assert.deepEqual(
    g.pressed.map((p) => p.buttons),
    [CONFIRM, CIRCLE],
  );
});

test("a weapon of another kind still asks", () => {
  const g = game();
  g.grid(CONFIRM, 7, 2);
  assert.equal(g.gridStep(), 1);
  assert.deepEqual(g.equipped, []);
  g.grid(CONFIRM, 7, 2);
  assert.deepEqual(g.equipped, [7]);
  assert.deepEqual(
    g.pressed.map((p) => p.buttons),
    [CONFIRM, CONFIRM],
  );
});

test("the grid runs once in a frame that opens nothing", () => {
  const g = game();
  g.grid(0);
  g.grid(0x10);
  assert.equal(g.gridStep(), 0);
  assert.deepEqual(
    g.pressed.map((p) => p.buttons),
    [0, 0x10],
  );
});

const UP = 0x10;
const NAVIGATION = 0x10 | 0x20 | 0x40 | 0x80 | 0x100 | 0x200;

test("while the piece loads, the d-pad moves the grid's cursor and the wait stays", () => {
  const g = game();
  g.grid(CONFIRM, 7);
  g.setBusy(true);
  g.pressed.length = 0;
  // Every button held: the wait runs as the game's, then the grid sees only the d-pad, L and R.
  const all = 0xffff;
  assert.equal(g.grid(all), 0, "the wait's result");
  assert.deepEqual(g.seen(), [
    [2, all],
    [0, all & NAVIGATION],
  ]);
  assert.equal(g.gridStep(), 2);
  assert.equal(g.stats(), 0);
  assert.deepEqual(g.equipped, [7]);
  // Nothing pressed: the same, and still waiting.
  g.pressed.length = 0;
  assert.equal(g.grid(0), 0);
  assert.deepEqual(g.seen(), [
    [2, 0],
    [0, 0],
  ]);
  assert.equal(g.gridStep(), 2);
});

test("○ can't close Change Equipment while the piece loads", () => {
  const g = game();
  g.grid(CONFIRM, 7);
  g.setBusy(true);
  g.grid(CIRCLE);
  assert.equal(g.gridStep(), 2);
});

test("a confirm button while the piece loads equips nothing", () => {
  const g = game();
  g.grid(CONFIRM, 7);
  g.setBusy(true);
  g.grid(CONFIRM, 9);
  assert.deepEqual(g.equipped, [7]);
  assert.equal(g.gridStep(), 2);
});

test("when the piece has loaded, the stats, the way back and the grid's cursor run in one frame", () => {
  const g = game();
  g.grid(CONFIRM, 7);
  g.setBusy(false);
  g.pressed.length = 0;
  // The confirm button too: only the d-pad reaches the grid this frame.
  assert.equal(g.grid(UP | CONFIRM), 0, "the wait's result");
  assert.deepEqual(g.seen(), [
    [2, UP | CONFIRM],
    [2, UP | CONFIRM],
    [0, UP],
  ]);
  assert.equal(g.stats(), 1);
  assert.equal(g.gridStep(), 0);
  assert.deepEqual(g.equipped, [7]);
});

test("after the piece has loaded, the confirm button puts the next piece on", () => {
  const g = game();
  g.grid(CONFIRM, 7);
  g.grid(0);
  g.grid(CONFIRM, 9);
  assert.deepEqual(g.equipped, [7, 9]);
  assert.equal(g.gridStep(), 2);
});

test("the wait's last frame, if the game left it, goes back to the grid and runs its cursor", () => {
  const g = game();
  g.cpu.setU8(MENU + 0x3a, 2);
  g.cpu.setU8(MENU + 0x3b, 1);
  g.grid(UP | CONFIRM);
  assert.deepEqual(g.seen(), [
    [2, UP | CONFIRM],
    [0, UP],
  ]);
  assert.equal(g.gridStep(), 0);
});

test("whatever the grid does in the cursor's frame, the wait and its stats step stay", () => {
  const g = game();
  g.grid(CONFIRM, 7);
  g.setBusy(true);
  // A grid that changes its step and the wait's byte on the d-pad (none does).
  g.cpu.native.set(CALLS[1]!.target, () => {
    if (g.cpu.u8(MENU + 0x3a) === 0) {
      g.cpu.setU8(MENU + 0x3a, 5);
      g.cpu.setU8(MENU + 0x3b, 1);
    }
    return RESULT;
  });
  g.grid(UP);
  assert.equal(g.gridStep(), 2);
  assert.equal(g.cpu.u8(MENU + 0x3b), 0);
});

test("rf_quick_equip_loading says whether the grid is waiting for its piece", () => {
  const g = game();
  const loading = (menu = MENU) => g.cpu.call(g.symbol("rf_quick_equip_loading"), [menu]);
  assert.equal(loading(), 0, "nothing equipped yet");
  g.grid(CONFIRM, 7);
  assert.equal(loading(), 1, "from the frame it's put on");
  assert.equal(loading(MENU + 0x100), 0, "another menu");
  g.setBusy(true);
  g.grid(0);
  assert.equal(loading(), 1, "still loading");
  g.cpu.setU8(MENU + 0x3a, 0);
  assert.equal(loading(), 0, "the grid no longer waits");
  g.cpu.setU8(MENU + 0x3a, 2);
  g.setBusy(false);
  g.grid(0);
  assert.equal(loading(), 0, "loaded");
  g.grid(CONFIRM, 0);
  assert.equal(loading(), 0, "a confirmation isn't a wait");
});
