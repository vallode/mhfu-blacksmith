import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame, type GameData } from "../src/game/load.js";
import {
  bonusTests,
  downloadBonusesReport,
  FUC_MENDS,
  patchDownloadBonuses,
} from "../src/patches/download-bonuses.js";
import { codeSegment, findAll, JR_RA, li, NOP } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const words = (...list: number[]) => {
  const buf = Buffer.alloc(list.length * 4);
  list.forEach((w, k) => buf.writeUInt32LE(w, k * 4));
  return buf;
};

const LUI = 0x3c020007; // lui v0, 7
const ADDU = 0x00821021; // addu v0, a0, v0
const LW = 0x8c42adf8; // lw v0, -0x5208(v0)
const ANDI = 0x30421000; // andi v0, v0, 0x1000
const AND = 0x00431024; // and v0, v0, v1
const LUI_V1 = 0x3c030200; // lui v1, 0x200

test("download bonuses: a load of the word is a test only when its bit is read", () => {
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, ANDI)), [8]);
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, AND)), [8]);
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, LUI_V1, AND)), [8], "the bit loaded between");
  assert.deepEqual(bonusTests(words(LUI, NOP, NOP, ADDU, LW, ANDI)), [16]);
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, 0x00431025)), [], "or: a save's copy put in");
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, NOP, NOP, ANDI)), [], "too far");
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, 0x30631000)), [], "another register's andi");
  assert.deepEqual(bonusTests(words(0x3c020008, ADDU, LW, ANDI)), [], "another address");
  assert.deepEqual(bonusTests(words(LUI, NOP, LW, ANDI)), [], "not the save's");
  assert.deepEqual(bonusTests(words(LUI, ADDU, 0x8c42adf4, ANDI)), [], "the word before");
  assert.deepEqual(bonusTests(words(NOP, LUI, ADDU, LW, ANDI), 8), [], "out of the segment");
  assert.deepEqual(bonusTests(words(LUI, ADDU, LW, ANDI), 0, 12), []);
});

test("download bonuses: the test's answer is yes, whatever the save has", () => {
  const code = words(LUI, ADDU, LW, ANDI, JR_RA, NOP);
  const run = (buf: Buffer) => {
    const cpu = new Cpu();
    cpu.write(0x08900000, buf);
    cpu.write(0x09a00000 + 0x6adf8, words(0));
    return cpu.call(0x08900000, [0x09a00000]);
  };
  assert.equal(run(code), 0);
  code.writeUInt32LE(li(2, -1), bonusTests(code)[0]!);
  assert.equal(run(code), 0x1000);
});

test("download bonuses: FUComplete's two broken checks answer yes once mended", () => {
  const { stock, dragon } = FUC_MENDS;
  const run = (list: readonly number[], result: number, set: number[]) => {
    const cpu = new Cpu();
    // `set` first, then the check, then its answer to $v0.
    cpu.load(0x08900000, [...set, ...list, (result << 21) | 0x1021, JR_RA, NOP]);
    return cpu.call(0x08900000, [0, 0]);
  };
  const mended = ({
    words: list,
    at,
    reg,
  }: {
    words: readonly number[];
    at: number;
    reg: number;
  }) => list.map((w, k) => (k === at ? li(reg, -1) : w));
  assert.equal(run(stock.words, 5, []), 0, "$a1 as the last call left it");
  assert.equal(run(mended(stock), 5, []), 0x1000);
  const bit = [0x3c0d0400, 0x3c1609a0]; // lui t5, 0x400; lui s6, 0x9A0: the save's address
  assert.equal(run(dragon.words, 22, bit), 0);
  assert.equal(run(mended(dragon), 22, bit), 0x04000000);
});

/** What's changed on each disc: file, how many words. */
const ON_DISC = {
  EU: { eboot: 19, gameSub: 5, lobbyTask: 4, editTask: 1, contTask: 1 },
  US: { eboot: 19, gameSub: 5, lobbyTask: 4, editTask: 1, contTask: 1 },
  JP: { eboot: 19, gameSub: 5, lobbyTask: 5, editTask: 1, contTask: 1 },
  // What a new hunter gets, which FUComplete left, and the two checks it got wrong.
  FUC: { eboot: 3, gameSub: 1, lobbyTask: 0, editTask: 1, contTask: 0 },
} as const;
const OVERLAYS = ["gameSub", "lobbyTask", "editTask", "contTask"] as const;

function changed(before: Buffer, after: Buffer): number {
  let n = 0;
  for (let at = 0; at + 4 <= before.length; at += 4) {
    if (before.readUInt32LE(at) !== after.readUInt32LE(at)) n++;
  }
  return n;
}

for (const [region, expected] of Object.entries(ON_DISC)) {
  const disc = realDisc(region as keyof typeof ON_DISC);
  test(`${region}: every bonus is unlocked`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game: GameData = await loadGame(source, new PatchableImage(source).iso);
    const edits = new Edits(game);
    const result = patchDownloadBonuses(game, edits);
    assert.equal(
      result,
      Object.values(expected).reduce<number>((a, b) => a + b, 0),
    );
    assert.equal(downloadBonusesReport(result).summary, "Download bonuses");
    assert.equal(changed(game.eboot, edits.eboot()), expected.eboot);
    const { offset, size } = codeSegment(edits.eboot())!;
    assert.deepEqual(bonusTests(edits.eboot(), offset, offset + size), []);
    for (const name of OVERLAYS) {
      const overlay = game[name]!;
      const after = edits.dataFileNow(overlay.index);
      assert.equal(changed(overlay.ovl.reader.buf, after), expected[name], name);
      assert.deepEqual(bonusTests(after), [], name);
    }
    if (region === "FUC") {
      const { stock, dragon } = FUC_MENDS;
      assert.deepEqual(findAll(edits.eboot(), stock.words), []);
      assert.deepEqual(findAll(edits.dataFileNow(game.gameSub.index), dragon.words), []);
    }

    // A file that can't be read, or whose code isn't the game's: nothing is changed anywhere.
    const refused = (name: string, change: Partial<GameData>) => {
      const none = new Edits(game);
      const why = patchDownloadBonuses({ ...game, ...change }, none);
      assert.equal(typeof why, "string", name);
      assert.match(downloadBonusesReport(why).summary ?? "", /not applied/);
      assert.equal(none.files.size, 0);
      assert.equal(none.changedEboot(), null);
    };
    refused("no cont_task", { contTask: null });
    refused("edit_task has none", { editTask: game.gameTask });
    refused("not an ELF", { eboot: Buffer.alloc(0x100) });
    if (region === "FUC") {
      const { stock, dragon } = FUC_MENDS;
      const without = (buf: Buffer, list: readonly number[]) => {
        const copy = Buffer.from(buf);
        copy.writeUInt32LE(NOP, findAll(copy, list)[0]!);
        return copy;
      };
      refused("no stock check", { eboot: without(game.eboot, stock.words) });
      const { ovl, index } = game.gameSub;
      const gameSub = { index, ovl: parseOvl(without(ovl.reader.buf, dragon.words)) };
      refused("no Dragon check", { gameSub });
    }
  });
}
