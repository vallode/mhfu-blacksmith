import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  BUILDER,
  GREETING,
  SITE,
  earlyTigrex,
  earlyTigrexObjects,
  findEarlyTigrex,
} from "../src/patches/early-tigrex.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import {
  GAME_TASK,
  QUEST_CLEARED as CLEARED,
  QUEST_CLEARED_WORDS as CLEARED_WORDS,
  SAVE,
  bootBlob,
  elfWith,
  overlayWith,
} from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

// EU's addresses.
const LOBBY = GAME_TASK;
const GREET = 0x09a87508;
const SITE_AT = 0x09a86594;
const PAGE_TEXT = 0x09a9f420;
const PAGE_KIND = 0x09a9f480;
const GETTER = 0x09a9f3b0;
const VILLAGE = 0x09a89498;
const GUILD = 0x09a89830;
const TOWN_GLOBAL = 0x09b22d70;
const SET = 0x0884fe10;

const SET_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0e213f71, 0x00808021, 0x3044ffff, 0x3403ffff, 0x50830011,
  0x8fbf000c, 0x04810004, 0x3083001f, 0x50600003, 0x3065ffff, 0x2463ffe0, 0x3065ffff, 0x3083ffff,
  0x7c637940, 0x00031880, 0x00702021, 0x24030001, 0x00a32804, 0x8c834428, 0x00651825, 0xac834428,
];
/** The counter's call, EU's words. */
const SITE_WORDS = SITE.map((w, k) =>
  w !== null ? w : [jalTo(GREET), 0, 0, 0, 0x14620321, 0, 0, 0x0e69ee94, 0, 0, 0x54400040][k]!,
);

type Parts = Map<number, number | number[]>;

function lobby(edit: (parts: Parts) => void = () => {}) {
  const parts: Parts = new Map<number, number | number[]>([
    [GREET, [...GREETING]],
    [PAGE_TEXT + 12, 0x9482003e],
    [PAGE_KIND + 8, jalTo(GETTER)],
    [GETTER + 0x34, 0x3c020001],
    [GETTER + 0x40, 0x8c422d8c],
    [SITE_AT, SITE_WORDS],
    [VILLAGE, [...BUILDER]],
    // `li $v1, 10401` in the Village's level → Urgent Quest table.
    [VILLAGE + 0x248, 0x240328a1],
    [GUILD, [...BUILDER]],
  ]);
  edit(parts);
  return overlayWith(LOBBY, parts as never, { size: 0x41000 });
}

function eboot(edit: (parts: Parts) => void = () => {}) {
  const parts: Parts = new Map<number, number | number[]>([
    [SET, SET_WORDS],
    [CLEARED, CLEARED_WORDS],
  ]);
  edit(parts);
  return elfWith(parts as never, { size: 0x50000 });
}

/** `words` with word `k` changed to `v`. */
const changed = (words: readonly number[], k: number, v: number) =>
  words.map((w, n) => (n === k ? v : w));

test("early tigrex: the finder takes her greeting's call and what the blob calls", () => {
  const found = findEarlyTigrex(eboot(), lobby());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, {
    rf_tigrex_town: TOWN_GLOBAL,
    rf_tigrex_build: VILLAGE,
    rf_tigrex_set: SET,
    rf_tigrex_cleared: CLEARED,
  });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target, c.site]),
    [[SITE_AT, GREET, "rf_tigrex_site"]],
  );
});

test("early tigrex: the finder says why not", () => {
  const chief = "this game's Village Chief doesn't match";
  const find = (l = lobby(), e = eboot()) => findEarlyTigrex(e, l);
  // No greeting, or two.
  assert.equal(find(lobby((p) => p.delete(GREET))), chief);
  assert.equal(find(lobby((p) => p.set(GREET + 0x1000, [...GREETING]))), chief);
  // Each offset the blob uses, other than it must be.
  for (const [k, v] of [
    [7, 0x9485003e],
    [9, 0x24900030],
    [15, 0x82240066],
    [25, 0x8208000d],
    [28, 0x8e06000c],
  ] as const) {
    assert.equal(find(lobby((p) => p.set(GREET, changed(GREETING, k, v)))), chief, `word ${k}`);
  }
  // The town not read by `lw $a0` either time, or read from two globals.
  assert.equal(find(lobby((p) => p.set(GREET, changed(GREETING, 6, 0x8c452d70)))), chief);
  assert.equal(find(lobby((p) => p.set(GREET, changed(GREETING, 14, 0x8c452d70)))), chief);
  assert.equal(find(lobby((p) => p.set(GREET, changed(GREETING, 14, 0x8c442d74)))), chief);
  // The page count, the getter's call, the bank.
  assert.equal(find(lobby((p) => p.set(PAGE_TEXT + 12, 0x9482003c))), chief);
  assert.equal(find(lobby((p) => p.set(PAGE_KIND + 8, 0))), chief);
  assert.equal(find(lobby((p) => p.set(GETTER + 0x40, 0x8c422d90))), chief);
  assert.equal(find(lobby((p) => p.set(GETTER + 0x34, 0))), chief);
  // No call of the greeting, two, or one whose words after differ.
  assert.equal(find(lobby((p) => p.delete(SITE_AT))), chief);
  assert.equal(find(lobby((p) => p.set(SITE_AT + 0x100, jalTo(GREET)))), chief);
  assert.equal(find(lobby((p) => p.set(SITE_AT, changed(SITE_WORDS, 9, 0x862208cc)))), chief);
  assert.equal(find(lobby((p) => p.set(SITE_AT, changed(SITE_WORDS, 11, 0x8222006a)))), chief);
  // No builder posting Absolute Power, or two.
  const board = "this game's Village board doesn't match";
  assert.equal(find(lobby((p) => p.delete(VILLAGE + 0x248))), board);
  assert.equal(find(lobby((p) => p.set(GUILD + 0x100, 0x240328a1))), board);
  assert.equal(find(lobby((p) => p.set(VILLAGE, changed(BUILDER, 10, 0xa48008cc)))), board);
  // The EBOOT: not an ELF, no set_cleared(), one without the bit's write, no quest_cleared().
  assert.equal(find(lobby(), Buffer.alloc(0x40)), "the EBOOT isn't an ELF");
  const clear = "this EBOOT's quest clear doesn't match";
  const withEboot = (edit: (parts: Parts) => void) => find(lobby(), eboot(edit));
  assert.equal(
    withEboot((p) => p.delete(SET)),
    clear,
  );
  assert.equal(
    withEboot((p) => p.set(SET, changed(SET_WORDS, 22, 0))),
    clear,
  );
  assert.equal(
    withEboot((p) => p.delete(CLEARED)),
    "this EBOOT's cleared-quest code doesn't match",
  );
  assert.equal(
    withEboot((p) => p.set(CLEARED, changed(CLEARED_WORDS, 12, 0x8c444420))),
    "this EBOOT's cleared-quest code doesn't match",
  );
});

test("early tigrex: on with its option", () => {
  assert.equal(earlyTigrex.on?.({ "quests.earlyTigrex": true } as never), true);
  assert.equal(earlyTigrex.on?.({ "quests.earlyTigrex": false } as never), false);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the Village Chief's greeting is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findEarlyTigrex(game.eboot, game.lobbyTask);
    assert.ok(typeof found !== "string", String(found));
  });
}

// The blob, on a made-up town.
const TOWN = 0x09b00000;
const COUNTER = TOWN + 0x9e5c;
const BANK = 0x09700000;
const MESSAGE = 0x09758000;
const QUEST = 0x09a05000;
const QUEST_FILE_AT = 0x09a10000;
const HUNTED = 1;
const ASKED = 2;
const MESSAGE_AT = 0x2c;
const CHARS = 0x34;
const CHOICE = 0x38;
const PAGE = 0x3c;
const PAGES = 0x3e;
const GREETING_PAGE = 12;
const GREETING_PAGES = 168;

interface Town {
  hunted?: number;
  kind?: number;
  urgent?: number;
  step?: number;
  cleared?: boolean;
  town?: boolean;
}

/** What the finder gives the blob on the made-up game: the same for every town. */
const FOUND = findEarlyTigrex(eboot(), lobby());

function chief(o: Town = {}) {
  const found = FOUND;
  assert.ok(typeof found !== "string");
  const g = bootBlob({
    objects: earlyTigrexObjects(),
    externs: { ...found.externs, rf_tigrex_site: FIRST_CALL_SITE },
    hooks: { calls: found.calls },
  });
  const { cpu } = g;
  g.init();
  cpu.setU8(saved("early_tigrex"), o.hunted ?? HUNTED);
  cpu.setU32(TOWN_GLOBAL, o.town === false ? 0 : TOWN);
  cpu.setU32(TOWN + 0x12d8c, BANK);
  cpu.setU32(TOWN + MESSAGE_AT, MESSAGE);
  cpu.setU16(TOWN + PAGE, GREETING_PAGE);
  cpu.setU16(TOWN + PAGES, GREETING_PAGES);
  cpu.setU8(COUNTER + 0x67, o.step ?? 0);
  cpu.setU8(COUNTER + 0x69, o.kind ?? 0);
  cpu.setU16(COUNTER + 0x8c8, o.urgent ?? 10401);
  const sets: number[][] = [];
  const builds: number[] = [];
  let answered = 0;
  let greetings = 0;
  cpu.native.set(CLEARED, () => {
    assert.equal(g.arg(0), SAVE);
    assert.equal(g.arg(1), 10401);
    return o.cleared ? 1 : 0;
  });
  cpu.native.set(SET, () => {
    sets.push([g.arg(0), g.arg(1)]);
    return 0;
  });
  cpu.native.set(found.externs.rf_tigrex_build!, () => {
    builds.push(g.arg(0));
    return 0;
  });
  cpu.native.set(GREET, () => {
    assert.equal(g.arg(0), COUNTER);
    greetings++;
    const r = answered;
    answered = 0;
    return r;
  });
  /** One frame of her greeting; `answer` the page (its step returning 1). */
  const frame = (answer = false) => {
    answered = answer ? 1 : 0;
    return cpu.call(g.hooks!.calls[0]!, [COUNTER]) >>> 0;
  };
  const page = () => cpu.u16(TOWN + PAGE);
  const pages = () => cpu.u16(TOWN + PAGES);
  const message = () => cpu.u32(TOWN + MESSAGE_AT);
  /** Page `k` of the message in place: its kind and text. */
  const at = (k: number) => {
    const entries = cpu.u32(message() + 4) + BANK;
    return {
      kind: cpu.u32(entries + 8 * k),
      text: cpu.string(entries + cpu.u32(entries + 8 * k + 4)),
    };
  };
  return {
    g,
    cpu,
    frame,
    page,
    pages,
    message,
    at,
    sets,
    builds,
    greetings: () => greetings,
    early: () => cpu.u8(saved("early_tigrex")),
  };
}

test("early tigrex: she asks the first frame of her greeting, with the hunt noted and Absolute Power posted", () => {
  const c = chief();
  assert.equal(c.frame(), 0);
  assert.notEqual(c.message(), MESSAGE);
  assert.equal(c.pages(), 6);
  assert.equal(c.page(), 0);
  assert.equal(c.greetings(), 1, "the game's routine shows her page");
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((k) => c.at(k).kind),
    [2, 2, 2, 1, 2, 2],
    "the fourth a question",
  );
});

test("early tigrex: otherwise her greeting is the game's", () => {
  for (const [why, o] of [
    ["no hunt noted", { hunted: 0 }],
    ["asked already", { hunted: ASKED }],
    ["another counter", { kind: 1 }],
    ["another Urgent Quest", { urgent: 10302 }],
    ["none posted", { urgent: 0 }],
    ["Absolute Power cleared", { cleared: true }],
    ["past her greeting's first frame", { step: 1 }],
    ["no town", { town: false }],
  ] as const) {
    const c = chief(o);
    c.cpu.native.set(GREET, () => 7);
    assert.equal(c.frame(), 7, why);
    assert.equal(c.message(), MESSAGE, why);
    assert.equal(c.page(), GREETING_PAGE, why);
  }
});

test("early tigrex: with no counter her greeting is the game's", () => {
  const c = chief();
  c.cpu.native.set(GREET, () => 7);
  assert.equal(c.cpu.call(c.g.hooks!.calls[0]!, [0]) >>> 0, 7);
  assert.equal(c.message(), MESSAGE);
});

test("early tigrex: her pages go on as each is answered, and Yes counts Absolute Power", () => {
  const c = chief();
  c.frame();
  assert.equal(c.frame(), 0);
  assert.equal(c.page(), 0, "not answered: the page stays");
  c.cpu.setU32(TOWN + CHARS, 40);
  assert.equal(c.frame(true), 0);
  assert.equal(c.page(), 1);
  assert.equal(c.cpu.u32(TOWN + CHARS), 0, "the next page from its start");
  c.frame(true);
  assert.equal(c.page(), 2);
  c.frame(true);
  assert.equal(c.page(), 3);
  assert.deepEqual(c.sets, []);
  c.cpu.setU8(TOWN + CHOICE, 0);
  c.frame(true);
  assert.equal(c.page(), 4, "her Yes reply");
  assert.deepEqual(c.sets, [[SAVE, 10401]]);
  assert.deepEqual(c.builds, [COUNTER], "the board built again");
  assert.equal(c.early(), ASKED);
  // Her reply answered: her greeting back, from its page.
  c.cpu.setU8(TOWN + CHOICE, 1);
  assert.equal(c.frame(true), 0);
  assert.equal(c.message(), MESSAGE);
  assert.equal(c.pages(), GREETING_PAGES);
  assert.equal(c.page(), GREETING_PAGE);
  assert.equal(c.cpu.u8(TOWN + CHOICE), 0);
  // Then the game's, as it was.
  c.cpu.native.set(GREET, () => 1);
  assert.equal(c.frame(), 1);
  assert.equal(c.page(), GREETING_PAGE);
});

test("early tigrex: No leaves Absolute Power, and she doesn't ask again", () => {
  const c = chief();
  c.frame();
  c.frame(true);
  c.frame(true);
  c.frame(true);
  c.cpu.setU8(TOWN + CHOICE, 1);
  c.frame(true);
  assert.equal(c.page(), 5, "her No reply");
  assert.deepEqual(c.sets, []);
  assert.deepEqual(c.builds, []);
  assert.equal(c.early(), ASKED);
  c.frame(true);
  assert.equal(c.message(), MESSAGE);
  // Her next greeting is her own.
  c.cpu.setU8(COUNTER + 0x67, 0);
  c.cpu.native.set(GREET, () => 0);
  c.frame();
  assert.equal(c.message(), MESSAGE);
});

test("early tigrex: her pages fit her window, 22 columns, the question with room for Yes and No", () => {
  const c = chief();
  c.frame();
  for (let k = 0; k < 6; k++) {
    const { kind, text } = c.at(k);
    const lines = text.split("\n");
    assert.ok(lines.length <= (kind === 1 ? 4 : 6), `page ${k}: ${lines.length} lines`);
    for (const line of lines) assert.ok(line.length <= 22, `page ${k}: "${line}"`);
  }
});

function rewards(id: number, slain = 0, captured = 0, start = 0) {
  const c = chief({ hunted: start });
  c.cpu.setU32(QUEST + 0x50, QUEST_FILE_AT);
  c.cpu.setU16(QUEST_FILE_AT + 0x64, id);
  c.cpu.setU16(QUEST + 0x29c + 75 * 2, slain);
  c.cpu.setU16(QUEST + 0x350 + 75 * 2, captured);
  c.g.hook(4, QUEST);
  return c.early();
}

test("early tigrex: Sinking Feeling cleared with its Tigrex slain or captured notes the hunt", () => {
  assert.equal(rewards(10004, 1), HUNTED);
  assert.equal(rewards(10004, 0, 1), HUNTED);
  assert.equal(rewards(10004), 0, "the Popo Tongues delivered, the Tigrex left");
  assert.equal(rewards(10108, 1), 0, "another quest's Tigrex");
  assert.equal(rewards(10004, 1, 0, ASKED), ASKED, "asked already: kept");
  const c = chief({ hunted: 0 });
  c.cpu.setU32(QUEST + 0x50, 0);
  c.g.hook(4, QUEST);
  assert.equal(c.early(), 0, "no quest file");
});
