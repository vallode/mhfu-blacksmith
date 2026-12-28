import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment } from "../src/patches/mips.js";
import {
  SEARCH_WORDS,
  WAIT_WORDS,
  findSearch,
  findWait,
  patchSpareCpu,
} from "../src/patches/spare-cpu.js";
import type { Edits } from "../src/edits.js";
import { VADDR, elfWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const WAIT = VADDR + 0x400;
const SEARCH = VADDR + 0x100;
const IDS = VADDR + 0x2000;
const DONE = VADDR + 0x3000;
const SYNC = VADDR + 0x800;
const DELAY = VADDR + 0x808;
const MODULE = VADDR + 0xc00;
const LIBS = VADDR + 0xc80;
const NIDS = VADDR + 0xd00;
const END = 60000;

/** With a global's address in the words that load it (the upper half at `lui`, the lower at `low`). */
const pointing = (words: readonly number[], at: number, uppers: number[], lowers: number[]) =>
  words.map((w, k) => {
    if (uppers.includes(k)) return (w & 0xffff0000) | ((at + 0x8000) >>> 16);
    return lowers.includes(k) ? (w & 0xffff0000) | (at & 0xffff) : w;
  });

function eboot({
  ids = [3, 7, 8, 500, 1001, 40000],
  end = END,
  wait = pointing(WAIT_WORDS, DONE, [0, 6], [1, 9]),
  search = pointing(SEARCH_WORDS, IDS, [0, 2], [1, 6]),
  nids = [0xb287bd61, 0xceadeb47],
  waitAt = WAIT,
  size = 0x10000,
} = {}): Buffer {
  const elf = elfWith(
    [
      [waitAt, wait],
      [SEARCH, search],
      // sceModuleInfo's imports, and one library of two functions.
      [MODULE + 0x2c, [LIBS, LIBS + 0x14]],
      [LIBS, [0, 0, (2 << 16) | 5, NIDS, SYNC]],
      [NIDS, nids],
    ],
    { size, paddr: MODULE - VADDR + 0x100 },
  );
  [...ids, end].forEach((id, k) => elf.writeUInt16LE(id, 0x100 + IDS - VADDR + k * 2));
  return elf;
}

/** The EBOOT in memory, its game functions the CPU's. */
function load(elf: Buffer): Cpu {
  const cpu = new Cpu();
  const { offset, vaddr, size } = codeSegment(elf)!;
  const words = Array.from({ length: size >> 2 }, (_, k) => elf.readUInt32LE(offset + k * 4));
  cpu.load(vaddr, words);
  return cpu;
}

function patched(elf: Buffer): Buffer {
  const out = Buffer.from(elf);
  const report = patchSpareCpu(elf, { eboot: () => out } as unknown as Edits);
  assert.equal(report.summary, "Less CPU use", report.notes.join(" "));
  return out;
}

test("the search gives what the game's does, for every ID", () => {
  for (const ids of [[3, 7, 8, 500, 1001, 40000], [5], [0, 1, 2]]) {
    const before = load(eboot({ ids }));
    const after = load(patched(eboot({ ids })));
    for (let id = 0; id < 0x10000; id += id < 1100 ? 1 : 37) {
      const want = ids.indexOf(id);
      assert.equal(after.call(SEARCH, [0, id]), want < 0 ? 0xffff : want, `ID ${id}`);
      assert.equal(before.call(SEARCH, [0, id]), want < 0 ? 0xffff : want, `the game's, ID ${id}`);
    }
    assert.equal(after.call(SEARCH, [0, 0x10000 + ids[0]!]), 0, "only the ID's low half counts");
  }
});

test("the wait syncs, then sleeps until the list's callback has run", () => {
  for (const looks of [0, 1, 3]) {
    const cpu = load(patched(eboot()));
    const calls: string[] = [];
    let left = looks;
    if (!looks) cpu.setU8(DONE, 1);
    cpu.native.set(SYNC, () => {
      calls.push(`sync ${cpu.reg[4]}`);
      return 0;
    });
    cpu.native.set(DELAY, () => {
      calls.push(`delay ${cpu.reg[4]}`);
      if (--left === 0) cpu.setU8(DONE, 1);
      return 0;
    });
    cpu.call(SEARCH, [0, 3]);
    const sp = cpu.reg[29];
    cpu.call(WAIT, []);
    assert.deepEqual(calls, ["sync 0", ...Array<string>(looks).fill("delay 100")]);
    assert.equal(cpu.reg[29], sp, "the stack is as it was");
  }
});

test("left alone where something doesn't match", () => {
  const other = (words: readonly number[], k: number) =>
    words.map((w, i) => (i === k ? w ^ 0x40 : w));
  const wait = pointing(WAIT_WORDS, DONE, [0, 6], [1, 9]);
  const search = pointing(SEARCH_WORDS, IDS, [0, 2], [1, 6]);
  const refused = {
    eboot: () => assert.fail("the EBOOT was opened for writing"),
  } as unknown as Edits;
  const waits: [Buffer, RegExp][] = [
    [Buffer.alloc(0x100), /isn't an ELF/],
    [eboot({ wait: other(wait, 2) }), /wait for the graphics chip doesn't match/],
    [eboot({ nids: [0xb287bd61, 1] }), /lacks an import/],
    [eboot({ nids: [1, 0xceadeb47] }), /lacks an import/],
    [eboot({ wait: other(wait, 9) }), /looks at two places/],
    [eboot({ wait: wait.map((w, k) => (k === 6 ? w + 1 : w)) }), /looks at two places/],
  ];
  for (const [elf, why] of waits) {
    assert.match(String(findWait(elf)), why);
    assert.match(patchSpareCpu(elf, refused).notes.join(" "), /isn't in this image/);
  }
  // The search can't go in, and the wait still does.
  const at = (vaddr: number) => pointing(SEARCH_WORDS, vaddr, [0, 2], [1, 6]);
  const searches: [Parameters<typeof eboot>[0], RegExp][] = [
    [{ search: other(search, 4) }, /search for a quest's ID doesn't match/],
    [{ search: other(search, 6) }, /reads two lists/],
    [{ search: other(search, 3) }, /end some other way/],
    [{ ids: [3, 2] }, /aren't in order/],
    [{ ids: [3, 3] }, /aren't in order/],
    [{ ids: [] }, /have no end/],
    [{ ids: Array.from({ length: 2100 }, (_, k) => k + 1) }, /have no end/],
    [{ search: at(VADDR - 0x100) }, /aren't in the EBOOT/],
    [{ search: at(VADDR + 0x20000) }, /aren't in the EBOOT/],
    [{ waitAt: VADDR + 0x30000, size: 0x40000 }, /too far apart/],
  ];
  for (const [options, why] of searches) {
    const elf = eboot(options);
    const waitAt = options?.waitAt ?? WAIT;
    assert.match(String(findSearch(elf, waitAt)), why);
    const out = Buffer.from(elf);
    const report = patchSpareCpu(elf, { eboot: () => out } as unknown as Edits);
    assert.match(report.notes.join(" "), why);
    const [before, after] = [load(elf), load(out)];
    assert.equal(after.u32(waitAt), 0x27bdfff0, "the wait is in");
    for (let k = 0; k < SEARCH_WORDS.length; k++) {
      assert.equal(after.u32(SEARCH + k * 4), before.u32(SEARCH + k * 4));
    }
  }
  assert.match(patchSpareCpu(null, refused).notes.join(" "), /wasn't loaded/);
});

/** EU and US share their code's addresses, JP and FUC theirs. */
for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: every quest ID is found where the game finds it`,
    { skip: disc.skip },
    async () => {
      const source = openDisc(disc.path);
      const { eboot: elf } = await loadGame(source, new PatchableImage(source).iso);
      const wait = findWait(elf!);
      assert.ok(typeof wait !== "string", String(wait));
      const search = findSearch(elf!, wait.at);
      assert.ok(typeof search !== "string", String(search));
      const [before, after] = [load(elf!), load(patched(elf!))];
      let known = 0;
      for (let id = 0; id < 0x10000; id += id < 0x4000 ? 1 : 61) {
        const place = before.call(search.at, [0, id]);
        assert.equal(after.call(search.at, [0, id]), place, `ID ${id}`);
        if (place !== 0xffff) known++;
      }
      assert.ok(known > 400, `${known} quests`);
    },
  );
}
