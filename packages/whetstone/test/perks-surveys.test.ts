import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { HUD, SAVE, bootBlob } from "./game.js";
import { perkSaveBit } from "./perks-route.js";

const SAVE_GLOBAL = 0x09b80000;
const HUNTER = 0x09b30000;
const QUEST_GLOBAL = 0x09b90000;
const QUEST = 0x09b91000;
const NODES = 0x09b50000;
const ZOOMS = 0x09b70000;
const ORIGINS = 0x09b60000;
const NODES_FN = 0x0890f000;
const HAS_MAP = 0x0890f100;
const VIEW = 0x0890f200;
const ZOOMED_VIEW = 0x0890f300;
/** The dispatch's two `lui`s of the views' scale, the zoomed one's first. */
const SCALES = 0x09ba0000;
const lui = (scale: number) => (0x3c020000 | (bits(scale) >>> 16)) >>> 0;
/** A word PPSSPP's JIT (before 2026-10-11) leaves over a compiled block's first word. */
const EMUHACK = 0x68001234;
const SAVE_MAP = 0x6af10;
const AREA = 36;
const GUILD_POINTS = SAVE + 0x696ec;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */

/** The tree's perks by name, in their order (`blob/perks-chart.h`). */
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

/** A float's bits, for the game's f32 fields and the zoom table. */
function bits(value: number): number {
  const buffer = Buffer.alloc(4);
  buffer.writeFloatLE(value);
  return buffer.readUInt32LE(0);
}

/** The minimap and its gathering points on a small MIPS CPU. */
function surveys({ found = true, owned = [] as string[], origins = ORIGINS } = {}) {
  const g = bootBlob({
    objects: perksObjects(),
    externs: {
      ...PERKS_OFF,
      rf_perks_site: FIRST_CALL_SITE + 40,
      rf_perks_surveys: found ? 1 : 0,
      rf_perks_surveys_site: FIRST_CALL_SITE,
      rf_perks_surveys_save: SAVE_GLOBAL,
      rf_perks_surveys_zooms: ZOOMS,
      rf_perks_surveys_has_map: HAS_MAP,
      rf_perks_surveys_nodes: NODES_FN,
      rf_perks_surveys_quest: QUEST_GLOBAL,
      rf_perks_surveys_origins: origins,
      rf_perks_surveys_scale: SCALES,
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
    },
    hooks: {
      calls: [
        { call: 0x08910000, target: VIEW },
        { call: 0x08910010, target: ZOOMED_VIEW },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;

  const views: { args: number[]; f12: number }[] = [];
  cpu.native.set(VIEW, () => {
    views.push({ args: [cpu.reg[4]!, cpu.reg[5]!, cpu.reg[6]!, cpu.reg[7]!], f12: cpu.fbits[12]! });
    return 0;
  });
  const zoomedViews: number[] = [];
  cpu.native.set(ZOOMED_VIEW, () => {
    zoomedViews.push(cpu.fbits[12]!);
    return 0;
  });
  let mapKnown = 1;
  let mapChecks = 0,
    nodeChecks = 0;
  cpu.native.set(HAS_MAP, () => (mapChecks++, mapKnown));
  cpu.native.set(NODES_FN, (entry) => (nodeChecks++, entry.reg[5] === AREA ? NODES : 0));
  const fills: number[][] = [];
  cpu.native.set(0x0882d8dc, () => {
    fills.push([...[5, 6, 7, 8, 9, 10, 11].map((k) => cpu.reg[k]!), cpu.u32(cpu.reg[29]! >>> 0)]);
    return 0;
  });

  cpu.setU32(SCALES, lui(1));
  cpu.setU32(SCALES + 4, lui(1));
  cpu.setU32(SAVE_GLOBAL, SAVE);
  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU8(SAVE + SAVE_MAP, 2);
  cpu.setU32(ZOOMS + 2 * 4, bits(1));
  cpu.setU32(ZOOMS + 21 * 4, bits(0.9));
  cpu.setU32(ZOOMS + 23 * 4, bits(0.9));
  cpu.setU32(GUILD_POINTS, 5000);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  // The area's origin: its points are this far into the map.
  cpu.setU32(ORIGINS + AREA * 32, bits(1000));
  cpu.setU32(ORIGINS + AREA * 32 + 4, bits(500));
  cpu.setU32(HUD + 0x564, bits(0.00002));
  cpu.setU32(HUD + 0x568, bits(0.00002));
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
  own(...owned);

  /** Every node of the area the minimap would draw. */
  const node = (n: number, x: number, z: number, kind: number, count: number) => {
    const base = NODES + n * 24;
    cpu.setU32(base, bits(x));
    cpu.setU32(base + 4, bits(0));
    cpu.setU32(base + 8, bits(z));
    cpu.setU32(base + 0xc, bits(1));
    cpu.setU16(base + 0x10, 0);
    cpu.setU16(base + 0x12, count);
    cpu.setU16(base + 0x14, kind);
    cpu.setU16(base + 0x16, count);
  };
  node(0, 1000, 2000, 0, 3);
  node(1, 2000, 1000, 3, 0);
  node(2, 500, 500, 4, 5);
  cpu.setU32(NODES + 3 * 24, 0xbf800000);

  /** The minimap's call: the HUD, its screen corner and the unused $a3. */
  const draw = () => cpu.call(hooks.calls[0]!, [HUD, 0x13c, 0x20, 0]) >>> 0;
  /** The zoomed minimap's call, the hunter at local (x, z). */
  const drawZoomed = (x: number, z: number) => {
    cpu.setU32(HUNTER + 0x260, bits(x));
    cpu.setU32(HUNTER + 0x268, bits(z));
    return cpu.call(hooks.calls[1]!, [HUD, 0x13c, 0x20, 0]) >>> 0;
  };
  return {
    cpu,
    own,
    draw,
    drawZoomed,
    zoomedViews,
    fills,
    views,
    checks: () => ({ mapChecks, nodeChecks }),
    setMap: (m: number) => cpu.setU8(SAVE + SAVE_MAP, m),
    hide: () => (mapKnown = 0),
    /** FUComplete's "Minimap scale", written into both `lui`s. */
    setScale: (scale: number) => {
      cpu.setU32(SCALES, lui(scale));
      cpu.setU32(SCALES + 4, lui(scale));
    },
    /** What a PPSSPP before 2026-10-11 leaves there: its own word where a JIT block starts. */
    compile: (at: "normal" | "both") => {
      cpu.setU32(SCALES + 4, EMUHACK);
      if (at === "both") cpu.setU32(SCALES, EMUHACK);
    },
  };
}

test("an owned Survey marks its map's hand, mining and bug points on the minimap", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  s.draw();
  assert.equal(s.views.length, 1, "the game's minimap view ran once");
  assert.deepEqual(s.views[0]!.args, [HUD, 0x13c, 0x20, 0]);
  assert.equal(s.views[0]!.f12, 0x3f800000, "the view's 1.0 scale");
  assert.equal(s.fills.length, 3, "one mark a point");

  // Each point moved by the area's origin (1000, 500), then 152 * scale a unit, as the
  // monsters' icons: hand (green) at (2000, 2500), mining (orange, dim: none left) at
  // (3000, 1500), bugs (yellow) at (1500, 1000).
  assert.deepEqual(s.fills[0], [316 + 6 - 1, 32 + 7 - 1, 3, 3, 60, 220, 90, 0xff], "hand");
  assert.deepEqual(
    s.fills[1],
    [316 + 9 - 1, 32 + 4 - 1, 3, 3, 255, 140, 30, 0x60],
    "mining, run out",
  );
  assert.deepEqual(s.fills[2], [316 + 4 - 1, 32 + 3 - 1, 3, 3, 250, 220, 40, 0xff], "bugs");
});

test("the map's zoom moves the marks in by 76 * (1 - zoom)", () => {
  const s = surveys({ owned: ["Snowy Mountains Survey"] });
  s.setMap(21);
  s.draw();
  // 76 * 0.1 = 7.6, kept whole as 7.
  assert.deepEqual(
    s.fills.map((f) => f.slice(0, 2)),
    [
      [316 + 7 + 6 - 1, 32 + 7 + 7 - 1],
      [316 + 7 + 9 - 1, 32 + 7 + 4 - 1],
      [316 + 7 + 4 - 1, 32 + 7 + 3 - 1],
    ],
  );
});

test("without the stage origins found, no marks are drawn", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"], origins: 0 });
  s.draw();
  assert.equal(s.views.length, 1, "the game's view still ran");
  assert.equal(s.fills.length, 0);
});

test("an unowned Survey leaves the game's view and the map alone", () => {
  const s = surveys();
  s.draw();
  assert.equal(s.views.length, 1, "the game's view still ran");
  assert.equal(s.views[0]!.f12, 0x3f800000);
  assert.equal(s.fills.length, 0);
});

test("the marks need the minimap: a Survey alone doesn't show one", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  s.hide();
  s.draw();
  assert.equal(s.views.length, 1);
  assert.equal(s.fills.length, 0, "no marks over a map the game didn't draw");
});

test("a Survey marks only its own maps, and Snowy's peak counts as Snowy", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  s.setMap(3);
  s.draw();
  assert.equal(s.fills.length, 0, "the Desert isn't Forest and Hills");

  const t = surveys({ owned: ["Snowy Mountains Survey"] });
  t.setMap(23);
  t.draw();
  assert.equal(t.fills.length, 3, "the Snowy Mountains' peak");
});

test("a disc without the map code draws nothing", () => {
  const s = surveys({ found: false, owned: ["Forest and Hills Survey"] });
  s.draw();
  assert.equal(s.fills.length, 0);
});

test("the zoomed minimap marks the points in its window round the hunter", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  // Zoom 1 on map 2, scale 0.00002: a point's place on the 150 frame is world * 0.003,
  // world being local plus the area's origin (1000, 500).
  // The hunter at (5000, 5000) is at 15 on both axes: the window starts at 0.
  s.drawZoomed(5000, 5000);
  assert.deepEqual(s.zoomedViews, [0x3f800000], "the game's zoomed view ran, with its 1.0");
  assert.equal(s.views.length, 0, "and not the normal one");
  // Hand at frame (6, 7.5), mine (9, 4.5), bugs (4.5, 3): 152 * 5 * p / 150 from the corner.
  assert.deepEqual(
    s.fills.map((f) => f.slice(0, 2)),
    [
      [0x13c + 30 - 1, 0x20 + 37 - 1], // 7.5 is just under in f32
      [0x13c + 45 - 1, 0x20 + 22 - 1],
      [0x13c + 22 - 1, 0x20 + 15 - 1],
    ],
  );
});

test("the zoomed minimap's window follows the hunter and drops points outside it", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  // The hunter at frame (30, 30): the window's corner is 14.8, kept whole as 14,
  // and the view is drawn 5 * 0.8 = 4 pixels up and left.
  s.drawZoomed(10000, 10000);
  assert.equal(s.fills.length, 0, "all three points are left of 14");
  s.fills.length = 0;
  s.drawZoomed(2000, 4000); // frame (6, 12): window at 0
  assert.equal(s.fills.length, 3);
});

test("a smaller map (FUComplete's) keeps its scale, and its marks shrink with it", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  s.setScale(0.75);
  s.draw();
  assert.equal(s.views[0]!.f12, bits(0.75));
  // 0.75 of the way from the corner: (6, 7), (9, 4) and (4, 3) at full size.
  assert.deepEqual(
    s.fills.map((f) => f.slice(0, 2)),
    [
      [316 + 4 - 1, 32 + 5 - 1],
      [316 + 6 - 1, 32 + 3 - 1],
      [316 + 3 - 1, 32 + 2 - 1],
    ],
  );
  s.fills.length = 0;
  s.setScale(0.5);
  s.drawZoomed(5000, 5000);
  assert.deepEqual(s.zoomedViews, [bits(0.5)]);
  assert.deepEqual(
    s.fills.map((f) => f.slice(0, 2)),
    [
      [316 + 15 - 1, 32 + 18 - 1],
      [316 + 22 - 1, 32 + 11 - 1],
      [316 + 11 - 1, 32 + 7 - 1],
    ],
  );
});

test("a PPSSPP that writes over the game's code leaves the map its scale", () => {
  const s = surveys();
  s.compile("normal");
  s.draw();
  assert.equal(s.views[0]!.f12, bits(1), "read from the word no JIT block starts at");
  s.setScale(0.5);
  s.compile("normal");
  s.draw();
  assert.equal(s.views[1]!.f12, bits(0.5), "FUComplete's too");
  s.compile("both");
  s.draw();
  assert.equal(s.views[2]!.f12, bits(1), "full size when neither can be read");
});
