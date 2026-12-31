/**
 * The Item List's table (`src/item-reference-data.ts`) is what its generator
 * makes of `data/` now, and reads back as what the site's pages say. This
 * file is `tsconfig.site.json`'s, as the generator imports the site.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BLOCK_BYTES,
  LINE_BYTES,
  MARK,
  TABS,
  encode,
  itemPages,
  pack,
} from "../scripts/item-reference-data.js";
import { ITEM_REFERENCE, ITEM_REFERENCE_LINES } from "../src/item-reference-data.js";
import { DISC_PAGE_BYTES, pageCheck } from "../src/patches/disc-page.js";

const pages = itemPages();
const { table, lines: packedLines } = encode();

/** `pack`'s other way, as blob/item-list.c's `unpack` does it. */
function unpack(packed: Buffer): Buffer {
  const out: number[] = [];
  for (let p = 0; p < packed.length;) {
    const flags = packed[p++];
    for (let bit = 0; bit < 8 && p < packed.length; bit++) {
      if (!(flags & (1 << bit))) {
        out.push(packed[p++]);
        continue;
      }
      const from = out.length - (packed[p] | ((packed[p + 1] >> 4) << 8)) - 1;
      const n = (packed[p + 1] & 15) + 3;
      p += 2;
      for (let k = 0; k < n; k++) out.push(out[from + k]);
    }
  }
  return Buffer.from(out);
}

test("the committed table is the generator's", () => {
  assert.ok(
    Buffer.from(ITEM_REFERENCE, "base64").equals(table) &&
      Buffer.from(ITEM_REFERENCE_LINES, "base64").equals(packedLines),
    "data/ or the site's item pages changed: pnpm --filter whetstone exec tsx scripts/item-reference-data.ts",
  );
});

test("packing gives back what went in, repeats and overlaps too", () => {
  for (const src of [[], [1], [1, 2, 3], Array(100).fill(7), [1, 2, 3, 1, 2, 3, 1, 2, 3, 4]]) {
    assert.deepEqual([...unpack(Buffer.from(pack(src)))], src);
  }
});

test("every item's lines are in one block, with its tabs in order", () => {
  const items = table.readUInt16LE(0);
  const blocks = table.readUInt16LE(4);
  const [index, blockIndex, strings] = [8, 12, 16].map((at) => table.readUInt32LE(at));
  const block = (k: number) => ({
    at: table.readUInt32LE(blockIndex + k * 12),
    first: table.readUInt32LE(blockIndex + k * 12 + 4),
    check: table.readUInt32LE(blockIndex + k * 12 + 8),
  });
  const lines = Buffer.concat(
    Array.from({ length: blocks }, (_, k) => {
      const page = packedLines.subarray(block(k).at, block(k + 1).at);
      assert.ok(page.length <= DISC_PAGE_BYTES);
      assert.equal(block(k).check, pageCheck(page));
      const bytes = unpack(page);
      assert.ok(bytes.length <= BLOCK_BYTES);
      assert.equal(bytes.length, (block(k + 1).first - block(k).first) * LINE_BYTES);
      return bytes;
    }),
  );
  const str = (offset: number) =>
    table.toString("utf8", strings + offset, table.indexOf(0, strings + offset));
  for (let id = 0; id < items; id++) {
    const first = table.readUInt16LE(index + id * 2);
    const last = table.readUInt16LE(index + id * 2 + 2);
    const firsts = Array.from({ length: blocks }, (_, k) => block(k).first);
    const inside = firsts.filter((f) => f > first && f < last);
    assert.deepEqual(inside, [], `item ${id} is split over two blocks`);
    const tabs: string[] = [];
    let headings = 0;
    for (let l = first; l < last; l++) {
      const at = l * LINE_BYTES;
      if (lines[at + 4] === MARK.tab) tabs.push(TABS[lines.readUInt16LE(at)]);
      if (lines[at + 4] === MARK.heading) {
        assert.notEqual(str(lines.readUInt16LE(at)), "");
        headings++;
      }
    }
    const page = pages.get(id) ?? new Map<string, never[]>();
    assert.deepEqual(tabs, [...page.keys()], `item ${id}'s tabs`);
    assert.equal(
      headings,
      [...page.values()].flat().filter((l: { kind: string }) => l.kind === "heading").length,
    );
    assert.equal(last - first, tabs.length + [...page.values()].flat().length);
  }
});
