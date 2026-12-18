import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edits } from "../src/edits.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  DEPOSIT_WORDS,
  findQuickPutIn,
  findRepeat,
  findSupplyWait,
  findTextWaits,
  PAGE_WORDS,
  patchFastRepeat,
  patchInstantText,
  patchQuickPutIn,
  patchQuickSupply,
  REPEAT_WORDS,
  SUPPLY_WORDS,
  TEXT_WAITS,
  TEXT_WORDS,
} from "../src/patches/menu-speed.js";
import { codeSegment } from "../src/patches/mips.js";
import { elfWith, GAME_TASK as LOBBY, overlayWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

const VADDR = 0x08804000;
const REPEAT_AT = VADDR + 0x100;
const TEXT_AT = VADDR + 0x400;
const SUPPLY_AT = VADDR + 0x800;
/** The Supply Box's `li $v0, n`. */
const SUPPLY_LI = SUPPLY_AT + 9 * 4;
const DEPOSIT = LOBBY + 0x100;
/** EU's step 1 is 0xCC bytes past the deposit's words, its button 0x18 further. */
const PAGE = DEPOSIT + 0xcc;
const BUTTON = PAGE + 0x18;
const MENU = 0x09b1a848;
const JR_RA = 0x03e00008;

const eboot = (parts: [number, readonly number[]][] = []) =>
  elfWith([[REPEAT_AT, REPEAT_WORDS], [TEXT_AT, TEXT_WORDS], [SUPPLY_AT, SUPPLY_WORDS], ...parts]);
const lobby = (parts: [number, readonly number[]][] = []) =>
  overlayWith(LOBBY, [[DEPOSIT, DEPOSIT_WORDS], [PAGE, PAGE_WORDS], ...parts]);
const ebootWord = (elf: Buffer, vaddr: number) => {
  const segment = codeSegment(elf)!;
  return elf.readUInt32LE(segment.offset + vaddr - segment.vaddr);
};

test("the button repeat comes after 8 frames and every 2, not 13 and every 3", () => {
  const elf = eboot();
  const found = findRepeat(elf);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.at, REPEAT_AT);
  const edits = { eboot: () => elf } as unknown as Edits;
  const report = patchFastRepeat(elf, edits);
  assert.ok(!String(report.summary).includes("not applied"));
  assert.equal(ebootWord(elf, REPEAT_AT + 4 * 4), 0x28610008); // slti $at, $v1, 8
  assert.equal(ebootWord(elf, REPEAT_AT + 7 * 4), 0x24030006); // li $v1, 6
  assert.equal(ebootWord(elf, REPEAT_AT), REPEAT_WORDS[0]);
});

test("a repeat with other timing, or none, is left alone", () => {
  const other: number[] = [...REPEAT_WORDS];
  other[4] = 0x28610010;
  assert.match(String(findRepeat(eboot([[REPEAT_AT, other]]))), /other timing/);
  const reset: number[] = [...REPEAT_WORDS];
  reset[7] = 0x24030008;
  assert.match(String(findRepeat(eboot([[REPEAT_AT, reset]]))), /other timing/);
  assert.match(String(findRepeat(eboot([[REPEAT_AT, [0, 0]]]))), /doesn't match/);
  assert.match(String(findRepeat(Buffer.alloc(0x100))), /isn't an ELF/);
});

test("a repeat found twice isn't patched", () => {
  const elf = eboot([[REPEAT_AT + 0x100, REPEAT_WORDS]]);
  assert.match(String(findRepeat(elf)), /doesn't match/);
  const report = patchFastRepeat(elf, { eboot: () => elf } as unknown as Edits);
  assert.match(String(report.summary), /not applied/);
  assert.equal(ebootWord(elf, REPEAT_AT + 4 * 4), REPEAT_WORDS[4]);
});

test("every wait of the talk window becomes 0, and nothing else", () => {
  const elf = eboot();
  const report = patchInstantText(elf, { eboot: () => elf } as unknown as Edits);
  assert.ok(!String(report.summary).includes("not applied"));
  TEXT_WORDS.forEach((word, k) => {
    const want = (TEXT_WAITS as readonly number[]).includes(k) ? 0x24050000 : word;
    assert.equal(ebootWord(elf, TEXT_AT + k * 4), want, `word ${k}`);
  });
});

test("a talk window with other waits, or none, is left alone", () => {
  const other: number[] = [...TEXT_WORDS];
  other[TEXT_WAITS[0]] = 0x24050002;
  assert.match(String(findTextWaits(eboot([[TEXT_AT, other]]))), /other waits/);
  assert.match(String(findTextWaits(eboot([[TEXT_AT, [0, 0]]]))), /doesn't match/);
  assert.match(String(findTextWaits(Buffer.alloc(0x100))), /isn't an ELF/);
});

test("the Supply Box waits 1 frame after a take, not 30, and nothing else changes", () => {
  const elf = eboot();
  const found = findSupplyWait(elf);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found, { at: SUPPLY_LI, words: [0x24020001] });
  const report = patchQuickSupply(elf, { eboot: () => elf } as unknown as Edits);
  assert.ok(!String(report.summary).includes("not applied"));
  SUPPLY_WORDS.forEach((word, k) => {
    assert.equal(ebootWord(elf, SUPPLY_AT + k * 4), k === 9 ? 0x24020001 : word, `word ${k}`);
  });
});

test("a Supply Box that already waits 1 frame, as FUComplete's does, stays at 1", () => {
  const fuc: number[] = [...SUPPLY_WORDS];
  fuc[9] = 0x24020001;
  const elf = eboot([[SUPPLY_AT, fuc]]);
  const report = patchQuickSupply(elf, { eboot: () => elf } as unknown as Edits);
  assert.ok(!String(report.summary).includes("not applied"));
  assert.equal(ebootWord(elf, SUPPLY_LI), 0x24020001);
});

test("a Supply Box with another wait, another store, none, or twice, is left alone", () => {
  const other: number[] = [...SUPPLY_WORDS];
  other[9] = 0x24020014;
  const elf = eboot([[SUPPLY_AT, other]]);
  assert.match(String(findSupplyWait(elf)), /another wait/);
  const report = patchQuickSupply(elf, { eboot: () => elf } as unknown as Edits);
  assert.match(String(report.summary), /not applied/);
  assert.equal(ebootWord(elf, SUPPLY_LI), 0x24020014);
  const store: number[] = [...SUPPLY_WORDS];
  store[11] = 0xa0a20560;
  assert.match(String(findSupplyWait(eboot([[SUPPLY_AT, store]]))), /another wait/);
  assert.match(String(findSupplyWait(eboot([[SUPPLY_AT, [0, 0]]]))), /doesn't match/);
  assert.match(String(findSupplyWait(eboot([[SUPPLY_AT + 0x100, SUPPLY_WORDS]]))), /doesn't match/);
  assert.match(String(findSupplyWait(Buffer.alloc(0x100))), /isn't an ELF/);
});

/** Runs the deposit's rewritten words with `+0x5C` as `kept`: where they go, and the menu's page bit and step. */
function deposit(words: readonly number[], kept: number) {
  const cpu = new Cpu({ strict: true });
  cpu.load(LOBBY, new Array(0x400).fill(0));
  cpu.load(DEPOSIT + 0x10, [...words, JR_RA, 0x24020002]); // the page: $v0 = 2
  cpu.load(BUTTON, [JR_RA, 0x24020001]); // the button's code: $v0 = 1
  cpu.load(MENU, new Array(0x20).fill(0));
  cpu.reg[21] = MENU;
  const went = cpu.call(DEPOSIT + 0x10, [kept]);
  return { went, page: cpu.u8(MENU + 0x30) & 1, step: cpu.u8(MENU + 0x39) };
}

test("Put In goes on to step 1's button when it all went in, and to the page when the box was full", () => {
  const overlay = lobby();
  const found = findQuickPutIn(overlay);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.at, DEPOSIT + 0x10);
  assert.equal(found.words.length, 6);
  assert.deepEqual(deposit(found.words, 1), { went: 1, page: 0, step: 1 });
  assert.deepEqual(deposit(found.words, 2), { went: 2, page: 1, step: 1 });
  // The game's own words: the page either way.
  assert.deepEqual(deposit(DEPOSIT_WORDS.slice(4, 10), 1), { went: 2, page: 1, step: 1 });
});

test("Put In's patch writes its words into lobby_task", () => {
  const overlay = lobby();
  const file = Buffer.from(overlay.ovl.reader.buf);
  const report = patchQuickPutIn(overlay, { overlay: () => file } as unknown as Edits);
  assert.ok(!String(report.summary).includes("not applied"));
  assert.equal(file.readUInt32LE(DEPOSIT + 0x10 - LOBBY), 0x24030001);
  assert.equal(file.readUInt32LE(DEPOSIT + 0x28 - LOBBY), DEPOSIT_WORDS[10]);
});

test("Put In without its page, or with it too far, isn't patched", () => {
  assert.match(String(findQuickPutIn(overlayWith(LOBBY, [[DEPOSIT, DEPOSIT_WORDS]]))), /page/);
  const far = overlayWith(LOBBY, [
    [DEPOSIT, DEPOSIT_WORDS],
    [DEPOSIT + 0x300, PAGE_WORDS],
  ]);
  assert.match(String(findQuickPutIn(far)), /page/);
  const before = overlayWith(LOBBY, [
    [DEPOSIT + 0x100, DEPOSIT_WORDS],
    [DEPOSIT, PAGE_WORDS],
  ]);
  assert.match(String(findQuickPutIn(before)), /page/);
  const twice = lobby([[DEPOSIT + 0x400, DEPOSIT_WORDS]]);
  assert.match(String(findQuickPutIn(twice)), /Put In Item doesn't match/);
  const overlay = overlayWith(LOBBY, []);
  const file = Buffer.from(overlay.ovl.reader.buf);
  const report = patchQuickPutIn(overlay, { overlay: () => file } as unknown as Edits);
  assert.match(String(report.summary), /not applied/);
  assert.ok(file.every((b) => b === 0));
});

for (const region of ["EU", "US", "JP", "FUC"] as Region[]) {
  const disc = realDisc(region);
  test(`all four are found on the ${region} disc`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    for (const found of [
      findRepeat(game.eboot),
      findTextWaits(game.eboot),
      findSupplyWait(game.eboot),
      findQuickPutIn(game.lobbyTask),
    ]) {
      assert.ok(typeof found !== "string", `${region}: ${String(found)}`);
    }
  });
}
