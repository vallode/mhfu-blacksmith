import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { PERKS_NPC, perksObjects } from "../src/patches/perks.js";
import { poogieObjects } from "../src/patches/poogie-luck.js";
import { HUD, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";
import {
  CHART,
  REGION_OF,
  pactPerk,
  pathTo,
  perkIndex,
  route,
  step,
  unchartedPerk,
  perkSaveBit,
  retiredPerk,
} from "./perks-route.js";

const PAD_READ = 0x0890e120;
const CTRL = 0x09fff000;
const PRINTER = 0x09b00000;
const PAD = 0x09b01000;
const SOUNDS = 0x09b02000;
const TALK = 0x09b0ffc0;
const HUNTER = 0x09b30000;
/** EU's addresses (src/patches/perks.ts on the EU disc). */
const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0x08a62c64,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_hud_sprite: 0x0882d500,
  rf_text_draw: 0x08891a28,
  rf_hud_sprites: 0x08982000,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
  rf_chart_stage_manager: 0x09b20000,
  rf_chart_stage_lists: 0x09b23000,
  rf_perks_charts: 1,
  rf_perks_carves_rewards: 0,
  rf_perks_carves_rewards_site: 0xffff,
  rf_perks_gathering: 0,
  rf_perks_gathering_site: 0xffff,
  rf_gathering_nodes: 0,
  rf_gathering_table: 0,
  rf_gathering_quest: 0,
  rf_perks_tools_pouch: 0,
  rf_perks_tools_pouch_site: 0xffffffff,
  rf_item_table: 0,
  rf_perks_tactician_items: 0,
  rf_perks_tactician_items_tactician: 0,
  rf_perks_tactician_items_bombs: 0,
  rf_perks_tactician_items_site: 0xffff,
  rf_perks_tactician_items_tactician_site: 0xffff,
  rf_perks_tactician_items_bombs_site: 0xffff,
  rf_perks_tactician_items_bombs_flag_site: 0xffff,
  rf_perks_tactician: 0,
  rf_perks_tactician_site: 0xffff,
  rf_perks_tactician_calls: 0,
  rf_perks_monsters: 0x08a62c80,
  rf_perks_em_chunks: 0x09bb89b0,
  rf_perks_camera: 0x08a631b0,
  // The Felyne track isn't hooked here (its own test): no sites, not found.
  rf_perks_felyne_site: 0xffff,
  rf_perks_felyne: 0,
  rf_gates_cleared: 0x0884fe80,
  rf_perks_gates: 1,
};
/** The chat talk's call in lobby_task, and the map draw's has_map (EU). */
const TALK_CALL = 0x09a7af38;
const MAP_CALL = 0x08843260;
const HAS_MAP = 0x08844654;
/** The reaction handlers' `has_skill` (EU) and the calls `src/patches/perks.ts` finds there. */
const HAS_SKILL = 0x088d6a1c;
const NERVE_CALLS = [
  0x09a6c1fc, 0x09a6c250, 0x09a6bf30, 0x09a6bec4, 0x09a6bee0, 0x09a6bf64, 0x09a6c3d0,
];
const MONSTER = 0x09b40000;
const GUILD_POINTS = SAVE + 0x696ec;
/** Poogie's luck, linked with the chart for Poogie's Pen (its Gentle Hands found). */
const POOGIE_EXTERNS = {
  rf_pick_rand: 0x088900c4,
  rf_pick_rng: 0x08a631a0,
  rf_poogie_test_rolls: 1,
  rf_poogie_perks: 1,
  rf_poogie_test_bonded: 0,
  rf_poogie_pet_site: 0x09aacff4,
  rf_poogie_pet_word: 0x86240698,
  rf_poogie_hunter: 0x088dcebc,
  rf_poogie_hunters: 0x09a4f0c4,
};
/** Bonded, Poogie's Pen's milestone, in Whetstone's save data (blob/rf.h). */
const BONDED = saved("poogie_bonded");
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
/** The regions whose fog has lifted: a bit a region (blob/rf.h, regions_seen). */
const REGIONS_SEEN = saved("regions_seen");
/** ...and past the first 16 (blob/rf.h, regions_more). */
const REGIONS_MORE = saved("regions_more");
/** A region's place in the chart (`regions`, blob/perks-chart.h), by its name. */
const REGION_NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\/\* R_\w+ \*\/ \{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
const regionAt = (name: string) => {
  const r = REGION_NAMES.indexOf(name);
  assert.ok(r >= 0, name);
  return r;
};
/** Whether region `name`'s fog has lifted, in the save. */
const lifted = (cpu: { u16(a: number): number; u32(a: number): number }, name: string) => {
  const r = regionAt(name);
  return r < 16 ? (cpu.u16(REGIONS_SEEN) >> r) & 1 : (cpu.u32(REGIONS_MORE) >>> (r - 16)) & 1;
};
/** The save's slain count (blob/game.h, SAVE_SLAIN) for a monster's emID. */
const SLAIN = SAVE + 0x46e8;
const BULLDROME_EM = 68;
/** Its pact milestones, after the gates' counters. */
const PACT_MARKS = saved("pact_marks");
const PACT_JACKPOTS = PACT_MARKS + 2;
const PACT_INIT = 0x09b50000;
/** pouch-slots.c's rf_pouch_home, linked: the pouch perks are for sale (never called here). */
const POUCH_HOME = 0x09b50100;
/** Poogie's Pen's perks, in their bits' order in poogie_perks (blob/rf.h, RF_POOGIE_*). */
const POOGIE_PERK_NAMES = [
  "Poogie's Pen",
  "Rare Scent",
  "Truffle Hunter",
  "Belly Rub",
  "Gentle Hands",
  "Lingering Luck",
  "Faithful Friend",
  "Poogie's Devotion",
];
const POOGIE_OWNED = BONDED + 4;
/** The uncharted perks found and owned: a bit each, past UNCHARTED_FIRST (blob/rf.h). */
const UNCHARTED_FOUND = saved("uncharted_found");
const UNCHARTED_OWNED = saved("uncharted_perks");
/** The tree's perks by name, in their order (`blob/perks-chart.h`). */
const NAMES = [
  ...readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8").matchAll(
    /^ {4}\{"([^"]+)"/gm,
  ),
].map((m) => m[1]!);
/** The uncharted perks, out at sea, in their bits' order. */
const UNCHARTED = NAMES.filter((_, q) => unchartedPerk(q));
const at = (name: string) => {
  const k = NAMES.indexOf(name);
  assert.ok(k > 0, name);
  return k;
};
/** The area surveys, which Master Surveyor wants all of. */
const SURVEYS = [
  "Forest and Hills",
  "Desert",
  "Swamp",
  "Volcano",
  "Jungle",
  "Snowy Mountains",
  "Great Forest",
].map((a) => `${a} Survey`);

const CROSS = 0x4000;
const CIRCLE = 0x2000;
const TRIANGLE = 0x1000;
const UP = 0x10;
const RIGHT = 0x20;
const LEFT = 0x80;
const DOWN = 0x40;
const SELECT = 0x1;
const SOUND_BACK = 0x14;
/** The header's line: L and R zoom, SELECT lists the islands (their icons dropped). */
const HEADER = " Zoom   Islands";

/** The Guild Hall: the Felyne's talk and the map's check through hook 8, and the pad. */
function hall({
  points = 5000,
  board = false,
  felyne = false,
  poogie = false,
  pact = false,
  fog = false,
  tools = false,
  pouch = false,
  climate = false,
} = {}) {
  const g = bootBlob({
    objects: [...perksObjects(), ...(poogie ? poogieObjects() : [])],
    externs: {
      ...EXTERNS,
      rf_perks_climate: climate ? 1 : 0,
      rf_perks_board: board ? 2 : 1,
      // The Field Pouch's code found (the uncharted perks' stacks), its item table not.
      rf_perks_tools_pouch: tools ? 1 : 0,
      rf_perks_felyne: felyne ? 1 : 0,
      ...(poogie ? POOGIE_EXTERNS : {}),
      // randomfu's Hunter's Pact, linked: its init (a stub here) shows the Pact island.
      rf_pact_init: pact ? PACT_INIT : 0,
      rf_pouch_home: pouch ? POUCH_HOME : 0,
    },
    // The stun tests' table, empty: linked, so the skull perks are for sale.
    data: { rf_perks_carves_species: Buffer.alloc(1088), rf_perks_stun_tests: Buffer.alloc(4) },
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: [
        { call: TALK_CALL, target: EXTERNS.rf_chat_talk },
        { call: MAP_CALL, target: HAS_MAP },
        ...NERVE_CALLS.map((call) => ({ call, target: HAS_SKILL })),
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(PAD_READ, () => 1);
  cpu.native.set(EXTERNS.rf_gates_cleared, () => 0);
  cpu.native.set(PACT_INIT, () => 0);

  let npc = PERKS_NPC;
  let gameTalks = 0;
  // The game's talk: sets up on its first frame, then talks on.
  cpu.native.set(EXTERNS.rf_chat_talk, () => {
    gameTalks++;
    assert.equal(arg(4), TALK);
    if (cpu.u8(TALK + 0x39) === 0) {
      cpu.setU8(TALK + 0x39, 1);
      cpu.setU8(TALK + 0x3b, npc);
    }
    return 2;
  });
  let carriesMap = 0;
  let mapChecks = 0;
  cpu.native.set(HAS_MAP, () => {
    mapChecks++;
    assert.equal(arg(5), HUNTER);
    return carriesMap;
  });
  let carriesSkill = 0;
  let skillChecks = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillChecks++;
    assert.equal(arg(4), HUNTER);
    return carriesSkill;
  });
  const messages: string[] = [];
  cpu.native.set(EXTERNS.rf_show_message, () => {
    assert.equal(arg(4), HUD);
    assert.equal(arg(6), 0xffffffff, "the whole text at once");
    messages.push(cpu.string(arg(5)));
    return 0;
  });
  const layers = () => [cpu.u8(HUD + 0x534), cpu.u8(PRINTER + 0x12f)];
  const windows: number[][] = [];
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(arg(4), HUD);
    assert.deepEqual(layers(), [14, 5]);
    const r = arg(5);
    windows.push([cpu.u16(r), cpu.u16(r + 2), cpu.u16(r + 4), cpu.u16(r + 6)]);
    return 0;
  });
  const fills: number[][] = [];
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.deepEqual(layers(), [14, 5]);
    fills.push([...[5, 6, 7, 8, 9, 10, 11].map(arg), cpu.u32(cpu.reg[29]! >>> 0)]);
    return 0;
  });
  const icons: number[][] = [];
  cpu.native.set(EXTERNS.rf_item_icon, () => {
    assert.deepEqual(layers(), [14, 5]);
    icons.push([5, 6, 7, 8, 11].map(arg));
    return 0;
  });
  const sprites: {
    x: number;
    y: number;
    w: number;
    h: number;
    u: number;
    v: number;
    sw: number;
    sh: number;
    tex: number;
  }[] = [];
  cpu.native.set(EXTERNS.rf_hud_sprite, () => {
    assert.equal(arg(4), HUD);
    assert.deepEqual(layers(), [14, 5]);
    const idx = arg(9);
    const rec = (EXTERNS.rf_hud_sprites + idx * 12) >>> 0;
    sprites.push({
      x: arg(5),
      y: arg(6),
      w: arg(7),
      h: arg(8),
      u: cpu.u16(rec),
      v: cpu.u16(rec + 2),
      sw: cpu.u16(rec + 4),
      sh: cpu.u16(rec + 6),
      tex: cpu.u16(rec + 8),
    });
    return 0;
  });
  const lines: string[] = [];
  const shadows: string[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(arg(4), PRINTER);
    assert.equal(cpu.string(arg(7)), "%s");
    assert.deepEqual(layers(), [14, 5]);
    const text = cpu.string(arg(8));
    if (text.startsWith("~C01")) {
      assert.ok(!text.includes("~B"), `shadow pass must not duplicate button icons: ${text}`);
      shadows.push(text);
    }
    // The printer's queue: 128 runs a layer, a run a colour, and what's past them isn't drawn.
    const queued = PRINTER + 0x134 + 5;
    const runs = cpu.u8(queued) + 1 + (text.match(/~C/g)?.length ?? 0);
    if (runs > 128) return 0;
    cpu.setU8(queued, runs);
    if (!text.startsWith("~C01")) lines.push(text);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_text_draw, () => {
    assert.deepEqual([arg(4), arg(5)], [PRINTER, 5]);
    return 0;
  });
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_sound, () => {
    assert.equal(arg(4), SOUNDS);
    sounds.push(arg(6));
    return 0;
  });
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_pad, PAD);
  cpu.setU32(EXTERNS.rf_sound_object, SOUNDS);
  cpu.setU8(HUD + 0x534, 11);
  cpu.setU8(PRINTER + 0x12c, 12);
  cpu.setU32(GUILD_POINTS, points);
  cpu.setU32(HUNTER + 0x2f4, 0);
  g.init();
  // The fog of war has lifted from every region, unless the test is about the fog.
  if (!fog) (cpu.setU16(REGIONS_SEEN, 0xffff), cpu.setU32(REGIONS_MORE, 0xffffffff));
  // Poogie's Pen's perks are owned by their bit in poogie_perks, not `perks` (blob/rf.h).
  const own = (...names: string[]) => {
    for (const n of names) {
      const pen = POOGIE_PERK_NAMES.indexOf(n);
      if (pen >= 0) {
        cpu.setU8(POOGIE_OWNED, cpu.u8(POOGIE_OWNED) | (1 << pen));
        continue;
      }
      const sea = UNCHARTED.indexOf(n);
      if (sea >= 0) {
        cpu.setU8(UNCHARTED_OWNED, cpu.u8(UNCHARTED_OWNED) | (1 << sea));
        continue;
      }
      const k = at(n);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
    }
  };
  const owns = (name: string) => {
    const pen = POOGIE_PERK_NAMES.indexOf(name);
    if (pen >= 0) return ((cpu.u8(POOGIE_OWNED) >> pen) & 1) === 1;
    const sea = UNCHARTED.indexOf(name);
    if (sea >= 0) return ((cpu.u8(UNCHARTED_OWNED) >> sea) & 1) === 1;
    const b = perkSaveBit(at(name));
    return (cpu.u32(b.at) & b.mask) !== 0;
  };

  /** The stick, as it rests (the system's 128 each way) until `tilt` moves it. */
  let stick = [128, 128];
  /** A frame: the pad, then the talk (if one runs), and what it returned. */
  const frame = (buttons = 0, talking = true, [sx, sy] = stick) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, sx!);
    cpu.setU8(CTRL + 9, sy!);
    cpu.call(hooks.stubs[0]!, [CTRL]);
    if (!talking) return null;
    messages.length = 0;
    windows.length = 0;
    fills.length = 0;
    icons.length = 0;
    sprites.length = 0;
    lines.length = 0;
    shadows.length = 0;
    cpu.setU8(PRINTER + 0x134 + 5, 0); // the frame's start
    const v0 = cpu.call(hooks.calls[0]!, [TALK]) >>> 0;
    assert.deepEqual(layers(), [11, 0], "the layers as they were");
    assert.equal(cpu.u8(PRINTER + 0x12c), 12, "the printer as it was");
    return v0;
  };
  /** Talks to the NPC: the game's talk sets up, then the next frame shows what it shows. */
  const open = (who = PERKS_NPC) => {
    npc = who;
    cpu.setU8(TALK + 0x39, 0);
    assert.equal(frame(), 2);
    return frame();
  };
  /** A press, its frame; then let go. */
  const press = (buttons: number) => {
    const v0 = frame(buttons);
    if (v0 === 2) frame();
    return v0;
  };
  const text = () => messages.at(-1)?.replace(/~[CB]\d\d/g, "") ?? "";
  const shown = () =>
    lines.map((l) => Buffer.from(l.replace(/~[CB]\d\d/g, ""), "latin1").toString("utf8"));
  return {
    cpu,
    /** The perks' init again, as a save loads. */
    init: () => g.init(),
    frame,
    /** Holds the stick at (x, y), 0 to 255 each way; 128 is at rest. */
    tilt: (x = 128, y = 128) => {
      stick = [x, y];
    },
    open,
    press,
    text,
    shown,
    raw: () => [...lines],
    shadows: () => [...shadows],
    windows,
    fills,
    icons,
    sprites,
    sounds,
    gameTalks: () => gameTalks,
    /** The map draw's check: what has_map gave. */
    map: (carries = 0) => {
      carriesMap = carries;
      return cpu.call(hooks.calls[1]!, [0, HUNTER]) >>> 0;
    },
    mapChecks: () => mapChecks,
    /** A reaction handler's check: what it answered for a monster of `species`, or no attacker. */
    nerve: (species: number | null, site = 0) => {
      if (species == null) cpu.setU32(HUNTER + 0x2f4, 0);
      else {
        cpu.setU8(MONSTER + 0x1e8, species);
        cpu.setU32(HUNTER + 0x2f4, MONSTER);
      }
      return cpu.call(hooks.calls[2 + site]!, [HUNTER, 0]) >>> 0;
    },
    /** What the game's has_skill answers, and how many times it ran. */
    skill: (answer: number) => {
      carriesSkill = answer;
    },
    skillChecks: () => skillChecks,
    /** The perks' balance: the game's count less what perks cost (blob/perks.c). */
    points: () => cpu.u32(GUILD_POINTS) - cpu.u32(saved("points_spent")),
    /** The game's own count, which perks never take from. */
    total: () => cpu.u32(GUILD_POINTS),
    perks: () => NAMES.filter((n, k) => k > 0 && owns(n)),
    own,
    /** The chosen perk's name on the panel. */
    chosen: () => shown().at(-4),
    /** What randomfu's pact.c reads: bit k for the Pact island's perk k owned. */
    pactPerks: () => cpu.call(g.symbol("rf_pact_perks"), []) >>> 0,
  };
}

test("the Felyne greets the hunter in her box, and other NPCs talk as they do", () => {
  const h = hall();
  h.open(0x13);
  assert.equal(h.text(), "", "the rival hunter's own talk");
  assert.equal(h.gameTalks(), 2);
  h.open();
  assert.match(h.text(), /^Guild Perks\nMeow! Spend your Guild\nPoints on perks that\n/);
  assert.match(h.text(), /\n\n See the perks$/, "a line each: the box is 22 columns");
  assert.ok(
    h
      .text()
      .split("\n")
      .every((l) => l.length <= 22),
  );
  assert.equal(h.windows.length, 0, "no window yet");
  assert.equal(h.gameTalks(), 3, "her own talk only set up");
  assert.equal(h.cpu.u8(PAD + 0x17), 1, "the game's input locked");
  assert.equal(h.press(CIRCLE), 0, "back leaves");
  h.frame(0, false);
  assert.equal(h.cpu.u8(PAD + 0x17), 0, "and lets go once the buttons are up");
});

/** Every coloured run ends with ~C00 before the next colour (packages/whetstone/CLAUDE.md). */
const runsClosed = (lines: string[]) =>
  lines.every((l) => {
    const codes = [...l.matchAll(/~C(\d\d)/g)].map((m) => m[1]);
    const opened = codes.every((c, k) => c === "00" || k === 0 || codes[k - 1] === "00");
    return opened && (codes.length === 0 || codes.at(-1) === "00");
  });

/** Presses `button` until the panel shows `name`. */
const walk = (h: ReturnType<typeof hall>, button: number, name: string) => {
  for (let k = 0; k < 40 && h.chosen() !== name; k++) h.press(button);
  assert.equal(h.chosen(), name);
};
/** The D-pad from the perk `from` to the perk `name`, as move() goes (test/perks-route.ts). */
const goTo = (h: ReturnType<typeof hall>, name: string, from = "Guild Hall", pact = false) => {
  for (const button of pathTo(name, { from: perkIndex(from), pact })) h.press(button);
  assert.equal(h.chosen(), name);
};

/** An icon's distance inside the sheet, where the chart shows (x 11 to 469, y 9 to 263). */
const inside = ([, x, y]: number[]) => Math.min(x! - 8, 472 - x! - 16, y! - 31, 266 - y! - 16);
/** The pennant's top row of cloth, right of its pole (2 by 32, in ink): how wide. */
const cloth = (fills: number[][]) => {
  const pole = fills.find(
    ([, , w, hh, r, g, b]) => w === 2 && hh === 32 && r === 0x4e && g === 0x32 && b === 0x16,
  );
  if (!pole) return undefined;
  return fills
    .filter(
      ([x, y, , hh, r, g, b]) =>
        x === pole[0]! + 2 &&
        y === pole[1]! + 1 &&
        hh === 2 &&
        r === 0xa8 &&
        g === 0x28 &&
        b === 0x1c,
    )
    .map((f) => f[2])[0];
};

test("the chart: islands round the Guild Hall, and the chosen perk's panel", () => {
  const h = hall({ points: 400 });
  h.open();
  h.press(CROSS);
  assert.deepEqual(h.windows, [[6, 4, 468, 24]], "the notched header window above the chart");
  assert.ok(
    h.sprites.some(
      (sp) => sp.tex === 0x8001 && sp.u === 0 && sp.v === 208 && sp.sw === 6 && sp.sh === 6,
    ),
    "native 0x8001 crenellated card border drawn on top of the chart",
  );
  assert.ok(
    h.fills.some(([, , , , r, g, b]) => r === 0x1b && g === 0x36 && b === 0x48),
    "opaque deep azure ocean surface",
  );
  assert.ok(
    h.fills.some(([, , , , r, g, b]) => r === 0x38 && g === 0x86 && b === 0x98),
    "turquoise coastal shoals",
  );
  assert.ok(h.shadows().length >= 3, "header lines drawn with drop shadows");
  const s = h.shown();
  assert.equal(s[0], "Guild Perks");
  assert.equal(s[1], "Guild Points 400");
  assert.equal(s.length, 3, "on the Guild Hall: no panel, only the header");
  assert.equal(s[2], HEADER, "L and R zoom, SELECT for the islands");
  assert.ok(
    h.icons.some(([item]) => item === 864),
    "Guild Provisions' seal on the Guild Hall's island",
  );
  assert.ok(
    h.fills.some(([, , , , r, g, b]) => r === 0xe2 && g === 0xcb && b === 0x8c),
    "land",
  );
  assert.ok(
    h.fills.some(([, , , , r, g, b]) => r === 0x9e && g === 0x7c && b === 0x44),
    "coast",
  );
  assert.equal(cloth(h.fills), 4, "the pennant furled: no perk yet");
  assert.equal(h.cpu.u8(PAD + 0x17), 1);

  // Up: Guild Provisions, on the island; up again, off its coast, Connections on the quest
  // rewards' island: for sale, but too dear.
  h.press(UP);
  assert.equal(h.shown().at(-4), "Guild Provisions");
  h.press(UP);
  assert.equal(h.shown().at(-4), "Connections");
  assert.match(h.shown().at(-2)!, /Quests pay 10% more zenny/);
  assert.equal(h.shown().at(-1), " Buy");
  h.press(CROSS);
  assert.deepEqual(h.sounds, [21], "800 GP: too dear");
  // Resilience comes after Iron Skull, not owned: its price faded, no Buy.
  goTo(h, "Resilience", "Connections");
  assert.deepEqual(h.shown().slice(-4, -2), ["Resilience", "1,500 GP"]);
  assert.equal(h.raw().at(-3), "~C101,500 GP~C00");
  assert.ok(!h.shown().includes(" Buy"), "no button does anything, so none is named");

  // Exploring: seals stay at full opacity all the way to the card border, and nothing is drawn
  // past it.
  const walk = [UP, UP, LEFT, LEFT, DOWN, DOWN, DOWN, DOWN, RIGHT, RIGHT, RIGHT, RIGHT, UP, UP];
  for (const button of walk) {
    for (const buttons of [button, 0, 0, 0]) {
      h.frame(buttons);
      for (const icon of h.icons.filter(([, , y]) => y! < 190 || y! > 200)) {
        assert.ok(inside(icon) >= 0, "an icon is drawn only inside the card border");
        assert.ok([0xff, 0x60].includes(icon[4]!), "no early fade before reaching the edge");
      }
      assert.ok(
        h.fills.every(([x, y, w, hh]) => x! >= 6 && y! >= 4 && x! + w! <= 474 && y! + hh! <= 268),
      );
      assert.ok(runsClosed(h.raw()), `runs closed: ${h.raw().join(" | ")}`);
    }
  }
});

test("the pennant unfurls once the first perk is bought, and furls when it's refunded", () => {
  const h = hall({ board: true, points: 30000 });
  h.open();
  h.press(CROSS);
  h.press(CROSS);
  h.press(UP);
  h.press(CROSS);
  const widths: number[] = [];
  for (let k = 0; k < 20; k++) widths.push((h.frame(), cloth(h.fills)!));
  assert.ok(widths[0]! < widths[10]!, `unfurling: ${widths.join()}`);
  assert.ok(
    widths.slice(-3).every((w) => w >= 20),
    "flying",
  );
  assert.equal(h.chosen(), "Guild Provisions");
  h.press(DOWN);
  assert.equal(h.shown().length, 3, "the Guild Hall: no panel");
  h.press(UP);
  h.press(TRIANGLE);
  for (let k = 0; k < 20; k++) h.frame();
  assert.equal(cloth(h.fills), 4, "furled again");
});

test("no perk is in yet: the map draw is the game's own check", () => {
  const h = hall();
  h.own(...SURVEYS);
  assert.equal(h.map(0), 0);
  assert.equal(h.map(1), 1);
  assert.equal(h.mapChecks(), 2);
});

test("the Felyne perks are for sale once their code is found", () => {
  const h = hall({ felyne: true });
  h.open();
  h.press(CROSS);
  goTo(h, "Comrade's Bell");
  assert.deepEqual(h.shown().slice(-4, -2), ["Comrade's Bell", "  2  1,500 GP"]);
});

test("an owned Nerve answers for its monster and its variants; others run the game's check", () => {
  const h = hall();
  h.own("Rathalos Nerve");
  h.skill(0);
  // Every reaction handler: roars (HG Earplug, Earplug), wind and tremor.
  for (let site = 0; site < NERVE_CALLS.length; site++) {
    assert.equal(h.nerve(11, site), 1, `Rathalos at site ${site}`);
    assert.equal(h.nerve(49, site), 1, `Azure Rathalos at site ${site}`);
    assert.equal(h.nerve(41, site), 1, `Silver Rathalos at site ${site}`);
  }
  assert.equal(h.skillChecks(), 0, "the game's own check didn't run");

  // Another monster's attack, and no attacker: the game's check.
  assert.equal(h.nerve(1), 0, "Rathian");
  assert.equal(h.skillChecks(), 1);
  h.skill(1);
  assert.equal(h.nerve(1), 1, "the game's answer");
  assert.equal(h.nerve(null), 1, "no attacker: the game's answer");
  assert.equal(h.skillChecks(), 3);

  // A Nerve perk in the tree, not owned: the game's check.
  const g = hall();
  g.skill(0);
  assert.equal(g.nerve(11), 0, "Rathalos Nerve isn't owned");
  assert.equal(g.skillChecks(), 1);
});

test("the chart shows the game's count less what perks cost, and none past it", () => {
  const h = hall({ points: 9000 });
  h.cpu.setU32(saved("points_spent"), 4000);
  h.open();
  h.press(CROSS);
  assert.equal(h.shown()[1], "Guild Points 5,000");
  h.cpu.setU32(saved("points_spent"), 12000);
  h.press(0);
  assert.equal(h.shown()[1], "Guild Points 0");
  assert.equal(h.total(), 9000);
});

test("Master Surveyor wants every survey; bought, a refund gives its price back", () => {
  const h = hall({ board: true, points: 250000 });
  h.own("Chart Room", "Chart Table", ...SURVEYS.slice(1));
  h.open();
  h.press(CROSS);
  h.press(CROSS);
  walk(h, LEFT, "Master Surveyor");
  assert.deepEqual(
    h.shown().slice(-4, -2),
    ["Master Surveyor", "Surveys 6/7  200,000 GP"],
    "a survey short",
  );
  h.press(CROSS);
  assert.equal(h.points(), 250000);
  assert.deepEqual(h.sounds, [21]);

  h.own(SURVEYS[0]!);
  h.press(0);
  assert.deepEqual(h.shown().slice(-4, -2), ["Master Surveyor", "Surveys 7/7  200,000 GP"]);
  assert.equal(
    h.raw().at(-3),
    "~C00Surveys 7/7  ~C00200,000 GP",
    "white met gate and affordable cost",
  );
  assert.equal(h.shown().at(-1), " Buy");
  h.press(CROSS);
  assert.equal(h.points(), 50000);
  assert.equal(h.total(), 250000, "the game's count isn't spent: the Village board reads it");
  assert.ok(h.perks().includes("Master Surveyor"));
  assert.deepEqual(h.sounds, [21, 25]);
  const s = h.shown();
  assert.equal(s[1], "Guild Points 50,000");
  assert.deepEqual(s.slice(-4, -2), ["Master Surveyor", "Owned"]);
  assert.equal(s.at(-1), " Refund 200,000 GP");
  h.press(CROSS);
  assert.equal(h.points(), 50000, "owned: not bought again");
  assert.deepEqual(h.sounds, [21, 25, 21]);

  // A survey with no route to it stays while Master Surveyor counts it: no refund.
  walk(h, RIGHT, "Volcano Survey");
  for (let k = 0; k < 12 && (!/Survey$/.test(h.chosen()!) || h.chosen() === "Volcano Survey"); k++)
    h.press(k % 4 < 2 ? UP : RIGHT);
  assert.match(h.chosen()!, /Survey$/);
  assert.notEqual(h.chosen(), "Volcano Survey");
  assert.ok(!h.shown().some((s) => /Refund/.test(s)), "no refund offered");
  h.press(TRIANGLE);
  assert.equal(h.points(), 50000);
  assert.deepEqual(h.sounds.slice(-1), [21]);
  walk(h, LEFT, "Master Surveyor");

  // Buying and refunding, however fast, gives back what it took.
  for (let k = 0; k < 5; k++) {
    h.frame(TRIANGLE);
    h.frame(CROSS);
  }
  assert.equal(h.points(), 50000);
  h.press(TRIANGLE);
  assert.equal(h.points(), 250000, "the full price back");
  assert.ok(!h.perks().includes("Master Surveyor"));
  walk(h, RIGHT, "Volcano Survey");
  h.press(TRIANGLE);
  assert.equal(h.points(), 254000, "at the tree's edge again: its own price back");
  assert.equal(h.total(), 254000, "never paid for here: its price goes on the game's count");
  assert.equal(h.press(CIRCLE), 0);
});

test("too few points: refused, the cost in red", () => {
  const h = hall({ board: true, points: 299 });
  h.open();
  h.press(CROSS);
  h.press(CROSS);
  h.press(UP);
  assert.equal(h.raw().at(-3), "~C02300 GP~C00", "the cost in soft red");
  h.press(CROSS);
  assert.equal(h.points(), 299);
  assert.deepEqual(h.perks(), []);
  assert.deepEqual(h.sounds, [21]);
  assert.equal(h.shown().at(-1), " Buy");
});

test("a talk that ends without her (a load) lets go of the input", () => {
  const h = hall();
  h.open();
  assert.equal(h.cpu.u8(PAD + 0x17), 1);
  for (let k = 0; k < 4; k++) h.frame(0, false);
  assert.equal(h.cpu.u8(PAD + 0x17), 0);
  // The next talk to her greets again.
  h.open();
  assert.match(h.text(), /^Guild Perks/);
});

test("the camera glides: it speeds up, slows down, and settles without overshooting", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  goTo(h, "Chart Room");
  for (let k = 0; k < 60; k++) h.frame();
  const chartRoom = () => h.icons.find(([item]) => item === 909)?.[2];
  const start = chartRoom()!;
  // Up, out of the view's box: the view glides north, so the Chart Room's icon slides south.
  h.frame(UP);
  assert.equal(h.chosen(), "Chart Table");
  const xs = [start, chartRoom()!];
  for (let k = 0; k < 40; k++) (h.frame(), xs.push(chartRoom() ?? -999));
  const steps = xs
    .slice(1)
    .map((x, k) => x - xs[k]!)
    .filter((d, k) => xs[k + 1] !== -999 && d !== 0);
  assert.ok(steps.length > 6, `glides over frames: ${steps.join()}`);
  assert.ok(
    steps.every((d) => d > 0),
    `one way, no overshoot: ${steps.join()}`,
  );
  assert.ok(steps[0]! < Math.max(...steps), `speeds up: ${steps.join()}`);
  assert.ok(steps.at(-1)! < Math.max(...steps), `slows down: ${steps.join()}`);
  assert.ok(Math.max(...steps) < 40, `no jump: ${steps.join()}`);
});

const L = 0x100;
const R = 0x200;
/** The cursor's corners (gold, 6 by 2): their box's middle and half width, if drawn. */
const reticle = (fills: number[][]) => {
  const c = fills.filter(
    ([, , w, hh, r, g, b]) => w === 6 && hh === 2 && r === 0xf8 && g === 0xd4 && b === 0x4c,
  );
  if (c.length < 4) return undefined;
  const x0 = Math.min(...c.map((f) => f[0]!)),
    x1 = Math.max(...c.map((f) => f[0]! + 6));
  const y0 = Math.min(...c.map((f) => f[1]!));
  return { x: (x0 + x1) / 2, y: y0 + (x1 - x0) / 2, half: (x1 - x0) / 2 };
};

test("the stick moves the cursor freely; let go, it snaps to a perk near it", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  const home = reticle(h.fills)!;
  // Straight left from the Guild Hall: off its seal there's no panel, and small corners at the
  // cursor.
  h.tilt(0, 128);
  for (let k = 0; k < 6; k++) h.frame();
  assert.equal(h.shown().length, 3, "off a seal: the header only");
  const free = reticle(h.fills)!;
  assert.ok(free.x < home.x - 20, `it moved left: ${home.x} to ${free.x}`);
  assert.equal(free.y, home.y, "straight left");
  for (let k = 0; k < 11; k++) h.frame();
  // About 20 pixels right of Wyvern Skull: let go, it glides onto it.
  h.tilt();
  h.frame();
  assert.equal(h.chosen(), "Wyvern Skull", "snapped to the perk beside it");
  const xs: number[] = [];
  for (let k = 0; k < 12; k++) (h.frame(), xs.push(reticle(h.fills)!.x));
  assert.ok(
    xs.every((x, k) => k === 0 || x <= xs[k - 1]!),
    `the corners glide left onto it: ${xs.join()}`,
  );
  assert.equal(new Set(xs.slice(-3)).size, 1, "and settle");
  // The D-pad still jumps from it, the stick held or not.
  const next = CHART[step(perkIndex("Wyvern Skull"), 0, -1)]!.name;
  h.press(UP);
  assert.equal(h.chosen(), next);
  const g = hall();
  g.open();
  g.press(CROSS);
  goTo(g, next);
  g.press(UP);
  h.tilt(170, 128);
  h.press(UP);
  assert.equal(h.chosen(), g.chosen(), "a D-pad jump with the stick nudged");
});

test("uncharted perks: unseen at sea until the stick's cursor passes over one, found for good", () => {
  assert.deepEqual(UNCHARTED, ["Message in a Bottle", "Smuggler's Cache", "Cat Overboard"]);
  const h = hall({ points: 100000, tools: true });
  h.open();
  h.press(CROSS);
  const bottle = CHART[perkIndex("Message in a Bottle")]!;
  // Its seal's icon, a Mega Demondrug's (item 16), no other perk's.
  const drawn = (g: typeof h) => g.icons.some((i) => i[0] === 16);
  // Up from the Guild Hall at full stick, 6 pixels a frame, to the bottle's row (-178), and let
  // go: nothing found, nothing drawn there.
  h.tilt(128, 0);
  for (let k = 0; k < 30; k++) h.frame();
  h.tilt();
  for (let k = 0; k < 20; k++) h.frame();
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 0, "not found");
  assert.notEqual(h.chosen(), bottle.name);
  assert.ok(!drawn(h), "nothing drawn there");
  // Left along its row: the cursor passes over it, which finds it, with a sound, chosen.
  const before = h.sounds.length;
  h.tilt(0, 128);
  let frames = 0;
  while (h.cpu.u8(UNCHARTED_FOUND) === 0 && frames < 40) (h.frame(), frames++);
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 1, "found");
  assert.ok(frames > 15 && frames < 30, `on the way: ${frames} frames`);
  assert.equal(h.sounds.length, before + 1, "one sound");
  assert.equal(h.chosen(), bottle.name);
  // Let go: the cursor glides back onto it; it's for sale like any other perk.
  h.tilt();
  for (let k = 0; k < 20; k++) h.frame();
  assert.equal(h.chosen(), bottle.name);
  assert.ok(drawn(h), "its seal drawn now");
  assert.ok(
    h.shown().some((l) => l.includes("Buy")),
    "Buy on the panel",
  );
  h.press(CROSS);
  assert.equal(h.points(), 100000 - 4000);
  assert.ok(h.perks().includes(bottle.name), "owned");
  assert.equal(h.cpu.u8(UNCHARTED_OWNED), 1, "by its own bit");
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 1, "still found");

  // Another time, it's there from the start, and the D-pad goes to it like any other perk.
  const again = hall();
  again.cpu.setU8(UNCHARTED_FOUND, 1);
  again.open();
  again.press(CROSS);
  for (let k = 0; k < 12 && again.chosen() !== bottle.name; k++) again.press(k % 2 ? LEFT : UP);
  assert.equal(again.chosen(), bottle.name, "the D-pad reaches it");
  for (let k = 0; k < 30; k++) again.frame();
  assert.ok(drawn(again), "its seal drawn");
});

test("uncharted perks: found, they're in no island, so the D-pad still goes off the coast", () => {
  const found = () => {
    const h = hall();
    h.cpu.setU8(UNCHARTED_FOUND, 7);
    h.open();
    h.press(CROSS);
    return h;
  };
  // Each of these had the cache that way in the Guild Hall's region, across the chart; the D-pad
  // goes on to the next island as it would without it.
  for (const [from, button, dx, dy] of [
    ["Careful Hand", RIGHT, 1, 0],
    ["Field Sharpening", RIGHT, 1, 0],
    ["Guild Insurance", DOWN, 0, 1],
  ] as const) {
    const h = found();
    goTo(h, from);
    h.press(button);
    const want = CHART[step(perkIndex(from), dx, dy)]!.name;
    assert.ok(!UNCHARTED.includes(want), `${from}: the mirror's own pick`);
    assert.equal(h.chosen(), want, `${from}, then ${button}`);
  }
  // Off the coast, the bottle is an islet of its own, the nearest that way from Pack Mule.
  const g = found();
  goTo(g, "Pack Mule");
  g.press(UP);
  assert.equal(g.chosen(), "Message in a Bottle");
  // The island list's rows count each island's perks only.
  const h = found();
  const before = islands(h);
  h.own(...UNCHARTED);
  assert.deepEqual(islands(h), before, "owning them doesn't change it");
});

test("uncharted perks: a cursor that passes just outside one's seal doesn't find it", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  // Up 27 frames, 6 pixels each, to y -162, then left past the bottle (-135, -178): 16 pixels
  // from it, past its seal's 15.
  h.tilt(128, 0);
  for (let k = 0; k < 27; k++) h.frame();
  h.tilt(0, 128);
  for (let k = 0; k < 40; k++) h.frame();
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 0, "missed");
  // Up to its row, at x -240, still held: missed again; then right, back to it: found.
  h.tilt(128, 0);
  for (let k = 0; k < 3; k++) h.frame();
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 0, "missed again");
  h.tilt(255, 128);
  let frames = 0;
  while (h.cpu.u8(UNCHARTED_FOUND) === 0 && frames < 30) (h.frame(), frames++);
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 1, "found");
  assert.equal(frames, 16, "past its seal's edge, x -150, to x -144");
});

test("uncharted perks: a fast cursor zoomed out doesn't skip one it passes over", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  const cache = CHART[perkIndex("Smuggler's Cache")]!;
  // An eighth: 48 pixels a frame across, 28 down, from the Guild Hall straight at the cache
  // (781, 471). The cursor's place each frame is 22 and 36 pixels from it either side, out of its
  // seal (30 across); the line between them passes over it.
  for (const step of [L, L, L]) h.press(step);
  for (let k = 0; k < 12; k++) h.frame();
  h.tilt(255, 225);
  let frames = 0;
  while (h.cpu.u8(UNCHARTED_FOUND) === 0 && frames < 30) (h.frame(), frames++);
  assert.equal(h.cpu.u8(UNCHARTED_FOUND), 2, "found, its bit the second");
  assert.equal(frames, 17, "between the 16th frame's place and the 17th's");
  h.tilt();
  for (let k = 0; k < 30; k++) h.frame();
  assert.equal(h.chosen(), cache.name, "and the cursor glides back onto it");
});

test("the D-pad keeps to a region; past its last perk that way, off the coast, to the next", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  h.press(UP);
  assert.equal(h.chosen(), "Guild Provisions");
  h.press(UP);
  assert.equal(h.chosen(), "Connections", "off the Guild Hall's island, north");
  assert.notEqual(REGION_OF[perkIndex("Connections")], REGION_OF[perkIndex("Guild Provisions")]);
  // Every perk is in reach of the D-pad from the Guild Hall, the pact's with Hunter's Pact, but
  // the uncharted ones out at sea, which only the stick finds.
  const seen = new Set([0]);
  const queue = [0];
  while (queue.length) {
    const at = queue.shift()!;
    for (const [dx, dy] of [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ] as const) {
      const q = step(at, dx, dy, true);
      if (q >= 0 && !seen.has(q)) (seen.add(q), queue.push(q));
    }
  }
  const missed = CHART.filter((_, q) => !seen.has(q) && !retiredPerk(q)).map((p) => p.name);
  assert.deepEqual(missed, UNCHARTED, "every perk reached but the uncharted and the retired");
});

test("SELECT lists the islands; ○ or × goes to one's first perk, back closes the list", () => {
  const h = hall({ points: 1000 });
  h.open();
  h.press(CROSS);
  h.press(SELECT);
  const s = h.shown();
  assert.ok(!s.includes(HEADER), "neither works under the list");
  assert.equal(s[2], "Islands");
  assert.deepEqual(s.slice(3, 7), [
    "Guild Hall",
    "0/10",
    "Bulldrome",
    `0/${REGION_OF.filter((r, q) => r === 1 && !retiredPerk(q)).length}`,
  ]);
  assert.ok(!s.includes("Hunter's Pact"), "the Pact's only with Hunter's Pact");
  assert.ok(s.includes("Quest Rewards"));
  assert.equal(h.icons.length, 0, "no seal's icon over the list");
  assert.equal(s.at(-1), " Go");
  // Down past the Guild Hall to the Field Pouch (the list's fourth), and there.
  for (const b of [DOWN, DOWN, DOWN]) h.press(b);
  h.press(CROSS);
  assert.equal(h.chosen(), "Field Pouch");
  assert.ok(!h.shown().includes("Islands"), "the list closed");
  // Back closes the list, not the talk; SELECT does too. Up from the top wraps to the last.
  h.press(SELECT);
  assert.equal(h.press(CIRCLE), 2, "the talk goes on");
  assert.ok(!h.shown().includes("Islands"));
  h.press(SELECT);
  for (const b of [UP, UP, UP, UP]) h.press(b);
  h.press(SELECT);
  assert.equal(h.chosen(), "Field Pouch", "closed without going");
  h.press(SELECT);
  h.press(UP);
  h.press(UP);
  h.press(UP);
  h.press(UP);
  // Ten rows in view: at the end, the list's scrolled past its first.
  assert.ok(h.shown().includes("Ukanlos"));
  assert.ok(!h.shown().includes("Guild Hall"), "scrolled");
  h.press(CROSS);
  assert.equal(h.chosen(), "Ukanlos Sighting", "past the top, the last: Ukanlos");
  const pact = hall({ pact: true, points: 1000 });
  pact.open();
  pact.press(CROSS);
  pact.press(SELECT);
  assert.ok(pact.shown().includes("Hunter's Pact"), "with Hunter's Pact, its island");
});

const FOGGED = ["Bulldrome", "Chart Room", "Tactician", "Poogie's Pen", "Quest Rewards", "Ukanlos"];
const islands = (h: ReturnType<typeof hall>) => {
  h.press(SELECT);
  const rows = h.shown();
  h.press(SELECT);
  return rows;
};

test("fog of war: regions with a reveal stay hidden, off the island list, until it's met", () => {
  const h = hall({ fog: true });
  h.open();
  h.press(CROSS);
  const rows = islands(h);
  for (const r of ["Guild Hall", "Field Pouch", "Felyne"]) assert.ok(rows.includes(r), r);
  for (const r of FOGGED) assert.ok(!rows.includes(r), `${r} under fog`);
  assert.equal(h.cpu.u16(REGIONS_SEEN), 0, "nothing lifted yet");
  assert.equal(h.cpu.u32(REGIONS_MORE), 0);
  // Fog is drawn: translucent fills (alpha under 0xff) on the chart.
  assert.ok(
    h.fills.some((f) => f[7]! < 0xff),
    "the fog's clouds are translucent",
  );
  assert.ok(h.fills.length + 4 * h.icons.length < 2500, "within the fill budget");
});

test("fog of war: a save from before it has the regions it owns perks in clear, without ceremony", () => {
  const h = hall({ fog: true });
  h.own("Daimyo Sighting");
  h.open();
  h.press(CROSS);
  assert.ok(islands(h).includes("Daimyo Hermitaur"), "its perk's owned: no fog");
  assert.equal(lifted(h.cpu, "Daimyo Hermitaur"), 1, "kept in the save");
});

test("fog of war: a met reveal lifts the fog with a sound, and the view goes there", () => {
  const h = hall({ fog: true });
  h.own("Chart Room"); // Tactician wants it owned
  h.open();
  h.press(CROSS);
  assert.ok(islands(h).includes("Chart Room"));
  assert.ok(!islands(h).includes("Tactician"), "not yet: the first frames wait");
  const before = h.sounds.length;
  for (let k = 0; k < 40; k++) h.frame();
  assert.equal(h.sounds.length, before + 1, "one sound");
  assert.equal(h.chosen(), "Tactician", "the cursor on the region's first perk");
  assert.equal((h.cpu.u16(REGIONS_SEEN) >> 4) & 1, 1, "kept in the save");
  assert.ok(islands(h).includes("Tactician"));
  // Reopened, still lifted.
  const again = hall({ fog: true });
  again.cpu.setU16(REGIONS_SEEN, h.cpu.u16(REGIONS_SEEN));
  again.open();
  again.press(CROSS);
  assert.ok(islands(again).includes("Tactician"));
});

test("fog of war: a monster's island lifts the first time it's hunted, its bit past the 16th", () => {
  const h = hall({ fog: true });
  h.open();
  h.press(CROSS);
  assert.ok(!islands(h).includes("Ukanlos"), "not hunted: under fog");
  for (let k = 0; k < 60; k++) h.frame();
  assert.ok(!islands(h).includes("Ukanlos"), "still");
  // Bulldrome slain once: its island lifts, and the view goes to its first perk.
  h.cpu.setU16(SLAIN + BULLDROME_EM * 2, 1);
  const before = h.sounds.length;
  for (let k = 0; k < 40; k++) h.frame();
  assert.equal(h.sounds.length, before + 1, "one sound");
  assert.equal(h.chosen(), "Bulldrome Stand");
  assert.ok(islands(h).includes("Bulldrome"));
  assert.equal(lifted(h.cpu, "Bulldrome"), 1);
  assert.ok(regionAt("Ukanlos") >= 16, "a region past regions_seen's 16");
  // A region past the 16th is kept in regions_more.
  const again = hall({ fog: true });
  again.cpu.setU32(REGIONS_MORE, 1 << (regionAt("Ukanlos") - 16));
  again.open();
  again.press(CROSS);
  assert.ok(islands(again).includes("Ukanlos"));
  assert.ok(!islands(again).includes("Bulldrome"));
});

test("fog of war: many islands waiting lift together, the view going to the first", () => {
  const h = hall({ fog: true, points: 0 });
  // Every monster hunted once before the islands were split: all lift in one go.
  for (let em = 1; em < 120; em++) h.cpu.setU16(SLAIN + em * 2, 1);
  h.open();
  h.press(CROSS);
  const before = h.sounds.length;
  for (let k = 0; k < 40; k++) h.frame();
  assert.equal(h.sounds.length, before + 1, "one sound for them all");
  assert.equal(h.chosen(), "Bulldrome Stand", "the first: Bulldrome's");
  for (const r of ["Bulldrome", "Cephadrome", "Ukanlos"]) assert.equal(lifted(h.cpu, r), 1, r);
});

test("the Bestiary's lifted fog is forgotten once: its place is Bulldrome's island now", () => {
  const SPLIT = saved("bestiary_split");
  const h = hall({ fog: true });
  assert.equal(h.cpu.u8(SPLIT), 1, "a new save: nothing to forget");
  h.cpu.setU8(SPLIT, 0);
  h.cpu.setU16(REGIONS_SEEN, 0b110); // the Bestiary's and the Chart Room's fog lifted
  h.init();
  assert.equal(h.cpu.u16(REGIONS_SEEN), 0b100, "the Bestiary's place forgotten, the rest kept");
  assert.equal(h.cpu.u8(SPLIT), 1);
  h.cpu.setU16(REGIONS_SEEN, 0b110);
  h.init();
  assert.equal(h.cpu.u16(REGIONS_SEEN), 0b110, "once only");
});

test("L and R zoom out and in, the chart drawn plainer zoomed out and within the fill budget", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  const seals = () => h.icons.filter(([, , y]) => y! < 190).length;
  const full = seals();
  let most = 0;
  const frames = (n: number) => {
    // An icon counts as 4 fills (blob/perks.c, ICON_FILLS).
    for (let k = 0; k < n; k++)
      (h.frame(), (most = Math.max(most, h.fills.length + 4 * h.icons.length)));
  };
  h.press(L);
  frames(6);
  const half = seals();
  assert.ok(half > full, `more seals at half size: ${full} to ${half}`);
  assert.equal(h.shown().at(-1), HEADER, "on the Guild Hall still: no panel");
  h.press(L);
  frames(6);
  assert.equal(seals(), 0, "a quarter: the seals are dots, no icons");
  h.press(L);
  h.press(L);
  frames(6);
  assert.equal(seals(), 0, "an eighth, and no further");
  // North over the Bestiary, the chart's busiest, and back in through each size: nothing is cut
  // by the budget (2,500 fills a frame).
  h.tilt(128, 0);
  frames(20);
  h.tilt();
  for (const step of [R, R, R]) (h.press(step), frames(6));
  assert.ok(most < 2500, `at most ${most} fills`);
  assert.ok(seals() > 0, "back at full size");
});

test("the chart's ruled lines stay 24 pixels apart at every zoom", () => {
  const h = hall();
  h.open();
  h.press(CROSS);
  const rules = () =>
    h.fills
      .filter(
        ([, y, w, hh, r, g, b]) =>
          w === 1 && hh === 233 && y === 32 && r === 0x82 && g === 0xc3 && b === 0xdc,
      )
      .map(([x]) => x!);
  const gaps = (xs: number[]) => xs.slice(1).map((x, i) => x - xs[i]!);
  for (let zoom = 0; zoom < 4; zoom++) {
    for (let k = 0; k < 30; k++) h.frame();
    const xs = rules();
    assert.ok(xs.length > 5, `zoom step ${zoom}: ${xs.length} lines`);
    for (const gap of gaps(xs)) assert.equal(gap, 24, `zoom step ${zoom}: lines ${gap} apart`);
    h.press(L);
  }
});

test("the design board's ruled lines stay put wherever the chart was left", () => {
  const h = hall({ board: true, points: 100000 });
  const rules = () =>
    h.fills
      .filter(
        ([, y, w, hh, r, g, b]) =>
          w === 1 && hh === 233 && y === 32 && r === 0x82 && g === 0xc3 && b === 0xdc,
      )
      .map(([x]) => x);
  h.open();
  h.press(CROSS);
  const before = rules();
  assert.ok(before.length > 10);
  h.press(CROSS); // on to the chart
  h.tilt(255, 200);
  for (let k = 0; k < 20; k++) h.frame();
  h.tilt();
  h.press(0x100);
  for (let k = 0; k < 10; k++) h.frame();
  h.press(CIRCLE);
  h.frame(0, false);
  h.open();
  h.press(CROSS);
  assert.deepEqual(rules(), before);
});

test("the design board: the seals, the gates' marks, and a page of fills; × goes on to the chart", () => {
  const h = hall({ board: true, points: 100000 });
  h.open();
  h.press(CROSS);
  assert.deepEqual(h.windows, [
    [6, 4, 468, 24],
    [8, 194, 464, 74],
  ]);
  const s = h.shown();
  assert.equal(s[0], "Seals");
  assert.equal(s[1], "Left and right turn the page  1 of 3");
  assert.deepEqual(s.slice(2, 5), ["Owned", "Open", "Locked"]);
  assert.ok(s.some((l) => /^Keystone \d+ fills$/.test(l)));
  assert.equal(s.at(-1), " The chart");
  assert.deepEqual(
    h.icons.map(([item, , , , alpha]) => [item, alpha]),
    [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x60, 0x60, 0x60].map((a) => [863, a]),
    "three seals a state, the Map's icon faint on the locked",
  );
  const within = () =>
    h.fills.every(([x, y, w, hh]) => x! >= 6 && y! >= 4 && x! + w! <= 474 && y! + hh! <= 268);
  assert.ok(within());

  // The gates' marks, a kind a column (the secret's without an icon), on open and locked seals.
  h.press(RIGHT);
  assert.equal(h.shown()[1], "Left and right turn the page  2 of 3");
  assert.deepEqual(h.shown().slice(2, 7), ["Rank", "Village", "Deposit", "Milestone", "Secret"]);
  assert.deepEqual(h.shown().slice(7, 9), ["Open", "Locked"]);
  assert.equal(h.icons.length, 8);
  assert.ok(within());

  // The fill page, △ adding fills.
  h.press(RIGHT);
  assert.equal(h.shown()[1], "Left and right turn the page  3 of 3");
  assert.match(h.shown().at(-2)!, /^500 fills and the sheet's \d+$/);
  const small = () => h.fills.filter(([, , w, hh]) => w === 2 && hh === 2).length;
  assert.equal(small(), 500);
  h.press(TRIANGLE);
  assert.equal(small(), 750);
  for (let k = 0; k < 20; k++) h.press(TRIANGLE);
  assert.equal(small(), 3500, "no further: 3,750 crashed the game");
  assert.ok(within());
  h.press(CROSS);
  assert.equal(h.shown()[0], "Seals", "no chart from the fill page");

  h.press(LEFT);
  h.press(LEFT);
  h.press(CROSS);
  assert.equal(h.shown()[0], "Guild Perks");
  // On the board's disc every perk is for sale, those not in yet too, to see the wax, and the
  // gates' progress is made up: HR 4, 120 Paintballs in the box.
  goTo(h, "Field Pouch");
  assert.deepEqual(
    h.shown().slice(-4, -2),
    ["Field Pouch", "HR 1  500 GP"],
    "chips: its gate, met",
  );
  h.press(CROSS);
  assert.deepEqual(h.perks(), ["Field Pouch"]);
  goTo(h, "Fresh Paint", "Field Pouch");
  h.press(CROSS);
  assert.deepEqual(h.perks(), ["Field Pouch", "Fresh Paint"]);
  assert.equal(h.points(), 98000);

  // Lasting Paint wants 99 Paintballs: the deposit slip first; back or No closes it, Yes pays.
  goTo(h, "Lasting Paint", "Fresh Paint");
  assert.equal(h.shown().at(-3), "HR 4     120/99  39,000 GP", "the item's icon in the gap");
  assert.ok(h.icons.some(([item]) => item === 64));
  h.press(CROSS);
  assert.ok(h.shown().includes("Deposit"));
  assert.ok(h.shown().includes("99 Paintball and 39,000 GP"));
  assert.ok(h.shown().includes("Item Box 120, leaving 21"));
  assert.ok(runsClosed(h.raw()), h.raw().join(" | "));
  assert.equal(h.perks().length, 2, "not yet");
  h.press(SELECT);
  assert.ok(h.shown().includes("Deposit"), "the islands don't open over the question");
  assert.ok(!h.shown().includes(HEADER) && !h.shown().some((line) => line.endsWith(" Buy")));
  assert.equal(h.press(CIRCLE), 2, "back closes the slip, not the talk");
  assert.ok(!h.shown().includes("Deposit"));
  assert.equal(h.sounds.at(-1), SOUND_BACK);
  h.press(CROSS);
  h.sounds.length = 0;
  h.press(CROSS);
  assert.deepEqual(h.sounds, [SOUND_BACK]);
  assert.equal(h.perks().length, 2, "on No: pressed twice, nothing is paid");
  assert.ok(!h.shown().includes("Deposit"));
  h.press(CROSS);
  h.press(LEFT);
  h.press(CROSS);
  assert.deepEqual(h.perks(), ["Field Pouch", "Fresh Paint", "Lasting Paint"]);
  assert.equal(h.points(), 59000);
  assert.equal(h.shown().at(-1), " Refund 39,000 GP, not the deposit");
  // Refunded: its price back, not the deposit; the next deposit wants more than is left.
  h.press(TRIANGLE);
  assert.equal(h.points(), 98000);
  h.press(CROSS);
  assert.equal(h.perks().length, 2, "21 left: refused");
  assert.deepEqual(h.sounds.slice(-1), [21]);
});

test("Poogie's Pen: its perks open by Bonded, and need Poogie's luck", () => {
  const toPen = (h: ReturnType<typeof hall>) => {
    h.open();
    h.press(CROSS);
    goTo(h, "Poogie's Pen");
  };
  const h = hall({ poogie: true, points: 1000000 });
  toPen(h);
  assert.deepEqual(h.shown().slice(3, 6), [
    "Poogie's Pen",
    "Bonded 0/20  1,000 GP",
    "Poogie's lucky draws roll one more time.",
  ]);
  h.cpu.setU16(BONDED, 19);
  h.press(CROSS);
  assert.ok(!h.perks().includes("Poogie's Pen"), "19 isn't enough");
  h.cpu.setU16(BONDED, 20);
  h.press(CROSS);
  assert.ok(h.perks().includes("Poogie's Pen"));
  assert.deepEqual(h.shown().slice(1, 5), [
    "Guild Points 999,000",
    HEADER,
    "Poogie's Pen",
    "Owned",
  ]);

  const without = hall({ points: 1000000 });
  toPen(without);
  assert.deepEqual(without.shown().slice(3, 5), ["Poogie's Pen", "Bonded 0/20  Not in yet"]);
});

test("the Pact island: there only with Hunter's Pact, its perks gated by pact marks and jackpots", () => {
  const terms = NAMES.indexOf("Your Terms");
  assert.equal(route(terms, { pact: false }), null, "no way there without it");
  const hidden = hall({ points: 1000000 });
  hidden.open();
  hidden.press(CROSS);
  for (const button of route(terms, { pact: true })!) {
    hidden.press(button);
    assert.ok(!pactPerk(NAMES.indexOf(hidden.chosen() ?? "Guild Hall")), hidden.chosen());
    assert.ok(!hidden.icons.some(([item]) => item === 902), "Hunter's Pact's seal");
  }
  assert.equal(hidden.pactPerks(), 0);

  const h = hall({ points: 1000000, pact: true });
  h.open();
  h.press(CROSS);
  for (const button of route(at("Hunter's Pact"), { pact: true })!) h.press(button);
  assert.equal(h.chosen(), "Hunter's Pact");
  assert.equal(h.shown().at(-3), "500 GP", "no gate");
  h.press(CROSS);
  assert.equal(h.pactPerks(), 1);
  // Lucky Star: 10 marks.
  goTo(h, "Lucky Star", "Hunter's Pact", true);
  assert.match(h.shown().at(-3)!, /^Pact marks 0\/10  /);
  h.press(CROSS);
  assert.deepEqual(h.sounds.at(-1), 21, "not yet");
  h.cpu.setU16(PACT_MARKS, 10);
  h.press(CROSS);
  assert.ok(h.perks().includes("Lucky Star"));
  assert.equal(h.pactPerks(), 0b11);
  // Four-Leaf: marks and jackpots kept.
  goTo(h, "Four-Leaf", "Lucky Star", true);
  h.cpu.setU16(PACT_MARKS, 200);
  h.press(0);
  assert.match(h.shown().join(" | "), /Jackpots kept 0\/3/);
  h.press(CROSS);
  assert.ok(!h.perks().includes("Four-Leaf"));
  h.cpu.setU16(PACT_JACKPOTS, 3);
  h.press(CROSS);
  assert.ok(h.perks().includes("Four-Leaf"));
  assert.equal(h.pactPerks(), 0b111);
});

test("Iron Skull and Wyvern Skull are bought and refunded as their own save bits", () => {
  // `struct rf_save_data`'s stun_perks (blob/rf.h).
  const bits = (h: ReturnType<typeof hall>) => h.cpu.u8(saved("stun_perks"));
  const h = hall();
  h.open();
  h.press(CROSS);
  goTo(h, "Iron Skull");
  h.press(CROSS);
  assert.equal(bits(h), 1, "for sale on a disc with the dizzy checks");
  assert.equal(h.points(), 2000);

  // The design board's disc meets Iron Skull's HR gate.
  const g = hall({ board: true, points: 100000 });
  g.open();
  g.press(CROSS);
  g.press(LEFT);
  g.press(CROSS);
  goTo(g, "Iron Skull");
  g.press(CROSS);
  goTo(g, "Wyvern Skull", "Iron Skull");
  g.press(CROSS);
  assert.equal(bits(g), 3);
  assert.equal(g.points(), 72000);
  g.press(TRIANGLE);
  assert.equal(bits(g), 1);
  assert.equal(g.points(), 97000);
});

test("the pouch perks are their own save bits; a refund waits for its 8 slots to be empty", () => {
  // `struct rf_save_data`'s pouch_perks, and the live pouch whose slots 24 on they add (blob/rf.h).
  const bits = (h: ReturnType<typeof hall>) => h.cpu.u8(saved("pouch_perks"));
  const W = saved("pouch");
  // On a normal disc they're in only where the pouch's code is.
  for (const pouch of [false, true]) {
    const h = hall({ pouch });
    h.open();
    h.press(CROSS);
    h.own("Tool Belt");
    goTo(h, "Belt Pouch");
    assert.equal(
      h.shown().some((l) => l.includes("Not in yet")),
      !pouch,
      pouch ? "in with the pouch's code" : "not in without it",
    );
  }

  const g = hall({ board: true, points: 100000, pouch: true });
  g.open();
  g.press(CROSS);
  g.press(LEFT);
  g.press(CROSS);
  g.own("Tool Belt");
  goTo(g, "Belt Pouch");
  g.press(CROSS);
  goTo(g, "Field Satchel", "Belt Pouch");
  g.press(CROSS);
  assert.equal(bits(g), 3);
  assert.equal(g.points(), 55000);
  // Something in slot 39, the last of the 8 Field Satchel added (32 to 39): its refund waits.
  g.cpu.setU16(W + 39 * 4, 7);
  g.cpu.setU16(W + 39 * 4 + 2, 1);
  g.press(TRIANGLE);
  assert.equal(bits(g), 3, "kept while its slots hold something");
  assert.ok(
    g.shown().some((l) => l.includes("Empty its 8 slots to refund")),
    "the panel says why",
  );
  g.cpu.setU16(W + 39 * 4, 0);
  g.cpu.setU16(W + 39 * 4 + 2, 0);
  // Slot 24 is Belt Pouch's, not Field Satchel's: that refund goes ahead.
  g.cpu.setU16(W + 24 * 4, 7);
  g.cpu.setU16(W + 24 * 4 + 2, 1);
  g.press(TRIANGLE);
  assert.equal(bits(g), 1);
  assert.equal(g.points(), 94000);
  goTo(g, "Belt Pouch", "Field Satchel");
  g.press(TRIANGLE);
  assert.equal(bits(g), 1, "Belt Pouch's slot 24 holds something");
});

test("the climate Natives are on sale when their checks were found, and not otherwise", () => {
  const natives = ["Desert Native", "Volcano Native", "Snowy Mountains Native"];
  for (const climate of [true, false]) {
    const h = hall({ points: 1000000, climate });
    h.open();
    h.press(CROSS);
    h.own("Desert Acclimation", "Volcano Acclimation", "Snowy Mountains Acclimation");
    let from = "Guild Hall";
    for (const name of natives) {
      goTo(h, name, from);
      const notIn = h.shown().some((l) => l.includes("Not in yet"));
      assert.equal(notIn, !climate, `${name}, found ${climate}: Not in yet`);
      const buy = h.shown().some((l) => l.includes(" Buy"));
      assert.equal(buy, climate, `${name}, found ${climate}: Buy`);
      h.press(CROSS);
      assert.ok(!h.perks().includes(name), `${name}: its 50 quests aren't done, so not bought`);
      from = name;
    }
  }
});

test("without the pouch's code a pouch perk owned refunds, whatever its old slots hold", () => {
  const W = saved("pouch");
  const h = hall({ pouch: false });
  h.open();
  h.press(CROSS);
  h.own("Tool Belt");
  h.cpu.setU8(saved("pouch_perks"), 1); // bought on a build with the pouch's code
  // Saved there in slot 24: no pouch slot here, so nothing in game could empty it.
  h.cpu.setU16(W + 24 * 4, 7);
  h.cpu.setU16(W + 24 * 4 + 2, 1);
  goTo(h, "Belt Pouch");
  assert.ok(!h.shown().some((l) => l.includes("Empty its 8 slots to refund")));
  h.press(TRIANGLE);
  assert.equal(h.cpu.u8(saved("pouch_perks")), 0, "refunded");
});

test("every perk's effect fits the panel's one line", () => {
  // From x 22 to the window's edge at 472, 7 pixels a column (`tree` in blob/perks.c).
  const columns = 64;
  const source = readFileSync(new URL("../blob/perks-chart.h", import.meta.url), "utf8");
  const long = [...source.matchAll(/^ {4}\{"([^"]+)", "((?:[^"\\]|\\.)*)"/gm)]
    .filter((m) => m[2]!.length > columns)
    .map((m) => `${m[1]}: ${m[2]!.length}`);
  assert.deepEqual(long, []);
});
