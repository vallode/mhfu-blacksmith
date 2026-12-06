import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSfo } from "mhfu-extract/src/container/sfo.js";
import {
  WHETSTONE_DISC_ID,
  patchDiscId,
  whetstoneRegion,
  withDiscId,
} from "../src/patches/disc-id.js";
import { buildSfo } from "./fixtures.js";

test("the disc ID is replaced, its region is kept, and nothing else in PARAM.SFO moves", () => {
  for (const [id, region] of [
    ["ULES01213", "eu"],
    ["ULUS10391", "us"],
    ["ULJM05500", "jp"],
  ] as const) {
    const sfo = buildSfo(id);
    const out = withDiscId(sfo, WHETSTONE_DISC_ID, region);
    assert.ok(out);
    assert.equal(out.length, sfo.length);
    const before = parseSfo(sfo);
    const after = parseSfo(out);
    assert.equal(after.get("DISC_ID"), WHETSTONE_DISC_ID);
    for (const [key, value] of before) if (key !== "DISC_ID") assert.equal(after.get(key), value);
    assert.equal(whetstoneRegion(out), region);
    assert.equal(whetstoneRegion(sfo), null);
  }
});

test("a PARAM.SFO that can't hold the ID is left alone", () => {
  assert.equal(withDiscId(Buffer.alloc(8), WHETSTONE_DISC_ID, "eu"), null);
  const files = new Map<string, Buffer>();
  const edits = { discFile: (p: string, d: Buffer) => files.set(p, d) } as never;
  assert.equal(patchDiscId(undefined, "eu", edits), "PARAM.SFO wasn't loaded");
  assert.equal(patchDiscId(buildSfo("ULES01213"), "eu", edits), null);
  assert.equal(files.size, 1);
});
