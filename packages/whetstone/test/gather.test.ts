import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { gatherObjects, prepareGather } from "../src/patches/gather.js";
import { FIND_SPOT_SIGNATURE } from "../src/patches/perks-fortune.js";
import { HAND_GATHER_SIGNATURE, ZONE_TEST_SIGNATURE } from "../src/patches/perks-gathering.js";
import { USE_AT_SPOT_SIGNATURE } from "../src/patches/perks-kits.js";
import { HUD, SAVE, bootBlob, overlayOf } from "./game.js";

const SAVE_GLOBAL = 0x089cc438;
const POUCH = 0x6aea6;
const HUNTER = 0x09b30000;
const QUEST_GLOBAL = 0x09b90000;
const QUEST = 0x09b91000;
const NODES = 0x09b50000;
const CTRL = 0x09b70000;
const NODES_FN = 0x0890f000;
const FINDER = 0x0890f100;
const BLOCKED = 0x0890f200;
const BLOCKED2 = 0x0890f300;
const ZONE = 0x0890f400;
const USE = 0x0890f500;
const CARVE = 0x0890f600;
const FIND_SPOT = 0x0890f700;
const CARVE_SPOT = 0x09b60000;
const CARVES_GLOBAL = 0x089cc500;
const CARVES = 0x09a40000;
const FRAME_FN = 0x0890e000;
const PAD_FN = 0x0890e120;
const REWARDS_FN = 0x0890e200;
/** pouch-slots.c's pouch, moved into the save data, and its slot count. */
const LIVE_FN = 0x0890e300;
const SIZE_FN = 0x0890e310;
/** `use_at_spot` and ○'s calls of it (EU). */
const SPOT = 0x09aa6d70;
const CALLS = [0x09aa5384, 0x09aa5be8, 0x09aa9530];
const CIRCLE = 0x2000;
const CROSS = 0x4000;
const SQUARE = 0x8000;
const KIND = { hand: 0, mine: 3, bug: 4 };
const USUAL = 0x400ccccd;
const FAST = 0x40333333;

/** The blob with Easier gathering on a small MIPS CPU, its pouch at `live` (pouch-slots.c) if given. */
function gathering({ carveTest = true, carveSpot = true, live = 0, size = 24 } = {}) {
  const g = bootBlob({
    objects: gatherObjects(),
    externs: {
      rf_gather_site: FIRST_CALL_SITE,
      rf_gather_calls: CALLS.length,
      rf_gather_finder: FINDER,
      rf_gather_blocked: BLOCKED,
      rf_gather_blocked2: BLOCKED2,
      rf_gather_save: SAVE_GLOBAL,
      rf_gather_pouch: POUCH,
      rf_gather_nodes: NODES_FN,
      rf_gather_quest: QUEST_GLOBAL,
      rf_gather_zone: ZONE,
      rf_gather_use: USE,
      ...(carveTest && { rf_carve_kind: CARVE, rf_carve_spots: CARVES_GLOBAL }),
      ...(carveSpot && { rf_gather_spot: FIND_SPOT }),
      ...(live && { rf_pouch_live: LIVE_FN, rf_pouch_size: SIZE_FN }),
    },
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: FRAME_FN },
        { hook: HOOK.pad, target: PAD_FN },
        { hook: HOOK.rewards, target: REWARDS_FN },
      ],
      calls: CALLS.map((call) => ({ call, target: SPOT })),
    },
    stubs: [FRAME_FN, PAD_FN, REWARDS_FN],
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;

  if (live) {
    cpu.native.set(LIVE_FN, () => live);
    cpu.native.set(SIZE_FN, () => size);
  }
  let point = -1;
  let blocked = 0;
  /** `use_at_spot`'s calls: the mode, and the item in hand at the time. */
  const used: { mode: number; item: number }[] = [];
  const slotItem = (k: number) => cpu.u16((live || SAVE + POUCH) + k * 4);
  cpu.native.set(SPOT, () => {
    used.push({ mode: arg(1), item: slotItem(cpu.u16(HUNTER + 0x648)) });
    return 7;
  });
  /** Where the finder says the point is: the first node's place unless moved. */
  let pointAt: [number, number, number] | null = null;
  cpu.native.set(FINDER, () => {
    if (point < 0) return 0xffff;
    cpu.setU16(arg(1), point);
    const [x, y, z] = pointAt ?? [cpu.u32(NODES), cpu.u32(NODES + 4), cpu.u32(NODES + 8)];
    cpu.setU32(arg(2), x);
    cpu.setU32(arg(2) + 4, y);
    cpu.setU32(arg(2) + 8, z);
    return 1;
  });
  let zone = 0;
  /** `item_use`'s calls. */
  const cast: { mode: number; item: number }[] = [];
  cpu.native.set(ZONE, () => zone);
  cpu.native.set(USE, () => {
    cast.push({ mode: arg(1), item: slotItem(cpu.u16(HUNTER + 0x648)) });
    return 0;
  });
  let carve = 0xffff;
  /** The carve test's calls. */
  const carveTests: number[] = [];
  cpu.native.set(CARVE, () => {
    assert.deepEqual([arg(0), arg(1)], [CARVES, HUNTER]);
    carveTests.push(carve);
    return carve;
  });
  /** The carves left on the spot in reach, or null for none in reach. */
  let left: number | null = null;
  let bodyAt = CARVE_SPOT;
  cpu.native.set(FIND_SPOT, () => {
    assert.equal(arg(1), HUNTER);
    if (left == null) return 0;
    cpu.setU16(bodyAt + 0x12, left);
    return bodyAt;
  });
  cpu.native.set(BLOCKED, () => blocked);
  cpu.native.set(BLOCKED2, () => 0);
  cpu.native.set(NODES_FN, () => NODES);

  cpu.setU32(SAVE_GLOBAL, SAVE);
  cpu.setU32(CARVES_GLOBAL, CARVES);
  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU32(HUD + 0x530, HUNTER);
  g.init();

  const base = live || SAVE + POUCH;
  const put = (k: number, item: number, count: number) => {
    cpu.setU16(base + k * 4, item);
    cpu.setU16(base + k * 4 + 2, count);
  };
  const pouch = (...slots: [item: number, count: number][]) => {
    cpu.fill(base, (live ? 49 : 25) * 4, 0);
    slots.forEach(([item, count], k) => put(k, item, count));
  };
  const frame = () => cpu.call(hooks.stubs[0]!, [HUD]);
  /** The buttons the game was left with at the last pad read. */
  let seen = 0;
  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    g.hook(2, CTRL);
    return (seen = cpu.u32(CTRL + 4));
  };
  return {
    cpu,
    pouch,
    put,
    frame,
    pad,
    seen: () => seen,
    used,
    cast,
    zone: (kind: number) => (zone = kind),
    rewards: () => cpu.call(hooks.stubs[2]!, [0]),
    at: (kind: number) => (point = kind),
    /** The finder's point somewhere no node is. */
    elsewhere: () => (pointAt = [0x42000000, 0, 0]),
    block: () => (blocked = 1),
    /** A carve of `kind` in reach, or none. */
    carve: (kind = 0xffff) => (carve = kind),
    carveTests,
    body: (carves: number | null, at = CARVE_SPOT) => ([left, bodyAt] = [carves, at]),
    /** ○'s call `k`, with `mode`. */
    press: (mode = 0, k = 0) => cpu.call(hooks.calls[k]!, [HUNTER, mode]) >>> 0,
    node: (count: number) => {
      cpu.fill(NODES, 24, 0);
      cpu.setU32(NODES, 0x41200000);
      cpu.setU16(NODES + 0x12, count);
      cpu.setU32(NODES + 24, 0xbf800000);
    },
  };
}

test("○ at a mining or bug point uses the best tool carried, then puts the selection back", () => {
  for (const [kind, tools] of [
    [KIND.mine, [0x4c9, 0x90, 0x91, 0x92]],
    [KIND.bug, [0x4ca, 0x94, 0x95, 0x96]],
  ] as const) {
    const g = gathering();
    g.at(kind);
    for (let n = 1; n <= tools.length; n++) {
      g.pouch([0x5, 3], ...tools.slice(0, n).map((item): [number, number] => [item, 1]));
      g.cpu.setU16(HUNTER + 0x648, 0);
      assert.equal(g.press(n % 2, n % 3), 7, "the game's own result");
      assert.deepEqual(g.used.at(-1), { mode: 2, item: tools[n - 1] });
      assert.equal(g.cpu.u16(HUNTER + 0x648), 0);
    }
  }
});

test("○ is left as it was at a hand point, away from one, or while items are barred", () => {
  const g = gathering();
  g.pouch([0x5, 3], [0x90, 1]);
  g.press(0);
  g.at(KIND.hand);
  g.press(1);
  g.at(KIND.mine);
  g.cpu.setU8(HUNTER + 0x641, 1);
  g.press(0);
  g.cpu.setU8(HUNTER + 0x641, 0);
  g.cpu.setU32(HUNTER + 0x614, 1);
  g.press(0);
  g.cpu.setU32(HUNTER + 0x614, 0);
  g.block();
  g.press(0);
  assert.deepEqual(
    g.used.map((u) => u.mode),
    [0, 1, 0, 0, 0],
  );
});

test("○ at a fishing spot casts with the best bait carried, never a Frog", () => {
  const g = gathering();
  g.zone(0x17);
  g.pouch([0x5, 3], [0x8b, 4], [0x88, 1], [0x8f, 1]);
  g.press(0);
  assert.deepEqual(g.cast, [{ mode: 0, item: 0x8f }]);
  assert.deepEqual(g.used, []);
  assert.equal(g.cpu.u16(HUNTER + 0x648), 0);
  g.pouch([0x5, 3], [0x8b, 4]);
  g.press(0);
  g.zone(0x16);
  g.pouch([0x88, 1]);
  g.press(0);
  assert.equal(g.cast.length, 1);
  assert.equal(g.used.length, 2, "the game's own call");
});

test("○ carves, as in the game, with a carve in reach at a mining, bug or fishing spot", () => {
  const g = gathering();
  g.pouch([0x5, 3], [0x92, 1], [0x96, 1], [0x8e, 1]);
  g.carve(0);
  for (const kind of [KIND.mine, KIND.bug]) {
    g.at(kind);
    g.press(0);
  }
  g.at(-1);
  g.zone(0x17);
  g.press(1, 2);
  assert.deepEqual(
    g.used.map((u) => u.mode),
    [0, 0, 1],
    "the game's own calls",
  );
  assert.deepEqual(g.cast, []);
  // With none in reach, ○ gathers.
  g.carve();
  g.press(0);
  g.at(KIND.bug);
  g.press(0);
  assert.deepEqual(g.cast, [{ mode: 0, item: 0x8e }]);
  assert.deepEqual(g.used.at(-1), { mode: 2, item: 0x96 });
});

test("○ gathers where the game wouldn't carve, without asking for a carve", () => {
  const g = gathering();
  g.pouch([0x5, 3], [0x92, 1], [0x96, 1], [0x8e, 1]);
  g.carve(0);
  g.cpu.setU32(HUNTER + 0x48c, 0x100);
  g.at(KIND.bug);
  g.press(0);
  g.at(KIND.mine);
  g.press(0);
  assert.deepEqual(g.used, [
    { mode: 2, item: 0x96 },
    { mode: 2, item: 0x92 },
  ]);
  assert.deepEqual(g.carveTests, [], "the carve test isn't called");
});

test("without the disc's carve test, ○ still mines and nets", () => {
  const g = gathering({ carveTest: false });
  g.pouch([0x5, 3], [0x96, 1]);
  g.carve(0);
  g.at(KIND.bug);
  g.press(0);
  assert.deepEqual(g.used, [{ mode: 2, item: 0x96 }]);
  assert.deepEqual(g.carveTests, []);
});

test("with no tool carried the call is still made, for a kit to answer", () => {
  const g = gathering();
  g.pouch([0x5, 3], [0x94, 1]);
  g.at(KIND.mine);
  g.press(0);
  assert.deepEqual(g.used, [{ mode: 2, item: 0x5 }]);
});

/** A hand gather that took one of a point's gathers, leaving `left`. */
function grabbed(left: number) {
  const g = gathering();
  g.node(left + 1);
  g.frame();
  g.cpu.setU8(HUNTER + 0x299, 71);
  g.node(left);
  g.frame();
  given(g, 0x195);
  return g;
}
/** The gather has given its item: the motion still runs. */
function given(g: ReturnType<typeof gathering>, motion: number, carried = false) {
  g.cpu.setU8(HUNTER + 0x1d5, 1);
  g.cpu.setU8(HUNTER + 0x1d6, 1);
  // The game's flag for an item carried in both hands, set as it gives one; only a
  // gather's start clears it (see the test after a carried one).
  if (carried) g.cpu.setU8(HUNTER + 0x1d7, 1);
  g.cpu.setU32(HUNTER + 0x414, 0);
  g.cpu.setU16(HUNTER + 0x324, motion);
  g.cpu.setU32(HUNTER + 0x614, 0x180);
}
/** 30 frames with `buttons` held; `g.seen()` is then what the game was left with. */
const run = (g: ReturnType<typeof gathering>, buttons: number) => {
  for (let k = 0; k < 30; k++) {
    g.frame();
    g.pad(buttons);
  }
};
const timer = (g: ReturnType<typeof gathering>) => g.cpu.u32(HUNTER + 0x414);

test("holding ○ starts a hand gather over from the crouch, once an item", () => {
  const g = grabbed(2);
  run(g, CIRCLE);
  assert.equal(g.cpu.u16(HUNTER + 0x324), 0x195);
  assert.equal(g.cpu.u16(HUNTER + 0x326), 0x1f9);
  assert.equal(g.cpu.u16(HUNTER + 0x32c), 36);
  assert.equal(g.cpu.u16(HUNTER + 0x32e), 36);
  assert.equal(g.cpu.u16(HUNTER + 0x334), 0xfff9);
  assert.equal(g.cpu.u32(HUNTER + 0x614), 0, "the motion is loaded again");
  assert.equal(timer(g), 60);
  assert.equal(g.cpu.u16(HUNTER + 0x1d6), 0);
  assert.equal(g.seen(), CIRCLE, "the game still sees ○ held");
  // Without a gather taken since, nothing starts it again.
  given(g, 0x195);
  run(g, CIRCLE);
  assert.equal(timer(g), 0);
});

test("a gather ends when the point ran out, the button is up or it was □ by hand", () => {
  for (const [left, buttons, seen] of [
    [0, CIRCLE, 0],
    [1, 0, 0],
    [1, SQUARE, SQUARE],
  ] as const) {
    const g = grabbed(left);
    run(g, buttons);
    assert.equal(timer(g), 0);
    assert.equal(g.seen(), seen);
  }
});

/*
 * FUComplete's own hold to gather keeps a gather's action on while the game
 * sees its button held, whatever the point has left: the button is kept from
 * the game once Whetstone's hold stops.
 */
test("a held gather that stops keeps its buttons from the game until they're let go", () => {
  const g = heldThrough(0, CIRCLE | CROSS);
  assert.equal(timer(g), 0);
  assert.equal(g.seen(), CROSS, "○ is kept from the game, × isn't");
  assert.equal(g.pad(CIRCLE), 0, "still held: still kept");
  g.cpu.setU8(HUNTER + 0x299, 0);
  assert.equal(g.pad(CIRCLE), 0, "the hunter up, still held: still kept");
  assert.equal(g.pad(SQUARE), SQUARE, "let go");
  assert.equal(g.pad(CIRCLE), CIRCLE, "and pressed again");
});

test("a stopped mine or net keeps □ and ○ from the game, a stopped hand gather only ○", () => {
  const dry = unending(81, 0);
  assert.equal(timer(dry), 0);
  assert.equal(dry.seen(), 0, "□ at a dry vein");
  run(dry, CIRCLE | SQUARE);
  assert.equal(dry.seen(), 0, "□ and ○");
  const hand = heldThrough(0, CIRCLE | SQUARE);
  assert.equal(hand.seen(), SQUARE, "□ isn't the hand's button");
  const broke = swung(81, [[0x91, 1]], [[0x95, 3]]);
  assert.equal(timer(broke), 0);
  assert.equal(broke.seen(), 0, "the last pickaxe broke");
});

test("a held gather that repeats, or stops for a carve, leaves the pad alone", () => {
  const mine = swung(81, [[0x91, 2]], [[0x91, 2]]);
  assert.equal(timer(mine), 60);
  assert.equal(mine.seen(), SQUARE);
  assert.equal(unending(71, 0xff).seen(), CIRCLE, "a point that never runs out");
  const carving = swung(82, [[0x95, 2]], [[0x95, 2]], { button: CIRCLE, carve: true });
  assert.equal(timer(carving), 0);
  assert.equal(carving.seen(), CIRCLE, "○ is the game's, to carve");
});

test("a hand repeat comes sooner when the motion runs faster", () => {
  const reads = (rate: number) => {
    const g = grabbed(2);
    g.cpu.setU32(HUNTER + 0x94, rate);
    let n = 0;
    while (timer(g) === 0 && n < 40) {
      g.frame();
      g.pad(CIRCLE);
      n++;
    }
    return n;
  };
  assert.equal(reads(USUAL), 22);
  assert.equal(reads(FAST), 9);
});

test("nothing repeats once the quest frames stop or the rewards come", () => {
  const stale = grabbed(2);
  for (let k = 0; k < 40; k++) stale.pad(CIRCLE);
  assert.equal(timer(stale), 0);
  const done = grabbed(2);
  done.rewards();
  for (let k = 0; k < 40; k++) done.pad(CIRCLE);
  assert.equal(timer(done), 0);
});

/** A hand gather with `buttons` held from before its item, which left `left`. */
function heldThrough(left: number, buttons: number) {
  const g = gathering();
  g.node(left + 1);
  g.frame();
  g.at(KIND.hand);
  g.cpu.setU8(HUNTER + 0x299, 71);
  g.cpu.setU8(HUNTER + 0x1d5, 1);
  g.frame();
  g.pad(buttons);
  g.node(left);
  g.frame();
  given(g, 0x195);
  g.pouch([0x5, 1]);
  run(g, buttons);
  return g;
}
/** The hunter back up, then ○'s call. */
function pressedAfter(g: ReturnType<typeof gathering>, buttons = CIRCLE) {
  g.cpu.setU8(HUNTER + 0x299, 0);
  run(g, buttons);
  const calls = g.used.length;
  g.press(0);
  return g.used.length > calls;
}

test("○ held through a point running out starts nothing until it's let go", () => {
  const g = heldThrough(0, CIRCLE);
  assert.equal(pressedAfter(g), false);
  assert.equal(g.press(1, 2), 0, "every ○ call is dropped");
  assert.equal(pressedAfter(g, 0), true, "let go");
  assert.equal(pressedAfter(g), true, "and pressed again");
});

test("○ stays usable after a gather it wasn't held through", () => {
  assert.equal(pressedAfter(heldThrough(0, 0)), true, "tapped and let go");
  assert.equal(pressedAfter(heldThrough(0, SQUARE)), true, "another button");
  assert.equal(pressedAfter(heldThrough(1, CIRCLE)), true, "the point had more");
  // Let go and pressed again once the item had arrived.
  const g = grabbed(0);
  g.at(KIND.hand);
  run(g, CIRCLE);
  assert.equal(pressedAfter(g), true);
});

test("a spent ○ still carves, and the rewards forget it", () => {
  const carving = heldThrough(0, CIRCLE);
  carving.carve(0);
  assert.equal(pressedAfter(carving), true);
  const done = heldThrough(0, CIRCLE);
  done.rewards();
  assert.equal(pressedAfter(done), true);
});

/** An ore, the item a mine gives. */
const ORE = 0x105;
/**
 * A mine or net with an Iron tool: the pouch before the item, and after, with
 * an ore in slot 23 unless the item didn't fit.
 */
function swung(
  action: 81 | 82,
  before: [number, number][],
  after: [number, number][],
  {
    rate = USUAL,
    button = SQUARE,
    carve = false,
    live = 0,
    size = 24,
    fits = true,
    carried = false,
  } = {},
) {
  const motion = action === 81 ? 0x19f : 0x1a2;
  const g = gathering({ live, size });
  if (carve) g.carve(0);
  g.node(3);
  g.frame();
  g.cpu.setU8(HUNTER + 0x299, action);
  g.cpu.setU16(HUNTER + 0x694, action === 81 ? 0x91 : 0x95);
  g.cpu.setU32(HUNTER + 0x94, rate);
  g.pouch(...before);
  g.cpu.setU8(HUNTER + 0x1d5, 1);
  g.cpu.setU32(HUNTER + 0x414, 5);
  g.frame();
  g.pad(button);
  g.node(2);
  g.pouch(...after);
  if (fits) g.put(23, ORE, 1);
  given(g, motion, carried);
  run(g, button);
  return g;
}

test("a mine or net repeats from standing, with □ or ○", () => {
  for (const [action, motion, item] of [
    [81, 0x19f, 0x91],
    [82, 0x1a2, 0x95],
  ] as const) {
    const g = swung(action, [[item, 2]], [[item, 2]]);
    assert.equal(g.cpu.u16(HUNTER + 0x324), motion);
    assert.equal(g.cpu.u16(HUNTER + 0x326), motion + 100);
    assert.equal(g.cpu.u16(HUNTER + 0x32c), 0);
    assert.equal(timer(g), 60);
    assert.equal(timer(swung(action, [[item, 2]], [[item, 2]], { rate: FAST })), 40);
    assert.equal(timer(swung(action, [[item, 2]], [[item, 2]], { button: CIRCLE })), 60);
    assert.equal(timer(swung(action, [[item, 2]], [[item, 2]], { button: 0 })), 0);
  }
});

test("a held gather stops once a carve comes into reach", () => {
  for (const button of [CIRCLE, SQUARE]) {
    const g = swung(82, [[0x95, 2]], [[0x95, 2]], { button, carve: true });
    assert.equal(timer(g), 0, "the net ends");
    assert.ok(g.carveTests.length > 0);
  }
  const hand = grabbed(2);
  hand.carve(0);
  run(hand, CIRCLE);
  assert.equal(timer(hand), 0, "the hand gather ends");
});

test("a broken stack is followed by the next best tool, until none is left", () => {
  const next = swung(
    81,
    [
      [0x91, 1],
      [0x92, 1],
      [0x90, 1],
    ],
    [
      [0, 0],
      [0x92, 1],
      [0x90, 1],
    ],
  );
  assert.equal(timer(next), 60);
  assert.equal(next.cpu.u16(HUNTER + 0x694), 0x92);
  assert.equal(timer(swung(81, [[0x91, 1]], [[0x95, 3]])), 0, "the last pickaxe broke");
  const kit = swung(81, [], []);
  assert.equal(timer(kit), 60, "a kit's tool was never in the pouch");
  assert.equal(kit.cpu.u16(HUNTER + 0x694), 0x91);
});

test("a tool in the slots past 24 is carried and used", () => {
  const g = gathering({ live: SAVE + 0x6746a, size: 32 });
  g.pouch([0x5, 3]);
  g.put(30, 0x91, 2);
  g.at(KIND.mine);
  g.press(0);
  assert.deepEqual(g.used.at(-1), { mode: 2, item: 0x91 });
});

test("a tool past 24 is one carried, so losing the last of it is noticed", () => {
  const live = SAVE + 0x6746a;
  const at30 = (item: number, n: number): [number, number][] => [
    ...Array.from({ length: 30 }, (): [number, number] => [0, 0]),
    [item, n],
  ];
  const keeps = swung(81, at30(0x91, 2), at30(0x91, 2), { live, size: 32 });
  assert.equal(timer(keeps), 60, "a pickaxe still carried repeats");
  const broke = swung(81, at30(0x91, 1), [], { live, size: 32 });
  assert.equal(timer(broke), 0, "the last pickaxe broke");
});

test("with the game's 24 slots nothing past them is carried", () => {
  const live = SAVE + 0x6746a;
  const same = gathering({ live, size: 24 });
  same.pouch([0x5, 3]);
  same.put(24, 0x91, 1);
  same.at(KIND.mine);
  same.press(0);
  assert.deepEqual(same.used.at(-1), { mode: 2, item: 0x5 }, "slot 24 isn't a slot");
  assert.equal(same.cpu.u16(live + 24 * 4), 0x91, "it's left where it was");

  const unlinked = gathering();
  unlinked.pouch([0x5, 3]);
  unlinked.cpu.setU16(SAVE + POUCH + 24 * 4, 0x91);
  unlinked.at(KIND.mine);
  unlinked.press(0);
  assert.deepEqual(unlinked.used.at(-1), { mode: 2, item: 0x5 }, "without pouch-slots too");
});

/** A gather at a point whose count stays `count` (0xFF never runs out). */
function unending(
  action: 71 | 81,
  count: number,
  { kind = action === 71 ? KIND.hand : KIND.mine, found = true, listed = true, moved = false } = {},
) {
  const motion = action === 71 ? 0x195 : 0x19f;
  const g = gathering();
  g.node(count);
  if (!listed) g.cpu.native.set(NODES_FN, () => 0);
  g.frame();
  if (found) g.at(kind);
  if (moved) g.elsewhere();
  g.cpu.setU8(HUNTER + 0x299, action);
  g.cpu.setU16(HUNTER + 0x694, 0x91);
  g.pouch([0x91, 2]);
  given(g, motion);
  run(g, action === 71 ? CIRCLE : SQUARE);
  return g;
}

test("a held gather repeats at a point that never runs out", () => {
  assert.equal(timer(unending(71, 0xff)), 60, "by hand");
  assert.equal(timer(unending(81, 0xff)), 60, "mining");
  assert.equal(timer(unending(71, 0x100)), 60, "any count past 0xFF");
});

test("a gather that took nothing repeats only at a point that never runs out", () => {
  assert.equal(timer(unending(71, 0)), 0, "a dry point");
  assert.equal(timer(unending(71, 0xfe)), 0, "a point that didn't drop");
  assert.equal(timer(unending(71, 0xff, { found: false })), 0, "no point stood in");
  assert.equal(timer(unending(71, 0xff, { kind: KIND.bug })), 0, "another kind of point");
  assert.equal(timer(unending(81, 0xff, { kind: KIND.hand })), 0, "a hand point for a mine");
  assert.equal(timer(unending(71, 0xff, { moved: true })), 0, "not one of the area's points");
  assert.equal(timer(unending(71, 0xff, { listed: false })), 0, "no area list yet");
});

/** A hand gather that left a point with more, ○ held through it, and the pouch before and after its item. */
function handFull(before: [number, number][], after: [number, number][], carried = false) {
  const g = gathering();
  g.node(3);
  g.frame();
  g.at(KIND.hand);
  g.cpu.setU8(HUNTER + 0x299, 71);
  g.cpu.setU8(HUNTER + 0x1d5, 1);
  g.pouch(...before);
  g.frame();
  g.pad(CIRCLE);
  g.node(2);
  g.pouch(...after);
  given(g, 0x195, carried);
  run(g, CIRCLE);
  return g;
}

test("a held gather stops when its item didn't fit in the pouch", () => {
  const full = Array.from({ length: 24 }, (_, k): [number, number] => [0x100 + k, 10]);
  const stuck = handFull(full, full);
  assert.equal(timer(stuck), 0, "the pouch-full window is up");
  assert.equal(stuck.seen(), 0, "○ is kept from it");
  assert.equal(pressedAfter(stuck), false, "○ held through it is spent");
  assert.equal(pressedAfter(stuck, 0), true, "until let go");
  const more = full.map(([item, n], k): [number, number] => [item, k === 3 ? n + 1 : n]);
  assert.equal(timer(handFull(full, more)), 60, "a stack with room took it");
  assert.equal(
    timer(
      handFull(
        [[0x5, 3]],
        [
          [0x5, 3],
          [0x6, 2],
        ],
      ),
    ),
    60,
    "a free slot took two",
  );
});

test("a mine or net stops when its item didn't fit, a broken tool counted", () => {
  assert.equal(
    timer(swung(81, [[0x91, 2]], [[0x91, 2]], { fits: false })),
    0,
    "the ore didn't fit",
  );
  assert.equal(
    timer(swung(82, [[0x95, 2]], [[0x95, 2]], { fits: false })),
    0,
    "the bug didn't fit",
  );
  const broke = (fits: boolean) =>
    timer(
      swung(
        81,
        [
          [0x91, 1],
          [0x90, 1],
        ],
        [
          [0, 0],
          [0x90, 1],
        ],
        { fits },
      ),
    );
  assert.equal(broke(true), 60, "a tool broke and the ore went in");
  assert.equal(broke(false), 0, "a tool broke and the ore didn't fit");
  assert.equal(timer(swung(81, [], [], { fits: false })), 0, "a kit's tool, the ore didn't fit");
});

/** Sootstone Ore, which the game carries in both hands. */
const SOOTSTONE = 879;

test("a hand gather's carried item doesn't start another, and ○ is kept from the carry", () => {
  const free: [number, number][] = [[0x5, 3]];
  const took: [number, number][] = [
    [0x5, 3],
    [SOOTSTONE, 1],
  ];
  assert.equal(timer(handFull(free, took)), 60, "the same item, not carried, repeats");
  const g = handFull(free, took, true);
  assert.equal(timer(g), 0, "the carried item starts nothing");
  assert.equal(g.cpu.u8(HUNTER + 0x1d7), 1, "the game's flag for the carry is as it left it");
  assert.equal(g.seen(), 0, "○ is kept from the game");
  assert.equal(g.pad(CIRCLE), 0, "still held: still kept");
  g.cpu.setU8(HUNTER + 0x299, 0);
  assert.equal(g.pad(CIRCLE), 0, "the hunter on to carrying, still held: still kept");
  assert.equal(g.pad(0), 0, "let go");
  assert.equal(g.pad(CIRCLE), CIRCLE, "and pressed again");
  assert.equal(pressedAfter(handFull(free, took, true)), false, "○ held through it is spent");
});

test("a mine or net's carried item starts nothing, and □ and ○ are kept from the carry", () => {
  for (const [action, tool] of [
    [81, 0x91],
    [82, 0x95],
  ] as const) {
    const before: [number, number][] = [[tool, 2]];
    assert.equal(timer(swung(action, before, before)), 60, "not carried, it repeats");
    for (const button of [SQUARE, CIRCLE]) {
      const g = swung(action, before, before, { carried: true, button });
      assert.equal(timer(g), 0, "no repeat");
      assert.equal(g.seen(), 0, "the button is kept");
      assert.equal(g.pad(CIRCLE | SQUARE), 0, "and the other");
      assert.equal(g.pad(CIRCLE | SQUARE | CROSS), CROSS, "× isn't");
      assert.equal(g.pad(SQUARE), 0, "○ let go, □ still held: still kept");
      assert.equal(g.pad(0), 0, "let go");
      assert.equal(g.pad(SQUARE), SQUARE, "and pressed again");
    }
  }
});

test("a gather after a carried one repeats again: the game clears the carry flag as a gather starts", () => {
  for (const button of [CIRCLE, SQUARE]) {
    const hand = button === CIRCLE;
    const g = hand
      ? handFull(
          [[0x5, 3]],
          [
            [0x5, 3],
            [SOOTSTONE, 1],
          ],
          true,
        )
      : swung(81, [[0x91, 2]], [[0x91, 2]], { carried: true, button });
    assert.equal(timer(g), 0, "the carried item started nothing");
    assert.equal(g.cpu.u8(HUNTER + 0x1d7), 1, "the flag is set when the carry begins");
    // The carry plays out and is put down; the button is let go.
    g.cpu.setU8(HUNTER + 0x299, 0);
    run(g, 0);
    // The next gather: the game's start of a gather clears the given flag and the carry flag
    // (game_task 0x09AA0D80) and starts the item timer.
    g.cpu.setU8(HUNTER + 0x299, hand ? 71 : 81);
    g.cpu.setU8(HUNTER + 0x1d5, 1);
    g.cpu.setU8(HUNTER + 0x1d6, 0);
    g.cpu.setU8(HUNTER + 0x1d7, 0);
    g.cpu.setU32(HUNTER + 0x414, 60);
    g.pouch(hand ? [0x5, 3] : [0x91, 2]);
    g.frame();
    g.pad(button);
    g.node(1);
    g.pouch(hand ? [0x5, 4] : [0x91, 2]);
    if (!hand) g.put(23, ORE, 1);
    g.frame();
    given(g, hand ? 0x195 : 0x19f);
    run(g, button);
    assert.equal(timer(g), 60, "an ordinary item after a carried one repeats");
    assert.equal(g.cpu.u8(HUNTER + 0x1d7), 0);
  }
});

test("a carried item is left alone before its gather gives it, and without a button held", () => {
  const g = grabbed(2);
  g.cpu.setU8(HUNTER + 0x1d6, 0);
  g.cpu.setU8(HUNTER + 0x1d7, 1);
  run(g, CIRCLE);
  assert.equal(g.seen(), CIRCLE, "the item hasn't arrived: ○ goes on to the game");
  const idle = handFull(
    [[0x5, 3]],
    [
      [0x5, 3],
      [SOOTSTONE, 1],
    ],
    true,
  );
  idle.cpu.setU8(HUNTER + 0x299, 0);
  run(idle, 0);
  assert.equal(timer(idle), 0, "no button, nothing started");
  assert.equal(idle.pad(CIRCLE), CIRCLE, "and nothing is kept from a press after");
});

/** The carves: standing and crouched, of a monster and of another kind of spot. */
const CARVE_ACTIONS = {
  standing: { action: 74, motion: 0x1a3, crouched: false },
  crouched: { action: 96, motion: 0x1a3, crouched: true },
  other: { action: 124, motion: 0x195, crouched: false },
  otherCrouched: { action: 125, motion: 0x195, crouched: true },
};
const TWO = 0x40000000;
const LORE = 0x40266666;
/** A carve with `buttons` held from before its item, just after it came; `left` is what the body has then. */
function carved(
  kind: keyof typeof CARVE_ACTIONS,
  left: number | null,
  {
    buttons = CIRCLE,
    before = buttons,
    rate = TWO,
    skill = false,
    fits = true,
    carried = false,
    linked = true,
    another = false,
    at = 0x42e80000,
  }: {
    buttons?: number;
    before?: number;
    rate?: number;
    skill?: boolean;
    fits?: boolean;
    carried?: boolean;
    linked?: boolean;
    /** The body in reach after the item is another one. */
    another?: boolean;
    /** The motion's frame, a float's word. */
    at?: number;
  } = {},
) {
  const { action, motion, crouched } = CARVE_ACTIONS[kind];
  const g = gathering({ carveSpot: linked });
  g.cpu.setU8(HUNTER + 0x299, action);
  g.cpu.setU32(HUNTER + 0x94, rate);
  g.cpu.setU32(HUNTER + 0x90, at);
  g.body(3);
  if (skill) g.cpu.setU8(HUNTER + 0x67b, 0x8b);
  g.pouch([0x5, 3]);
  g.cpu.setU8(HUNTER + 0x1d5, 1);
  g.cpu.setU16(HUNTER + 0x324, crouched ? 0x1a6 : motion);
  g.cpu.setU32(HUNTER + 0x414, 30);
  g.frame();
  g.pad(before);
  if (fits) g.pouch([0x5, 3], [0x6, 1]);
  given(g, motion, carried);
  g.body(left, another ? CARVE_SPOT + 0x20 : CARVE_SPOT);
  if (crouched) {
    g.cpu.setU8(HUNTER + 0x1d5, 2);
    g.cpu.setU32(HUNTER + 0x414, 60);
  }
  /** Frames until the carve starts over, or null if it doesn't. */
  let frames: number | null = null;
  for (let k = 1; k <= 30 && frames == null; k++) {
    g.frame();
    g.pad(buttons);
    if (g.cpu.u8(HUNTER + 0x1d6) === 0) frames = k;
  }
  return { g, frames, timer: timer(g), start: g.cpu.u16(HUNTER + 0x32c) };
}

test("holding ○ carves again from the first cut, standing or crouched", () => {
  const outcome = (...args: Parameters<typeof carved>) => {
    const { frames, timer, start } = carved(...args);
    return { frames, timer, start };
  };
  assert.deepEqual(outcome("standing", 2), { frames: 22, timer: 60, start: 68 });
  assert.deepEqual(outcome("crouched", 2, { rate: USUAL }), { frames: 22, timer: 0, start: 68 });
  assert.deepEqual(outcome("other", 1, { rate: USUAL }), { frames: 22, timer: 60, start: 36 });
  assert.deepEqual(outcome("otherCrouched", 1, { rate: USUAL }), {
    frames: 9,
    timer: 0,
    start: 36,
  });
  assert.equal(outcome("standing", 0xff).frames, 22, "a body that never runs out");
  const { g } = carved("standing", 2);
  assert.equal(g.seen(), CIRCLE, "the game still sees ○ held");
  assert.equal(g.cpu.u8(HUNTER + 0x299), 74, "the action is still the carve");
});

test("a carve's repeat gives its item sooner with High Speed Gathering or a Lore", () => {
  const outcome = (...args: Parameters<typeof carved>) => {
    const { frames, timer } = carved(...args);
    return [frames, timer];
  };
  assert.deepEqual(outcome("standing", 2, { skill: true }), [9, 40]);
  assert.deepEqual(outcome("standing", 2, { rate: LORE }), [9, 46]);
  assert.deepEqual(outcome("standing", 2, { rate: LORE, skill: true }), [9, 30]);
  assert.deepEqual(outcome("crouched", 2, { rate: LORE, skill: true }), [9, 20], "counts up to 60");
  assert.deepEqual(outcome("other", 2, { rate: LORE, skill: true }), [9, 60], "as a hand gather");
});

test("a held carve ends at the last one, and ○ is kept from the game until let go", () => {
  for (const left of [0, null]) {
    const { g, frames } = carved("standing", left);
    assert.equal(frames, null);
    assert.equal(g.seen(), 0);
    // Every frame of the rest of the motion, and once the hunter is up.
    for (let k = 0; k < 4; k++) {
      g.frame();
      assert.equal(g.pad(CIRCLE), 0);
    }
    assert.equal(pressedAfter(g), false, "nor does it gather at a point there");
    assert.equal(pressedAfter(g, 0), true, "let go");
    assert.equal(g.pad(CIRCLE), CIRCLE);
  }
});

test("a held carve stops at a full pouch or an item carried in both hands", () => {
  for (const kind of ["standing", "crouched"] as const) {
    const full = carved(kind, 2, { fits: false });
    assert.equal(full.frames, null);
    assert.equal(full.g.seen(), 0, "○ is kept from the pouch-full window");
    const carrying = carved(kind, 2, { carried: true });
    assert.equal(carrying.frames, null);
    assert.equal(carrying.g.seen(), 0);
  }
});

test("a carve isn't repeated without ○, or without the disc's carve spot lookup", () => {
  assert.equal(carved("standing", 2, { buttons: 0 }).frames, null, "tapped");
  assert.equal(carved("standing", 2, { buttons: SQUARE }).frames, null, "□");
  assert.equal(carved("standing", 2, { before: 0 }).frames, 22, "pressed after the item");
  const unlinked = carved("standing", 2, { linked: false });
  assert.equal(unlinked.frames, null);
  assert.equal(unlinked.g.seen(), CIRCLE);
});

test("a held carve ends with its body, though another is in reach", () => {
  const { g, frames } = carved("standing", 2, { another: true });
  assert.equal(frames, null);
  assert.equal(g.seen(), 0);
  g.frame();
  g.pad(0);
  g.frame();
  assert.equal(g.pad(CIRCLE), CIRCLE, "a new press is the game's, to carve that one");
});

test("○ pressed once the hunter gets up from a carve doesn't pull them back down", () => {
  assert.equal(carved("standing", 2, { before: 0, at: 0x4392ffff }).frames, 22);
  const late = carved("standing", 2, { before: 0, at: 0x43930000 });
  assert.equal(late.frames, null);
  assert.equal(late.g.seen(), CIRCLE);
  const other = (at: number) => carved("other", 2, { before: 0, at, rate: USUAL }).frames;
  assert.equal(other(0x4365ffff), 22, "a spot that isn't a monster's");
  assert.equal(other(0x43660000), null);
  const gather = grabbed(2);
  gather.cpu.setU32(HUNTER + 0x90, 0x43660000);
  run(gather, CIRCLE);
  assert.equal(timer(gather), 0, "a hand gather");
});

test("○ pressed after an item that didn't fit answers the pouch-full window", () => {
  for (const before of [0, CIRCLE]) {
    const { g, frames } = carved("standing", 2, { fits: false, before, buttons: before });
    assert.equal(frames, null);
    for (let k = 0; k < 3; k++) {
      g.frame();
      assert.equal(g.pad(0), 0);
      g.frame();
      assert.equal(g.pad(CIRCLE), CIRCLE, "a carve");
    }
  }
  const full: [number, number][] = [[0x5, 3]];
  // The point's last gather, and one with more left.
  for (const left of [0, 2]) {
    const g = handFull(full, full);
    g.node(left);
    g.frame();
    g.pad(0);
    g.frame();
    assert.equal(g.pad(CIRCLE), CIRCLE, "a gather");
    // Held on: a tap to the game, so FUComplete's hold doesn't gather behind the window.
    g.frame();
    assert.equal(g.pad(CIRCLE), CIRCLE);
    for (let k = 0; k < 3; k++) {
      g.frame();
      assert.equal(g.pad(CIRCLE), 0, "held");
    }
    g.frame();
    g.pad(0);
    g.frame();
    assert.equal(g.pad(CIRCLE), CIRCLE, "pressed again");
    assert.equal(timer(g), 0);
  }
});

/** A made-up game_task and EBOOT holding just what `prepareGather` looks for. */
function findGather({ carveTest = true, carveSpot = true } = {}) {
  const base = 0x09a00000;
  const eboot = 0x08804000;
  const spot = base + 0x200;
  const jal = (to: number) => (0x0c000000 | ((to >>> 2) & 0x3ffffff)) >>> 0;
  const put = (buf: Buffer, at: number, words: readonly number[]) =>
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  const game = Buffer.alloc(0xb00);
  put(game, 0x40, HAND_GATHER_SIGNATURE);
  put(game, 0x40 + 0x1c, [0x3c0208a6]);
  put(game, 0x40 + 0x24, [jal(NODES_FN), 0x8c442c7c]);
  put(game, 0x140, ZONE_TEST_SIGNATURE);
  put(game, 0x200, USE_AT_SPOT_SIGNATURE);
  put(game, 0x200 + 0x38, [jal(BLOCKED)]);
  put(game, 0x200 + 0x4c, [jal(BLOCKED2)]);
  put(game, 0x200 + 0x78, [jal(FINDER)]);
  put(game, 0x200 + 0x148, [jal(eboot + 0x100)]);
  if (carveTest) put(game, 0x500, [0x3c0208a6, 0x8c442c7c, jal(CARVE), 0x02402821, 0x3044ffff]);
  // ○'s three calls and □'s, with the item's use after it.
  put(game, 0xa00, [jal(spot), 0x00002821, jal(spot), 0x00002821, jal(spot), 0x24050001]);
  put(game, 0xa40, [jal(spot), 0x24050002, 0, jal(USE)]);
  // An ELF with one segment, at 0x54.
  const boot = Buffer.alloc(0x354);
  put(boot, 0, [0x464c457f]);
  put(boot, 0x1c, [0x34]);
  boot.writeUInt16LE(1, 0x2c);
  put(boot, 0x34, [1, 0x54, eboot, eboot, 0x300, 0x300]);
  // pouch_slot's offset in the save.
  put(boot, 0x54 + 0x100 + 0x14, [0x3c010006, 0, 0x3421aea6]);
  if (carveSpot) put(boot, 0x54 + 0x200, FIND_SPOT_SIGNATURE);
  const found = prepareGather(boot, overlayOf(game, base));
  assert.ok(typeof found !== "string", String(found));
  return { ...found, carveSpotAt: eboot + 0x200 };
}

test("the disc's carve spot lookup is found for hold to carve, and noted when it isn't", () => {
  const found = findGather();
  assert.equal(found.externs.rf_gather_spot, found.carveSpotAt);
  assert.equal(found.externs.rf_carve_kind, CARVE);
  assert.equal(found.externs.rf_gather_pouch, POUCH);
  assert.equal(found.calls.length, 3);
  assert.deepEqual(found.notes, [
    "A carve in reach comes first, as in the game.",
    "Holding ○ keeps carving until the body has no carves left.",
  ]);
  const without = findGather({ carveSpot: false, carveTest: false });
  assert.equal("rf_gather_spot" in without.externs, false);
  assert.equal(without.calls.length, 3, "the rest still goes in");
  assert.match(without.notes[0]!, /^Carving first isn't in/);
  assert.match(without.notes[1]!, /^Holding ○ to keep carving isn't in/);
});
