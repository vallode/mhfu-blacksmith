import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { HUD, SAVE, bootBlob } from "./game.js";
import { perkSaveBit } from "./perks-route.js";

const HUD_UPDATE = 0x0890e120;
const PAD_READ = 0x0890e124;
const HAS_SKILL = 0x088d6a1c;
const HUNTER = 0x09b30000;
const MONSTER = 0x09b40000;
const MONSTER2 = 0x09b50000;
const MANAGER = 0x09b60000;
const MANAGER_GLOBAL = 0x08a62c80;
const CAMERA = 0x09b70000;
const CAMERA_GLOBAL = 0x08a631b0;
const EM_CHUNKS = 0x09b80000;
/** `struct rf_save_data`'s perks (`blob/rf.h`): a bit per perk owned. */
/** The game's pause: 1 its own, 2 stopped (the pact's window, photo mode). */
const PAUSE = SAVE + 0x6af1a;
/** The calls before the tactician track: the talk, the map and the seven Nerve checks. */
const BEFORE = 9;
const TACTICIAN_SITE = FIRST_CALL_SITE + BEFORE;
const HOLD = BEFORE;
const EVADE = BEFORE + 1;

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

const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE,
  rf_perks_tactician_site: TACTICIAN_SITE,
  rf_perks_tactician_calls: 4,
  rf_perks_tactician: 1,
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
  rf_perks_monsters: MANAGER_GLOBAL,
  rf_perks_em_chunks: EM_CHUNKS,
  rf_perks_camera: CAMERA_GLOBAL,
};

/** The blob and its hooks, the monster manager and the hunter set up. */
function world() {
  const g = bootBlob({
    objects: perksObjects(),
    externs: EXTERNS,
    hooks: {
      originals: [
        { hook: HOOK.questFrame, target: HUD_UPDATE },
        { hook: HOOK.pad, target: PAD_READ },
      ],
      calls: [
        // The talk, the map and the seven Nerve calls: not used here.
        ...Array.from({ length: BEFORE }, (_, k) => ({ call: 0x09b90000 + k * 4, target: 0 })),
        { call: 0x09c43268, target: HAS_SKILL },
        { call: 0x09a9dcbc, target: HAS_SKILL },
        { call: 0x09a9f914, target: HAS_SKILL },
        { call: 0x09aa43a4, target: HAS_SKILL },
      ],
    },
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(PAD_READ, () => 1);
  let skillChecks = 0;
  cpu.native.set(HAS_SKILL, () => {
    skillChecks++;
    return 0;
  });

  // The manager, the species table and the renderer's hunter.
  cpu.setU32(MANAGER_GLOBAL, MANAGER);
  cpu.setU32(CAMERA_GLOBAL, CAMERA);
  cpu.setU32(CAMERA + 0xa84, HUNTER);
  cpu.setU16(HUNTER + 0x1e6, 0);
  cpu.setU16(HUNTER + 0x29a, 7);
  // Species 1 is large.
  cpu.setU8(EM_CHUNKS + 0x1d0 + 0x14f, 1);

  g.init(0, SAVE);
  const own = (...names: string[]) => {
    for (const name of names) {
      const k = at(name);
      {
        const b = perkSaveBit(k);
        cpu.setU32(b.at, (cpu.u32(b.at) | b.mask) >>> 0);
      }
    }
  };
  /** A monster in `slot`, active and large and (by default) in the hunter's area. */
  const monster = (
    slot: number,
    m: number,
    { area = 7, hp = 100, flags = 1, species = 1, controlled = 1 } = {},
  ) => {
    cpu.setU32(MANAGER + 0x1220 + slot * 4, m);
    cpu.setU8(m + 0x1e8, species);
    cpu.setU8(m + 0x4, flags);
    cpu.setU16(m + 0x29a, area);
    cpu.setU16(m + 0x2e4, hp);
    cpu.setU8(m + 0x6db, controlled); // whether this console runs it: always, offline
  };
  const frame = () => cpu.call(hooks.stubs[0]!, [HUD]);
  const hit = (site: number, dmg = 0) => {
    cpu.setU16(HUNTER + 0x3b8, dmg);
    return cpu.call(hooks.calls[site]!, [HUNTER, 0x5b]) >>> 0;
  };
  const evade = (site: number) => cpu.call(hooks.calls[site]!, [HUNTER, 0xbc]) >>> 0;
  return {
    cpu,
    hooks,
    own,
    monster,
    frame,
    hit,
    evade,
    skillChecks: () => skillChecks,
  };
}

test("Long Roll answers Evade Distance Up at every evade check", () => {
  const w = world();
  for (const site of [EVADE, EVADE + 1, EVADE + 2]) {
    assert.equal(w.evade(site), 0, "not owned: the game's check");
  }
  assert.equal(w.skillChecks(), 3);
  w.own("Long Roll");
  for (const site of [EVADE, EVADE + 1, EVADE + 2]) {
    assert.equal(w.evade(site), 1, `owned at ${site}`);
  }
  assert.equal(w.skillChecks(), 3, "the game's own check didn't run");
});

test("Hold the Line takes 30% off a hit from a monster after the hunter", () => {
  const w = world();
  w.monster(0, MONSTER);
  w.own("Hold the Line");
  w.cpu.setU8(MONSTER + 0x511, 0);
  assert.equal(w.hit(HOLD, 100), 0, "the game's own has_skill still runs");
  assert.equal(w.cpu.u16(HUNTER + 0x3b8), 70);
  assert.equal(w.skillChecks(), 1);

  // No monster after the hunter: the hit as the game had it.
  w.cpu.setU8(MONSTER + 0x511, 0xff);
  w.cpu.setU8(MONSTER + 0x503, 0);
  w.hit(HOLD, 100);
  assert.equal(w.cpu.u16(HUNTER + 0x3b8), 100);
});

test("Hold the Line leaves other monsters, areas and small monsters alone", () => {
  const w = world();
  w.own("Hold the Line");
  const hit = (m: number, dmg = 100) => {
    w.cpu.setU8(m + 0x511, 0);
    w.cpu.setU8(m + 0x503, 1);
    w.hit(HOLD, dmg);
    return w.cpu.u16(HUNTER + 0x3b8);
  };

  w.monster(0, MONSTER, { area: 8 });
  assert.equal(hit(MONSTER), 100, "another area");

  w.monster(0, MONSTER, { species: 2 });
  w.cpu.setU8(EM_CHUNKS + 2 * 0x1d0 + 0x14f, 0);
  assert.equal(hit(MONSTER), 100, "a small monster");

  w.monster(0, MONSTER, { hp: 0 });
  assert.equal(hit(MONSTER), 100, "a dead monster");
});

test("Provoker sends the area's large monsters at the hunter, then asks for a rage", () => {
  const w = world();
  w.monster(0, MONSTER);
  w.cpu.setU8(MONSTER + 0x511, 0xff);
  // Not owned: untouched.
  w.frame();
  assert.equal(w.cpu.u8(MONSTER + 0x511), 0xff);
  assert.equal(w.cpu.u8(MONSTER + 0x503), 0);
  assert.equal(w.cpu.u32(MONSTER + 0x554), 0);

  w.own("Provoker");
  w.frame();
  assert.equal(w.cpu.u8(MONSTER + 0x511), 0);
  assert.equal(w.cpu.u8(MONSTER + 0x503) & 1, 1);
  assert.equal(w.cpu.u32(MONSTER + 0x554), 9000);
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0, "not at once");

  for (let k = 0; k < 150; k++) w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0x400);
});

test("Provoker writes each hunter's own aggro entry", () => {
  for (let hi = 0; hi < 4; hi++) {
    const w = world();
    w.own("Provoker");
    w.monster(0, MONSTER);
    w.cpu.setU16(HUNTER + 0x1e6, hi);
    for (let k = 0; k < 4; k++) w.cpu.setU32(MONSTER + 0x554 + k * 4, 100 + k);
    w.frame();
    for (let k = 0; k < 4; k++) {
      assert.equal(
        w.cpu.u32(MONSTER + 0x554 + k * 4),
        k === hi ? 9000 : 100 + k,
        `hunter ${hi}, entry ${k}`,
      );
    }
  }
});

test("Provoker leaves monsters in other areas and small monsters alone", () => {
  const w = world();
  w.own("Provoker");
  w.monster(0, MONSTER, { area: 8 });
  w.frame();
  assert.equal(w.cpu.u8(MONSTER + 0x511), 0);
  assert.equal(w.cpu.u8(MONSTER + 0x503), 0);

  w.monster(0, MONSTER, { species: 2 });
  w.cpu.setU8(EM_CHUNKS + 2 * 0x1d0 + 0x14f, 0);
  w.frame();
  assert.equal(w.cpu.u8(MONSTER + 0x511), 0);
  assert.equal(w.cpu.u8(MONSTER + 0x503), 0);
});

test("Provoker leaves a monster another console runs alone, and starts its wait once this one does", () => {
  const w = world();
  w.own("Provoker");
  w.monster(0, MONSTER, { controlled: 0 });
  w.cpu.setU8(MONSTER + 0x511, 2);
  for (let k = 0; k < 200; k++) w.frame();
  assert.equal(w.cpu.u8(MONSTER + 0x511), 2, "the target that console sent");
  assert.equal(w.cpu.u8(MONSTER + 0x503), 0);
  assert.equal(w.cpu.u32(MONSTER + 0x554), 0);
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0, "no rage of its own");

  w.cpu.setU8(MONSTER + 0x6db, 1);
  for (let k = 0; k < 149; k++) w.frame();
  assert.equal(w.cpu.u8(MONSTER + 0x511), 0);
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0, "the full wait");
  w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0x400);
});

test("Provoker waits again after a rage, and doesn't ask for one during it", () => {
  const w = world();
  w.own("Provoker");
  w.monster(0, MONSTER);
  for (let k = 0; k < 150; k++) w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0x400);

  // Enraged: the request is the game's to clear, and the wait starts over.
  w.cpu.setU32(MONSTER + 0x638, 0x20);
  w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0);
  // The rage ends: it goes for the hunter again, and waits the full time.
  w.cpu.setU32(MONSTER + 0x638, 0);
  for (let k = 0; k < 149; k++) w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0, "not yet");
  w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0x400);
});

test("Provoker's wait stands still while the game is paused", () => {
  const w = world();
  w.own("Provoker");
  w.monster(0, MONSTER);
  for (let k = 0; k < 100; k++) w.frame();
  for (const byte of [2, 1]) {
    w.cpu.setU8(PAUSE, byte);
    for (let k = 0; k < 200; k++) w.frame();
  }
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0, "paused");
  w.cpu.setU8(PAUSE, 0);
  for (let k = 0; k < 49; k++) w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0, "not yet");
  w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0x400);
});

test("a new monster in a slot starts Provoker's wait over", () => {
  const w = world();
  w.own("Provoker");
  w.monster(0, MONSTER);
  for (let k = 0; k < 150; k++) w.frame();
  assert.equal(w.cpu.u32(MONSTER + 0x638) & 0x400, 0x400);

  w.monster(0, MONSTER2);
  w.frame();
  assert.equal(w.cpu.u32(MONSTER2 + 0x638) & 0x400, 0, "the new monster waits");
  for (let k = 0; k < 149; k++) w.frame();
  assert.equal(w.cpu.u32(MONSTER2 + 0x638) & 0x400, 0x400);
});
