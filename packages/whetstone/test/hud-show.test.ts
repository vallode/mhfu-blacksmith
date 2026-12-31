/** hud.show and hud.itemBarPlace: the HUD's parts off the screen until they're needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { aspectFactor } from "../src/patches/camera.js";
import { hudChoices } from "../src/patches/ratio.js";
import { BUTTON, SAVE } from "./game.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import {
  COMMANDS,
  LAYER,
  LINK,
  LISTS,
  block,
  game,
  pinned,
  printer,
  queued,
} from "./ratio-game.js";
import { saved } from "./save-data.js";

/** The HUD's calls, in src/patches/ratio.ts's order. */
const MAP_ALONE = 1;
const MAP = 2;
const ITEMS = 3;
const NAMES = 4;
const LIST = 8;
const SHOTS = 7;
/** The hunter's: shots in the gun, what's left to load, and the motion playing. */
const SHOTS_IN = 0x67c;
const SHOTS_LEFT = 0x646;
const UNIT_MOTION = 0x324;
const CLOCK = 9;
const PLATES = 10;

const ALWAYS = 1;
const NEEDED = 2;
const HELD = 3;

/** The part's frames off the screen, and L's before it's no tap (blob/hud-show.c). */
const OUT = 6;
const HOLD = 10;

/** The pinned calls' HUD is the lists object here, whose +0x530 and +0x528 nothing else uses. */
const HUNTER = 0x09330000;
const MOTION = HUNTER + 0x614;
const AREA = HUNTER + 0x29a;
const SLOT = HUNTER + 0x648;
const POUCH = SAVE + 0x6aea6;
const PAD = 0x09338000;
const ADD_SETTING = 0x0933f000;
/** The global holding the unit manager, it, and a second unit. */
const UNITS = 0x0933e000;
const MANAGER = UNITS + 0x100;
const PARTNER = 0x09334000;
/** The global holding the monster manager, it, and a monster; game_task's name; the map's tests. */
const MONSTERS = 0x0933d000;
const MONSTER_MANAGER = 0x0933a000;
const MONSTER = 0x09335000;
const GAME_TASK = 0x0933e800;
const MAP_SHOWS = ADD_SETTING + 8;
const PERKS_ON_MAP = ADD_SETTING + 16;
const HP = 0x2e4;
const HP_MOST = 0x41e;
const STAMINA = 0x55a;
const STAMINA_MOST = 0x62e;
const STATUSES = 0x424;
const SONGS = 0x6cc;
const SHARPNESS = 0x10f2;
const SHARPNESS_MOST = 0x60c;
const BOX_TYPE = 0x4e9;
const MELEE = 5;
const CLASS = 0x1e8;
/** The hunter's u32 with the weapon out as bit 3. */
const CONTROL = 0x410;
const OUT_BIT = 8;

/** Where the game has the minimap and the item bar. */
const MAP_BOX: [number, number][] = [
  [316, 32],
  [468, 184],
];
const BAR_BOX: [number, number][] = [
  [312, 200],
  [472, 262],
];
/** The panel's own: the clock and the bars, the sharpness, the hunter's plate. */
const VITALS_BOX: [number, number][] = [
  [8, 8],
  [440, 50],
];
/** As wide as a Hunting Horn's staff. */
const BLADE_BOX: [number, number][] = [
  [60, 29],
  [248, 50],
];
const PLATE_BOX: [number, number][] = [
  [8, 56],
  [104, 72],
];

const PARTS = ["map", "items", "vitals", "blade", "names"] as const;

function on({
  hud = ALWAYS,
  place = 1,
  added,
  monsters,
  ratio = "16:9" as const,
  size = 0,
  ...more
}: {
  /** The whole HUD's, the disc's own. */
  hud?: number;
  /** A part's own, as the save has it. */
  map?: number;
  items?: number;
  vitals?: number;
  added?: number[];
  /** Whether the game's map, and the Guild perks, show the monster in the first slot. */
  monsters?: { game: boolean; perks: boolean };
  blade?: number;
  names?: number;
  place?: number;
  ratio?: Parameters<typeof aspectFactor>[0];
  size?: number;
  width?: number;
} = {}) {
  const g = game(true, size, size, {
    objects: [],
    externs: {
      rf_hud_width: (more.width ?? 0) + 1,
      rf_show_mode: hud,
      rf_show_units: UNITS,
      rf_show_items_place: place,
      ...(added && { rf_add_setting: ADD_SETTING }),
      ...(monsters && {
        rf_monsters: MONSTERS,
        rf_game_task: GAME_TASK,
        rf_map_shows: MAP_SHOWS,
        rf_perks_on_map: PERKS_ON_MAP,
      }),
    },
  });
  if (added) g.cpu.native.set(ADD_SETTING, (c) => (added.push(c.reg[4]! >>> 0), 0));
  if (monsters) {
    g.cpu.native.set(MAP_SHOWS, () => Number(monsters.game));
    g.cpu.native.set(PERKS_ON_MAP, () => Number(monsters.perks));
    g.cpu.write(GAME_TASK + 0x20, Buffer.from("game_task"));
    g.cpu.setU32(MONSTERS, MONSTER_MANAGER);
    g.cpu.setU32(MONSTER_MANAGER + 0x1220, MONSTER);
  }
  g.load();
  for (const part of PARTS) if (more[part]) g.cpu.setU8(saved(`show_${part}`), more[part]);
  g.set(aspectFactor(ratio));
  printer(g.cpu);
  g.cpu.setU32(LISTS + 0x530, HUNTER);
  const half = (at: number, value: number) => {
    g.cpu.setU8(HUNTER + at, value & 0xff);
    g.cpu.setU8(HUNTER + at + 1, (value >> 8) & 0xff);
  };
  for (const at of [HP, HP_MOST]) half(at, 150);
  for (const at of [STAMINA, STAMINA_MOST]) half(at, 600);
  for (const at of [SHARPNESS, SHARPNESS_MOST]) half(at, 300);
  g.cpu.setU8(HUNTER + BOX_TYPE, MELEE);
  /** A frame of the panel: the clock, the bars and the HUD hook, the sharpness, the plates and what's after. */
  const panel = () => {
    const plain = (box: [number, number][]) => {
      const b = block(g.cpu, box);
      b.link();
      return b.drawn();
    };
    const clock = draw(CLOCK, VITALS_BOX);
    const bars = plain(VITALS_BOX);
    g.blobCall("rf_ratio_bars_drawn");
    const hook = plain(VITALS_BOX);
    g.blobCall("rf_ratio_blade_next");
    const sharp = plain(BLADE_BOX);
    const plates = draw(PLATES, PLATE_BOX);
    const after = plain(PLATE_BOX);
    return { clock, bars, hook, sharp, plates, after };
  };
  const draw = (k: number, box: [number, number][]) => {
    const b = block(g.cpu, box);
    pinned(g, k, LINK, [LISTS, COMMANDS, b.commands.length, LAYER]);
    return b.drawn();
  };
  return {
    ...g,
    map: () => draw(MAP, MAP_BOX),
    bar: () => draw(ITEMS, BAR_BOX),
    draw,
    half,
    panel,
    panels: (n = 400) => {
      let at = panel();
      while (--n) at = panel();
      return at;
    },
    /** `n` frames of the pad with `buttons` down. */
    pad: (buttons: number, n = 1) => {
      g.cpu.setU32(PAD + 4, buttons);
      for (let k = 0; k < n; k++) g.blobCall("rf_hook2", [PAD]);
    },
    settle: (k: number, box: [number, number][], n = 400) => {
      let at = draw(k, box);
      while (--n) at = draw(k, box);
      return at;
    },
  };
}

test("with the defaults nothing moves", () => {
  const g = on();
  assert.deepEqual(g.settle(MAP, MAP_BOX, 20), MAP_BOX);
  assert.deepEqual(g.settle(ITEMS, BAR_BOX, 20), BAR_BOX);
});

test("HOLD L: a part is off the screen until L is held, and a tap doesn't bring the map", () => {
  const g = on({ map: HELD, items: HELD });
  assert.ok(g.settle(MAP, MAP_BOX, OUT + 1)[0]![0]! >= 480, "the map past the right edge");
  assert.ok(g.settle(ITEMS, BAR_BOX, OUT + 1)[0]![1]! >= 272, "the item bar past the bottom");
  g.pad(BUTTON.l, HOLD - 1);
  assert.ok(g.map()[0]![0]! >= 480, "a tap");
  g.pad(BUTTON.l);
  assert.deepEqual(g.settle(MAP, MAP_BOX, OUT), MAP_BOX, "held");
  assert.deepEqual(g.settle(ITEMS, BAR_BOX, OUT), BAR_BOX);
  g.pad(0);
  assert.ok(g.settle(MAP, MAP_BOX, 60)[0]![0]! >= 480, "let go");
});

test("the item bar comes in at the first frame of the game's item select, and a tap leaves nothing behind", () => {
  const g = on({ items: NEEDED });
  assert.ok(g.settle(ITEMS, BAR_BOX)[0]![1]! >= 272);
  g.cpu.setU32(MOTION, 1);
  assert.deepEqual(g.settle(ITEMS, BAR_BOX, OUT), BAR_BOX);
  g.cpu.setU32(MOTION, 0);
  assert.ok(g.settle(ITEMS, BAR_BOX, OUT)[0]![1]! >= 272, "straight out again");
});

test("AUTO: another item in hand, or fewer of it, shows the item bar for a moment", () => {
  const g = on({ items: NEEDED });
  g.cpu.setU32(POUCH & ~3, 0);
  g.settle(ITEMS, BAR_BOX);
  for (const [what, change] of [
    ["another slot", () => g.cpu.setU8(SLOT, 3)],
    ["one fewer", () => g.cpu.setU8(POUCH + 3 * 4 + 2, 9)],
  ] as const) {
    change();
    assert.deepEqual(g.settle(ITEMS, BAR_BOX, OUT), BAR_BOX, what);
    assert.deepEqual(g.settle(ITEMS, BAR_BOX, 60), BAR_BOX, `${what}, two seconds on`);
    assert.ok(g.settle(ITEMS, BAR_BOX)[0]![1]! >= 272, `${what}, then gone`);
  }
});

test("AUTO: coming into an area shows the map for a while; HOLD L doesn't", () => {
  for (const [mode, shows] of [
    [NEEDED, true],
    [HELD, false],
  ] as const) {
    const g = on({ map: mode });
    g.settle(MAP, MAP_BOX);
    g.cpu.setU8(AREA, 5);
    const at = g.settle(MAP, MAP_BOX, 100);
    if (shows) assert.deepEqual(at, MAP_BOX);
    else assert.ok(at[0]![0]! >= 480);
    assert.ok(g.settle(MAP, MAP_BOX)[0]![0]! >= 480);
  }
});

test("AUTO: a monster the game's map or a Guild perk shows brings the map back as it moves area", () => {
  for (const [monsters, shows] of [
    [{ game: true, perks: false }, true],
    [{ game: false, perks: true }, true],
    [{ game: false, perks: false }, false],
  ] as const) {
    const g = on({ map: NEEDED, monsters });
    assert.ok(g.settle(MAP, MAP_BOX)[0]![0]! >= 480, "gone while it stays");
    g.cpu.setU8(MONSTER + 0x29a, 7);
    const at = g.settle(MAP, MAP_BOX, 60);
    if (shows) assert.deepEqual(at, MAP_BOX, JSON.stringify(monsters));
    else assert.ok(at[0]![0]! >= 480);
    assert.ok(g.settle(MAP, MAP_BOX)[0]![0]! >= 480, "and gone again");
  }
});

test("a hidden part is off every screen, at every size and width, wherever the bar sits", () => {
  for (const ratio of ["16:9", "16:10", "4:3", "20:9", "32:9"] as const)
    for (const size of [0, 1, 2])
      for (const width of [0, 5, 10])
        for (const place of [1, 2]) {
          const g = on({ map: HELD, items: HELD, ratio, size, width, place });
          const what = `${ratio} at size ${size}, width ${width}, place ${place}`;
          assert.ok(g.settle(MAP, MAP_BOX, OUT + 1)[0]![0]! >= 480, `the map: ${what}`);
          assert.ok(g.settle(ITEMS, BAR_BOX, OUT + 1)[0]![1]! >= 272, `the bar: ${what}`);
        }
});

test("MIDDLE: the item bar's middle is the screen's, at every size and on a wider screen", () => {
  for (const ratio of ["16:9", "4:3", "20:9"] as const)
    for (const size of [0, 1, 2]) {
      const g = on({ place: 2, ratio, size, width: 10 });
      const [a, b] = g.bar();
      assert.ok(Math.abs((a![0]! + b![0]!) / 2 - 240) < 0.6, `${ratio} at size ${size}`);
    }
});

test("a hidden item bar takes a gunner's ammo over it off the screen too", () => {
  for (const size of [0, 1, 2])
    for (const place of [1, 2]) {
      const g = on({ items: HELD, place, size });
      const ammo: [number, number][] = [
        [312, 184],
        [472, 200],
      ];
      assert.ok(g.settle(ITEMS, ammo, OUT + 1)[0]![1]! >= 272, `size ${size}, place ${place}`);
    }
});

test("where a bar in the middle starts, for what goes over it", () => {
  const top = (place: number) => {
    const g = on({ place });
    return () => g.blobCall("rf_show_items_top", [HUNTER]) >>> 0;
  };
  assert.equal(top(1)(), 0, "in the corner nothing's over it");
  const g = on({ place: 2 });
  const at = () => g.blobCall("rf_show_items_top", [HUNTER]) >>> 0;
  assert.equal(at(), 200);
  g.cpu.setU8(HUNTER + BOX_TYPE, 6);
  assert.equal(at(), 184, "a gunner's ammo");
  g.cpu.setU32(MOTION, 1);
  assert.equal(at(), 122, "and their list, with L");
});

test("the text the item bar queues goes where it does", () => {
  const g = on({ place: 2 });
  assert.equal(queued(g, ITEMS, "AB").at[0], 354 - 152);
  assert.equal(queued(g, NAMES, "AB").at[0], 354, "other parts' text stays");
});

test("the open list's arrows go with the bar; the rest of their layer stays by the corner", () => {
  const g = on({ items: HELD, place: 2 });
  g.settle(ITEMS, BAR_BOX, OUT + 1);
  assert.deepEqual(g.draw(LIST, BAR_BOX), BAR_BOX, "a supply box, with no list open");
  g.cpu.setU32(LISTS + 0x528, 2);
  const [a] = g.draw(LIST, BAR_BOX);
  assert.ok(a![1]! >= 272 && a![0] === 160, "the list's");
});

test("the map drawn alone never hides", () => {
  const g = on({ map: HELD });
  g.settle(MAP, MAP_BOX, OUT + 1);
  assert.deepEqual(g.draw(MAP_ALONE, MAP_BOX), MAP_BOX);
});

const gone = (box: number[][], side: "top" | "left") =>
  side === "top" ? box[1]![1]! <= 0 : box[1]![0]! <= 0;

test("the panel's parts: with the defaults nothing moves, and each hides alone", () => {
  const whole = {
    clock: VITALS_BOX,
    bars: VITALS_BOX,
    hook: VITALS_BOX,
    sharp: BLADE_BOX,
    plates: PLATE_BOX,
    after: PLATE_BOX,
  };
  assert.deepEqual(on().panels(20), whole);
  const vitals = on({ vitals: HELD }).panels(20);
  assert.ok(gone(vitals.clock, "top") && gone(vitals.bars, "top"), "the clock and the bars");
  assert.deepEqual({ ...vitals, clock: VITALS_BOX, bars: VITALS_BOX }, whole, "and only those");
  const blade = on({ blade: HELD }).panels(20);
  assert.ok(gone(blade.sharp, "left"));
  assert.deepEqual({ ...blade, sharp: BLADE_BOX }, whole);
  const names = on({ names: HELD }).panels(20);
  assert.ok(gone(names.plates, "left"));
  assert.deepEqual({ ...names, plates: PLATE_BOX }, whole);
});

test("what the HUD hook draws beside the names moves with them, frame for frame", () => {
  const g = on({ names: HELD });
  const frame = () => {
    g.draw(CLOCK, VITALS_BOX);
    g.blobCall("rf_ratio_bars_drawn");
    g.blobCall("rf_ratio_names");
    const b = block(g.cpu, PLATE_BOX);
    b.link();
    const beside = b.drawn();
    g.blobCall("rf_ratio_middle_done");
    assert.deepEqual(beside, g.draw(PLATES, PLATE_BOX));
    return beside;
  };
  const out = Array.from({ length: OUT + 1 }, frame);
  assert.ok(gone(out.at(-1)!, "left"));
  g.pad(BUTTON.l, HOLD);
  const back = Array.from({ length: OUT }, frame);
  assert.deepEqual(back.at(-1), PLATE_BOX);
});

test("HOLD L brings the panel's parts back, whatever they'd be needed for", () => {
  const g = on({ vitals: HELD, blade: HELD, names: HELD });
  g.half(HP, 20);
  g.half(SHARPNESS, 10);
  g.half(STATUSES, 1);
  const out = g.panels();
  assert.ok(gone(out.clock, "top") && gone(out.sharp, "left") && gone(out.plates, "left"));
  g.pad(BUTTON.l, HOLD);
  const back = g.panels(OUT);
  assert.deepEqual([back.bars, back.sharp, back.plates], [VITALS_BOX, BLADE_BOX, PLATE_BOX]);
});

/** Each thing a part is needed for, and what ends it: gone at rest, there while it's so, gone after. */
test("AUTO: what brings each of the panel's parts, and that it goes again", () => {
  type Game = ReturnType<typeof on>;
  const cases: [string, "bars" | "sharp" | "plates", (g: Game) => void, (g: Game) => void][] = [
    ["health lost", "bars", (g) => g.half(HP, 149), (g) => g.half(HP, 150)],
    ["stamina used", "bars", (g) => g.half(STAMINA, 599), (g) => g.half(STAMINA, 600)],
    ["poison", "bars", (g) => g.half(STATUSES, 1), (g) => g.half(STATUSES, 0)],
    ["sharpness low", "sharp", (g) => g.half(SHARPNESS, 100), (g) => g.half(SHARPNESS, 300)],
    ["poison", "plates", (g) => g.half(STATUSES, 1), (g) => g.half(STATUSES, 0)],
  ];
  const home = { bars: VITALS_BOX, sharp: BLADE_BOX, plates: PLATE_BOX };
  const side = { bars: "top", sharp: "left", plates: "left" } as const;
  for (const [what, part, start, end] of cases) {
    const g = on({ vitals: NEEDED, blade: NEEDED, names: NEEDED });
    const label = `${what}: ${part}`;
    assert.ok(gone(g.panels()[part], side[part]), `${label}, at rest`);
    start(g);
    assert.deepEqual(g.panels()[part], home[part], `${label}, for as long as it's so`);
    end(g);
    assert.deepEqual(g.panels(40)[part], home[part], `${label}, a moment more`);
    assert.ok(gone(g.panels()[part], side[part]), `${label}, then gone`);
  }
});

test("AUTO: the names show for as long as a partner is under half health", () => {
  const g = on({ names: NEEDED });
  const partner = (hp: number, there = 1) => {
    g.cpu.setU32(PARTNER + 4, there);
    g.cpu.setU32(PARTNER + HP, hp);
    g.cpu.setU32(PARTNER + (HP_MOST & ~3), 100 << 16);
  };
  g.cpu.setU32(UNITS, MANAGER);
  g.cpu.setU32(MANAGER + 0xc, HUNTER);
  g.cpu.setU32(MANAGER + 0x10, PARTNER);
  partner(50);
  assert.ok(gone(g.panels().plates, "left"), "half");
  partner(49);
  assert.deepEqual(g.panels().plates, PLATE_BOX);
  partner(49, 0);
  assert.ok(gone(g.panels().plates, "left"), "left the quest");
});

test("AUTO: a buff or a song that starts shows the names for a moment", () => {
  for (const at of [STATUSES, SONGS]) {
    const g = on({ names: NEEDED });
    g.panels();
    g.half(at, 1 << 4);
    assert.deepEqual(g.panels(60).plates, PLATE_BOX);
    assert.ok(gone(g.panels().plates, "left"), "though it goes on");
  }
});

/** WepTypeID: shots, coatings, shells, notes and the spirit gauge are drawn with the sharpness. */
test("AUTO: a weapon with more to show than sharpness shows it while it's out, and no other does", () => {
  // Heavy and Light Bowgun, Long Sword, Hunting Horn, Gunlance, Bow.
  const more = [1, 5, 7, 8, 9, 10];
  for (let weapon = 0; weapon <= 10; weapon++) {
    const g = on({ blade: NEEDED });
    g.cpu.setU8(HUNTER + CLASS, weapon);
    if ([1, 5, 10].includes(weapon)) g.cpu.setU8(HUNTER + BOX_TYPE, 6);
    assert.ok(gone(g.panels().sharp, "left"), `${weapon} away`);
    g.cpu.setU8(HUNTER + CONTROL, OUT_BIT);
    const out = g.panels().sharp;
    if (more.includes(weapon)) assert.deepEqual(out, BLADE_BOX, `${weapon} out`);
    else assert.ok(gone(out, "left"), `${weapon} out`);
    g.cpu.setU8(HUNTER + CONTROL, 0);
    assert.ok(gone(g.panels().sharp, "left"), `${weapon} away again`);
  }
});

test("a gunner's shots go with the sharpness, but stay in the scope", () => {
  const g = on({ blade: HELD });
  g.panels(20);
  g.cpu.setU8(LISTS + 0x57b, 1);
  assert.ok(gone(g.draw(SHOTS, BLADE_BOX), "left"));
  g.cpu.setU8(LISTS + 0x57b, 0);
  assert.deepEqual(g.draw(SHOTS, BLADE_BOX), BLADE_BOX);
});

test("the scope's shots go over an item bar in the middle, and over the cross where that's in the way", () => {
  const shots: [number, number][] = [
    [216, 195],
    [262, 209],
  ];
  const at = (g: ReturnType<typeof on>, loaded = 6, motion = 1001) => {
    g.cpu.setU8(HUNTER + BOX_TYPE, 6);
    g.cpu.setU8(LISTS + 0x57b, 0);
    g.cpu.setU8(HUNTER + SHOTS_IN, loaded);
    g.cpu.setU16(HUNTER + SHOTS_LEFT, 99);
    g.cpu.setU16(HUNTER + UNIT_MOTION, motion);
    g.settle(ITEMS, BAR_BOX, OUT + 1);
    const [[left, top], [, bottom]] = g.draw(SHOTS, shots) as [[number, number], [number, number]];
    assert.equal(left, 216, "still centred");
    return [top, bottom];
  };
  assert.deepEqual(at(on()), [195, 209], "the bar's in the corner");
  assert.deepEqual(at(on({ place: 2, items: HELD })), [195, 209], "the bar's away");
  assert.deepEqual(at(on({ place: 2 })), [76, 90], "over the cross");
  const [top, bottom] = at(on({ place: 2, size: 1 }));
  assert.ok(top! > 180 && bottom! < 260 - 76 * 0.75, "between the cross and a smaller bar");
  assert.deepEqual(at(on({ place: 2, size: 2 })), [195, 209], "one smaller still is clear of them");
  const g = on({ place: 2, size: 2 });
  g.cpu.setU32(MOTION, 1);
  assert.deepEqual(at(g), [76, 90], "but its open list isn't");
  assert.deepEqual(at(on({ place: 2 }), 0), [195, 209], "RELOAD stays on the cross");
  for (const reload of [1404, 1422, 1423])
    assert.deepEqual(at(on({ place: 2 }), 6, reload), [195, 209], "and so does LOADING");
});

test("a hidden part of the panel is off every screen", () => {
  for (const ratio of ["16:9", "16:10", "4:3", "20:9", "32:9"] as const)
    for (const size of [0, 1, 2])
      for (const width of [0, 5, 10]) {
        const g = on({ vitals: HELD, blade: HELD, names: HELD, ratio, size, width });
        const out = g.panels(OUT + 1);
        assert.ok(
          gone(out.bars, "top") && gone(out.sharp, "left") && gone(out.plates, "left"),
          `${ratio} at size ${size}, width ${width}`,
        );
      }
});

test("a choice made in game holds over the disc's", () => {
  const g = on({ hud: HELD });
  g.cpu.setU8(saved("show_map"), ALWAYS);
  g.cpu.setU8(saved("show_items_place"), 2);
  g.cpu.setU8(saved("show_items"), ALWAYS);
  assert.deepEqual(g.map(), MAP_BOX);
  assert.equal(g.bar()[0]![0], 160);
});

test("the parts do as the whole HUD does, each until it's set on its own", () => {
  const added: number[] = [];
  const g = on({ added });
  const setting = (name: string) => {
    const at = added.find((a) => g.cpu.string(g.cpu.u32(a)) === name)!;
    const word = (offset: number) => g.cpu.u32(at + offset) >>> 0;
    const get = () => g.cpu.call(word(16), []) >>> 0;
    return {
      get,
      /** As menu.c steps a setting. */
      step: () => {
        g.cpu.call(word(20), [(get() + 1) % word(12)]);
        return get();
      },
      grey: () => word(28) && g.cpu.call(word(28), []),
    };
  };
  const [every, health, sharpness, names, map, items] = [
    "Whole HUD",
    "Health",
    "Sharpness",
    "Names",
    "Minimap",
    "Item bar",
  ].map(setting) as [ReturnType<typeof setting>, ...ReturnType<typeof setting>[]];
  const parts = [health!, sharpness!, names!, map!, items!];
  const all = () => parts.map((p) => [p.get(), p.grey()]);
  assert.equal(every.grey(), 0, "the first row never is");
  for (const mode of [1, 2, 0, 1]) {
    assert.equal(every.step(), mode);
    assert.deepEqual(all(), Array(5).fill([mode, 1]));
  }
  assert.equal(map!.step(), 2);
  assert.deepEqual(
    all(),
    [
      [1, 1],
      [1, 1],
      [1, 1],
      [2, 0],
      [1, 1],
    ],
    "only the one that's set",
  );
  every.step();
  assert.deepEqual([map!.get(), map!.grey(), items!.grey()], [2, 0, 1], "its own, the same or not");
  every.step();
  assert.deepEqual([map!.get(), map!.grey(), items!.get()], [2, 0, 0], "and it kept its own");
  assert.equal(map!.step(), 0);
  assert.equal(g.cpu.u8(saved("show_map")), 0, "the whole HUD's choice is none of its own");
  every.step();
  assert.deepEqual([map!.get(), map!.grey()], [1, 1]);
});

test("the disc's choice is every part's", () => {
  const g = on({ hud: HELD });
  assert.ok(g.settle(MAP, MAP_BOX, OUT + 1)[0]![0]! >= 480);
  const out = g.panels(OUT + 1);
  assert.ok(gone(out.bars, "top") && gone(out.sharp, "left") && gone(out.plates, "left"));
});

test("the report names what isn't the game's own", () => {
  const settings = defaultWhetstoneSettings();
  assert.deepEqual(hudChoices(settings), []);
  const changed = { ...settings, "hud.show": "auto", "hud.itemBarPlace": "middle" } as const;
  assert.deepEqual(
    hudChoices(changed).map(({ title, choice }) => `${title}: ${choice}`),
    ["HUD display: auto", "Item bar position: middle"],
  );
});
