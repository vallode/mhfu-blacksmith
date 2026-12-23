import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edits } from "../src/edits.js";
import type { GameData } from "../src/game/load.js";
import {
  FUC_HORN_ROWS,
  FUC_SIEGE_CAPS,
  FUCOMPLETE_LOAD_WRITES,
  fucompleteClashes,
  fucompleteReport,
  isFuComplete,
} from "../src/patches/fucomplete.js";

const LOBBY = 0x09a5a580;
/** A `lobby_task`-sized overlay at FUC's load base, all zero. */
function overlay(size = 0xb0800): Buffer {
  const buf = Buffer.alloc(size);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  return buf;
}

/** A game whose DATA.BIN files are `files`, with `edited` as the edits' changed files. */
function clashes(files: Map<number, Buffer>, edited: Map<number, Buffer>) {
  const game = { dataBin: { read: (index: number) => files.get(index)! } } as unknown as GameData;
  return fucompleteClashes(game, { files: edited } as unknown as Edits);
}

/** `file` with the word at `vaddr` changed. */
function changed(file: Buffer, vaddr: number): Buffer {
  const out = Buffer.from(file);
  // The overlay's code starts at its load base + 0x80, at file offset 0x80.
  out.writeUInt32LE(0x12345678, vaddr - LOBBY);
  return out;
}

test("fucomplete: a FUComplete EBOOT is told by its loader's path", () => {
  assert.equal(isFuComplete(Buffer.from("..disc0:/FUC/PRELOAD.BIN\0..", "latin1")), true);
  assert.equal(isFuComplete(Buffer.from("..disc0:/PSP_GAME/USRDIR/DATA.BIN\0..", "latin1")), false);
});

test("fucomplete: a changed word FUComplete writes as lobby_task loads is a clash", () => {
  const lobby = overlay();
  const files = new Map([[50, lobby]]);
  // The type 7 Item Box case's first word, where its guild hall chest check's jump goes.
  assert.ok(FUCOMPLETE_LOAD_WRITES.get(50)!.includes(0x09aa8de8));
  assert.deepEqual(clashes(files, new Map([[50, changed(lobby, 0x09aa8de8)]])), ["50:0x09AA8DE8"]);
  // The init call two words on, which it leaves (and comes back to), isn't.
  assert.deepEqual(clashes(files, new Map([[50, changed(lobby, 0x09aa8df0)]])), []);
  // Nor is a file that wasn't changed, or one that isn't an overlay.
  assert.deepEqual(clashes(files, new Map()), []);
  files.set(51, Buffer.alloc(0x100));
  assert.deepEqual(clashes(files, new Map([[51, Buffer.alloc(0x100, 1)]])), []);
});

test("fucomplete: a listed word outside its overlay is a clash, as it can't be checked", () => {
  // File 53 too short to hold either challenge quest address.
  const short = overlay(0x1000);
  const files = new Map([[53, short]]);
  assert.deepEqual(clashes(files, new Map([[53, changed(short, LOBBY + 0x800)]])), [
    "53:0x09A5EF1C (not in the file)",
    "53:0x09A69514 (not in the file)",
  ]);
});

test("fucomplete: the report names each clash", () => {
  const report = fucompleteReport(["50:0x09AA8DE8", "50:0x09AA8DEC"]);
  assert.match(
    report.notes[0]!,
    /FUComplete rewrites words this disc changed when their code loads: 50:0x09AA8DE8, 50:0x09AA8DEC\./,
  );
});

test("fucomplete: FUComplete's own Horn bytes in game_task aren't a clash; others are", () => {
  const game = overlay(0x1b2000);
  const files = new Map([[51, game]]);
  const at = FUC_HORN_ROWS.at - LOBBY;
  const out = Buffer.from(game);
  for (const [offset, value] of FUC_HORN_ROWS.bytes) out[at + offset] = value;
  assert.deepEqual(clashes(files, new Map([[51, out]])), []);
  // Another value there, or a byte of the same word FUComplete doesn't write, is.
  const other = Buffer.from(out);
  other[at + 2] = 30;
  assert.deepEqual(clashes(files, new Map([[51, other]])), ["51:0x09BF7900"]);
  const beside = Buffer.from(out);
  beside[at + 3] = 1;
  assert.deepEqual(clashes(files, new Map([[51, beside]])), ["51:0x09BF7900"]);
});

test("fucomplete: clearing the siege monsters' caps isn't a clash; another word there is", () => {
  const game = overlay(0x1b2000);
  for (const at of FUC_SIEGE_CAPS) game.writeUInt32LE(0x284103e8, at - LOBBY);
  const files = new Map([[51, game]]);
  const out = Buffer.from(game);
  for (const at of FUC_SIEGE_CAPS) out.writeUInt32LE(0, at - LOBBY);
  assert.deepEqual(clashes(files, new Map([[51, out]])), []);
  out.writeUInt32LE(1, 0x09ac3148 - LOBBY);
  assert.deepEqual(clashes(files, new Map([[51, out]])), ["51:0x09AC3148"]);
});
