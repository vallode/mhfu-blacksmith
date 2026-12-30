import assert from "node:assert/strict";
import { test } from "node:test";
import { openDiscImage } from "mhfu-extract/src/container/image.js";
import { loadGame } from "../src/game/load.js";
import { CARDS, CARD_BYTES, KEPT_CARDS } from "../src/patches/guild-card-space.js";
import { prepareHuntLog } from "../src/patches/hunt-log.js";
import { MONSTER_NAME_BYTES, largeMonsterNames } from "../src/patches/hunt-stats.js";
import { BUTTON, HUNTER, QUEST, SAVE } from "./game.js";
import { MONSTER_CHUNK_SIZE, MULTIPLIER_SET_OFFSET } from "mhfu-extract/src/monsters/hitzones.js";
import { CHUNKS, HEADER, KUT_KU, QUEST_ID, SMALL, hunt } from "./hunt-stats-harness.js";
import { realDisc, type Region } from "./real-discs.js";

const TOTALS = SAVE + CARDS + KEPT_CARDS * CARD_BYTES;
const FOLDER = "ms0:/PSP/SAVEDATA/WHSTONE_EU/";
const RECORD = 128;
const LOG = 64;
const CLEARED = 1;
const FAILED = 2;
const ABANDONED = 3;
/** A record's rank, in its flags from bit 1, for a quest file's rank byte other than 2 and 5. */
const LOW = 1;

const stickWithSave = () => new Map([[`${FOLDER}MHP2NDG.BIN`, Buffer.alloc(16)]]);

/** The history file of `files`, as another program would read it: `docs/hunt-stats.md`. */
function history(files: Map<string, Buffer>) {
  const names = [...files.keys()].filter((name) => /\/HUNTS_[0-9A-F]{8}\.BIN$/.test(name));
  assert.equal(names.length, 1, names.join(", "));
  const file = files.get(names[0]!)!;
  assert.equal(file.toString("latin1", 0, 4), "WHH1");
  const header = file.readUInt16LE(4);
  const size = file.readUInt16LE(6);
  const first = file.readUInt32LE(12);
  const last = file.readUInt32LE(16);
  const records = [];
  for (let n = first; n <= last; n++) {
    const r = file.subarray(header + (n - first) * size, header + (n - first + 1) * size);
    if (r.readUInt32LE(0) === n) records.push(r);
  }
  return {
    name: names[0]!,
    file,
    first,
    last,
    records,
    numbers: records.map((r) => r.readUInt32LE(0)),
  };
}

/** Sets how many of a species the party has slain. */
const bag = (t: ReturnType<typeof hunt>, em: number, slain: number) =>
  t.cpu.setU16(QUEST + 0x29c + em * 2, slain);

test("a saved hunt is in the file beside the save: what, when, with what and how it went", () => {
  const t = hunt({ files: stickWithSave() });
  t.cpu.setU8(HUNTER + 0x1e8, 7);
  t.cpu.setU16(HUNTER + 0x4ea, 321);
  t.frames(90);
  t.strike(1000);
  t.strike(200, { type: SMALL });
  t.home();
  assert.equal(t.files.size, 1, "nothing until the game has saved");
  t.save();
  const { file, records } = history(t.files);
  assert.equal(file.length, 2 * RECORD);
  assert.equal(file.toString("utf16le", 20, 30), "Ellis");
  const r = records[0]!;
  assert.equal(r.readUInt32LE(4), Date.UTC(2026, 11, 17, 21, 30, 5) / 1000);
  assert.equal(r.readUInt32LE(8), 20261217);
  assert.equal(r.readUInt16LE(12), QUEST_ID);
  assert.equal(r.readUInt16LE(14), 321);
  assert.deepEqual([...r.subarray(16, 20)], [7, CLEARED, 2, 0]);
  assert.equal(r.readUInt32LE(20), 1500, "the reward");
  assert.equal(r.readUInt32LE(24), 1200, "the party's damage");
  assert.equal(r.readUInt32LE(52), 1200, "the hunter's");
  assert.equal(r.readUInt32LE(60), 200, "to small ones");
  assert.equal(r.readUInt16LE(68), 2, "hits");
  assert.equal(r.readUInt16LE(68 + 28 * 2), 3, "seconds on the quest");
});

test("a cleared quest's monster that was driven off is listed, with none slain or captured", () => {
  const monsters = (r: Buffer) => [...r.subarray(0x24, 0x28)];
  const REPEL = 0x18004;
  const SLAY = 0x201;
  const DELIVER = 2;
  const kept = (
    flags: number,
    id: number,
    { cleared = true, slain = 0, slot = 0, needed = 0 } = {},
  ) => {
    const t = hunt({ files: stickWithSave() });
    t.cpu.setU32(HEADER + 0x6c + slot * 8, flags);
    t.cpu.setU16(HEADER + 0x70 + slot * 8, id);
    t.cpu.setU8(HEADER + 0x6a, needed || slot + 1);
    if (slain) bag(t, id, slain);
    t.frames();
    t.home(cleared);
    t.save();
    const r = history(t.files).records[0]!;
    assert.equal(r[0x1c], slain, "large monsters slain");
    return monsters(r);
  };
  assert.deepEqual(kept(REPEL, KUT_KU), [KUT_KU, 0, 0, 0]);
  assert.deepEqual(kept(SLAY, KUT_KU), [KUT_KU, 0, 0, 0], "a siege the fort stood through");
  assert.deepEqual(kept(REPEL, KUT_KU, { slot: 1 }), [KUT_KU, 0, 0, 0], "the second goal");
  assert.deepEqual(kept(REPEL, KUT_KU, { slain: 1 }), [KUT_KU, 1, 0, 0], "slain: listed once");
  assert.deepEqual(kept(REPEL, KUT_KU, { cleared: false }), [KUT_KU, 0, 0, 0], "never met");
  for (const slot of [0, 1])
    assert.deepEqual(kept(SLAY, KUT_KU, { slot, needed: 3 }), [0, 0, 0, 0], "either goal clears");
  assert.deepEqual(kept(SLAY, KUT_KU, { slot: 1, needed: 1 }), [0, 0, 0, 0], "a goal not needed");
  assert.deepEqual(kept(DELIVER, KUT_KU), [0, 0, 0, 0], "an item with its number");
  assert.deepEqual(kept(SLAY, SMALL), [0, 0, 0, 0], "a small monster");
  assert.deepEqual(kept(REPEL, 0), [0, 0, 0, 0], "no monster");
  assert.deepEqual(kept(REPEL, 0x7fff), [0, 0, 0, 0], "past the last species");
  assert.deepEqual(kept(0, KUT_KU), [0, 0, 0, 0], "no goal");
});

test("a quest ends cleared, failed or abandoned, and only a cleared one pays", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.depart();
  t.cpu.setU8(QUEST + 6, 6);
  t.frames();
  t.home(false);
  t.depart();
  t.cpu.setU32(QUEST + 0x10, 0);
  t.frames();
  t.home(false);
  t.depart();
  t.home(false);
  t.save();
  const { records } = history(t.files);
  assert.deepEqual(
    records.map((r) => [r[17], r.readUInt32LE(20)]),
    [
      [CLEARED, 1500],
      [FAILED, 0],
      [FAILED, 0],
      [ABANDONED, 0],
    ],
  );
});

test("only a save that worked writes it, once; a failed one is made good by the next", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.save(0x80110300 | 0);
  assert.equal(t.files.size, 1, "the save failed");
  t.stick.full = true;
  t.save();
  t.stick.full = false;
  t.save();
  assert.deepEqual(history(t.files).numbers, [1]);
  const { writes } = t.stick;
  t.save();
  assert.equal(t.stick.writes, writes, "a save with no new hunt writes nothing");
});

test("every hunt stays in the file, past what the save has room for", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  for (let n = 1; n <= LOG + 20; n++) {
    t.home();
    if (n % 30 === 0) t.save();
    t.depart();
  }
  t.home();
  t.save();
  const { numbers, first, last } = history(t.files);
  assert.deepEqual([first, last, numbers.length], [1, LOG + 21, LOG + 21]);
});

test("the hunts kept are the last first, as far back as the save keeps them", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  /** The number of the hunt `back` before the last, or 0 for none. */
  const recent = (back: number) => {
    const r = t.cpu.call(t.symbol("rf_hunts_recent"), [back]) >>> 0;
    return r && t.cpu.u32(r);
  };
  assert.equal(recent(0), 0, "none yet");
  for (let n = 0; n < 3; n++) {
    t.home();
    t.depart();
  }
  t.home();
  assert.deepEqual([0, 1, 2, 3, 4].map(recent), [4, 3, 2, 1, 0]);
  for (let n = 0; n < LOG; n++) {
    t.depart();
    t.home();
  }
  assert.deepEqual([recent(0), recent(LOG - 1), recent(LOG)], [LOG + 4, 5, 0]);
});

test("hunts that came and went between two writes leave places with no number", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.save();
  for (let n = 0; n < LOG + 5; n++) {
    t.depart();
    t.home();
  }
  t.save();
  const { numbers, last } = history(t.files);
  assert.equal(last, LOG + 6);
  assert.deepEqual(numbers.slice(0, 3), [1, 7, 8]);
  assert.equal(numbers.length, LOG + 1);
});

test("going back to an older save, its new hunts take the place of those after it", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.save();
  const older = t.cpu.bytes(TOTALS, 3 * CARD_BYTES);
  for (const weapon of [1, 2, 3]) {
    t.cpu.setU8(HUNTER + 0x1e8, weapon);
    t.depart();
    t.home();
  }
  t.save();
  assert.deepEqual(history(t.files).numbers, [1, 2, 3, 4]);
  t.cpu.write(TOTALS, older);
  t.reload();
  t.cpu.setU8(HUNTER + 0x1e8, 9);
  t.depart();
  t.home();
  t.save();
  const { records, numbers } = history(t.files);
  assert.deepEqual(numbers, [1, 2]);
  assert.equal(records[1]![16], 9);
});

test("a file that isn't this hunter's is set aside, never emptied, and one that can't be read is left", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.save();
  const { name, file } = history(t.files);
  const broken = Buffer.from(file);
  broken.writeUInt32LE(0, 0);
  for (const aside of [".OL1", ".OL2"]) {
    t.files.set(name, broken);
    t.depart();
    t.home();
    t.save();
    assert.deepEqual(t.files.get(name.replace(".BIN", aside)), broken);
  }
  assert.deepEqual(history(t.files).numbers, [1, 2, 3], "the save's own go in the new one");
});

test("a file that can't be opened for a while is left as it was, and brought up to date later", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.save();
  const { file } = history(t.files);
  t.depart();
  t.home();
  t.stick.busy = true;
  t.save();
  assert.deepEqual(history(t.files).file, file);
  t.stick.busy = false;
  t.save();
  assert.deepEqual(history(t.files).numbers, [1, 2]);
});

test("a new save's slots start empty, and each reads as no Guild Card to the game", () => {
  const t = hunt({ files: stickWithSave() });
  for (let k = 0; k < 3; k++) assert.equal(t.cpu.u32(TOTALS + k * CARD_BYTES), 0);
  t.frames();
  t.home();
  for (let k = 0; k < 3; k++) assert.equal(t.cpu.u32(TOTALS + k * CARD_BYTES), 0);
  assert.equal(t.cpu.bytes(TOTALS + 4, 4).toString("latin1"), "RHT1");
});

test("each hunt keeps its quest's rank: 1 low, 2 high, 3 G", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  for (const byte of [5, 2, 0]) {
    t.cpu.setU8(HEADER + 0x44, byte); // the quest file's rank: 5 G, 2 high, else low
    t.depart();
    t.home();
  }
  t.save();
  const ranks = history(t.files).records.map((r) => (r.readUInt32LE(0x20) >> 1) & 3);
  assert.deepEqual(ranks.slice(-3), [3, 2, LOW]);
});

test("each hunt keeps its pacts, as they were on the quest: they're gone by the time it's kept", () => {
  const PACTS = (0b010 << 28) | (1 << 27) | (0b010 << 24) | (64 << 17) | (15 << 10) | (1 << 3);
  let sealed = PACTS | 0x80000007; // bits that aren't the pacts' stay out
  const t = hunt({ files: stickWithSave(), pacts: () => sealed });
  t.frames();
  t.home();
  sealed = 0;
  t.depart();
  t.home();
  t.save();
  const flags = history(t.files).records.map((r) => r.readUInt32LE(0x20));
  assert.deepEqual(flags, [PACTS | (LOW << 1), LOW << 1], "with its rank; the next hunt has none");
});

test("a quest that lends its gear counts as any other, flagged in the file and with a column of its own", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.strike(100);
  t.home();
  t.cpu.setU32(HEADER + 0x7c, 0x200); // its arena sets
  t.depart();
  t.strike(300);
  t.home();
  t.save();
  const flags = history(t.files).records.map((r) => r.readUInt32LE(0x20));
  assert.deepEqual(flags, [LOW << 1, (LOW << 1) | 1], "low rank both, the second lent");
  t.village();
  const all = press(t, BUTTON.triangle);
  assert.deepEqual(t.row(all, "Damage dealt"), ["400", "400"], "in all, and in its weapon's");
  const lent = press(t, BUTTON.up);
  assert.ok(lent.includes("Lent gear"), lent.join(" | "));
  assert.deepEqual(t.row(lent, "Damage dealt"), ["400", "300"]);
  assert.deepEqual(t.row(press(t, BUTTON.down), "Damage dealt"), ["400", "400"], "and back round");
});

test("without the save's folder on the memory stick there's no file, and the totals still count", () => {
  const t = hunt();
  t.frames();
  t.home();
  t.save();
  assert.equal(t.files.size, 0);
  assert.equal(t.cpu.u32(TOTALS + 12), 1);
});

/** A press on the village's page. */
const press = (t: ReturnType<typeof hunt>, button: number) => t.press(button, t.town);

test("the village's page turns to every hunt, all weapons' and one's", () => {
  const t = hunt();
  t.cpu.setU8(HUNTER + 0x1e8, 7);
  t.frames(90);
  bag(t, KUT_KU, 1);
  t.strike(1000);
  t.frames();
  t.home();
  bag(t, KUT_KU, 0);
  t.cpu.setU8(HUNTER + 0x1e8, 8);
  t.depart(30);
  t.strike(500);
  t.frames();
  t.home(false);
  const last = t.village();
  assert.deepEqual(t.row(last, "Damage dealt"), ["500"], "the last hunt first");
  const all = press(t, BUTTON.triangle);
  assert.ok(all.includes("All weapons") && all.includes("Hunt. Horn"), all.join(" | "));
  assert.deepEqual(t.row(all, "Damage dealt"), ["1500", "500"]);
  assert.deepEqual(t.row(all, "Biggest hit"), ["1000", "500"]);
  const sword = press(t, BUTTON.up);
  assert.ok(sword.includes("Long Sword"));
  assert.deepEqual(t.row(sword, "Damage dealt"), ["1500", "1000"]);
  press(t, BUTTON.l);
  const quests = press(t, BUTTON.l);
  assert.deepEqual(t.row(quests, "Hunts"), ["2", "1"]);
  assert.deepEqual(t.row(quests, "Cleared"), ["1", "1"]);
  assert.deepEqual(t.row(quests, "Abandoned"), ["1", "0"]);
  assert.deepEqual(t.row(quests, "Large monsters slain"), ["1", "1"]);
  const back = press(t, BUTTON.triangle);
  assert.ok(!back.includes("All weapons"));
});

test("after loading, the page has every hunt before the next quest", () => {
  const t = hunt();
  t.frames(30);
  t.strike(70);
  t.home();
  t.reload();
  const shown = t.village();
  assert.deepEqual(t.row(shown, "Damage dealt"), ["70", "70"]);
});

/** Where a species' totals are in the save: `docs/hunt-stats.md`. */
const monsterAt = (em: number) => TOTALS + 0x87c + em * 12;
const SLAIN_COLOUR = 0x56b4e9;
const CAPTURED_COLOUR = 0xf0e442;
/** Sets how many of a species every hunt so far has slain and captured. */
function hunted(t: ReturnType<typeof hunt>, em: number, slain: number, captured = 0) {
  t.cpu.setU16(monsterAt(em) + 4, slain);
  t.cpu.setU16(monsterAt(em) + 6, captured);
}
/** The village's page of every hunt, on its Monsters tab. */
function monsters(t: ReturnType<typeof hunt>) {
  t.village();
  return press(t, BUTTON.l);
}
/** The monsters a page lists, in order. */
const listed = (shown: string[]) =>
  shown.filter((text) => /^(Rath|Yian|Large \d|Monster )/.test(text));

test("the Monsters tab has the large ones hunted, with the fastest hunt of one alone", () => {
  const t = hunt();
  t.frames(90);
  bag(t, KUT_KU, 1);
  bag(t, SMALL, 5);
  t.frames();
  t.home();
  t.reload();
  const shown = monsters(t);
  assert.deepEqual(listed(shown), ["Yian Kut-Ku"]);
  assert.deepEqual(t.row(shown, "Yian Kut-Ku"), ["1", "0:03"]);
});

test("a monster hunted while the quest's own was driven off has no fastest hunt alone", () => {
  const t = hunt();
  const RATHALOS = 11;
  t.cpu.setU8(CHUNKS + RATHALOS * MONSTER_CHUNK_SIZE + MULTIPLIER_SET_OFFSET, 1);
  t.cpu.setU8(HEADER + 0x6a, 1);
  t.cpu.setU32(HEADER + 0x6c, 0x18004);
  t.cpu.setU16(HEADER + 0x70, RATHALOS);
  t.frames(90);
  bag(t, KUT_KU, 1);
  t.frames();
  t.home();
  t.reload();
  assert.deepEqual(t.row(monsters(t), "Yian Kut-Ku"), ["1", "-"]);
});

test("the Monsters tab puts the most hunted first, with a bar of the slain and the captured", () => {
  const t = hunt();
  hunted(t, 11, 10, 30);
  hunted(t, KUT_KU, 20);
  hunted(t, 1, 0, 20);
  hunted(t, 60, 0, 1);
  hunted(t, SMALL, 900);
  const shown = monsters(t);
  assert.deepEqual(listed(shown), ["Rathalos", "Rathian", "Yian Kut-Ku", "Large 60"]);
  assert.deepEqual(t.row(shown, "Rathalos"), ["40", "-"]);
  const bars = (colour: number) =>
    t.fills.filter((f) => f.colour === colour && f.y > 50).map((f) => f.w);
  assert.deepEqual(bars(SLAIN_COLOUR), [52, 105], "10 and 20 of 40, over 210");
  assert.deepEqual(bars(CAPTURED_COLOUR), [157, 105, 5]);
  hunted(t, 11, 1000);
  hunted(t, KUT_KU, 1);
  hunted(t, 1, 0, 1);
  hunted(t, 60, 0);
  press(t, BUTTON.cross);
  t.village(); // on the tab it was left on
  assert.deepEqual(bars(SLAIN_COLOUR), [210, 2], "one is seen beside 1000");
  assert.deepEqual(bars(CAPTURED_COLOUR), [2], "and only as what it was");
});

test("up and down turn the Monsters tab's pages, round from the last to the first", () => {
  const t = hunt();
  for (let em = 60; em < 90; em++) hunted(t, em, 100 - em);
  const first = monsters(t);
  assert.equal(listed(first).length, 12);
  assert.equal(listed(first)[0], "Large 60");
  assert.ok(first.includes("Page 1/3"), first.join(" | "));
  assert.equal(listed(press(t, BUTTON.down))[0], "Large 72");
  const last = press(t, BUTTON.down);
  assert.deepEqual([listed(last)[0], listed(last).length], ["Large 84", 6]);
  assert.equal(listed(press(t, BUTTON.down))[0], "Large 60");
  assert.equal(listed(press(t, BUTTON.up))[0], "Large 84");
});

test("the Monsters tab is every hunt's only, and says when there's nothing in it", () => {
  const t = hunt();
  t.frames(30);
  t.strike(70);
  t.home();
  const last = t.village();
  assert.ok(!last.includes("Monsters"), last.join(" | "));
  const all = press(t, BUTTON.triangle);
  assert.ok(all.includes("Monsters"), all.join(" | "));
  const none = press(t, BUTTON.l);
  assert.ok(none.includes("No large monsters hunted yet"), none.join(" | "));
  assert.ok(!none.some((text) => text.startsWith("Page")));
  const back = press(t, BUTTON.triangle);
  assert.ok(!back.includes("Monsters"));
  assert.deepEqual(t.row(back, "Damage dealt"), ["70"], "from the Monsters tab to the first");
});

/** The global holding the save dialogs' object. */
const SAVE_DIALOGS: Record<Region, number> = {
  EU: 0x09a44c60,
  US: 0x09a44da0,
  JP: 0x09a4099c,
  FUC: 0x09a4099c,
};
for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(`what it needs is on the ${region} disc`, { skip: disc.skip }, async () => {
    const { iso, source } = openDiscImage(disc.path);
    const game = await loadGame(source, iso);
    const found = prepareHuntLog(game);
    assert.ok(typeof found !== "string", String(found));
    assert.equal(found.calls.length, 2);
    assert.equal(found.data.rf_hunts_folder!.toString("latin1"), `WHSTONE_${region}\0`);
    assert.equal(found.externs.rf_hunts_task, SAVE_DIALOGS[region]);
    const names = largeMonsterNames(game);
    assert.ok(typeof names !== "string", String(names));
    const name = (em: number) => names.toString("latin1", em * MONSTER_NAME_BYTES).split("\0")[0];
    assert.deepEqual([1, 56, 60, 75, 89, SMALL].map(name), [
      "Rathian",
      "",
      "Rusted Kushala Daora",
      "Tigrex",
      "Furious Rajang",
      "",
    ]);
  });
}

test("a save after Change Name puts the new name in the file, with no new hunt", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.save();
  const before = Buffer.from(history(t.files).file);
  t.cpu.write(SAVE + 0x4a0, Buffer.from("Sam\0\0\0\0\0", "utf16le"));
  t.save();
  const { file, numbers } = history(t.files);
  assert.equal(
    file.toString("utf16le", 20, 40),
    "Sam" + "\0".repeat(7),
    "none of the old one left",
  );
  assert.deepEqual(numbers, [1]);
  assert.deepEqual(file.subarray(40), before.subarray(40), "the rest is as it was");
  const { writes } = t.stick;
  t.save();
  assert.equal(t.stick.writes, writes, "written once");
});

/** Where a test's `struct hunt` and what it points at go. */
const ADDED = 0x09a70000;
const EXTRA = 32;
/** Where the extras' ring is in the totals. */
const RING = TOTALS + 0xd78;
const RING_HUNTS = 20;
const RATHIAN = 1;
const RATHALOS = 11;
const LEFT_BEATEN = 1;
const LEFT_HALF = 16;

type Added = {
  slain?: number[];
  large?: number[];
  goal?: number;
  result?: number;
  quest?: number;
  /** The extra's skills, to tell one from another; none for no extra. */
  skill?: number;
  foes?: Record<number, number>;
};

/** Hands hunt-log.c a hunt with what hunt-stats.c would give it. */
function add(t: ReturnType<typeof hunt>, o: Added = {}) {
  const { cpu } = t;
  cpu.fill(ADDED, 0x1000, 0);
  const at = {
    v: ADDED + 0x100,
    hurt: ADDED + 0x200,
    slain: ADDED + 0x400,
    captured: ADDED + 0x500,
    large: ADDED + 0x600,
    goals: ADDED + 0x620,
    foes: ADDED + 0x700,
    extra: ADDED + 0x800,
  };
  [at.v, at.hurt, at.slain, at.captured, at.large, at.goals].forEach((p, k) =>
    cpu.setU32(ADDED + k * 4, p),
  );
  for (const em of o.slain ?? []) cpu.setU16(at.slain + em * 2, 1);
  for (const em of [...(o.slain ?? []), ...(o.large ?? [])])
    cpu.setU32(at.large + (em >> 5) * 4, cpu.u32(at.large + (em >> 5) * 4) | (1 << (em & 31)));
  if (o.goal) cpu.setU8(at.goals, o.goal);
  cpu.setU16(ADDED + 52, o.quest ?? QUEST_ID);
  cpu.setU8(ADDED + 56, 7);
  cpu.setU8(ADDED + 57, o.result ?? CLEARED);
  if (o.foes) {
    cpu.setU32(ADDED + 64, at.foes);
    for (const [em, foe] of Object.entries(o.foes)) cpu.setU8(at.foes + Number(em), foe);
  }
  if (o.skill !== undefined) {
    cpu.setU32(ADDED + 68, at.extra);
    cpu.fill(at.extra, EXTRA, 0xee); // its tag and foes are hunt-log.c's to fill
    cpu.setU8(at.extra + 3, o.skill);
  }
  cpu.call(t.symbol("rf_hunts_add"), [ADDED]);
}

/** The extra the save gives for the hunt `back` before the last. */
function extraOf(t: ReturnType<typeof hunt>, back: number) {
  const r = t.cpu.call(t.symbol("rf_hunts_recent"), [back]) >>> 0;
  const e = r && t.cpu.call(t.symbol("rf_hunts_extra"), [r]) >>> 0;
  return e ? t.cpu.bytes(e, EXTRA) : undefined;
}

const isMore = (path: string) => /\/HUNTX_/.test(path);

/** HUNTX_'s entries by hunt number, read as `docs/hunt-stats.md` has it. */
function more(files: Map<string, Buffer>) {
  const main = history(files);
  const name = main.name.replace("HUNTS_", "HUNTX_");
  const file = files.get(name)!;
  assert.equal(file.toString("latin1", 0, 4), "WHX1");
  assert.deepEqual([file.readUInt16LE(4), file.readUInt16LE(6)], [RECORD, EXTRA]);
  const [first, last] = [file.readUInt32LE(12), file.readUInt32LE(16)];
  assert.equal(file.readUInt32LE(8), main.file.readUInt32LE(8), "the same ID");
  assert.deepEqual(file.subarray(20, 40), main.file.subarray(20, 40), "and name");
  const entry = (n: number) => file.subarray(RECORD + (n - first) * EXTRA).subarray(0, EXTRA);
  return { name, file, first, last, entry };
}
/** An entry's skill, or 0 for an empty one, which must be all 0. */
function skill(entry: Buffer) {
  assert.equal(entry.length, EXTRA);
  if (!entry.readUInt16LE(0)) assert.deepEqual(entry, Buffer.alloc(EXTRA));
  return entry[3]!;
}

const monstersOf = (r: Buffer) =>
  Array.from({ length: 8 }, (_, k) => [r[0x24 + k * 2]!, r[0x25 + k * 2]!]);

test("a hunt's extra is in the save, tagged, and in HUNTX_ at its record's place", () => {
  const t = hunt({ files: stickWithSave() });
  add(t, { skill: 5 });
  add(t);
  add(t, { skill: 7, slain: [KUT_KU], foes: { [KUT_KU]: LEFT_BEATEN } });
  const last = extraOf(t, 0)!;
  assert.ok(last.readUInt16LE(0) !== 0);
  assert.equal(last[3], 7);
  assert.deepEqual([...last.subarray(18, 26)], [LEFT_BEATEN, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(extraOf(t, 1), undefined, "none given");
  t.save();
  const { entry, first, last: to } = more(t.files);
  assert.deepEqual([first, to], [1, 3]);
  assert.deepEqual(
    [1, 2, 3].map((n) => skill(entry(n))),
    [5, 0, 7],
  );
  assert.deepEqual(entry(3), last);
  assert.equal(history(t.files).file.length, 4 * RECORD, "the records' file is as it was");
  const { writes } = t.stick;
  t.save();
  assert.equal(t.stick.writes, writes, "nothing new, nothing written");
});

test("monsters not beaten are listed after the beaten, with a count of 0 and no totals", () => {
  const t = hunt({ files: stickWithSave() });
  add(t, {
    slain: [RATHALOS],
    large: [RATHIAN, KUT_KU, 60],
    goal: KUT_KU,
    foes: { [RATHIAN]: LEFT_HALF, [KUT_KU]: LEFT_HALF, [RATHALOS]: LEFT_BEATEN, [SMALL]: 9 },
  });
  t.save();
  const r = history(t.files).records[0]!;
  assert.deepEqual(monstersOf(r).slice(0, 4), [
    [KUT_KU, 0],
    [RATHALOS, 1],
    [RATHIAN, 0],
    [0, 0],
  ]);
  assert.equal(r[0x1c], 1);
  const foes = [...extraOf(t, 0)!.subarray(18, 22)];
  assert.deepEqual(foes, [LEFT_BEATEN, LEFT_BEATEN, LEFT_HALF, 0], "driven off counts as beaten");
  for (const em of [RATHIAN, KUT_KU])
    assert.deepEqual(t.cpu.bytes(monsterAt(em), 12), Buffer.alloc(12));
  assert.equal(t.cpu.u16(monsterAt(RATHALOS) + 10), 0, "no fastest: the one driven off counts");
});

test("a driven off elite keeps its elite bits", () => {
  const t = hunt();
  add(t, { large: [KUT_KU], goal: KUT_KU, foes: { [KUT_KU]: 0x40 | LEFT_HALF } });
  assert.equal(extraOf(t, 0)![18], 0x40 | LEFT_BEATEN);
});

test("one on the quest whose health was never known is listed, as unknown", () => {
  const t = hunt({ files: stickWithSave() });
  const THERE = 0x80;
  add(t, { large: [RATHIAN, KUT_KU], foes: { [RATHIAN]: THERE, [KUT_KU]: THERE | LEFT_HALF } });
  t.save();
  assert.deepEqual(monstersOf(history(t.files).records[0]!).slice(0, 3), [
    [RATHIAN, 0],
    [KUT_KU, 0],
    [0, 0],
  ]);
  assert.deepEqual([...extraOf(t, 0)!.subarray(18, 21)], [0, LEFT_HALF, 0]);
});

test("with the list full, those not beaten are left out, never a beaten one", () => {
  const t = hunt({ files: stickWithSave() });
  const slain = [60, 61, 62, 63, 64, 65, 66];
  const foes = Object.fromEntries([1, 6, 11, ...slain].map((em) => [em, LEFT_HALF]));
  add(t, { slain, large: [1, 6, 11], foes });
  t.save();
  assert.deepEqual(
    monstersOf(history(t.files).records[0]!).map(([em]) => em),
    [...slain, 1],
  );
  add(t, { slain: [...slain, 67, 68], large: [1], foes: { ...foes, 67: 1, 68: 1 } });
  t.save();
  assert.deepEqual(
    monstersOf(history(t.files).records[1]!).map(([em]) => em),
    [...slain, 67],
  );
});

test("a save from before extras has none, and its hunts are 32 zero bytes in HUNTX_", () => {
  const t = hunt({ files: stickWithSave() });
  t.frames();
  t.home();
  t.depart();
  t.home();
  t.cpu.fill(RING, RING_HUNTS * EXTRA, 0);
  t.reload();
  assert.equal(extraOf(t, 0), undefined);
  // Whatever else is there is nobody's.
  t.cpu.fill(RING, RING_HUNTS * EXTRA, 0x5a);
  assert.equal(extraOf(t, 0), undefined);
  t.save();
  const { entry } = more(t.files);
  assert.deepEqual(
    [1, 2].map((n) => skill(entry(n))),
    [0, 0],
  );
  assert.equal(history(t.files).numbers.length, 2);
});

test("the save has the last 20 extras, and HUNTX_ keeps what has left them", () => {
  const t = hunt({ files: stickWithSave() });
  for (let n = 1; n <= 10; n++) add(t, { skill: n });
  t.save();
  for (let n = 11; n <= 45; n++) add(t, { skill: n });
  assert.equal(extraOf(t, RING_HUNTS - 1)![3], 26);
  assert.equal(extraOf(t, RING_HUNTS), undefined);
  t.save();
  const numbers = Array.from({ length: 45 }, (_, k) => k + 1);
  const { entry } = more(t.files);
  assert.deepEqual(
    numbers.map((n) => skill(entry(n))),
    numbers.map((n) => (n <= 10 || n > 25 ? n : 0)),
    "11 to 25 left the save before it was saved",
  );
  // Another ring round: what's in the file stays as records leave it.
  for (let n = 46; n <= 90; n++) {
    add(t, { skill: n });
    if (n % 15 === 0) t.save();
  }
  t.save();
  const after = more(t.files);
  for (let n = 26; n <= 90; n++) assert.equal(skill(after.entry(n)), n, `hunt ${n}`);
});

test("an older save loaded back: a hunt that's another one now loses the old one's extra", () => {
  const t = hunt({ files: stickWithSave() });
  add(t, { skill: 1 });
  t.save();
  const older = t.cpu.bytes(TOTALS, 3 * CARD_BYTES);
  for (const n of [2, 3, 4]) add(t, { skill: n });
  t.save();
  const newer = t.cpu.bytes(TOTALS, 3 * CARD_BYTES);
  t.cpu.write(TOTALS, older);
  t.reload();
  t.save();
  assert.equal(more(t.files).last, 1);
  // Other quests, so other tags: the harness's clock stands still.
  add(t, { quest: QUEST_ID + 1 });
  add(t, { quest: QUEST_ID + 1, skill: 9 });
  t.save();
  const { entry, last } = more(t.files);
  assert.equal(last, 3);
  assert.deepEqual(
    [1, 2, 3].map((n) => skill(entry(n))),
    [1, 0, 9],
  );
  t.cpu.write(TOTALS, newer);
  t.reload();
  t.save();
  assert.deepEqual(
    [2, 3, 4].map((n) => skill(more(t.files).entry(n))),
    [2, 3, 4],
  );
});

test("a second file that fails never harms or holds up the records'", () => {
  for (const call of ["open", "read", "write"] as const) {
    const t = hunt({ files: stickWithSave() });
    t.stick.broken = (c, path) => c === call && isMore(path);
    add(t, { skill: 1 });
    t.save();
    add(t, { skill: 2 });
    t.save();
    assert.deepEqual(history(t.files).numbers, [1, 2], call);
    t.stick.broken = undefined;
    t.save();
    const { entry } = more(t.files);
    assert.deepEqual(
      [1, 2].map((n) => skill(entry(n))),
      [1, 2],
      call,
    );
    assert.deepEqual(history(t.files).numbers, [1, 2], call);
  }
});

test("an extra only HUNTX_ has isn't zeroed when the file can't be read", () => {
  const t = hunt({ files: stickWithSave() });
  add(t, { skill: 1 });
  t.save();
  for (let n = 2; n <= 22; n++) add(t, { skill: n });
  let reads = 0;
  // The header reads, the entries don't.
  t.stick.broken = (call, path) => call === "read" && isMore(path) && reads++ > 0;
  t.save();
  t.stick.broken = undefined;
  assert.equal(skill(more(t.files).entry(1)), 1);
  t.save();
  assert.equal(skill(more(t.files).entry(1)), 1);
  assert.equal(skill(more(t.files).entry(22)), 22);
});

test("a HUNTX_ begun after the records' file starts where it does", () => {
  const t = hunt({ files: stickWithSave() });
  for (let n = 1; n <= LOG + 40; n++) {
    add(t);
    if (n % 30 === 0) t.save();
  }
  t.save();
  t.files.delete(more(t.files).name);
  add(t, { skill: 3 });
  t.save();
  const { first, last, file, entry } = more(t.files);
  assert.deepEqual([first, last], [1, LOG + 41]);
  assert.equal(file.length, RECORD + (LOG + 41) * EXTRA);
  assert.equal(skill(entry(LOG + 41)), 3);
});

test("a HUNTX_ that isn't this hunter's is set aside under its own name", () => {
  const t = hunt({ files: stickWithSave() });
  add(t, { skill: 1 });
  t.save();
  const { name, file } = more(t.files);
  const broken = Buffer.from(file);
  broken.writeUInt32LE(0, 0);
  t.files.set(name, broken);
  add(t, { skill: 2 });
  t.save();
  assert.deepEqual(t.files.get(name.replace(".BIN", ".OL1")), broken);
  assert.deepEqual(
    [1, 2].map((n) => skill(more(t.files).entry(n))),
    [1, 2],
  );
});
