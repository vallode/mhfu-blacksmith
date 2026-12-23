import { saved } from "./save-data.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { HUD_SIZES } from "../src/patches/ratio.js";
import { questEndObjects } from "../src/patches/quest-end.js";
import { aspectFactor } from "../src/patches/camera.js";
import {
  BUFFER,
  COMMANDS,
  LAYER,
  LINK,
  LISTS,
  PRINTER,
  QUEUE,
  SQUARE,
  TEXTS,
  VERTICES,
  block,
  float,
  game,
  linked,
  pair,
  pinned,
  printer,
  queued,
  unpair,
  vertexAddress,
} from "./ratio-game.js";

/** `minimap_size` in the save's `struct rf_save_data` (`blob/rf.h`). */
const SAVE_MINIMAP_SIZE = saved("minimap_size");

const SAVE_HUD_SIZE = saved("hud_size");

/** The blob's room for float vertices, for each of the two buffers. */
const SPARE = 0x4000;

test("on a narrower screen the text a HUD call queues moves to its edge", () => {
  // 16:10: the squash towards the middle takes 14 pixels back at an edge.
  for (const [k, y] of [
    [0, 86],
    [1, 86],
    [2, 86],
    [3, 114],
    [4, 100],
    [5, 100],
  ] as const) {
    const g = game();
    g.load();
    g.set(aspectFactor("16:10"));
    const read = printer(g.cpu);
    pinned(g, k, QUEUE);
    // What was queued before the call stays.
    assert.deepEqual(read(), [100, y, y], `call ${k}`);
  }
  for (const [edges, ratio] of [
    [false, "16:10"],
    [true, "32:9"],
    [true, "16:9"],
  ] as const) {
    const g = game(edges);
    g.load();
    g.set(aspectFactor(ratio));
    const read = printer(g.cpu);
    pinned(g, 0, QUEUE);
    assert.deepEqual(read(), [100, 100, 100], `${edges} ${ratio}`);
  }
});

test("what a HUD call draws at once is squashed towards its edge, and the middle after", () => {
  const factor = 0.9;
  for (const [k, top] of [
    [0, 18],
    [3, 45.2],
  ] as const) {
    const g = game();
    g.load();
    g.set(factor);
    printer(g.cpu);
    const b = block(g.cpu, SQUARE);
    // The routine itself stands in for a HUD call that draws.
    pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
    // To the fraction of a pixel, so what's filled over a sprite lands on its rows.
    assert.ok(Math.abs(b.drawn()[0]![1]! - top) < 0.01, `call ${k}`);
    const after = block(g.cpu, SQUARE);
    after.link();
    assert.equal(after.read()[0]![1], 32);
  }
});

test("on a narrower screen only the HUD's parts take fractions of a pixel, not what's drawn apart", () => {
  const floats = (k: number, about: boolean) => {
    const g = game();
    g.load();
    g.set(0.9);
    printer(g.cpu);
    const b = block(g.cpu, SQUARE);
    if (about) g.blobCall("rf_ratio_about", [100, 100]);
    pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
    if (about) g.blobCall("rf_ratio_done");
    return (g.cpu.u32(COMMANDS) & 0x180) === 0x180;
  };
  assert.equal(floats(0, false), true, "the panel");
  assert.equal(floats(3, false), true, "the item bar");
  assert.equal(floats(4, false), false, "the names over the world");
  assert.equal(floats(0, true), false, "drawn about a point of its own");
});

/** The first of the minimap's two calls, and its frame as the game draws it. */
const MAP_CALL = 1;

const FRAME: [number, number][] = [
  [316, 32],
  [468, 184],
];

/** The minimap's frame drawn by the HUD's call `k`. */
function drawFrame(g: ReturnType<typeof game>, k: number) {
  const b = block(g.cpu, FRAME);
  pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
  return b.drawn();
}

test("the minimap shrinks towards its top right corner, and only the minimap", () => {
  for (const [size, left, bottom] of [
    [0, 316, 184],
    [1, 354, 146],
    [2, 392, 108],
  ] as const) {
    const g = game(true, size);
    g.load();
    printer(g.cpu);
    for (const k of [MAP_CALL, MAP_CALL + 1]) {
      assert.deepEqual(drawFrame(g, k), [
        [left, 32],
        [468, bottom],
      ]);
    }
    for (const k of [0, 3, 4, 5]) assert.deepEqual(drawFrame(g, k), FRAME, `call ${k}`);
    const after = block(g.cpu, FRAME);
    after.link();
    assert.deepEqual(after.read(), FRAME);
  }
});

test("a smaller minimap is squashed for the screen ratio too", () => {
  const g = game(true, 2);
  g.load();
  g.set(0.5);
  printer(g.cpu);
  // Towards the top: the HUD sits at the edges.
  assert.deepEqual(drawFrame(g, MAP_CALL), [
    [392, 16],
    [468, 54],
  ]);
});

test("the minimap's size is the save's once one is chosen in game", () => {
  const g = game(true, 2);
  g.load();
  printer(g.cpu);
  const left = () => drawFrame(g, MAP_CALL)[0]![0];
  assert.equal(left(), 392);
  for (const [k, x] of [316, 354, 392].entries()) {
    g.cpu.setU8(SAVE_MINIMAP_SIZE, k + 1);
    assert.equal(left(), x, `${HUD_SIZES[k]}%`);
  }
  g.cpu.setU8(SAVE_MINIMAP_SIZE, 9);
  assert.equal(left(), 392, "a choice it doesn't know: the disc's");
});

test("a point for queued text is moved out to where the squash brings it back", () => {
  const g = game();
  g.load();
  g.set(0.9);
  const point = 0x09320000;
  g.cpu.setU32(point, 100);
  g.cpu.setU32(point + 4, 20);
  g.blobCall("rf_ratio_out", [point, point + 4]);
  assert.deepEqual([g.cpu.u32(point), g.cpu.u32(point + 4)], [100, 7]);
});

test("the gunner's shots go to the top, and stay in the middle in the scope", () => {
  const hud = 0x09330000;
  for (const [scoped, y] of [
    [0xff, 86],
    [0, 100],
  ] as const) {
    const g = game();
    g.load();
    g.set(aspectFactor("16:10"));
    const read = printer(g.cpu);
    g.cpu.setU32(hud + 0x578, (scoped << 24) >>> 0);
    pinned(g, 7, QUEUE, [hud]);
    assert.deepEqual(read(), [100, y, y], `${scoped}`);
  }
});

test("a window of ours inside a HUD call stays in the middle", () => {
  const g = game();
  g.load();
  g.set(0.9);
  printer(g.cpu);
  // The HUD's routine stands in: rf_ratio_middle, a draw, and back.
  g.blobCall("rf_ratio_middle");
  const b = block(g.cpu, SQUARE);
  b.link();
  assert.equal(b.read()[0]![1], 32);
  g.blobCall("rf_ratio_middle_done");
});

const PANEL_CALL_SITE = 0;

const ITEMS_CALL_SITE = 3;

const SELECTION_CALL_SITE = 8;

test("the panel and the item bar shrink towards their corners, and only they do", () => {
  for (const [size, panel, items] of [
    [
      1,
      [
        [239, 26],
        [353, 140],
      ],
      [
        [355, 89],
        [469, 203],
      ],
    ],
    [
      2,
      [
        [162, 20],
        [238, 96],
      ],
      [
        [394, 146],
        [470, 222],
      ],
    ],
  ] as const) {
    const g = game(true, 0, size);
    g.load();
    printer(g.cpu);
    assert.deepEqual(drawFrame(g, PANEL_CALL_SITE), panel);
    assert.deepEqual(drawFrame(g, ITEMS_CALL_SITE), items);
    // The list's cursor and arrows, drawn by a call of their own, go with the item bar.
    assert.deepEqual(drawFrame(g, SELECTION_CALL_SITE), items);
    for (const k of [MAP_CALL, MAP_CALL + 1, 4, 5]) {
      assert.deepEqual(drawFrame(g, k), FRAME, `call ${k}`);
    }
    const after = block(g.cpu, FRAME);
    after.link();
    assert.deepEqual(after.read(), FRAME);
  }
});

test("the text a smaller HUD queued shrinks with it, about its own middle", () => {
  for (const [size, at, glyph, icon] of [
    // 77 pixels wide: 58 at 75%, drawn 55, and 39 at 50%, drawn 44.
    [1, [385, 248], [10, 11, 11], [352, 230, 12]],
    [2, [411, 252], [8, 7, 7], [392, 240, 8]],
  ] as const) {
    const g = game(true, 0, size);
    g.load();
    const q = queued(g, ITEMS_CALL_SITE, "Old Pickaxe");
    assert.deepEqual(q.first, [30, 100], "queued before the call");
    assert.deepEqual([q.at, q.size, q.icon], [at, glyph, icon]);
  }
  // Wide characters take a whole glyph: 4 are 56 pixels, 42 at 75%, drawn 40.
  const g = game(true, 0, 1);
  g.load();
  assert.equal(queued(g, ITEMS_CALL_SITE, "ピッケル").at[0], 385);
});

test("a smaller HUD's text still lands by its edge on a narrower screen", () => {
  const g = game(true, 0, 1);
  g.load();
  g.set(aspectFactor("16:10"));
  assert.equal(queued(g, ITEMS_CALL_SITE, "Old Pickaxe").at[1], 248 + 14);
});

test("text in the scope, and in the panel on a full-size HUD, is as the game queued it", () => {
  const hud = 0x09330000;
  for (const [size, scoped] of [
    [2, 0],
    [0, 0xff],
  ] as const) {
    const g = game(true, 0, size);
    g.load();
    g.cpu.setU32(hud + 0x578, (scoped << 24) >>> 0);
    const q = queued(g, 7, "12", [hud]);
    assert.deepEqual(
      [q.at, q.size],
      [
        [354, 244],
        [14, 14, 14],
      ],
    );
  }
});

test("our own features' draws inside the panel's call keep their size", () => {
  const g = game(true, 0, 2);
  g.load();
  printer(g.cpu);
  const draw = () => {
    const b = block(g.cpu, FRAME);
    b.link();
    return b.read();
  };
  // Stands in for the panel's routine: what runs during it, from the test.
  const inPanel = (name: string, args: number[] = []) => {
    const at = 0x09340000;
    const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x03ffffff)) >>> 0;
    const li = (reg: number, v: number) => [
      (0x3c000000 | (reg << 16) | (v >>> 16)) >>> 0,
      (0x34000000 | (reg << 21) | (reg << 16) | (v & 0xffff)) >>> 0,
    ];
    const b = block(g.cpu, FRAME);
    g.cpu.load(at, [
      0x27bdfff0, // addiu sp, sp, -16
      0xafbf0000, // sw ra, 0(sp)
      ...args.flatMap((v, k) => li(4 + k, v)),
      jal(g.symbol(name)),
      0,
      ...[LISTS, COMMANDS, b.commands.length, LAYER].flatMap((v, k) => li(4 + k, v)),
      jal(LINK),
      0,
      jal(g.symbol(name === "rf_ratio_about" ? "rf_ratio_done" : "rf_ratio_middle_done")),
      0,
      0x8fbf0000, // lw ra, 0(sp)
      0x03e00008,
      0x27bd0010,
    ]);
    pinned(g, PANEL_CALL_SITE, at);
    return b.drawn();
  };
  assert.deepEqual(inPanel("rf_ratio_about", [100, 100]), FRAME);
  assert.deepEqual(inPanel("rf_ratio_full"), FRAME);
  assert.deepEqual(inPanel("rf_ratio_middle"), FRAME);
  // The panel itself is small again after each, and the rest of the frame isn't.
  assert.deepEqual(drawFrame(g, PANEL_CALL_SITE)[0], [162, 20]);
  assert.deepEqual(draw(), FRAME);
});

test("the HUD's size is the save's once one is chosen in game, apart from the minimap's", () => {
  const g = game(true, 1, 2);
  g.load();
  printer(g.cpu);
  const left = () => [PANEL_CALL_SITE, MAP_CALL].map((k) => drawFrame(g, k)[0]![0]);
  assert.deepEqual(left(), [162, 354]);
  for (const [k, x] of [316, 239, 162].entries()) {
    g.cpu.setU8(SAVE_HUD_SIZE, k + 1);
    assert.deepEqual(left(), [x, 354], `${HUD_SIZES[k]}%`);
  }
});

test("a smaller HUD's vertices keep fractions of a pixel, so a gauge's fill stays in its frame", () => {
  const g = game(true, 0, 2);
  g.load();
  printer(g.cpu);
  // The health gauge's fill: 2 pixels tall from an odd one.
  const b = block(g.cpu, [
    [55, 17],
    [320, 19],
  ]);
  g.cpu.setU32(VERTICES + 8, 0xfffe); // the depth, past an s16
  pinned(g, PANEL_CALL_SITE, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
  assert.deepEqual(b.drawn(), [
    [31.5, 12.5],
    [164, 13.5],
  ]);
  const from = vertexAddress(g.cpu, COMMANDS + 4);
  assert.deepEqual([g.cpu.u32(from) >>> 0, float(g.cpu.u32(from + 12))], [0xffffffff, 0xfffe]);
  const spare = g.symbol("rf_ratio_spare");
  assert.ok(from >= spare && from + 32 <= spare + 2 * SPARE, "in the blob's own room");
  linked(g.cpu, b.commands.length);
});

test("the room for them starts over each frame, one for each buffer, and once full they're whole pixels", () => {
  const g = game(true, 0, 2);
  g.load();
  printer(g.cpu);
  const FILLED = LISTS + 0x80198;
  const spare = g.symbol("rf_ratio_spare");
  const address = () => {
    assert.deepEqual(drawFrame(g, PANEL_CALL_SITE)[0], [162, 20]);
    return vertexAddress(g.cpu, COMMANDS + 4);
  };
  g.cpu.setU32(FILLED, BUFFER + 0x10000);
  assert.equal(address(), spare + SPARE, "the second buffer's");
  assert.equal(address(), spare + SPARE + 32, "the next block's, after it");
  g.cpu.setU32(FILLED, BUFFER + 0x1000);
  assert.equal(address(), spare + SPARE, "a new frame");
  // However full the game's own buffer is, the vertices aren't in it.
  g.cpu.setU32(FILLED, BUFFER + 0x3ff00);
  for (let n = 1; n < SPARE / 32; n++) assert.equal(address(), spare + SPARE + n * 32);
  assert.equal(address(), VERTICES, "no room left");
});

test("vertices by a base that isn't their own stay whole pixels", () => {
  const g = game(true, 0, 2);
  g.load();
  printer(g.cpu);
  const b = block(g.cpu, FRAME);
  // Two primitives, the second with an address but no base.
  const commands = [...b.commands.slice(0, 4), 0x01000000 | (VERTICES & 0xffffff), 0x04060002];
  g.cpu.load(COMMANDS, [...commands, 0x10000000, 0x08000000]);
  pinned(g, PANEL_CALL_SITE, LINK, [LISTS, COMMANDS, commands.length + 2, LAYER]);
  assert.deepEqual(
    commands.map((_, k) => g.cpu.u32(COMMANDS + k * 4)),
    commands.map((c) => c >>> 0),
  );
  assert.deepEqual(b.read(), [
    [162, 20],
    [238, 96],
  ]);
});

test("the quest end's prompt shrinks towards the bottom left corner, whatever the panel's is", () => {
  const HUD = 0x09a04ba0;
  const externs = {
    rf_window: 0x0882fc50,
    rf_print: 0x088920a8,
    rf_help_rect: 0x0893b16c,
    rf_abandon_id: 0x77,
    rf_menu_confirm: 0x4000,
    rf_menu_back: 0x2000,
    rf_sound: 0x08883988,
    rf_sound_object: 0x08a62d8c,
    rf_hud_sprite: 0x0882c000,
    rf_hud_sprites: 0x089391a8,
  };
  const prompt = (size: number) => {
    const g = game(true, 0, size, { objects: questEndObjects(), externs });
    g.load();
    printer(g.cpu);
    const { cpu } = g;
    /** The game's routine calls another while the blob's waits for it. */
    const nested = (run: () => void) => {
      const ra = cpu.reg[31]!;
      run();
      cpu.reg[31] = ra;
      return 0;
    };
    const drawn: number[][][] = [];
    // The window (the question's) and the HUD's sprites (the prompt's strip) each draw a block.
    for (const routine of [externs.rf_window, externs.rf_hud_sprite]) {
      cpu.native.set(routine, () =>
        nested(() => {
          const b = block(cpu, FRAME);
          b.link();
          drawn.push(b.drawn());
        }),
      );
    }
    let queued = 0;
    cpu.native.set(externs.rf_print, () => {
      const at = TEXTS + 12 * (1 + queued++);
      cpu.setU32(at, pair(cpu.reg[5]!, cpu.reg[6]!));
      cpu.setU32(at + 4, 0x0e000e0e);
      cpu.setU32(at + 8, 0);
      cpu.setU8(PRINTER + 0x135, 1 + queued);
      return 0;
    });
    // Over, in the banner, with time on the clock.
    cpu.setU8(HUD + 0x1220, 1);
    cpu.setU8(HUD + 0x1221, 2);
    cpu.setU32(HUD + 0x1930, 3600);
    g.blobCall("rf_hook2", [0x09ffe000]);
    g.blobCall("rf_hook0", [HUD]);
    pinned(g, PANEL_CALL_SITE, g.symbol("rf_hook1"), [HUD]);
    const texts = [1].map((k) => [...unpair(cpu.u32(TEXTS + k * 12)), cpu.u32(TEXTS + k * 12 + 4)]);
    return { drawn, queued, texts };
  };
  const full = prompt(0);
  assert.deepEqual(full.drawn, [FRAME, FRAME, FRAME], "the strip's two caps and its middle");
  assert.equal(full.queued, 1);
  for (const [size, block, glyph] of [
    [
      1,
      [
        [239, 89],
        [353, 203],
      ],
      [10, 11, 11],
    ],
    [
      2,
      [
        [162, 146],
        [238, 222],
      ],
      [8, 7, 7],
    ],
  ] as const) {
    const small = prompt(size);
    assert.deepEqual(small.drawn, [block, block, block], `${HUD_SIZES[size]}%`);
    const [, y, glyphs] = small.texts[0]!;
    const [, fullY] = full.texts[0]!;
    const k = Number(HUD_SIZES[size]) / 100;
    assert.equal(y, Math.round(260 + (fullY! - 260) * k), "the words, with the strip");
    assert.deepEqual([glyphs! & 0xff, (glyphs! >> 8) & 0xff, glyphs! >>> 24], glyph);
  }
});

test("a smaller textured sprite's coordinates come in from its edges, its colour kept", () => {
  const g = game(true, 0, 1);
  g.load();
  printer(g.cpu);
  // u, v; colour; x, y; z: the second sprite is mirrored, the third a single texel stretched.
  const sprites = [
    [pair(16, 32), 0x11223344, pair(8, 8), 0xffff],
    [pair(32, 48), 0x11223344, pair(24, 24), 0xffff],
    [pair(32, 32), 0x55667788, pair(24, 8), 0xffff],
    [pair(16, 48), 0x55667788, pair(40, 24), 0xffff],
    [pair(5, 5), 0x55667788, pair(40, 8), 0xffff],
    [pair(6, 6), 0x55667788, pair(50, 24), 0xffff],
  ];
  const commands = [
    0x1280011e, // through, texture u16, colour 8888, s16 positions
    0x10000000 | ((VERTICES >>> 8) & 0x0f0000),
    0x01000000 | (VERTICES & 0xffffff),
    0x04060006,
    0x10000000,
    0x08000000,
  ];
  block(g.cpu, SQUARE); // the lists object and the layer's tail
  sprites.flat().forEach((w, k) => g.cpu.setU32(VERTICES + k * 4, w));
  g.cpu.load(COMMANDS, commands);
  pinned(g, PANEL_CALL_SITE, LINK, [LISTS, COMMANDS, commands.length, LAYER]);
  assert.equal(g.cpu.u32(COMMANDS) >>> 0, 0x1280019f);
  const from = vertexAddress(g.cpu, COMMANDS + 4);
  const vertex = (k: number) => {
    const w = [0, 1, 2, 3, 4, 5].map((n) => g.cpu.u32(from + k * 24 + n * 4) >>> 0);
    return [float(w[0]!), float(w[1]!), w[2], float(w[3]!), float(w[4]!), float(w[5]!)];
  };
  assert.deepEqual(
    sprites.map((_, k) => vertex(k)),
    [
      [16.1875, 32.1875, 0x11223344, 8, 8, 0xffff],
      [31.8125, 47.8125, 0x11223344, 20, 20, 0xffff],
      [31.8125, 32.1875, 0x55667788, 20, 8, 0xffff],
      [16.1875, 47.8125, 0x55667788, 32, 20, 0xffff],
      [5, 5, 0x55667788, 32, 8, 0xffff],
      [6, 6, 0x55667788, 39.5, 20, 0xffff],
    ],
  );
});

test("rf_ratio_bottom shrinks towards the bottom middle, stays centred on wider screens, and follows the bottom edge on narrower ones", () => {
  const BAR: [number, number][] = [
    [96, 259],
    [384, 269],
  ];
  const drawBottom = (
    size: number,
    { ratio, width = 0 }: { ratio?: number; width?: number } = {},
  ) => {
    const g = game(true, 0, size, { objects: [], externs: { rf_hud_width: width + 1 } });
    g.load();
    if (ratio != null) g.set(ratio);
    printer(g.cpu);
    const b = block(g.cpu, BAR);
    g.blobCall("rf_ratio_bottom");
    b.link();
    g.blobCall("rf_ratio_middle_done");
    return b.drawn();
  };
  assert.deepEqual(drawBottom(0), BAR, "100%");
  assert.deepEqual(
    drawBottom(1),
    [
      [132, 261.5],
      [348, 269],
    ],
    "75% towards (240, 269)",
  );
  assert.deepEqual(
    drawBottom(2),
    [
      [168, 264],
      [312, 269],
    ],
    "50% towards (240, 269)",
  );
  // On a wider screen with full HUD width, stays dead-centred (left + right = 480).
  const wide = drawBottom(0, { ratio: aspectFactor("21:9"), width: 10 });
  assert.ok(Math.abs(wide[0]![0]! + wide[1]![0]! - 480) < 0.01, "centred on ultrawide");
  // On a narrower screen with HUD at edges, moves towards the bottom edge (272).
  const narrow = drawBottom(0, { ratio: 0.5 });
  assert.deepEqual(narrow, [
    [96, 265.5],
    [384, 270.5],
  ]);
});
