import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { FIRST_CALL_SITE, findHitSite } from "../src/patches/game-hooks.js";
import {
  AUTO_RELOAD_CHECK,
  CHECK_CALL,
  findPrimer,
  primerObjects,
  SCROLL_INDEX,
} from "../src/patches/primer.js";
import { jalTo } from "../src/patches/mips.js";
import { bootBlob, elfWith, GAME_TASK, HUD, HUNTER, overlayWith, SAVE } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const HAS_SKILL = 0x088d6a1c;
const SCROLL = 0x088d8000;
const COATING_OF = 0x09b66000;
const VTABLE = 0x09a12500;
const MONSTER = 0x090bdfd0;
const OTHER_MONSTER = 0x090c5940;
const FRIEND = 0x090b8000;
const HIT = 0x09a12100;
const LOAD = 0x09a12180; // struct rf_load
const ATTACK = 0x09a12200;
const BOX = 0x09a12300;
const LIVE_POUCH = SAVE + 0x6aea6;
const FIELD = {
  kind: 0x1e9,
  type: 0x1e8,
  index: 0x1e6,
  chosen: 0x686,
  loaded: 0x5f6,
  coating: 0x55c,
  flags: 0x614,
};
const [POWER, POISON, PARALYSIS, SLEEP, PAINT] = [1, 2, 3, 4, 6];
const NONE = 0xff;
/** The status flag a coating's attack has, the counter it goes on and the threshold. */
const STATUS = {
  [POISON]: { flag: 2, counter: 0x390, most: 0x450 },
  [PARALYSIS]: { flag: 4, counter: 0x392, most: 0x456 },
  [SLEEP]: { flag: 1, counter: 0x38c, most: 0x444 },
} as Record<number, { flag: number; counter: number; most: number }>;
const LASTS = 1660;
const CHUNKS = 0x09bb89b0;
const [KUTKU, BULLFANGO] = [6, 5];

/** A bow hunter with Power, Poison and Paint Coatings in slots 0, 1 and 2, Power loaded. */
function setup() {
  const site = FIRST_CALL_SITE;
  const g = bootBlob({
    objects: primerObjects(),
    externs: {
      rf_em_chunks: CHUNKS,
      rf_primer_scroll: SCROLL,
      rf_primer_scroll_site: site,
      rf_primer_start_site: site + 1,
    },
    hooks: {
      calls: [
        { call: SCROLL + 0x120, target: HAS_SKILL },
        { call: 0x09a65924, target: HAS_SKILL },
        { call: 0x09a65a00, target: HAS_SKILL },
      ],
    },
  });
  const { cpu } = g;
  cpu.setU8(CHUNKS + KUTKU * 0x1d0 + 0x14f, 3); // a large monster's stat set
  cpu.setU32(HUD + 0x530, HUNTER);
  [HUNTER, FRIEND].forEach((h, k) => {
    cpu.setU8(h + FIELD.kind, 0);
    cpu.setU8(h + FIELD.type, 10);
    cpu.setU16(h + FIELD.index, k);
    cpu.setU8(h + FIELD.loaded, NONE);
    cpu.setU16(h + FIELD.chosen, NONE);
  });
  [130, 131, 135].forEach((item, k) => {
    cpu.setU16(LIVE_POUCH + k * 4, item);
    cpu.setU16(LIVE_POUCH + k * 4 + 2, 20);
  });
  for (const past of [24, 32]) cpu.setU32(LIVE_POUCH + past * 4, 0x00ff0080); // No Coating, past the pouch
  for (const m of [MONSTER, OTHER_MONSTER]) {
    cpu.setU8(m + 0x1e9, 1);
    cpu.setU8(m + 0x1e8, KUTKU);
    cpu.setU8(m + 0x6db, 1);
    cpu.setU16(m + 0x2e4, 1000);
    for (const { most } of Object.values(STATUS)) cpu.setU16(m + most, 150);
  }
  cpu.setU32(ATTACK, VTABLE);
  cpu.setU32(VTABLE + 0x18, COATING_OF);
  cpu.setU8(ATTACK + 0x2a, 10);
  let coating = 0;
  cpu.native.set(COATING_OF, (c) => {
    assert.equal(c.reg[4]! >>> 0, ATTACK);
    return coating;
  });
  /** has_skill's own answer: no Auto-Reload. */
  cpu.native.set(HAS_SKILL, () => 0);
  const check = (k: number, hunter = HUNTER) => cpu.call(g.hooks!.calls[k]!, [hunter, 0xd9]);
  /** The game's scroll: sets what's chosen, asks for Auto-Reload and loads or empties. */
  const scroll = (hunter = HUNTER) => {
    const slot = cpu.u16(hunter + FIELD.chosen);
    const item = cpu.u16(LIVE_POUCH + slot * 4);
    cpu.setU8(hunter + FIELD.coating, item - 129);
    cpu.setU8(hunter + FIELD.loaded, check(0, hunter) === 1 ? slot : NONE);
    return 0;
  };
  const scrolled: number[] = [];
  g.init();
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) cpu.call(g.symbol("rf_hook0"), [HUD]);
  };
  const choose = (slot: number) => {
    cpu.setU16(HUNTER + FIELD.chosen, slot);
    scroll();
  };
  const load = (slot: number) => {
    choose(slot);
    cpu.setU8(HUNTER + FIELD.loaded, slot);
    frames();
  };
  load(0);
  /** A hit with `c` on `part`; what it builds of that status, the game's own share included. */
  const hit = (
    c: number,
    { part = 1, monster = MONSTER, hunter = HUNTER, elsewhere = false, flags = -1 } = {},
  ) => {
    coating = c;
    const s = STATUS[c];
    cpu.setU16(ATTACK + 0x28, flags >= 0 ? flags : (s?.flag ?? 0));
    cpu.setU16(BOX + 6, part);
    if (c === PAINT && !elsewhere) cpu.setU8(monster + 0x3d0, 1); // the hit function's, before
    if (s) cpu.setU16(monster + s.counter, elsewhere ? 0 : 10);
    const one = 0x3f800000;
    [monster, ATTACK, hunter, BOX, 0, 5, 0, 0, 0, one, one, 0].forEach((v, k) =>
      cpu.setU32(HIT + k * 4, v),
    );
    cpu.call(g.symbol(elsewhere ? "rf_hook16" : "rf_hook7"), [HIT]);
    return s ? cpu.u16(monster + s.counter) : 0;
  };
  /** The quest loader's call, which no frame of a quest comes before: the last quest's had stopped. */
  const anotherQuest = () => cpu.call(g.symbol("rf_hook3"), [LOAD]);
  const primed = () => cpu.call(g.symbol("rf_primed"), [HIT]);
  // The blob's own call of the scroll is only counted: what the game's does with it is seen in game.
  cpu.native.set(SCROLL, (c) => {
    const h = c.reg[4]! >>> 0;
    scrolled.push(h);
    return 0;
  });
  return { ...g, cpu, frames, hit, anotherQuest, primed, choose, load, check, scroll, scrolled };
}

test("status coatings on the painted part build a third more, whichever they are", () => {
  for (const c of [POISON, PARALYSIS, SLEEP]) {
    const w = setup();
    assert.equal(w.hit(c), 10, "nothing painted");
    w.hit(PAINT);
    assert.equal(w.hit(c, { part: 2 }), 10, "another part");
    assert.equal(w.hit(c, { monster: OTHER_MONSTER }), 10, "another monster");
    assert.equal(w.hit(c), 13);
    assert.ok(w.primed());
    assert.equal(w.hit(c, { part: 2 }), 10);
    assert.ok(!w.primed());
    assert.equal(w.hit(c, { hunter: FRIEND }), 13, "a friend's, and it isn't used up");
  }
});

test("a third is to the nearest point", () => {
  const w = setup();
  w.hit(PAINT);
  for (const [status, more] of [
    [1, 0],
    [2, 1],
    [5, 2],
    [6, 2],
    [9, 3],
  ] as const) {
    w.cpu.setU8(ATTACK + 0x2a, status);
    assert.equal(w.hit(POISON), 10 + more, `of ${status}`);
  }
});

test("the mark lasts as long as 20 level 2 volleys, from the last paint there", () => {
  const w = setup();
  w.hit(PAINT);
  w.frames(LASTS - 1);
  assert.equal(w.hit(POISON), 13);
  w.hit(PAINT);
  w.frames(LASTS - 1);
  assert.equal(w.hit(POISON), 13, "painted again");
  w.frames(1);
  assert.equal(w.hit(POISON), 10);
});

test("painting the same part again leaves its splat as it is; another part's is a new one", () => {
  const w = setup();
  const out = SAVE + 0x6c000;
  const seed = () => {
    assert.ok(w.cpu.call(w.symbol("rf_primer_mark"), [MONSTER, out, out + 4, out + 8]));
    return w.cpu.u32(out + 4);
  };
  w.hit(PAINT);
  const first = seed();
  w.hit(PAINT);
  assert.equal(seed(), first);
  w.hit(PAINT, { part: 3 });
  assert.notEqual(seed(), first);
});

test("where the painter stood is told only while the monster is still about there", () => {
  const w = setup();
  const out = SAVE + 0x6c000;
  const from = () => {
    assert.ok(w.cpu.call(w.symbol("rf_primer_mark"), [MONSTER, out, out + 4, out + 8]));
    return w.cpu.u32(out + 8);
  };
  w.hit(PAINT);
  w.frames(2);
  assert.notEqual(from(), 0);
  w.frames(30);
  assert.equal(from(), 0);
});

test("a monster has one mark, where the last paint landed", () => {
  const w = setup();
  w.hit(PAINT, { part: 1 });
  w.hit(PAINT, { part: 3 });
  assert.equal(w.hit(POISON, { part: 1 }), 10);
  assert.equal(w.hit(POISON, { part: 3 }), 13);
});

test("Power Coating, a status the monster takes none of now and other weapons get nothing of it", () => {
  const w = setup();
  const { cpu } = w;
  w.hit(PAINT);
  w.hit(POWER);
  cpu.setU16(MONSTER + STATUS[POISON]!.most, 0); // immune
  assert.equal(w.hit(POISON), 10);
  cpu.setU8(MONSTER + 0x522, 8); // paralysed
  assert.equal(w.hit(PARALYSIS), 10);
  cpu.setU8(MONSTER + 0x522, 0);
  cpu.setU8(MONSTER + 0x4c0, 5); // statuses paused
  assert.equal(w.hit(SLEEP), 10);
  cpu.setU8(MONSTER + 0x4c0, 0);
  cpu.setU8(HUNTER + FIELD.type, 4); // a poison Sword and Shield
  assert.equal(w.hit(POISON), 10);
  cpu.setU8(HUNTER + FIELD.type, 10);
  assert.equal(w.hit(SLEEP, { hunter: 0 }), 10, "a bomb's blast");
  assert.equal(w.hit(SLEEP), 13, "it was there all along");
});

test("the mark goes as the paint wears off, the monster dies or another quest loads", () => {
  for (const end of [
    (w: ReturnType<typeof setup>) => w.cpu.setU8(MONSTER + 0x3d0, 0),
    (w: ReturnType<typeof setup>) => w.cpu.setU16(MONSTER + 0x2e4, 0),
    (w: ReturnType<typeof setup>) => w.anotherQuest(),
  ]) {
    const w = setup();
    w.hit(PAINT);
    end(w);
    w.frames();
    w.cpu.setU16(MONSTER + 0x2e4, 1000);
    assert.equal(w.hit(POISON), 10);
  }
});

test("another quest's paint puts back no coating of the last one's", () => {
  const w = setup();
  w.load(0);
  w.load(2);
  w.anotherQuest(); // which starts on the paint
  w.frames(3);
  w.hit(PAINT);
  w.frames(3);
  assert.deepEqual(w.scrolled, []);
});

test("where another console runs the monster, the same hits are primed and nothing is written", () => {
  const w = setup();
  w.cpu.setU8(MONSTER + 0x6db, 0);
  w.hit(PAINT, { elsewhere: true });
  w.frames(30);
  assert.equal(w.hit(POISON, { elsewhere: true }), 0);
  assert.ok(w.primed());
  w.frames(LASTS);
  w.hit(POISON, { elsewhere: true });
  assert.ok(!w.primed());
});

test("Paint Coating loads as it's chosen, and as a quest starts on it; the others don't", () => {
  const w = setup();
  w.choose(1);
  assert.equal(w.cpu.u8(HUNTER + FIELD.loaded), NONE);
  w.choose(2);
  assert.equal(w.cpu.u8(HUNTER + FIELD.loaded), 2);
  assert.equal(w.check(1), 1, "the quest start's check");
  assert.equal(w.check(2), 0, "anyone else's question");
  w.cpu.setU8(FRIEND + FIELD.coating, PAINT);
  assert.equal(w.check(0, FRIEND), 0, "another hunter's");
});

test("once the paint has marked a monster, the coating loaded before it goes back in", () => {
  const w = setup();
  const { cpu } = w;
  w.load(2);
  w.frames(10);
  assert.deepEqual(w.scrolled, [], "nothing before it hits");
  w.hit(PAINT);
  w.frames();
  assert.deepEqual(w.scrolled, [HUNTER]);
  assert.equal(cpu.u16(HUNTER + FIELD.chosen), 0, "Power's slot");
});

/** The last Paint Coating shot, as the game leaves the hunter, and some frames of its flight. */
function shootLast(w: ReturnType<typeof setup>, noCoating = 24) {
  w.cpu.setU32(LIVE_POUCH + 8, 0);
  w.cpu.setU16(HUNTER + FIELD.chosen, noCoating);
  w.cpu.setU8(HUNTER + FIELD.loaded, NONE);
  w.cpu.setU8(HUNTER + FIELD.coating, 0);
  w.frames(3);
}

test("the coating goes back in only where that's what the hunter would want", () => {
  const cases: [string, (w: ReturnType<typeof setup>) => void, number][] = [
    ["a friend's paint", (w) => w.hit(PAINT, { hunter: FRIEND }), 0],
    ["a small monster", (w) => (w.cpu.setU8(MONSTER + 0x1e8, BULLFANGO), w.hit(PAINT)), 0],
    ["a Comrade", (w) => (w.cpu.setU8(MONSTER + 0x1e9, 0), w.hit(PAINT)), 0],
    ["none of it left", (w) => (w.cpu.setU16(LIVE_POUCH + 2, 0), w.hit(PAINT)), 0],
    ["another chosen since", (w) => (w.hit(PAINT), w.choose(1)), 0],
    [
      "the paint's last one used",
      (w) => {
        shootLast(w);
        w.hit(PAINT);
      },
      1,
    ],
    [
      "the last one used, from a pouch of 32 slots",
      (w) => {
        shootLast(w, 32);
        w.hit(PAINT);
      },
      1,
    ],
    [
      "another chosen while the last one flies",
      (w) => {
        shootLast(w);
        w.choose(1);
        w.frames(3);
        w.hit(PAINT);
      },
      0,
    ],
    [
      "another chosen with L held since before the last one was shot",
      (w) => {
        w.cpu.setU32(HUNTER + FIELD.flags, 1);
        shootLast(w);
        w.choose(1);
        w.frames(3);
        w.cpu.setU32(HUNTER + FIELD.flags, 0);
        w.hit(PAINT);
      },
      0,
    ],
    ["the usual", (w) => w.hit(PAINT), 1],
  ];
  for (const [name, act, times] of cases) {
    const w = setup();
    w.load(2);
    act(w);
    w.frames(3);
    assert.equal(w.scrolled.length, times, name);
  }
});

test("with L held nothing is swapped or remembered until it's let go", () => {
  const w = setup();
  const { cpu } = w;
  cpu.setU32(HUNTER + FIELD.flags, 1);
  w.load(1); // passing Poison on the way, as with Auto-Reload
  w.load(2);
  w.hit(PAINT);
  w.frames(5);
  assert.equal(w.scrolled.length, 0);
  cpu.setU32(HUNTER + FIELD.flags, 0);
  cpu.setU8(HUNTER + 0x688, 1); // the game hasn't settled the choice: it would empty the bow again as it does
  w.frames(5);
  assert.equal(w.scrolled.length, 0);
  cpu.setU8(HUNTER + 0x688, 0);
  w.frames();
  assert.equal(w.scrolled.length, 1);
  assert.equal(cpu.u16(HUNTER + FIELD.chosen), 0, "Power, loaded when they began to choose");
});

test("with nothing loaded before it, the paint stays in", () => {
  const w = setup();
  w.cpu.setU8(HUNTER + FIELD.loaded, NONE);
  w.frames();
  w.load(2);
  w.hit(PAINT);
  w.frames(3);
  assert.equal(w.scrolled.length, 0);
});

test("the finder wants both checks, once each, of one routine", () => {
  const code = (target: number) =>
    AUTO_RELOAD_CHECK.map((w, k) => w ?? (k === 1 ? jalTo(target) : 0x54620026));
  const eboot = (index: number, copies = 1) =>
    elfWith([
      [0x08804400, 0x27bdfff0],
      [0x08804400 + SCROLL_INDEX[0], index],
      ...Array.from(
        { length: copies },
        (_, k) => [0x08804500 + k * 0x40, code(HAS_SKILL)] as const,
      ),
    ]);
  const task = (target = HAS_SKILL) => overlayWith(GAME_TASK, [[GAME_TASK + 0x400, code(target)]]);
  const found = findPrimer(eboot(SCROLL_INDEX[1]), task());
  assert.ok(typeof found !== "string");
  assert.equal(found.scroll, 0x08804400);
  assert.deepEqual(
    found.calls.map(({ call, target }) => [call, target]),
    [
      [0x08804500 + CHECK_CALL, HAS_SKILL],
      [GAME_TASK + 0x400 + CHECK_CALL, HAS_SKILL],
    ],
  );
  assert.equal(typeof findPrimer(eboot(0), task()), "string");
  assert.equal(typeof findPrimer(eboot(SCROLL_INDEX[1], 2), task()), "string");
  assert.equal(typeof findPrimer(eboot(SCROLL_INDEX[1]), task(HAS_SKILL + 4)), "string");
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the coating's checks and the hits are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findPrimer(game.eboot!, game.gameTask);
    assert.ok(typeof found !== "string", String(found));
    if (region === "EU") {
      assert.equal(found.scroll, SCROLL);
      assert.deepEqual(
        found.calls.map((c) => c.call),
        [0x088d8120, 0x09a65924],
      );
    }
    const sub = game.gameSub.ovl;
    assert.notEqual(typeof findHitSite(sub.reader.buf, sub.loadBase), "string");
  });
}
