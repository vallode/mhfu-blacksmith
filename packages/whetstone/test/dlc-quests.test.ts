import assert from "node:assert/strict";
import { test } from "node:test";
import { parseQuest } from "mhfu-extract/src/quests/parser.js";
import { DLC_QUESTS_OBJECTS } from "../src/blob/dlc-quests-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { DLC_EVENT_QUESTS, DLC_QUESTS } from "../src/dlc-quests-data.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findQuestBoards, questTable } from "../src/patches/dlc-quests.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { bootBlob, SAVE } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const ids = (language: "en" | "jp") =>
  DLC_QUESTS[language].map((q) => Buffer.from(q, "base64").readUInt16LE(100));

test("each set has every Event Quest, then every Challenge Quest", () => {
  const events = Array.from({ length: 38 }, (_, k) => 60001 + k);
  const challenges = Array.from({ length: 14 }, (_, k) => 61001 + k);
  for (const language of ["en", "jp"] as const) {
    const all = ids(language);
    assert.deepEqual(all.slice(0, DLC_EVENT_QUESTS).sort(), events);
    assert.deepEqual(all.slice(DLC_EVENT_QUESTS), challenges);
  }
});

test("a quest is the same in both sets but for its text", () => {
  // Where things are in the file, and the text, which differ.
  const same = (language: "en" | "jp") =>
    DLC_QUESTS[language].map(
      (q) =>
        JSON.parse(
          JSON.stringify(parseQuest(Buffer.from(q, "base64")), (key, value: unknown) =>
            /Ptr$|Tbl$|^(strings|languages)$/.test(key) ? undefined : value,
          ),
        ) as { header: { questId: number } },
    );
  const jp = same("jp");
  same("en").forEach((quest, k) => assert.deepEqual(jp[k], quest, String(quest.header.questId)));
});

for (const region of ["EU", "US", "JP"] as const) {
  const disc = realDisc(region);
  test(`both quest boards are found on the ${region} disc`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const boards = findQuestBoards(game);
    assert.notEqual(typeof boards, "string", String(boards));
  });
}

/* --- The blob (blob/dlc-quests.c) on the CPU. --- */

const GET = 0x09a88370;
const TRAIN_GET = 0x09a6e1b8;
const MENU = 0x09a00000;
/** Where the stand-in for the game's slot_get keeps slot n's quest. */
const SLOTS = 0x09000000;
const STRIDE = 0x6810;

function boot() {
  const g = bootBlob({
    objects: decodeObjects(DLC_QUESTS_OBJECTS),
    externs: {
      rf_dlc_list_site: FIRST_CALL_SITE,
      rf_dlc_find_site: FIRST_CALL_SITE + 1,
      rf_dlc_train_site: FIRST_CALL_SITE + 2,
    },
    data: { rf_dlc_quests: questTable("en") },
    hooks: {
      calls: [
        { call: 0x09a87160, target: GET },
        { call: 0x09a88424, target: GET },
        { call: 0x09a63b8c, target: TRAIN_GET },
      ],
    },
  });
  const { cpu } = g;
  g.init(0, SAVE);
  const saved = new Map<number, number>();
  const asked: number[] = [];
  const slotGet = () => {
    const n = g.arg(1) & 0xff;
    asked.push(n);
    const at = saved.get(n);
    if (at === undefined) return 0;
    cpu.setU32(g.arg(0) + 0x78, at);
    return at + 0x4c;
  };
  cpu.native.set(GET, slotGet);
  cpu.native.set(TRAIN_GET, slotGet);
  const call = (k: number, n: number) => cpu.call(g.hooks!.calls[k]!, [MENU, n]) >>> 0;
  const idAt = (file: number) => cpu.bytes(file + 100, 2).readUInt16LE(0);
  return {
    cpu,
    asked,
    idAt,
    hall: (n: number, find = 0) => call(find, n),
    training: (n: number) => call(2, n),
    /** Puts a quest with this ID in save slot n. */
    save: (n: number, id: number) => {
      const at = SLOTS + n * STRIDE;
      cpu.setU32(at, 0x4c);
      const bytes = Buffer.alloc(2);
      bytes.writeUInt16LE(id);
      cpu.write(at + 100, bytes);
      saved.set(n, at);
      return at;
    },
  };
}

const english = ids("en");

test("the hall's first six places are the save's slots, as the game has them", () => {
  const g = boot();
  const at = g.save(2, 60123);
  assert.equal(g.hall(2), at + 0x4c);
  assert.equal(g.hall(3), 0);
  assert.deepEqual(g.asked, [2, 3]);
});

test("the hall lists every bundled Event Quest after them, for both its calls", () => {
  const g = boot();
  for (const find of [0, 1]) {
    for (let k = 0; k < DLC_EVENT_QUESTS; k++) {
      const header = g.hall(6 + k, find);
      const file = g.cpu.u32(MENU + 0x78) >>> 0;
      assert.equal(header, file + 0x4c);
      assert.equal(g.idAt(file), english[k]);
    }
    assert.equal(g.hall(6 + DLC_EVENT_QUESTS, find), 0);
  }
});

test("a bundled quest the save has downloaded isn't listed twice", () => {
  const g = boot();
  g.save(4, english[0]!);
  assert.equal(g.hall(6), 0);
  assert.notEqual(g.hall(7), 0);
});

test("the Training School lists only the bundled Challenge Quests, keeping each file", () => {
  const g = boot();
  g.save(0, 61001);
  const count = english.length - DLC_EVENT_QUESTS;
  for (let k = 0; k < count; k++) {
    g.cpu.setU32(MENU + 0x1a0, k);
    const header = g.training(k);
    const file = g.cpu.u32(MENU + 0x1dc + k * 4) >>> 0;
    assert.equal(header, file + 0x4c);
    assert.equal(g.idAt(file), 61001 + k);
  }
  assert.equal(g.training(count), 0);
  assert.deepEqual(g.asked, []);
});

test("a full Training School list isn't written past", () => {
  const g = boot();
  g.cpu.setU32(MENU + 0x1a0, 14);
  g.cpu.setU32(MENU + 0x1dc + 14 * 4, 0x1234);
  g.training(0);
  assert.equal(g.cpu.u32(MENU + 0x1dc + 14 * 4), 0x1234);
});
