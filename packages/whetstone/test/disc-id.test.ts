import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSfo } from "mhfu-extract/src/container/sfo.js";
import {
  WHETSTONE_DISC_ID,
  discIdReport,
  patchDiscId,
  whetstoneRegion,
  withDiscId,
  whetstoneTitle,
  withTitle,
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

const EU_TITLE = "MONSTER HUNTER FREEDOM UNITE™";
const FU = whetstoneTitle("eu", false);

test("the title names the game the disc was made from, Whetstone and its version", () => {
  assert.match(FU, /^MONSTER HUNTER FREEDOM UNITE WHETSTONE \d{4}\.\d{2}\.\d{2}/);
  assert.equal(whetstoneTitle("us", false), FU);
  // FUComplete is a JP disc in English, so it's Freedom Unite; a plain JP disc is MHP2G.
  assert.equal(whetstoneTitle("jp", true), FU);
  assert.equal(whetstoneTitle("jp", false), FU.replace("FREEDOM UNITE", "PORTABLE 2nd G"));
});

test("the title is replaced, a longer one than it had included, and nothing else moves", () => {
  for (const title of [EU_TITLE, "MONSTER HUNTER FREEDOM UNITE COMPLETE v1.4.0"]) {
    const sfo = buildSfo("ULJM05500", title);
    const out = withTitle(sfo, FU);
    assert.ok(out);
    assert.equal(out.length, sfo.length);
    const after = parseSfo(out);
    assert.equal(after.get("TITLE"), FU);
    assert.equal(after.get("DISC_ID"), "ULJM05500");
    assert.equal(out.readUInt32LE(0x14 + 16 + 4), Buffer.byteLength(FU) + 1);
  }
});

test("a title longer than its field, no TITLE field, or one of another format is left alone", () => {
  assert.equal(withTitle(buildSfo("ULES01213", "X"), "X".repeat(128)), null);
  assert.ok(withTitle(buildSfo("ULES01213", "X"), "X".repeat(127)));
  assert.equal(withTitle(buildSfo("ULES01213"), FU), null);
  assert.equal(withTitle(Buffer.alloc(8), FU), null);
  for (const format of [0x0004, 0x0404]) {
    const sfo = buildSfo("ULES01213", EU_TITLE);
    sfo.writeUInt16LE(format, 0x14 + 16 + 2);
    assert.equal(withTitle(sfo, FU), null);
  }
});

test("patchDiscId writes one PARAM.SFO with both, or with whichever fits", () => {
  const files = new Map<string, Buffer>();
  const edits = { discFile: (p: string, d: Buffer) => files.set(p, d) } as never;
  const sfoPath = "/PSP_GAME/PARAM.SFO";
  const noTitleField = "PARAM.SFO has no TITLE field (a NUL-terminated string) that holds it";
  const noIdField = "PARAM.SFO has no DISC_ID field that holds it";

  const missing = patchDiscId(undefined, "eu", false, edits);
  assert.deepEqual(missing, {
    name: FU,
    id: "PARAM.SFO wasn't loaded",
    title: "PARAM.SFO wasn't loaded",
  });
  assert.equal(files.size, 0);

  for (const [region, fuc, title] of [
    ["eu", false, EU_TITLE],
    ["jp", true, "MONSTER HUNTER FREEDOM UNITE COMPLETE v1.4.0"],
    ["jp", false, "MONSTER HUNTER PORTABLE 2nd G"],
  ] as const) {
    files.clear();
    const both = patchDiscId(buildSfo("ULES01213", title), region, fuc, edits);
    assert.deepEqual(both, { name: whetstoneTitle(region, fuc), id: null, title: null });
    const written = parseSfo(files.get(sfoPath)!);
    assert.equal(written.get("DISC_ID"), WHETSTONE_DISC_ID);
    assert.equal(written.get("TITLE"), whetstoneTitle(region, fuc));
    assert.equal(whetstoneRegion(files.get(sfoPath)!), region);
  }

  files.clear();
  const noTitle = patchDiscId(buildSfo("ULES01213"), "eu", false, edits);
  assert.deepEqual(noTitle, { name: FU, id: null, title: noTitleField });
  assert.equal(parseSfo(files.get(sfoPath)!).get("DISC_ID"), WHETSTONE_DISC_ID);

  // A DISC_ID field too small for the ID: the title still changes.
  files.clear();
  const small = buildSfo("ULES01213", EU_TITLE);
  small.writeUInt32LE(8, 0x14 + 8);
  const noId = patchDiscId(small, "eu", false, edits);
  assert.deepEqual(noId, { name: FU, id: noIdField, title: null });
  const written = parseSfo(files.get(sfoPath)!);
  assert.equal(written.get("DISC_ID"), "ULES01213");
  assert.equal(written.get("TITLE"), FU);

  files.clear();
  assert.deepEqual(patchDiscId(Buffer.alloc(8), "eu", false, edits), {
    name: FU,
    id: noIdField,
    title: noTitleField,
  });
  assert.equal(files.size, 0);

  // Whatever is left out says "isn't in this image", which check:discs fails on.
  const both = discIdReport({ name: FU, id: null, title: null });
  assert.match(both.summary ?? "", /WHST00001; title: Whetstone's/);
  assert.ok(both.notes.every((note) => !/isn't in this image/.test(note)));
  assert.ok(both.notes.some((note) => note.includes(FU)));
  const idOut = discIdReport(noId);
  assert.match(idOut.summary ?? "", /unchanged.*title: Whetstone's/);
  assert.match(idOut.notes[0]!, /game ID isn't in this image: PARAM.SFO has no DISC_ID/);
  const titleOut = discIdReport(noTitle);
  assert.match(titleOut.summary ?? "", /WHST00001; title: unchanged/);
  assert.match(titleOut.notes[1]!, /title isn't in this image: PARAM.SFO has no TITLE/);
  assert.equal(discIdReport(missing).notes.filter((n) => /isn't in this image/.test(n)).length, 2);
});
