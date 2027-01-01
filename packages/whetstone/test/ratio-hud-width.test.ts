/** camera.hudWidth: the quest HUD's parts towards the sides of a wider screen, and its START menu panel. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { aspectFactor } from "../src/patches/camera.js";
import { hudWidthStep } from "../src/patches/ratio.js";
import { BUTTON } from "./game.js";
import {
  BUFFER,
  COMMANDS,
  LAYER,
  PRINTER,
  LINK,
  LISTS,
  SQUARE,
  block,
  game,
  pinned,
  printer,
  queued,
} from "./ratio-game.js";
import { saved } from "./save-data.js";

const SAVE_HUD_WIDTH = saved("hud_width");

/** The HUD's calls, in src/patches/ratio.ts's order. */
const PANEL = 0;
const MAP = 1;
const ITEMS = 3;
const NAMES = 4;

/** Natives standing in for the HUD's fill, window and text, for the panel's draw. */
const FILL = 0x09340000;
const WINDOW = 0x09340100;
const PRINT = 0x09340200;

/** A game on `ratio` with the disc's width at `step`. */
function on(ratio: Parameters<typeof aspectFactor>[0], step = 0) {
  const g = game(true, 0, 0, {
    objects: [],
    externs: { rf_hud_width: step + 1, rf_fill: FILL, rf_window: WINDOW, rf_print: PRINT },
  });
  g.cpu.native.set(PRINT, () => 0);
  g.load();
  g.set(aspectFactor(ratio));
  printer(g.cpu);
  return g;
}

/** 32:9's squash across: a little under a half. */
const K = 1 / aspectFactor("32:9");

/** Where x lands squashed across towards `about`, to the frame's 16.16 squash. */
const towards = (about: number, x: number) => about + (x - about) * K;

const near = (actual: number[], expected: number[], what: string) =>
  assert.ok(
    actual.every((v, k) => Math.abs(v - expected[k]!) < 0.01),
    `${what}: ${actual.join(", ")} is not ${expected.join(", ")}`,
  );

/** SQUARE's two x, where the GE draws them when the HUD's call `k` draws it. */
function drawnX(g: ReturnType<typeof game>, k: number) {
  const b = block(g.cpu, SQUARE);
  pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
  return b.drawn().map((p) => p[0]!);
}

test("the disc's width is a tenth of the way out a step", () => {
  assert.deepEqual([0, 10, 50, 100, -5, 140].map(hudWidthStep), [0, 1, 5, 10, 0, 10]);
});

test("on a wider screen the HUD's parts sit as far out as the width says, the rest in the middle", () => {
  // A step is a tenth of the half screen: the point squashed towards moves 24 pixels out.
  const xs = (about: number) => [towards(about, 10), towards(about, 110)];
  for (const [step, left, right] of [
    [0, 240, 240],
    [5, 120, 360],
    [10, 0, 480],
  ] as const) {
    const g = on("32:9", step);
    near(drawnX(g, PANEL), xs(left), `the panel at ${step}`);
    near(drawnX(g, MAP), xs(right), `the minimap at ${step}`);
    near(drawnX(g, ITEMS), xs(right), `the item bar at ${step}`);
    // Not one of the HUD's parts: whole pixels, about the middle.
    assert.deepEqual(drawnX(g, NAMES), [126, 175], `the names over the world at ${step}`);
    // Drawn after the call: the middle again.
    // In the HUD's own layer (9), not a menu's.
    const after = block(g.cpu, SQUARE, [], undefined, 9);
    after.link();
    assert.deepEqual(
      after.read().map((p) => p[0]),
      [126, 175],
    );
  }
});

test("on the game's ratio and on a narrower screen the width moves nothing across", () => {
  for (const ratio of ["16:9", "16:10"] as const) {
    const g = on(ratio, 10);
    assert.deepEqual(drawnX(g, PANEL), [10, 110], ratio);
    assert.deepEqual(drawnX(g, ITEMS), [10, 110], ratio);
  }
});

test("the width is the save's once one is chosen in game, and the disc's for one it doesn't know", () => {
  const g = on("32:9", 0);
  g.cpu.setU8(SAVE_HUD_WIDTH, 11);
  near(drawnX(g, PANEL), [towards(0, 10), towards(0, 110)], "FULL in the save");
  g.cpu.setU8(SAVE_HUD_WIDTH, 12);
  near(drawnX(g, PANEL), [towards(240, 10), towards(240, 110)], "a choice it doesn't know");
});

test("text a HUD call queues moves so the squash towards the middle lands it by its side", () => {
  // Drawn at the end of the frame squashed about 240: x + (about - 240)(1/k - 1), to the pixel.
  const moved = (about: number) => 354 + Math.round((about - 240) * (1 / K - 1));
  for (const [step, k, about] of [
    [0, PANEL, 240],
    [10, PANEL, 0],
    [10, ITEMS, 480],
    [5, ITEMS, 360],
    [10, NAMES, 240],
  ] as const) {
    const g = on("32:9", step);
    const x = queued(g, k, "AB").at[0]!;
    assert.equal(x, moved(about), `call ${k} at ${step}`);
    // And there it lands where the part's own squash puts what it draws.
    assert.ok(Math.abs(towards(240, x) - towards(about, 354)) < 0.5, `call ${k} at ${step}`);
  }
  const narrow = on("16:10", 10);
  assert.equal(queued(narrow, PANEL, "AB").at[0], 354, "on a narrower screen");
});

/** `struct rf_setting`'s get and set, and `struct rf_panel`'s draw and buttons, from the blob. */
function setting(g: ReturnType<typeof game>) {
  const s = g.symbol("rf_ratio_width_setting");
  const p = g.symbol("rf_ratio_width_panel");
  return {
    count: () => g.cpu.u32(s + 12),
    get: () => g.cpu.call(g.cpu.u32(s + 16), []),
    set: (c: number) => g.cpu.call(g.cpu.u32(s + 20), [c]),
    draw: () => g.cpu.call(g.cpu.u32(p), [0x09350000, PRINTER]),
    press: (b: number) => g.cpu.call(g.cpu.u32(p + 4), [b]),
  };
}

test("without the menu's panel, the row steps the width, and keeps to its steps", () => {
  const g = on("32:9", 2);
  const s = setting(g);
  assert.equal(s.count(), 11);
  assert.equal(s.get(), 2, "the disc's");
  s.set(3);
  assert.equal(g.cpu.u8(SAVE_HUD_WIDTH), 4);
  assert.equal(s.get(), 3);
  s.set(11);
  assert.equal(s.get(), 3, "past the last step: nothing");
});

test("the panel's left and right move the sides a step, confirm keeps them and back puts them back", () => {
  const g = on("32:9", 2);
  const s = setting(g);
  assert.equal(s.press(BUTTON.right), 0);
  assert.equal(s.get(), 3);
  s.press(BUTTON.left);
  s.press(BUTTON.left);
  s.press(BUTTON.left);
  s.press(BUTTON.left);
  assert.equal(s.get(), 0, "no further in than 16:9");
  for (let k = 0; k < 12; k++) s.press(BUTTON.right);
  assert.equal(s.get(), 10, "no further out than the screen");
  // Without the disc's menu buttons, × confirms and ○ goes back.
  assert.equal(s.press(BUTTON.cross), 1);
  assert.equal(s.get(), 10);
  assert.equal(s.press(BUTTON.start), 1);
  assert.equal(s.press(BUTTON.circle), 1);
  assert.equal(g.cpu.u8(SAVE_HUD_WIDTH), 0, "as it was when the panel opened: the disc's");
  assert.equal(s.get(), 2);
});

test("the panel draws the bounds where the HUD's sides go, in the frame's own pixels", () => {
  const side = Math.round(towards(240, 0)); // 16:9's
  for (const [step, line, panel] of [
    [0, side, Math.round(towards(240, 8))],
    [10, 0, Math.round(towards(0, 8))],
  ] as const) {
    const g = on("32:9", step);
    const fills: number[][] = [];
    const texts: number[] = [];
    g.cpu.native.set(FILL, (cpu) => {
      fills.push([cpu.reg[5]!, cpu.reg[6]!, cpu.reg[7]!, cpu.reg[8]!]);
      return 0;
    });
    g.cpu.native.set(WINDOW, (cpu) => {
      texts.push(cpu.reg[6]!);
      return 0;
    });
    setting(g).draw();
    // The dimming, 16:9's sides, the HUD's sides, then the three parts.
    assert.equal(fills.length, 8, `${step}`);
    assert.deepEqual(fills[0], [0, 0, 480, 272]);
    assert.deepEqual([fills[1]![0], fills[2]![0]], [side - 1, 480 - side - 1]);
    assert.deepEqual([fills[3]![0], fills[4]![0]], [line, 478 - line], `${step}`);
    assert.equal(fills[4]![0]! + fills[4]![2]!, 480 - line);
    assert.ok(Math.abs(fills[5]![0]! - panel) <= 1, `${step}`);
    assert.equal(texts.length, 1);
  }
  // On the game's ratio there's no 16:9 to mark, and the window says it only works wider.
  const g = on("16:9", 10);
  let fills = 0;
  let text = "";
  let hint = "";
  g.cpu.native.set(PRINT, (cpu) => {
    const at = cpu.reg[8]!;
    for (let k = 0; g.cpu.u8(at + k); k++) hint += String.fromCharCode(g.cpu.u8(at + k));
    return 0;
  });
  g.cpu.native.set(FILL, () => (fills++, 0));
  g.cpu.native.set(WINDOW, (cpu) => {
    const at = cpu.reg[6]!;
    for (let k = 0; g.cpu.u8(at + k); k++) text += String.fromCharCode(g.cpu.u8(at + k));
    return 0;
  });
  setting(g).draw();
  assert.equal(fills, 6, "the dimming, the HUD's sides and the three parts");
  assert.match(text, /Only on screens wider than 16:9/);
  assert.match(text, /FULL/);
  assert.equal(hint, "~B09 Move  ~B01 Keep");
});

/** A menu's window piece (or a glyph) drawn on `layer`, each in a place of its own in the buffer. */
function piece(g: ReturnType<typeof game>, n: number, corners: [number, number][], layer = 10) {
  const b = block(
    g.cpu,
    corners,
    [],
    BUFFER + 0x1000 + n * 0x40,
    layer,
    BUFFER + 0x4000 + n * 0x40,
  );
  b.link();
  return () => b.read().map((p) => p[0]!);
}

/** How far a side's window moves at 32:9 and FULL, once squashed towards the middle. */
const SLIDE = Math.round(240 * (1 - K));

const middled = (xs: number[]) => xs.map((x) => Math.round(towards(240, x)));

const close = (actual: number[], expected: number[], what: string) =>
  assert.ok(
    actual.every((v, k) => Math.abs(v - expected[k]!) <= 1),
    `${what}: ${actual.join(", ")} is not ${expected.join(", ")}`,
  );

test("a menu's window goes towards the side its middle is on, every piece of it", () => {
  const g = on("32:9", 10);
  // The village START menu's top: two corners and an edge, one after another.
  const parts = [
    piece(g, 0, [
      [344, 40],
      [360, 48],
    ]),
    piece(g, 1, [
      [360, 40],
      [456, 48],
    ]),
    piece(g, 2, [
      [456, 40],
      [472, 48],
    ]),
  ];
  const xs = [
    [344, 360],
    [360, 456],
    [456, 472],
  ];
  parts.forEach((read, k) =>
    close(
      read(),
      middled(xs[k]!).map((x) => x + SLIDE),
      `piece ${k}`,
    ),
  );
  // One on the left goes left.
  const left = piece(g, 3, [
    [8, 40],
    [224, 152],
  ]);
  close(
    left(),
    middled([8, 224]).map((x) => x - SLIDE),
    "Whetstone's help",
  );
});

test("a window that turns out centred has its first pieces moved back to the middle", () => {
  const g = on("32:9", 10);
  const first = piece(g, 0, [
    [40, 200],
    [56, 208],
  ]);
  close(
    first(),
    middled([40, 56]).map((x) => x - SLIDE),
    "alone, it's on the left",
  );
  piece(g, 1, [
    [56, 200],
    [424, 208],
  ]);
  const last = piece(g, 2, [
    [424, 200],
    [440, 208],
  ]);
  close(first(), middled([40, 56]), "the first corner, once the window is in");
  close(last(), middled([424, 440]), "the last");
});

test("what's drawn inside an earlier window goes with it, and other layers and screens stay", () => {
  const g = on("32:9", 10);
  piece(g, 0, [
    [344, 40],
    [472, 184],
  ]);
  piece(g, 1, [
    [8, 200],
    [100, 260],
  ]); // another window, so the first is done
  const icon = piece(g, 2, [
    [400, 100],
    [416, 116],
  ]);
  close(
    icon(),
    middled([400, 416]).map((x) => x + SLIDE),
    "an icon in the first",
  );
  const tag = piece(
    g,
    3,
    [
      [400, 100],
      [416, 116],
    ],
    9,
  );
  close(tag(), middled([400, 416]), "layer 9: a name over the world");
  for (const [ratio, step] of [
    ["32:9", 0],
    ["16:9", 10],
  ] as const) {
    const h = on(ratio, step);
    const read = piece(h, 0, [
      [344, 40],
      [472, 184],
    ]);
    close(read(), ratio === "16:9" ? [344, 472] : middled([344, 472]), `${ratio} at ${step}`);
  }
});

test("a window our features keep in the middle stays there", () => {
  const g = on("32:9", 10);
  g.blobCall("rf_ratio_middle");
  const read = piece(
    g,
    0,
    [
      [8, 40],
      [224, 152],
    ],
    14,
  );
  g.blobCall("rf_ratio_middle_done");
  close(read(), middled([8, 224]), "kept");
});

/** Stands in for one of the printer's glyphs: a piece whose commands name a texture, which tells it from a fill. */
function glyphPiece(
  g: ReturnType<typeof game>,
  n: number,
  corners: [number, number][],
  layer = 10,
) {
  const b = block(
    g.cpu,
    corners,
    [0x12000002], // the block's own vertex type follows; the texture is what's looked for
    BUFFER + 0x1000 + n * 0x40,
    layer,
    BUFFER + 0x4000 + n * 0x40,
  );
  b.link();
  return () => b.read().map((p) => p[0]!);
}

/** A string queued on the printer's first layer at (x, y): "AB", 14-pixel glyphs. */
function queue(g: ReturnType<typeof game>, x: number, y: number) {
  const list = 0x09270000;
  const chars = 0x09271000;
  g.cpu.setU32(chars, 0x00420041);
  g.cpu.setU32(chars + 4, 0);
  g.cpu.setU32(list, ((x & 0xffff) | ((y & 0xffff) << 16)) >>> 0);
  g.cpu.setU32(list + 4, 0x0e000e0e);
  g.cpu.setU32(list + 8, chars);
  g.cpu.setU32(PRINTER + 0x140, list);
  g.cpu.setU8(PRINTER + 0x134, 1);
}

test("a glyph goes with the window round its string, or by its string's own middle", () => {
  const g = on("32:9", 10);
  piece(g, 0, [
    [344, 40],
    [472, 184],
  ]);
  queue(g, 360, 60);
  // Its second glyph alone sits left of its window's middle: it goes with the string.
  const glyph = glyphPiece(g, 1, [
    [367, 60],
    [374, 74],
  ]);
  close(
    glyph(),
    middled([367, 374]).map((x) => x + SLIDE),
    "in the START menu",
  );
  const h = on("32:9", 10);
  queue(h, 230, 120);
  const across = glyphPiece(h, 0, [
    [237, 120],
    [244, 134],
  ]);
  close(across(), middled([237, 244]), "a string across the middle, in no window");
});

test("text a pinned HUD call placed isn't moved again with a window", () => {
  const g = on("32:9", 10);
  const { at } = queued(g, PANEL, "AB");
  piece(g, 0, [
    [100, 200],
    [470, 270],
  ]); // a window round it, on the right
  const glyph = glyphPiece(g, 1, [
    [at[0]! + 1, at[1]!],
    [at[0]! + 8, at[1]! + 14],
  ]);
  close(glyph(), middled([at[0]! + 1, at[0]! + 8]), "as placed");
});

test("a screen of ours says which side its touching windows go to, until it goes back to finding them", () => {
  const g = on("32:9", 10);
  g.blobCall("rf_ratio_side", [1]);
  const list = piece(
    g,
    0,
    [
      [216, 40],
      [472, 200],
    ],
    13,
  );
  g.blobCall("rf_ratio_side", [-1 >>> 0]);
  const info = piece(
    g,
    1,
    [
      [8, 40],
      [216, 200],
    ],
    13,
  );
  g.blobCall("rf_ratio_side", [2]);
  close(
    list(),
    middled([216, 472]).map((x) => x + SLIDE),
    "the list, right",
  );
  close(
    info(),
    middled([8, 216]).map((x) => x - SLIDE),
    "the info, left, though it touches the list",
  );
  // Found again: a window across the middle stays.
  const across = piece(
    g,
    2,
    [
      [100, 220],
      [380, 260],
    ],
    13,
  );
  close(across(), middled([100, 380]), "found");
  // Text in a window it placed goes with it.
  queue(g, 230, 60);
  const glyph = glyphPiece(
    g,
    3,
    [
      [237, 60],
      [244, 74],
    ],
    13,
  );
  close(
    glyph(),
    middled([237, 244]).map((x) => x + SLIDE),
    "a glyph in the list",
  );
});

test("a submenu opened beside a window's row goes with that window", () => {
  const g = on("32:9", 10);
  piece(g, 0, [
    [8, 20],
    [160, 190],
  ]); // the Item Box's menu, on the left
  // Across the middle by itself, but opened by its row: in pieces, its corner first.
  const corner = piece(g, 1, [
    [180, 100],
    [196, 108],
  ]);
  const rest = piece(g, 2, [
    [196, 100],
    [300, 160],
  ]);
  close(
    corner(),
    middled([180, 196]).map((x) => x - SLIDE),
    "its corner",
  );
  close(
    rest(),
    middled([196, 300]).map((x) => x - SLIDE),
    "the rest",
  );
  // The same window with nothing beside it stays in the middle.
  const h = on("32:9", 10);
  const alone = piece(h, 0, [
    [180, 100],
    [300, 160],
  ]);
  close(alone(), middled([180, 300]), "alone");
  // Too far from the window, or taller than it: not its submenu.
  for (const [n, corners] of [
    [
      1,
      [
        [200, 100],
        [320, 160],
      ],
    ],
    [
      2,
      [
        [180, 10],
        [300, 160],
      ],
    ],
  ] as const) {
    const k = on("32:9", 10);
    piece(k, 0, [
      [8, 20],
      [160, 190],
    ]);
    const read = piece(k, n, corners as unknown as [number, number][]);
    close(read(), middled([corners[0][0], corners[1][0]]), `case ${n}`);
  }
});

test("a submenu drawn before the window it's from goes with that window once it's in", () => {
  // As the Item Box's Arrange Items draws them (EU, logged): the submenu, its help, then the menu.
  const g = on("32:9", 10);
  const sub = [
    piece(g, 0, [
      [176, 72],
      [192, 80],
    ]),
    piece(g, 1, [
      [192, 72],
      [248, 80],
    ]),
    piece(g, 2, [
      [248, 72],
      [264, 120],
    ]),
  ];
  piece(g, 3, [
    [0, 140],
    [161, 172],
  ]); // the help panel under the menu
  piece(g, 4, [
    [16, 24],
    [32, 32],
  ]); // the menu, a corner at a time
  piece(g, 5, [
    [32, 24],
    [160, 32],
  ]);
  const menu = piece(g, 6, [
    [160, 24],
    [176, 136],
  ]);
  close(
    menu(),
    middled([160, 176]).map((x) => x - SLIDE),
    "the menu",
  );
  const xs = [
    [176, 192],
    [192, 248],
    [248, 264],
  ];
  sub.forEach((read, k) =>
    close(
      read(),
      middled(xs[k]!).map((x) => x - SLIDE),
      `the submenu's piece ${k}`,
    ),
  );
});

test("a submenu that runs on below the window it's from still goes with it", () => {
  // The Item Box's Change Equipment (EU, logged): six rows, below the menu's bottom.
  const g = on("32:9", 10);
  const sub = piece(g, 0, [
    [176, 55],
    [320, 167],
  ]);
  piece(g, 1, [
    [0, 140],
    [161, 172],
  ]);
  piece(g, 2, [
    [16, 24],
    [176, 136],
  ]);
  close(
    sub(),
    middled([176, 320]).map((x) => x - SLIDE),
    "the submenu",
  );
  // One starting below the window's bottom isn't its submenu.
  const h = on("32:9", 10);
  const below = piece(h, 0, [
    [176, 140],
    [320, 200],
  ]);
  piece(h, 1, [
    [16, 24],
    [176, 136],
  ]);
  close(below(), middled([176, 320]), "below");
});

test("two columns that fill the screen between them stay in the middle, however they're drawn", () => {
  // The smithy's weapon screens: the camera keeps their preview's model in the middle.
  for (const order of [
    [0, 1],
    [1, 0],
  ]) {
    const g = on("32:9", 10);
    const columns: [number, number][] = [
      [10, 230],
      [231, 470],
    ];
    const read = order.map((c, n) => {
      const [left, right] = columns[c]!;
      // A corner first, as windows come, then the rest of the column.
      const at = c ? right - 8 : left;
      const corner = piece(g, n * 2, [
        [at, 24],
        [at + 8, 32],
      ]);
      const rest = piece(g, n * 2 + 1, [
        [left, 24],
        [right, 250],
      ]);
      return [
        [corner, [at, at + 8]],
        [rest, [left, right]],
      ] as const;
    });
    // The title over the right column, right of the middle by itself.
    const title = piece(g, 4, [
      [220, 2],
      [470, 23],
    ]);
    for (const [drawn, xs] of read.flat()) close(drawn(), middled([...xs]), `${order}`);
    close(title(), middled([220, 470]), `the title, ${order}`);
  }
  // Drawn before the columns, it comes back once they're in.
  const g = on("32:9", 10);
  const title = piece(g, 0, [
    [220, 2],
    [470, 23],
  ]);
  close(
    title(),
    middled([220, 470]).map((x) => x + SLIDE),
    "alone, it's on the right",
  );
  piece(g, 1, [
    [231, 24],
    [470, 250],
  ]);
  piece(g, 2, [
    [10, 24],
    [230, 250],
  ]);
  close(title(), middled([220, 470]), "with the screen");
});

test("marks drawn over a window's cells go back to the middle with it, 900 of them", () => {
  // The smithy's Improve (EU): the box, the pips over its cells, then the window beside it.
  const g = on("32:9", 10);
  piece(g, 0, [
    [234, 26],
    [470, 256],
  ]);
  piece(g, 1, [
    [264, 2],
    [390, 20],
  ]); // the box's pages, another window: the box is done
  const xs = (n: number) => [246 + (n % 10) * 22, 249 + (n % 10) * 22];
  const marks = Array.from({ length: 900 }, (_, n) => {
    const y = 34 + (Math.floor(n / 10) % 10) * 20;
    const [left, right] = xs(n) as [number, number];
    const b = block(
      g.cpu,
      [
        [left, y],
        [right, y + 3],
      ],
      [],
      BUFFER + 0x8000 + n * 0x40,
      10,
      BUFFER + 0x8020 + n * 0x40,
    );
    b.link();
    return () => b.read().map((p) => p[0]!);
  });
  close(
    marks[0]!(),
    middled(xs(0)).map((x) => x + SLIDE),
    "the box alone is on the right",
  );
  piece(g, 2, [
    [8, 26],
    [232, 102],
  ]);
  marks.forEach((read, n) => close(read(), middled(xs(n)), `mark ${n}`));
});

/** A 3 x 3 fill at (x, y), its block at `at` in the buffer and `pad` commands longer than the least. */
function fillAt(g: ReturnType<typeof game>, at: number, x: number, y: number, pad: number) {
  const b = block(
    g.cpu,
    [
      [x, y],
      [x + 3, y + 3],
    ],
    Array.from({ length: pad }, () => 0),
    BUFFER + at,
    10,
    BUFFER + at + 0x20,
  );
  b.link();
  return () => b.read().map((p) => p[0]!);
}

/** The smithy's Improve box on the right, done, then the window beside it, which centres both. */
const box = (g: ReturnType<typeof game>) => {
  const read = piece(g, 0, [
    [234, 26],
    [470, 256],
  ]);
  piece(g, 1, [
    [264, 2],
    [390, 20],
  ]);
  return read;
};
const besideBox = (g: ReturnType<typeof game>) =>
  piece(g, 2, [
    [8, 26],
    [232, 102],
  ]);

/** Places for `n` blocks at uneven gaps: an entry holds two or three, so 700 fill the marks' share. */
const uneven = (n: number) => {
  let at = 0x8000;
  return Array.from({ length: n }, (_, k) => (at += 0x40 + ((k * k) % 61) * 4));
};

test("four kinds of mark taking turns over the cells each go back with the window", () => {
  const g = on("32:9", 10);
  box(g);
  const marks = Array.from({ length: 800 }, (_, n) => {
    const x = 246 + (n % 10) * 22;
    return { x, read: fillAt(g, 0x8000 + n * 0x60, x, 40 + (n % 9) * 20, (n % 4) * 2) };
  });
  besideBox(g);
  marks.forEach(({ x, read }, n) => close(read(), middled([x, x + 3]), `mark ${n}`));
});

test("marks that fill their share of the table leave the windows' own pieces room", () => {
  const g = on("32:9", 10);
  const own = box(g);
  const marks = uneven(700).map((at, n) => fillAt(g, at, 246 + (n % 10) * 22, 40, 0));
  // A window that starts on the left and turns out to be centred: its first piece moves back.
  const corner = piece(g, 3, [
    [40, 262],
    [56, 266],
  ]);
  close(
    corner(),
    middled([40, 56]).map((x) => x - SLIDE),
    "alone, it's on the left",
  );
  piece(g, 4, [
    [56, 262],
    [440, 266],
  ]);
  close(corner(), middled([40, 56]), "the corner, once its window is in");
  besideBox(g);
  close(own(), middled([234, 470]), "the box");
  close(marks[0]!(), middled([246, 249]), "a mark that got an entry");
});

test("a mark over a cell that has text queued on it goes with the window, not the text", () => {
  const g = on("32:9", 10);
  box(g);
  queue(g, 250, 60);
  const mark = fillAt(g, 0x8000, 252, 62, 0);
  besideBox(g);
  close(mark(), middled([252, 255]), "the mark");
});

test("blocks of state alone, with nothing drawn, take no room from the marks", () => {
  const g = on("32:9", 10);
  box(g);
  for (const at of uneven(700)) {
    block(g.cpu, [], [], BUFFER + at, 10, BUFFER + at + 0x20).link();
  }
  const mark = fillAt(g, 0x7000, 252, 62, 0);
  besideBox(g);
  close(mark(), middled([252, 255]), "a mark after them");
});
