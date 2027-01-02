import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { BlobStrings } from "../src/blob/link.js";
import { chefDuelHeader, kitchen, strings } from "../scripts/chef-duel-data.js";
import { H, W, duelPanHeader, pixels, rects } from "../scripts/duel-pan.js";
import { chefDuelObjects } from "../src/patches/chef-duel.js";
import { lightSensitivityObjects } from "../src/patches/light-sensitivity.js";
import { stayInBedObjects } from "../src/patches/stay-in-bed.js";
import { defaultWhetstoneSettings } from "../src/settings.js";
import { ACCOUNT_ITEMS } from "../src/game/item-table.js";
import { floatBits } from "../src/patches/mips.js";
import { BUTTON, GAME_TASK, HUD, HUNTER, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

test("chef cook-off: the blob's tables are the game data's", () => {
  const header = readFileSync(new URL("../blob/chef-duel-data.h", import.meta.url), "utf8");
  assert.equal(header, chefDuelHeader(), "run scripts/chef-duel-data.ts");
});

test("chef cook-off: no part a win can find is an Account Item", () => {
  const rows = /duel_find_rows\[.*?= \{\n(.*?)\};/s.exec(chefDuelHeader())![1]!;
  const parts = [...rows.matchAll(/\d+/g)].map(([id]) => Number(id));
  assert.ok(parts.includes(RATHALOS_G[0]!));
  assert.deepEqual(
    parts.filter((id) => ACCOUNT_ITEMS.includes(id)),
    [],
  );
});

test("chef cook-off: the cards' pan is drawn by its fills as it's drawn in the script", () => {
  const header = readFileSync(new URL("../blob/duel-pan.h", import.meta.url), "utf8");
  assert.equal(header, duelPanHeader(), "run scripts/duel-pan.ts");
  const drawn = new Array<number>(W * H).fill(-1);
  for (const { x, y, w, h, colour } of rects())
    for (let j = y; j < y + h; j++) drawn.fill(colour, j * W + x, j * W + x + w);
  assert.deepEqual(drawn, pixels);
});

test("chef cook-off: on by default", () => {
  assert.equal(defaultWhetstoneSettings()["house.chefDuel"], true);
});

/* ---- the duel itself, on the test CPU ---- */

/** An ingredient by its name on the screen. */
const byName = new Map(
  kitchen.ingredients.map((i) => [strings.kitchen_ingredient[String(i.id)]!, i]),
);

// Chefs 0 to 2 are hired: the kitchen's third tier is out, its second in.
const HIRED = 3;
const TIER = HIRED - 1;
const meal = (a: number, b: number) =>
  kitchen.tiers[TIER]!.meals.find(
    ({ categories: [x, y] }) => (x === a && y === b) || (x === b && y === a),
  )?.effects ?? [];
const isBad = (a: number, b: number) => meal(a, b).some((e) => e.value < 0);
const isOrderUp = (a: number, b: number) => {
  const effects = meal(a, b);
  if (!effects.length || isBad(a, b)) return false;
  const best = effects.reduce((x, y) => (y.value > x.value ? y : x));
  return best.stat === "attack" || best.stat === "defense";
};

const STUBS = 0x08a00000;
const stub = (n: number) => STUBS + n * 0x10;
const GLOBALS = 0x08a10000;
const global = (n: number) => GLOBALS + n * 4;
const OBJECT = 0x08a20000;
const ACTORS = 0x090bdf30;
const CTRL = 0x08a40000;
const RENDERER = 0x08a50000;
const CHEFS = SAVE + 0x696fc;
const CHEF_LEVEL = 3;
/** A town Felyne's vtable; its blended motion call is at +0x28. */
const FELYNE_CALLS = 0x08a70000;
/** What each chef did before the cook-off, and where. */
const JOB = { motion: 1049, x: 0x459d8000 }; // x 5040, as a float
/** The look over the shoulders that gives a bluff away. */
const SHIFTY = 1004;
/** A motion that freezes the game, and one that crashes PPSSPP: never played. */
const FORBIDDEN = [1019, 1020, 1086];

/** A chef's byte that keeps the hunter from talking to them, and the red marker off them. */
const BUSY = 0x482;
/** A motion track's frame and last frame (floats), and the speed of a Felyne's motions, 1 as a rule. */
const TRACK = { frame: 0x90, length: 0x9c };
const RATE = 0x488;
const MOTION_FRAMES = 60;
/** The z of the Felynes who wait out of shot. */
const OFFSTAGE = floatBits(5950);

/** A letter of a number drawn large: the dish's power, or a card's. */
type Digit = { x: number; y: number; digit: string; gold: boolean };
/** An item icon drawn. */
type Icon = { y: number; icon: number };
type Screen = {
  text: string[];
  sounds: number[];
  voices: number[];
  digits: Digit[];
  icons: Icon[];
  /** Whether the whole screen was filled white. */
  flash: boolean;
};
const nothing = (): Screen => ({
  text: [],
  sounds: [],
  voices: [],
  digits: [],
  icons: [],
  flash: false,
});

/**
 * A hunt kept in the save, as hunt-log.c's record has it: its rank (1 low, 2 high, 3 G; 0 one kept
 * before records had it), whether the quest lent the gear, its large monsters.
 */
type Hunt = {
  rank: number;
  lent?: boolean;
  monsters: readonly number[];
  /** How it ended (1 cleared), and each monster's slain count and extra byte: all slain, none. */
  result?: number;
  counts?: readonly number[];
  foes?: readonly number[];
};
/** Where the test keeps the hunt records rf_hunts_recent gives, and the item names. */
const RECORDS = 0x08a80000;
const RECORD = { bytes: 128, result: 0x11, flags: 0x20, monsters: 0x24 };
/** And the extras, each with its `foes` alone set. */
const EXTRAS = 0x08a88000;
const EXTRA = { bytes: 32, foes: 18 };
const NAMES = 0x08a90000;

/**
 * `light`: light sensitivity mode's extern, 1 off and 2 on; 0 a disc without it. `hunts`, the last
 * first: the hunts kept (none: a disc without Hunt Statistics). `box`: how many of an item the Item
 * Box holds; `full`, the items it has no room for.
 */
function cookOff({
  tip = 0,
  seed = 0,
  light = 0,
  hunts,
  used = 0,
  box = {},
  full = [],
  boxFound = true,
  duelTest = 2,
  story = 0,
  strings: translated,
}: {
  tip?: number;
  seed?: number;
  light?: number;
  hunts?: readonly Hunt[];
  /** The last hunt a win has used, by its number; the newest of `hunts` is numbered as many as there are. */
  used?: number;
  box?: Record<number, number>;
  full?: readonly number[];
  /** Whether the disc's Item Box calls were found: all of them, or none. */
  boxFound?: boolean;
  /** The testing extern: 2 starts a cook-off once the kitchen's chefs are known; 0 is what players get. */
  duelTest?: number;
  /** Whether the story is as far as the Cook-off row needs. */
  story?: number;
  /** The text in another language. */
  strings?: BlobStrings;
} = {}) {
  const natives = [
    "rf_duel_xp",
    "rf_duel_check",
    "rf_duel_layer",
    "rf_duel_look",
    "rf_duel_names",
    "rf_duel_filter",
    "rf_duel_labels",
    "rf_duel_sound_at",
    "rf_duel_story",
    "rf_duel_music_play",
    "rf_duel_music_fade",
    "rf_duel_music_pause",
    "rf_duel_music_back",
    "rf_duel_music_playing",
    "rf_print",
    "rf_window",
    "rf_fill",
    "rf_item_icon",
    "rf_sound",
    "play_motion",
    "board_call",
    "rf_bed_poll",
    "rf_hunts_recent",
    "rf_hunts_extra",
    "rf_can_store",
    "rf_add_to_box",
    "rf_item_seen",
    "rf_item_name",
    "rf_box_count",
    "rf_frames60_cut",
  ];
  const globals = [
    "rf_duel_kitchen",
    "rf_duel_save",
    "rf_duel_hud",
    "rf_duel_town",
    "rf_duel_music",
    "rf_duel_tracks",
    "rf_pad",
    "rf_sound_object",
    "rf_printer",
    "rf_can_store_object",
  ];
  const at = Object.fromEntries(natives.map((name, k) => [name, stub(k)]));
  // A disc without Hunt Statistics has no hunts kept.
  const externs = {
    ...at,
    ...(!hunts && { rf_hunts_recent: 0, rf_hunts_extra: 0 }),
    ...(!boxFound && {
      rf_can_store: 0,
      rf_add_to_box: 0,
      rf_item_seen: 0,
      rf_item_name: 0,
      rf_box_count: 0,
    }),
  };
  const where = Object.fromEntries(globals.map((name, k) => [name, global(k)]));
  const sites = [
    "rf_duel_nav_site",
    "rf_duel_cursor_site",
    "rf_duel_row_site",
    "rf_duel_row_print_site",
    "rf_duel_help_site",
    "rf_duel_help_text_site",
    "rf_duel_buzz_site",
  ];
  const g = bootBlob({
    strings: translated,
    objects: [
      ...chefDuelObjects(),
      ...stayInBedObjects(),
      ...(light ? lightSensitivityObjects() : []),
    ],
    externs: {
      ...externs,
      ...where,
      ...Object.fromEntries(sites.map((name, k) => [name, 0x1000 + k])),
      rf_duel_box_open: 0x50,
      rf_duel_title: 0x77,
      rf_duel_cooking: 0x19f4,
      rf_duel_test: duelTest,
      rf_game_task: GAME_TASK,
      // The bed: up at once, the village left as it is.
      rf_bed_stay: 1,
      rf_bed_cycle: 1,
      rf_bed_roll: 1,
      rf_bed_save: 1,
      rf_bed_farm: 1,
      rf_bed_farm_object: 1,
      ...(light && { rf_light_sensitivity: light }),
    },
    hooks: {
      calls: [
        { call: 0x09a60000, target: at.rf_duel_check! },
        { call: 0x09a60010, target: at.rf_duel_layer! },
        { call: 0x09a60020, target: at.rf_duel_look! },
        { call: 0x09a60030, target: at.rf_bed_poll! },
      ],
    },
    stubs: Object.values(externs).filter(Boolean),
  });
  const { cpu } = g;
  globals.forEach((name, k) => cpu.setU32(global(k), OBJECT + k * 0x1000));
  cpu.setU32(where.rf_duel_save!, SAVE);
  cpu.setU32(HUD + 0x530, HUNTER);
  for (let k = 0; k < HIRED; k++) {
    const record = CHEFS + k * 0x70;
    cpu.setU8(record, 3);
    cpu.setU8(record + 1, k);
    cpu.setU8(record + CHEF_LEVEL, 4);
    cpu.setU8(record + 6, k);
    const actor = ACTORS + k * 0x3050;
    cpu.setU8(actor + 0x480, 28);
    cpu.setU32(actor + 0x1e4, k << 16);
    if (k + 1 < HIRED) cpu.setU32(actor + 0x1c4, actor + 0x3050);
    cpu.setU32(actor, FELYNE_CALLS);
    cpu.setU16(actor + 0x324, JOB.motion);
    cpu.setU32(actor + 0x200, JOB.x);
  }
  cpu.setU32(FELYNE_CALLS + 0x28, at.play_motion!);

  cpu.native.set(at.rf_duel_story!, () => story);

  let screen = nothing();
  let letters = "";
  const xp: number[] = [];
  const motions: number[] = [];
  const frames = new Map<number, number>();
  // Only this call loads a Felyne's motion: its number written to +0x324 changes nothing.
  cpu.native.set(at.play_motion!, (c) => {
    assert.equal(c.reg[7]! | 0, -1, "every track");
    const motion = c.reg[5]! >>> 0;
    motions.push(motion);
    const actor = c.reg[4]! >>> 0;
    c.setU16(actor + 0x324, motion);
    c.setU32(actor + TRACK.frame, 0);
    c.setU32(actor + TRACK.length, floatBits(MOTION_FRAMES));
    frames.set(actor, 0);
    return 0;
  });
  /** Two game frames of every motion played. At its end the Felyne's script plays it again: a jump. */
  const animate = () => {
    for (const [actor, was] of frames) {
      const acting = cpu.u32(actor + 0x208) !== OFFSTAGE && cpu.u16(actor + 0x324) !== JOB.motion;
      const now = cpu.u32(actor + RATE) === 0 ? was : was + 4;
      if (acting) assert.ok(now < MOTION_FRAMES, "a motion went round without a blend");
      frames.set(actor, now % MOTION_FRAMES);
      cpu.setU32(actor + TRACK.frame, floatBits(now % MOTION_FRAMES));
    }
  };
  // The printer's glyph size: a window leaves it at its own.
  const printer = OBJECT + globals.indexOf("rf_printer") * 0x1000;
  const glyph = (size?: number) => {
    if (size !== undefined) cpu.setU16(printer + 0x12c, size | (size << 8));
    return cpu.u16(printer + 0x12c);
  };
  cpu.native.set(at.rf_print!, (c) => {
    assert.equal(glyph(), 14 | (14 << 8), "text at its own size, not the last large letter's");
    screen.text.push(utf8(c.string(c.reg[8]! >>> 0)));
    return 0;
  });
  // A frameless window is one letter of a shout or a number: ~C19's are the shout's, ~C01's shadows.
  cpu.native.set(at.rf_window!, (c) => {
    glyph(c.u8((c.reg[5]! >>> 0) + 8));
    const text = c.reg[6]! >>> 0;
    const [, colour, letter] = /^~C(\d\d)(.)$/u.exec(text ? utf8(c.string(text)) : "") ?? [];
    if (colour === "19") letters += letter;
    if ((colour === "05" || colour === "00") && /\d/.test(letter!)) {
      const rect = c.reg[5]! >>> 0;
      const [x, y] = [c.u16(rect), c.u16(rect + 2)];
      screen.digits.push({ x, y, digit: letter!, gold: colour === "05" });
    }
    return 0;
  });
  cpu.native.set(at.rf_fill!, (c) => {
    // fill(hud, x, y, w, h, r, g, b, [sp] alpha)
    const [w, h, ...rgb] = [...c.reg.slice(7, 12)].map((v) => v! >>> 0);
    if (w === 480 && h === 272 && rgb.every((v) => v === 0xff)) screen.flash = true;
    return 0;
  });
  cpu.native.set(at.rf_item_icon!, (c) => {
    screen.icons.push({ y: c.reg[7]! >>> 0, icon: c.reg[5]! >>> 0 });
    return 0;
  });
  cpu.native.set(at.rf_sound!, (c) => {
    screen.sounds.push(c.reg[6]! >>> 0);
    return 0;
  });
  cpu.native.set(at.rf_duel_sound_at!, (c) => {
    screen.voices.push(c.reg[6]! >>> 0);
    return 0;
  });
  cpu.native.set(at.rf_duel_music_playing!, () => 1);
  cpu.native.set(at.rf_duel_xp!, (c) => {
    assert.equal(c.reg[5]! >>> 0, 0, "the player's chef, the first on hand");
    xp.push(c.reg[6]! >>> 0);
    return 0;
  });
  // The hunts kept and the Item Box.
  const sent: { item: number; amount: number }[] = [];
  const marked: number[] = [];
  cpu.native.set(at.rf_hunts_recent!, (c) => {
    const back = c.reg[4]! >>> 0;
    const hunt = hunts?.[back];
    if (!hunt) return 0;
    const r = RECORDS + back * RECORD.bytes;
    cpu.fill(r, RECORD.bytes, 0);
    cpu.setU32(r, hunts.length - back);
    cpu.setU32(r + RECORD.flags, (hunt.lent ? 1 : 0) | (hunt.rank << 1));
    cpu.setU8(r + RECORD.result, hunt.result ?? 1);
    hunt.monsters.forEach((em, k) => {
      cpu.setU8(r + RECORD.monsters + k * 2, em);
      cpu.setU8(r + RECORD.monsters + k * 2 + 1, hunt.counts?.[k] ?? 1);
    });
    return r;
  });
  cpu.native.set(at.rf_hunts_extra!, (c) => {
    const back = (c.reg[4]! - RECORDS) / RECORD.bytes;
    const foes = hunts?.[back]?.foes;
    if (!foes) return 0;
    const e = EXTRAS + back * EXTRA.bytes;
    cpu.fill(e, EXTRA.bytes, 0);
    foes.forEach((foe, k) => cpu.setU8(e + EXTRA.foes + k, foe));
    return e;
  });
  cpu.native.set(at.rf_can_store!, (c) => {
    assert.equal(c.reg[4]! >>> 0, OBJECT + globals.indexOf("rf_can_store_object") * 0x1000);
    return 1;
  });
  cpu.native.set(at.rf_box_count!, (c) => box[c.reg[5]! >>> 0] ?? 0);
  cpu.native.set(at.rf_add_to_box!, (c) => {
    const [save, item, amount, slot] = c.reg.slice(4, 8).map((v) => v! >>> 0);
    assert.equal(save, SAVE);
    assert.equal(slot, 0xffff, "any slot");
    if (full.includes(item!)) return amount!;
    sent.push({ item: item!, amount: amount! });
    return 0;
  });
  cpu.native.set(at.rf_item_seen!, (c) => (marked.push(c.reg[5]! >>> 0), 0));
  cpu.native.set(at.rf_item_name!, (c) => {
    cpu.write(NAMES, Buffer.from(`Part ${c.reg[5]! >>> 0}\0`, "latin1"));
    return NAMES;
  });
  // 60 FPS is told of every cut from shot to shot, of everyone going home at the end, and of
  // nothing else, such as a slam's shake (25 units; the nearest shots are 54 apart).
  let away = false;
  let cuts = 0;
  cpu.native.set(at.rf_frames60_cut!, () => (cuts++, 0));
  let eyeWas = [NaN, NaN, NaN];
  const seeCuts = () => {
    const eye = [0, 4, 8].map((k) =>
      Buffer.from(Uint32Array.of(cpu.u32(RENDERER + 0xb40 + k)).buffer).readFloatLE(),
    );
    if (!eye[0]) return; // no duel yet
    const moved = !(Math.hypot(...eye.map((v, k) => v - eyeWas[k]!)) < 40);
    const wasAway = away;
    away = cpu.u32(ACTORS + 0x200) !== JOB.x;
    if (cuts !== (moved || (wasAway && !away) ? 1 : 0))
      assert.fail(`the eye went from ${eyeWas} to ${eye}: ${cuts} cuts`);
    cuts = 0;
    eyeWas = eye;
  };
  g.init();
  cpu.setU8(saved("cook_off_tip"), tip);
  cpu.setU32(saved("cook_off_hunt"), used);

  const pad = (buttons: number) => {
    cpu.setU32(CTRL + 4, buttons);
    g.hook(2, CTRL);
  };
  /** A hook call of the town HUD, two frames, `buttons` pressed in the first. */
  const call = (buttons = 0): Screen & { shout: string; lines: string } => {
    screen = nothing();
    letters = "";
    glyph(22); // whatever the game's HUD printed last
    pad(buttons);
    pad(0);
    // Each chef's update clears the byte, then has the chefs' check.
    for (let k = 0; k < HIRED; k++) cpu.setU8(ACTORS + k * 0x3050 + BUSY, 0);
    cpu.call(g.hooks!.calls[0]!, [OBJECT, ACTORS, 1]);
    animate();
    cpu.call(g.hooks!.calls[1]!, [HUD]);
    assert.equal(glyph() & 0xff, 22, "the game's own size back after");
    cpu.call(g.hooks!.calls[2]!, [RENDERER]);
    seeCuts();
    return {
      ...screen,
      shout: letters,
      lines: screen.text.join("\n").replace(/~C\d\d/g, ""),
    };
  };
  /** Calls with nothing pressed, what they showed and played joined, until `done` or `most`. */
  const watch = (most: number) => {
    const all = { shouts: new Set<string>(), sounds: [] as number[], voices: [] as number[] };
    let last = call();
    for (let k = 1; ; k++) {
      if (last.shout) all.shouts.add(last.shout);
      all.sounds.push(...last.sounds);
      all.voices.push(...last.voices);
      if (k >= most) return { ...all, lines: last.lines, digits: last.digits, icons: last.icons };
      last = call();
    }
  };
  for (let k = 0; k < seed; k++) pad(0);
  // The chefs' check, where the blob finds their actors.
  cpu.call(g.hooks!.calls[0]!, [OBJECT, ACTORS, 1]);
  /** The Kitchen Board's call at `site`, its struct rf_menu filled in: what it gives back. */
  const board = (site: string, args: number[], more = 0) => {
    const m = 0x08a60000;
    cpu.fill(m, 0x38, 0);
    args.forEach((a, k) => cpu.setU32(m + k * 4, a));
    cpu.setU32(m + 0x18, 0x1000 + sites.indexOf(site));
    cpu.setU32(m + 0x1c, at.board_call!);
    cpu.setU32(m + 0x28, more);
    g.hook(8, m);
    return cpu.u32(m + 0x24);
  };
  /** The Cook-off row as the board draws it: its colour (10 is grey), its help, and × on it. */
  const row = () => {
    const BOARD = 0x08a68000;
    cpu.setU8(BOARD + 5, 6);
    let colour = -1;
    let help = "";
    let sound = -1;
    const label = board("rf_duel_row_site", [0, 0x77]);
    cpu.native.set(at.board_call!, (c) => ((colour = c.reg[7]! >>> 0), 0));
    board("rf_duel_row_print_site", [0, 0, 0, 0], label);
    cpu.native.set(at.board_call!, () => {
      help = cpu.string(board("rf_duel_help_text_site", [0, 0]));
      return 0;
    });
    board("rf_duel_help_site", [BOARD, 6, 0]);
    cpu.native.set(at.board_call!, (c) => ((sound = c.reg[5]! >>> 0), 0));
    board("rf_duel_buzz_site", [0, 7]);
    return { grey: colour === 10, help, opened: sound === 0 };
  };
  return {
    ...g,
    ...{ call, watch, xp, motions, row, sent, marked },
    /** A quest, and back in the village. */
    quest: () => {
      for (const name of ["game_task.ovl", "lobby_task.ovl"]) {
        cpu.write(GAME_TASK + 0x20, Buffer.from(name.padEnd(16, "\0"), "latin1"));
        pad(0);
      }
    },
    /** The bed's dialogs done (1), or left for the title (2). */
    bed: (answer: number) => {
      cpu.native.set(at.rf_bed_poll!, () => answer);
      cpu.call(g.hooks!.calls[3]!, [HUNTER]);
    },
  };
}

/** Text given to the game's printer, which half a character in it freezes. */
function utf8(bytes: string): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(bytes, "latin1"));
}

/** Long enough for any line to be read out, its shout before it. */
const LINE = 60;

/** In the lines' box, where the rival names its dish; the cards are above it. */
const isDish = ({ y }: { y: number }) => y >= 186;
/** Each category's icon. */
const ICONS = [43, 163, 239, 196, 187, 21, 18];

/** The dish the rival serves, read off the screen, and what it really is. */
function readDish({ lines, digits, icons }: Pick<Screen, "digits" | "icons"> & { lines: string }) {
  const said = /Try beating my dish!\n(.+) \+ \n(.+?) *(?:\n|$)/.exec(lines);
  assert.ok(said, `no dish in:\n${lines}`);
  const [a, b] = [byName.get(said[1]!), byName.get(said[2]!)];
  assert.ok(a && b, `not ingredients: ${said[1]}, ${said[2]}`);
  assert.doesNotMatch(lines, /power/i, "the dish's power is a number alone");
  assert.deepEqual(
    icons.filter(isDish).map(({ icon }) => icon),
    [ICONS[a.category], ICONS[b.category]],
    "each ingredient's icon, in the line",
  );
  assert.ok(
    [...digits, ...icons].every(({ y }) => y >= 100),
    "nothing but the chefs' plates at the top",
  );
  const power = digits.filter(isDish).map(({ digit }) => digit);
  return { a, b, power: Number(power.join("")), bluff: isBad(a.category, b.category) };
}

type Duel = ReturnType<typeof cookOff>;
const HAND = 5;
const CARD_PITCH = 74;
const HAND_X = (480 - HAND * CARD_PITCH + 6) / 2;

/** Every card in the hand, the cursor back on the first: its name from the box, its power off it. */
function readHand(d: Duel) {
  const hand = [];
  for (let k = 0; k < HAND; k++) {
    const { lines, digits } = d.watch(1);
    assert.equal(d.cpu.u8(ACTORS + BUSY), 1, "can't be talked to");
    const name = lines.split("\n").find((line) => byName.has(line));
    assert.ok(name, `no card in:\n${lines}`);
    const on = digits.filter((n) => !isDish(n) && Math.floor((n.x - HAND_X) / CARD_PITCH) === k);
    assert.ok(on.length, `no power on card ${k}`);
    const power = Number(on.map(({ digit }) => digit).join(""));
    hand.push({ ingredient: byName.get(name)!, power, gold: on.every(({ gold }) => gold) });
    d.call(BUTTON.right);
  }
  return hand;
}

type Answer = "call" | number;
/** Plays a duel to its end by `choose`, checking every turn against the rules; who won, and the turns. */
function play(
  d: Duel,
  choose: (turn: {
    dish: ReturnType<typeof readDish>;
    hand: ReturnType<typeof readHand>;
  }) => Answer,
) {
  const affinity = kitchen.chef_types.find((t) => t.id === 0)!.affinity;
  const whisks = { you: 3, rival: 3 };
  const seen = new Set<string>();
  let from = 0; // the dish is served as the entrances' last line is pressed away
  let shown = d.watch(LINE);
  for (let turn = 1; ; turn++) {
    assert.ok(turn <= 5, "three whisks each are five turns at most");
    const dish = readDish(shown);
    // The tell: a bluff grumbles where a real dish chimes. (The first call is the last line's.)
    assert.equal(shown.voices.includes(2), dish.bluff, `turn ${turn}'s tell`);
    assert.equal(d.motions.slice(from).includes(SHIFTY), dish.bluff, `turn ${turn}'s look`);
    d.call(BUTTON.cross);
    assert.deepEqual(readDish(d.watch(8)), dish, "the dish stays up while you pick");
    const hand = readHand(d);
    for (const { ingredient, power, gold } of hand) {
      const { category, id } = ingredient;
      const own = 1 + (id >> 4) + Math.max(0, affinity[category]!);
      const pairs = isOrderUp(category, dish.a.category) || isOrderUp(category, dish.b.category);
      assert.equal(
        power,
        own + (pairs ? 3 : 0),
        `${strings.kitchen_ingredient[String(id)]} against the dish`,
      );
      assert.equal(gold, pairs, "gold is a meal pair, whether or not it wins");
      assert.ok(id >> 4 <= TIER, "an ingredient the kitchen can cook");
    }
    const answer = choose({ dish, hand });
    if (answer !== "call") for (let k = 0; k < answer; k++) d.call(BUTTON.right);
    d.call(answer === "call" ? BUTTON.square : BUTTON.cross);
    const clash = d.watch(LINE);
    const shout = [...clash.shouts].join();
    seen.add(`${dish.bluff ? "bluff" : "real"} ${shout}`);
    let won: boolean;
    if (answer === "call") {
      won = dish.bluff;
      assert.equal(shout, won ? "NYA-BJECTION!" : "HOLDIT!");
      if (won) {
        assert.match(clash.lines, /That's a bad combo, nya!/);
        d.call(BUTTON.cross);
        assert.match(d.watch(LINE).lines, /N-nya\?! You noticed\?!/);
      } else {
        assert.match(clash.lines, /That's a real recipe!\nA false call costs two whisks!/);
      }
    } else {
      const { power, gold: order } = hand[answer]!;
      won = power > dish.power;
      assert.equal(shout, !won ? "NOGOOD!" : order ? "ORDERUP!" : "TASTETHIS!");
      assert.doesNotMatch(clash.lines, /power/i);
      assert.match(
        clash.lines,
        !won ? /won't touch my dish/ : order ? /a perfect pair, nya!/ : /tops that/,
      );
    }
    // A false call costs two whisks, or the last one; any other turn lost, one.
    const loser = won ? "rival" : "you";
    const dropped = Math.min(answer === "call" && !won ? 2 : 1, whisks[loser]);
    const left = (whisks[loser] -= dropped);
    d.call(BUTTON.cross);
    assert.match(
      d.watch(LINE).lines,
      new RegExp(`drops ${dropped === 2 ? "two whisks" : "a whisk"}! ${left} left!`),
    );
    from = d.motions.length;
    d.call(BUTTON.cross);
    shown = d.watch(LINE);
    if (left) continue;
    assert.deepEqual([...shown.shouts], [won ? "VICTORY!" : "DEFEATED!"]);
    d.call(BUTTON.cross);
    const result = d.watch(LINE);
    assert.ok(result.voices.includes(2), "the loser grumbles");
    assert.match(result.lines, won ? /Your chef wins/ : /Rival takes/);
    assert.match(result.lines, won ? /Arthur \+50 XP, Lv 4!/ : /Arthur \+20 XP, Lv 4!/);
    assert.deepEqual(d.xp, [won ? 50 : 20]);
    // Anything after, until the kitchen's back: a part found in the dish.
    const after: { lines: string; shouts: string[] }[] = [];
    for (;;) {
      d.call(BUTTON.cross);
      const next = d.watch(LINE);
      if (!next.lines) break;
      assert.ok(after.length < 2, "two lines at most after the result");
      assert.ok(!next.voices.includes(2), "the loser grumbles once");
      after.push({ lines: next.lines, shouts: [...next.shouts] });
    }
    return { won, seen, after };
  }
}

/** From the fade-in to the rival's first dish, past the entrances and the tip if it's due. */
function enter(d: Duel, tip: boolean) {
  const entrance = d.watch(LINE + 20);
  assert.deepEqual([...entrance.shouts], ["COOK-OFF!"]);
  assert.match(entrance.lines, /So this is Pokke's famous kitchen\?/);
  d.call(BUTTON.cross);
  assert.match(d.watch(LINE).lines, /Leave it to me, nya!/);
  d.call(BUTTON.cross);
  if (!tip) return;
  assert.match(d.watch(LINE).lines, /a false call costs two\.\nFirst to zero loses!/);
  d.call(BUTTON.cross);
}

test("chef cook-off: the quick tip shows in a save's first only", () => {
  const first = cookOff();
  enter(first, true);
  readDish(first.watch(LINE));
  assert.equal(first.cpu.u8(saved("cook_off_tip")), 1);
  const later = cookOff({ tip: 1 });
  enter(later, false);
  readDish(later.watch(LINE));
});

test("chef cook-off: every answer to a real dish and to a bluff ends as the rules say", () => {
  const seen = new Set<string>();
  const wins = { won: 0, lost: 0 };
  const play1 = (seed: number, choose: Parameters<typeof play>[1]) => {
    const d = cookOff({ tip: 1, seed });
    enter(d, false);
    const result = play(d, choose);
    assert.deepEqual(result.after, [], "no hunts kept, no part found");
    for (const s of result.seen) seen.add(s);
    wins[result.won ? "won" : "lost"]++;
    for (const bad of FORBIDDEN) assert.ok(!d.motions.includes(bad), `motion ${bad} played`);
    assert.equal(d.cpu.u8(ACTORS + BUSY), 0, "can be talked to again");
    // Everyone's let go, where they were and doing what they were.
    assert.equal(d.cpu.u8(HUNTER + 0x299), 0);
    for (let k = 0; k < HIRED; k++) {
      const actor = ACTORS + k * 0x3050;
      assert.equal(d.cpu.u16(actor + 0x324), JOB.motion, `chef ${k}'s motion`);
      assert.equal(d.cpu.u32(actor + RATE), floatBits(1), `chef ${k} moves`);
      assert.equal(d.cpu.u32(actor + 0x200), JOB.x, `chef ${k}'s place`);
    }
  };
  for (let seed = 0; seed < 6; seed++) {
    // Knows every recipe; calls every dish; serves its strongest; serves its weakest.
    play1(seed, ({ dish, hand }) =>
      dish.bluff
        ? "call"
        : hand.findIndex((c) => c.power === Math.max(...hand.map((h) => h.power))),
    );
    play1(seed + 10, () => "call");
    play1(seed + 20, ({ hand }) =>
      hand.findIndex((c) => c.power === Math.max(...hand.map((h) => h.power))),
    );
    play1(seed + 30, ({ hand }) =>
      hand.findIndex((c) => c.power === Math.min(...hand.map((h) => h.power))),
    );
  }
  assert.ok(wins.won && wins.lost, JSON.stringify(wins));
  for (const outcome of [
    "real TASTETHIS!",
    "real ORDERUP!",
    "real NOGOOD!",
    "real HOLDIT!",
    "bluff NYA-BJECTION!",
    "bluff NOGOOD!",
  ]) {
    assert.ok(seen.has(outcome), `never saw ${outcome}: ${[...seen].join(", ")}`);
  }
});

/** Every shout, as the harness reads them: without the spaces, which aren't drawn. */
const SHOUTS = [
  "COOK-OFF!",
  "NYA-BJECTION!",
  "HOLD IT!",
  "ORDER UP!",
  "TASTE THIS!",
  "NO GOOD!",
  "VICTORY!",
  "DEFEATED!",
  "WHAT'S THIS?",
];

test("chef cook-off: a translation's accented letters are drawn whole, in shouts and as lines type out", () => {
  // Two bytes a letter at other places in each language: cut by bytes, one is cut in half.
  for (const [plain, accented] of ["oó", "eé", "aá"]) {
    const translate = (s: string) =>
      (SHOUTS.includes(s) ? `¡${s}` : s)
        .replaceAll(plain!, accented!)
        .replaceAll(plain!.toUpperCase(), accented!.toUpperCase());
    const known = new Set(SHOUTS.map((s) => translate(s).replaceAll(" ", "")));
    const shouts = new Set<string>();
    for (let seed = 0; seed < 4; seed++) {
      const d = cookOff({ seed, strings: (_, english) => translate(english) });
      for (let k = 0; k < 24; k++) {
        for (const shout of d.watch(LINE).shouts) shouts.add(shout);
        d.call(seed % 2 ? BUTTON.square : BUTTON.cross);
        d.call(BUTTON.cross);
      }
    }
    assert.ok(shouts.has(translate("COOK-OFF!")), [...shouts].join(" "));
    assert.deepEqual(
      [...shouts].filter((s) => !known.has(s)),
      [],
    );
  }
});

test("chef cook-off: a translated line too long for its room ends in a whole letter", () => {
  const d = cookOff({
    strings: (_, english) => (english.startsWith("So this is") ? "ñ".repeat(200) : undefined),
  });
  d.watch(LINE);
  d.call(BUTTON.cross); // the line whole
  assert.match(d.watch(1).lines, /(^|\n)ñ{127}($|\n)/);
});

test("chef cook-off: light sensitivity mode leaves out the white flash of a shout", () => {
  for (const [light, flashes] of [
    [0, true], // a disc without the mode
    [1, true], // off
    [2, false],
  ] as const) {
    const d = cookOff({ tip: 1, light });
    const calls = Array.from({ length: LINE }, () => d.call());
    assert.ok(calls.some(({ shout }) => shout === "COOK-OFF!"));
    assert.equal(
      calls.some(({ flash }) => flash),
      flashes,
      `light sensitivity ${light}`,
    );
  }
});

test("chef cook-off: a press left over from the rival's line serves nothing", () => {
  const d = cookOff({ tip: 1 });
  enter(d, false);
  d.watch(LINE);
  d.call(BUTTON.cross);
  for (let k = 0; k < 4; k++) d.call(BUTTON.cross);
  assert.match(d.watch(2).lines, /Serve {3}~B03 NYA-BJECTION!/);
});

test("chef cook-off: one until a quest ends, the hunter sleeps or a save loads", () => {
  for (const [how, again] of [
    ["quest", (d: Duel) => d.quest()],
    ["sleep", (d: Duel) => d.bed(1)],
    ["load", (d: Duel) => d.init()],
  ] as const) {
    const d = cookOff({ tip: 1 });
    enter(d, false);
    play(d, () => "call");
    d.bed(0); // the dialogs still up
    d.bed(2); // Exit game
    const spent = d.row();
    assert.ok(spent.grey, how);
    assert.match(spent.help, /need a break/);
    assert.equal(spent.opened, false, how);
    again(d);
    // A load looks for the chefs again.
    d.call();
    const fresh = d.row();
    assert.equal(fresh.grey, false, how);
    assert.match(fresh.help, /Pit one of your Chefs/);
    assert.ok(fresh.opened, how);
  }
});

/** Wins a cook-off: every bluff called, the strongest card served. */
const winning: Parameters<typeof play>[1] = ({ dish, hand }) =>
  dish.bluff ? "call" : hand.findIndex((c) => c.power === Math.max(...hand.map((h) => h.power)));
/** The first seed's cook-off with these hunts and box that ends `won` (or lost) by `choose`. */
function ended(
  options: Parameters<typeof cookOff>[0],
  choose: Parameters<typeof play>[1],
  wins = true,
) {
  for (let seed = 0; seed < 40; seed++) {
    const d = cookOff({ tip: 1, seed, ...options });
    enter(d, false);
    const result = play(d, choose);
    if (result.won === wins) return { ...result, sent: d.sent, marked: d.marked };
  }
  throw new Error(`no seed ${wins ? "wins" : "loses"}`);
}
/** A won cook-off: what came after the result. */
const won = (options: Parameters<typeof cookOff>[0]) => ended(options, winning);

// Rathalos (emID 11): its G rank parts, rarest first (blob/chef-duel-data.h).
const RATHALOS = 11;
const G = 3;
const RATHALOS_G = [553, 552, 561, 558]; // HvnlyRathalosScl, Rathalos Ruby, ...
const TIGREX = 75;
/** The most of a part the box holds and still gets one: fewer than 2. */
const FILLED = 2;

/** What the wins of 16 seeds' cook-offs found, a part or 0 each. */
function found(options: Parameters<typeof cookOff>[0]) {
  const parts: number[] = [];
  for (let seed = 0; seed < 16; seed++) {
    const d = cookOff({ tip: 1, seed, ...options });
    enter(d, false);
    if (play(d, winning).won) parts.push(d.sent[0]?.item ?? 0);
  }
  assert.ok(parts.length >= 12, `${parts.length} wins`);
  return parts;
}
const kinds = (parts: number[]) => [...new Set(parts)].sort((a, b) => a - b);
const sorted = (parts: readonly number[]) => [...parts].sort((a, b) => a - b);

test("chef cook-off: a win finds a rare part of a recent hunt's monster in the dish", () => {
  const { after, sent, marked } = won({ hunts: [{ rank: G, monsters: [RATHALOS] }] });
  const part = sent[0]!.item;
  assert.ok(RATHALOS_G.includes(part), `part ${part}`);
  assert.deepEqual(after[0]?.shouts, ["WHAT'STHIS?"]);
  assert.match(
    after[0]!.lines,
    new RegExp(
      `Something crunched in my dish, nya\\.\\.\\.\nPart ${part}\\? From one of your hunts!`,
    ),
  );
  assert.match(after[1]!.lines, new RegExp(`Part ${part} sent to the Item Box!`));
  assert.deepEqual(sent, [{ item: part, amount: 1 }]);
  assert.deepEqual(marked, [part]);
});

test("chef cook-off: each of a monster's parts is found, the rarest no more for being lacked", () => {
  const hunts = [{ rank: G, monsters: [RATHALOS] }];
  assert.deepEqual(kinds(found({ hunts })), sorted(RATHALOS_G));
  // Only the rarest lacked: the other three draws find nothing.
  const [rarest, ...others] = RATHALOS_G;
  const parts = found({ hunts, box: Object.fromEntries(others.map((i) => [i, FILLED])) });
  assert.deepEqual(kinds(parts), [0, rarest]);
  const rare = parts.filter((p) => p).length;
  assert.ok(rare < parts.length / 2, `${rare} of ${parts.length}`);
});

test("chef cook-off: a part is only found while the box holds fewer than two: it fills in", () => {
  const rathalos = { rank: G, monsters: [RATHALOS] };
  const holding = (n: number) => Object.fromEntries(RATHALOS_G.map((i) => [i, n]));
  assert.equal(won({ hunts: [rathalos], box: holding(FILLED - 1) }).sent.length, 1);
  // Every part of the monster held twice: nothing.
  const none = won({ hunts: [rathalos], box: holding(FILLED) });
  assert.deepEqual([none.after, none.sent], [[], []]);
  // Another recent hunt's monster that still lacks one: always that one's.
  const tigrex = { rank: G, monsters: [TIGREX] };
  for (const hunts of [
    [rathalos, tigrex],
    [tigrex, rathalos],
  ]) {
    const { sent } = won({ hunts, box: holding(FILLED) });
    assert.equal(sent.length, 1);
    assert.ok(!RATHALOS_G.includes(sent[0]!.item));
  }
});

test("chef cook-off: no part found without a hunt of a rank, or room for it", () => {
  for (const [why, options] of [
    ["no hunts kept", { hunts: [] }],
    ["a quest that lent the gear", { hunts: [{ rank: G, lent: true, monsters: [RATHALOS] }] }],
    ["a hunt kept with no rank", { hunts: [{ rank: 0, monsters: [RATHALOS] }] }],
    ["a monster with no parts", { hunts: [{ rank: G, monsters: [63] }] }],
    ["the box full of it", { hunts: [{ rank: G, monsters: [RATHALOS] }], full: RATHALOS_G }],
    [
      "no Item Box calls found on the disc",
      { hunts: [{ rank: G, monsters: [RATHALOS] }], boxFound: false },
    ],
  ] as const) {
    const { after, sent } = won(options);
    assert.deepEqual(after, [], why);
    assert.deepEqual(sent, [], why);
  }
});

test("chef cook-off: a loss finds no part", () => {
  const lost = ended({ hunts: [{ rank: G, monsters: [RATHALOS] }] }, () => "call", false);
  assert.deepEqual([lost.after, lost.sent], [[], []]);
});

test("chef cook-off: parts only of monsters slain, captured, or driven off on a cleared quest", () => {
  const BEATEN = 1;
  const HALF = 16;
  const ELITE_UNBEATEN = 0x40;
  const found = (hunt: Partial<Hunt>) =>
    won({ hunts: [{ rank: G, monsters: [RATHALOS], counts: [0], ...hunt }] }).sent.length;
  assert.equal(found({ result: 2, counts: [1] }), 1, "slain, though the quest failed");
  assert.equal(found({ counts: [0x10] }), 1, "captured");
  assert.equal(found({}), 1, "driven off, a hunt kept before extras");
  assert.equal(found({ foes: [BEATEN] }), 1, "driven off");
  assert.equal(found({ foes: [0] }), 0, "left, its health unknown");
  assert.equal(found({ foes: [HALF] }), 0, "left on a cleared quest");
  assert.equal(found({ foes: [ELITE_UNBEATEN] }), 0, "an elite left, health unknown");
  assert.equal(found({ result: 2, foes: [HALF] }), 0, "failed");
  assert.equal(found({ result: 3 }), 0, "abandoned");
  // The one slain beside one left.
  const two = { rank: G, monsters: [RATHALOS, TIGREX], counts: [0, 1], foes: [HALF, BEATEN] };
  const parts = [0, 1, 2].flatMap((seed) => won({ hunts: [two], seed }).sent);
  assert.ok(parts.length > 0);
  assert.ok(parts.every(({ item }) => !RATHALOS_G.includes(item)));
});

test("chef cook-off: the part is from one of the last five hunts only", () => {
  const old = { rank: G, monsters: [RATHALOS] };
  const training = { rank: 1, lent: true, monsters: [RATHALOS] };
  const { sent } = won({ hunts: [training, training, training, training, training, old] });
  assert.deepEqual(sent, []);
});

test("chef cook-off: the row stays locked until the story is far enough", () => {
  const early = cookOff({ duelTest: 0 }).row();
  assert.deepEqual([early.grey, early.opened], [true, false]);
  const later = cookOff({ duelTest: 0, story: 1 }).row();
  assert.deepEqual([later.grey, later.opened], [false, true]);
});

/** The cook-offs of `seeds` seeds as players get them, from the board: each one won, and what it found. */
function* wins(seeds: number, options: Parameters<typeof cookOff>[0]) {
  for (let seed = 0; seed < seeds; seed++) {
    const d = cookOff({ tip: 1, seed, duelTest: 0, story: 1, ...options });
    assert.ok(d.row().opened);
    d.call(BUTTON.cross); // the first chef on the list
    enter(d, false);
    const { won } = play(d, winning);
    yield { won, sent: d.sent, used: d.cpu.u32(saved("cook_off_hunt")) };
  }
}
/** Two hunts, the newest numbered 2. */
const TWO_HUNTS = [
  { rank: G, monsters: [RATHALOS] },
  { rank: G, monsters: [RATHALOS] },
];

test("chef cook-off: about one win in eight finds a part, and each uses up the hunts so far", () => {
  let won = 0;
  let finds = 0;
  for (const w of wins(40, { hunts: TWO_HUNTS })) {
    assert.equal(w.used, w.won ? 2 : 0);
    if (!w.won) assert.equal(w.sent.length, 0);
    won += w.won ? 1 : 0;
    finds += w.sent.length;
  }
  assert.ok(won >= 30, `${won} wins`);
  assert.ok(finds > 0 && finds < won / 4, `${finds} finds in ${won} wins`);
});

test("chef cook-off: a hunt a win has used gives no part again, a later one does", () => {
  const [later, old] = [TIGREX, RATHALOS].map((em) => ({ rank: G, monsters: [em] }));
  const parts = [...wins(40, { hunts: [later!, old!], used: 1 })].flatMap((w) => w.sent);
  assert.ok(parts.length > 0);
  for (const { item } of parts) assert.ok(!RATHALOS_G.includes(item), `part ${item}`);
});

test("chef cook-off: hunts numbered from 1 again, their log lost, still give parts", () => {
  const parts = [...wins(40, { hunts: TWO_HUNTS, used: 200 })].flatMap((w) => w.sent);
  assert.ok(parts.length > 0);
});
