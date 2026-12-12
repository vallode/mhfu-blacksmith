// findOnlineState (src/patches/pact.ts): the network state's online word,
// which tells the Hunter's Pact that a quest is online (then the party votes).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findPadSites } from "../src/patches/game-hooks.js";
import { findOnlineState } from "../src/patches/pact.js";
import { memorySource } from "./fixtures.js";
import { realDisc, type Region } from "./real-discs.js";

const VADDR = 0x08804000;

/** `lui v0, hi(net); lw a0, lo(net)(v0); addiu v1, zero, one; lui v0, hi(online); addu; lw v0, lo(online)(v0)`. */
function check(net: number, online: number, one = 1): number[] {
  const hi = (a: number) => ((a + 0x8000) >>> 16) & 0xffff;
  const lo = (a: number) => a & 0xffff;
  return [
    0x3c020000 | hi(net),
    0x8c440000 | lo(net),
    0x24030000 | one,
    0x3c020000 | hi(online),
    0x00821021,
    0x8c420000 | lo(online),
  ];
}

function find(...sites: number[][]) {
  const words = sites.flatMap((s) => [0, ...s, 0]);
  const elf = Buffer.alloc(words.length * 4);
  words.forEach((w, i) => elf.writeUInt32LE(w >>> 0, i * 4));
  return findOnlineState(elf, { offset: 0, vaddr: VADDR, size: elf.length });
}

const EU = { net: 0x08a631a0, online: 0xf7a57c };

test("the online word is the global and offset most of the game's checks read", () => {
  const near = check(EU.net, 0xf7a574);
  assert.deepEqual(find(check(EU.net, EU.online), near, check(EU.net, EU.online)), EU);
});

test("no online word where the checks split evenly, or where there are none", () => {
  assert.equal(find(check(EU.net, EU.online), check(EU.net, 0xf7a574)), null);
  assert.equal(find(), null);
});

test("the same loads with another constant or another offset's high half aren't the online check", () => {
  // EU 0x089CC438 + 0x6AF14 is read the same way, and outnumbers the online word.
  const other = check(0x089cc438, 0x6af14);
  assert.deepEqual(find(other, other, other, check(EU.net, EU.online)), EU);
  assert.equal(find(check(EU.net, EU.online, 2)), null);
});

const EXPECTED: Record<Region, { net: number; online: number }> = {
  EU,
  US: { net: 0x08a632c0, online: 0xf7a57c },
  JP: { net: 0x08a5e270, online: 0xf7a3bc },
  FUC: { net: 0x08a5e270, online: 0xf7a3bc },
};

for (const region of Object.keys(EXPECTED) as Region[]) {
  const disc = realDisc(region);
  test(`${region}: the online word is found`, { skip: disc.skip }, async () => {
    const source = new OverlaySource(memorySource(readFileSync(disc.path)));
    const game = await loadGame(source, new PatchableImage(source).iso);
    const pad = findPadSites(game.eboot!);
    assert.notEqual(typeof pad, "string");
    if (typeof pad === "string") return;
    assert.deepEqual(findOnlineState(game.eboot!, pad.segment), EXPECTED[region]);
  });
}
