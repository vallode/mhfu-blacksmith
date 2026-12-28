import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import type { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import {
  netPatienceReport,
  PATIENCE,
  PATIENCE_CODE,
  patchNetPatience,
} from "../src/patches/net-patience.js";
import { openDisc, realDisc } from "./real-discs.js";

function patched(eboot: Buffer) {
  const out = Buffer.from(eboot);
  let edited = false;
  const edits = { eboot: () => ((edited = true), out) } as unknown as Edits;
  const result = patchNetPatience(eboot, edits);
  const changed: [number, number][] = [];
  for (let at = 0; at + 4 <= out.length; at += 4) {
    if (out.readUInt32LE(at) !== eboot.readUInt32LE(at)) changed.push([at, out.readUInt32LE(at)]);
  }
  return { result, changed, edited };
}

/** An ELF of one segment at 0x08804000 (file offset 0x60), with the code at each of `at`. */
function elf(...at: number[]): Buffer {
  const file = Buffer.alloc(0x400);
  file.writeUInt32LE(0x464c457f, 0);
  file.writeUInt32LE(0x34, 0x1c);
  file.writeUInt16LE(1, 0x2c);
  file.writeUInt32LE(1, 0x34);
  file.writeUInt32LE(0x60, 0x38);
  file.writeUInt32LE(0x08804000, 0x3c);
  file.writeUInt32LE(0x3a0, 0x44);
  for (const a of at) PATIENCE_CODE.forEach((w, k) => file.writeUInt32LE(w, 0x60 + a + k * 4));
  return file;
}

test("net patience: only the 20 seconds change, to 60", () => {
  const { result, changed } = patched(elf(0x40));
  assert.equal(result, 0x08804040);
  assert.deepEqual(changed, [[0xa0, PATIENCE[1]]]);
  assert.doesNotMatch(netPatienceReport(result).summary!, /not applied/);
});

test("net patience: no EBOOT code, none that matches or two that do are left alone", () => {
  for (const file of [Buffer.alloc(0x400), elf(), elf(0x40, 0x100)]) {
    const { result, edited } = patched(file);
    assert.equal(typeof result, "string");
    assert.match(netPatienceReport(result).summary!, /: not applied/);
    assert.equal(edited, false);
  }
});

const ON_DISC = { EU: 0x088ab0e4, US: 0x088ab0e4, JP: 0x088adf68, FUC: 0x088adf68 } as const;
for (const [region, at] of Object.entries(ON_DISC)) {
  const disc = realDisc(region as keyof typeof ON_DISC);
  test(`${region}: how long a silent hunter is kept is found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const { eboot } = await loadGame(source, new PatchableImage(source).iso);
    const { result, changed } = patched(eboot!);
    assert.equal(typeof result === "number" ? result.toString(16) : result, at.toString(16));
    assert.equal(changed.length, 1);
  });
}
