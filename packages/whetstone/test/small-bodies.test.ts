import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import type { Edits } from "../src/edits.js";
import {
  MINUTE,
  SITES,
  patchSmallBodies,
  smallBodiesReport,
  type SmallBodies,
} from "../src/patches/small-bodies.js";
import { GAME_TASK } from "./game.js";

const AT = 0x400;
const STRIDE = 0x40;
const JAL = 0x0e6b24f6;
const NAMES = [...new Set(SITES.map((site) => site.name))];

interface Placed {
  site: number;
  at: number;
}

/** A synthetic `game_task` with each site's code as many times as `counts` says (the game's by default). */
function gameTask(counts = SITES.map((site) => site.count)): { file: Buffer; placed: Placed[] } {
  const total = counts.reduce((a, b) => a + b, 0);
  const file = Buffer.alloc(AT + total * STRIDE + 0x40);
  file.write("MWo3", 0, "latin1");
  file.writeUInt32LE(GAME_TASK, 0x08);
  file.write("game_task.ovl", 0x20, "latin1");
  const placed: Placed[] = [];
  let at = AT;
  counts.forEach((count, site) => {
    for (let c = 0; c < count; c++) {
      SITES[site]!.words.forEach((w, k) => file.writeUInt32LE((w ?? JAL) >>> 0, at + k * 4));
      placed.push({ site, at });
      at += STRIDE;
    }
  });
  return { file, placed };
}

function patched(file: Buffer): { out: Buffer; result: SmallBodies } {
  const out = Buffer.from(file);
  const edits = { overlay: () => out } as unknown as Edits;
  return { out, result: patchSmallBodies({ index: 0, ovl: parseOvl(file) }, edits) };
}

test("small bodies: every short timer becomes a minute, and nothing else changes", () => {
  const { file, placed } = gameTask();
  const { out, result } = patched(file);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.raised.sort(), [...NAMES].sort());
  let changed = 0;
  for (const { site, at } of placed) {
    const { words, timers } = SITES[site]!;
    words.forEach((_, k) => {
      const before = file.readUInt32LE(at + k * 4);
      const after = out.readUInt32LE(at + k * 4);
      if (timers.includes(k)) {
        // The same `li` into the same register, now a minute; it was shorter.
        assert.ok((before & 0xffff) < MINUTE, `${SITES[site]!.name} word ${k}`);
        assert.equal(after >>> 16, before >>> 16);
        assert.equal(after & 0xffff, MINUTE);
        changed++;
      } else {
        assert.equal(after, before);
      }
    });
  }
  // 4 raptors, 4 crabs, Remobra, 4 Cephalos, 2 Bullfango, Vespoids, 4 Blango/Conga.
  assert.equal(changed, 20);
  const outside = [...out].filter((b, i) => b !== file[i]).length;
  assert.ok(outside <= changed * 2);
  assert.equal(smallBodiesReport(result).summary, "Small monster bodies: a minute to carve");
});

test("small bodies: a name whose code isn't there the game's number of times is left alone", () => {
  for (let s = 0; s < SITES.length; s++) {
    for (const delta of [-1, 1]) {
      const counts = SITES.map((site) => site.count);
      counts[s]! += delta;
      const { file, placed } = gameTask(counts);
      const { out, result } = patched(file);
      const name = SITES[s]!.name;
      assert.deepEqual(result.missing, [name]);
      assert.ok(!result.raised.includes(name));
      // Every site of that name keeps the game's times, the other names' change.
      for (const { site, at } of placed) {
        const same = SITES[site]!.timers.every(
          (k) => out.readUInt32LE(at + k * 4) === file.readUInt32LE(at + k * 4),
        );
        assert.equal(same, SITES[site]!.name === name, `${name} ${delta}: ${SITES[site]!.name}`);
      }
      assert.match(smallBodiesReport(result).summary ?? "", new RegExp(`except ${name}`));
    }
  }
});

test("small bodies: a changed word, the jals included, isn't the code", () => {
  for (let k = 0; k < SITES[0]!.words.length; k++) {
    const { file, placed } = gameTask();
    const first = placed.find((p) => p.site === 0)!;
    file.writeUInt32LE(SITES[0]!.words[k] === null ? 0 : 0x24020001, first.at + k * 4);
    assert.ok(patched(file).result.missing.includes(SITES[0]!.name), `word ${k}`);
  }
});

test("small bodies: nothing found, nothing written", () => {
  const { file } = gameTask(SITES.map(() => 0));
  const { out, result } = patched(file);
  assert.deepEqual(result.raised, []);
  assert.ok(out.equals(file));
  assert.match(smallBodiesReport(result).summary ?? "", /not applied/);
});
