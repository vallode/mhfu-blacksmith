/**
 * Tables that stay on the disc (`src/patches/disc-page.ts`, `blob/disc-page.c`):
 * where `linkBlob` puts them in the file, and the page the blob reads.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DISC_PAGE_OBJECTS } from "../src/blob/disc-page-object.js";
import { TOWN_FILE_ALIGN, decodeObjects, linkBlob } from "../src/blob/link.js";
import { DISC_PAGE_BYTES, pageCheck } from "../src/patches/disc-page.js";
import { BLOB, DISC_IO, bootBlob, runtimeObjects } from "./game.js";

const A = Buffer.from("the first table");
const B = Buffer.alloc(DISC_PAGE_BYTES + 1, 7);
const objects = () => decodeObjects(DISC_PAGE_OBJECTS);

test("the tables are in the file, after the image and the bank, and in no memory", () => {
  const link = (disc: Record<string, Buffer>, town?: Parameters<typeof linkBlob>[5]) =>
    linkBlob(
      [...runtimeObjects(), ...objects()],
      BLOB,
      DISC_IO,
      Infinity,
      {},
      town,
      undefined,
      disc,
    );
  const bank = { at: 0x09b23b40, room: 0x1000, tables: { rf_test_table: Buffer.alloc(24, 1) } };
  const without = link({});
  for (const town of [undefined, bank]) {
    const blob = link({ rf_test_a: A, rf_test_b: B }, town);
    const at = blob.symbols.get("rf_test_a")!;
    assert.equal(blob.image.length % TOWN_FILE_ALIGN, 0, "the loader's read stops short of them");
    assert.ok(blob.image.length - without.image.length < TOWN_FILE_ALIGN);
    assert.equal(at, blob.image.length + (blob.town?.stored.length ?? 0));
    assert.deepEqual(blob.file.subarray(at, at + A.length), A);
    const b = blob.symbols.get("rf_test_b")!;
    assert.equal(b % 4, 0);
    assert.deepEqual(blob.file.subarray(b, b + B.length), B);
    const other = link({ rf_test_a: A, rf_test_b: Buffer.alloc(B.length, 8) }, town);
    assert.notEqual(other.build, blob.build, "the build id covers them");
  }
  assert.throws(() => link({ rf_init: A }), /defined twice/);
});

test("the header's longest page is the patches'", () => {
  const header = readFileSync(new URL("../blob/disc-page.h", import.meta.url), "utf8");
  assert.equal(Number(/#define RF_DISC_PAGE_BYTES (\d+)/.exec(header)![1]), DISC_PAGE_BYTES);
});

test("a page is kept until another is asked for, and one that's wrong or too long is refused", () => {
  const g = bootBlob({ objects: objects(), disc: { rf_test_a: A, rf_test_b: B } });
  const [a, b] = ["rf_test_a", "rf_test_b"].map(g.symbol) as [number, number];
  const ask = (at: number, bytes: number, check: number) =>
    g.cpu.call(g.symbol("rf_disc_page"), [at, bytes, check]) >>> 0;
  const page = ask(a, A.length, pageCheck(A));
  assert.equal(g.cpu.string(page), A.toString());
  assert.equal(page % 64, 0, "on a cache line");
  assert.equal(ask(a, A.length, pageCheck(A)), page);
  assert.equal(g.disc!.reads.length, 1);
  const full = B.subarray(0, DISC_PAGE_BYTES);
  assert.equal(ask(b, full.length, pageCheck(full)), page, "the same buffer");
  assert.equal(ask(b + 4, B.length, pageCheck(B)), 0, "past it");
  assert.equal(g.disc!.reads.length, 2, "without a read");
  assert.equal(ask(a, A.length, 1), 0, "another's checksum");
  assert.equal(ask(a, A.length, pageCheck(A)), 0, "tried again later");
  for (let k = 0; k < 29; k++) ask(a, A.length, pageCheck(A));
  assert.equal(ask(a, A.length, pageCheck(A)), page);
});
