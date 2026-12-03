import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const SAVE_GLOBAL = 0x09b80000;
const HUD = 0x09a04ba0;
const HUNTER = 0x09b30000;
const QUEST_GLOBAL = 0x09b90000;
const QUEST = 0x09b91000;
const NODES = 0x09b50000;
const ZOOMS = 0x09b70000;
const NODES_FN = 0x0890f000;
const HAS_MAP = 0x0890f100;
const VIEW = 0x0890f200;
const ZOOMED_VIEW = 0x0890f300;
const SAVE_MAP = 0x6af10;
const AREA = 36;
const GUILD_POINTS = SAVE + 0x696ec;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
const PERKS = SAVE + 0x666e0 + 0x7c4;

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
function surveys({ found = true, owned = [] as string[] } = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, {
    ...PERKS_OFF,
    rf_perks_site: FIRST_CALL_SITE + 40,
    rf_perks_surveys: found ? 1 : 0,
    rf_perks_surveys_site: FIRST_CALL_SITE,
    rf_perks_surveys_save: SAVE_GLOBAL,
    rf_perks_surveys_zooms: ZOOMS,
    rf_perks_surveys_has_map: HAS_MAP,
    rf_perks_surveys_nodes: NODES_FN,
    rf_perks_surveys_quest: QUEST_GLOBAL,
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
      { call: 0x08910000, target: VIEW },
      { call: 0x08910010, target: ZOOMED_VIEW },
    ],
  );
  cpu.load(HOOKS, hooks.code);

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

  cpu.setU32(SAVE_GLOBAL, SAVE);
  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU8(SAVE + SAVE_MAP, 2);
  cpu.setU32(ZOOMS + 2 * 4, bits(1));
  cpu.setU32(ZOOMS + 21 * 4, bits(0.9));
  cpu.setU32(ZOOMS + 23 * 4, bits(0.9));
  cpu.setU32(GUILD_POINTS, 5000);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU16(HUNTER + 0x29a, AREA);
  cpu.setU32(HUD + 0x564, bits(0.00002));
  cpu.setU32(HUD + 0x568, bits(0.00002));
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  const own = (...names: string[]) => {
    for (const n of names) {
      const k = at(n);
      cpu.setU32(PERKS + (k >> 5) * 4, cpu.u32(PERKS + (k >> 5) * 4) | (1 << (k & 31)));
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
  };
}

test("an owned Survey marks its map's hand, mining and bug points on the minimap", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  s.draw();
  assert.equal(s.views.length, 1, "the game's minimap view ran once");
  assert.deepEqual(s.views[0]!.args, [HUD, 0x13c, 0x20, 0]);
  assert.equal(s.views[0]!.f12, 0x3f800000, "the view's 1.0 scale");
  assert.equal(s.fills.length, 3, "one mark a point");

  // Hand (green), mining (orange, dim: none left), bug (yellow).
  assert.deepEqual(s.fills[0], [318, 37, 3, 3, 60, 220, 90, 0xff], "hand");
  assert.deepEqual(s.fills[1], [321, 34, 3, 3, 255, 140, 30, 0x60], "mining, run out");
  assert.deepEqual(s.fills[2], [316, 32, 3, 3, 250, 220, 40, 0xff], "bugs");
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
  // Zoom 1 on map 2, scale 0.00002: a point's place on the 150 frame is local * 0.003.
  // The hunter at (5000, 5000) is at 15 on both axes: the window starts at 0.
  s.drawZoomed(5000, 5000);
  assert.deepEqual(s.zoomedViews, [0x3f800000], "the game's zoomed view ran, with its 1.0");
  assert.equal(s.views.length, 0, "and not the normal one");
  // Hand at frame (3, 6), mine (6, 3), bugs (1.5, 1.5): 152 * 5 * p / 150 from the corner.
  assert.deepEqual(
    s.fills.map((f) => f.slice(0, 2)),
    [
      [0x13c + 15 - 1, 0x20 + 30 - 1],
      [0x13c + 30 - 1, 0x20 + 15 - 1],
      [0x13c + 7 - 1, 0x20 + 7 - 1],
    ],
  );
});

test("the zoomed minimap's window follows the hunter and drops points outside it", () => {
  const s = surveys({ owned: ["Forest and Hills Survey"] });
  // The hunter at frame (30, 30): the window's corner is 14.8, kept whole as 14,
  // and the view is drawn 5 * 0.8 = 4 pixels up and left.
  s.drawZoomed(10000, 10000);
  assert.equal(s.fills.length, 0, "all three points are left of or above 14");
  s.fills.length = 0;
  s.drawZoomed(2000, 4000); // frame (6, 12): window at 0
  assert.equal(s.fills.length, 3);
});
