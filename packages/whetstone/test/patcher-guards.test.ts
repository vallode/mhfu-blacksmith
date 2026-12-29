import assert from "node:assert/strict";
import { test } from "node:test";
import { encryptDataBinBlock } from "mhfu-extract/src/container/databin.js";
import { Iso9660Reader } from "mhfu-extract/src/container/iso9660.js";
import { DataBinCipher } from "../src/disc/databin.js";
import { SECTOR_SIZE, readTransformed, type TransformedRange } from "../src/disc/image.js";
import { checkDisc, EBOOT_PATH } from "../src/game/load.js";
import { fnv1a } from "../src/hash.js";
import { decodePayload, encodePayload, SettingsError } from "../src/options.js";
import { buildIso, buildSfo, memorySource } from "./fixtures.js";

const base64url = (text: string | Buffer) => Buffer.from(text).toString("base64url");

test("fnv1a is the same for bytes, a list and any other iterable", () => {
  const list = Array.from({ length: 1000 }, (_, i) => i * 7 - 300); // past 8 bits both ways
  const bytes = Uint8Array.from(list);
  assert.equal(fnv1a(Buffer.from("foobar")), 0xbf9cf968); // the published test vector
  assert.equal(fnv1a([]), 0x811c9dc5);
  assert.equal(fnv1a(bytes), fnv1a(new Set(list).values()));
  assert.equal(fnv1a(list), fnv1a(bytes));
});

test("readTransformed writes over the bytes read only when their source says they're fresh", () => {
  const plain = Buffer.alloc(3 * SECTOR_SIZE, 0x5a);
  const encrypted = encryptDataBinBlock(plain, 2);
  const cipher = new DataBinCipher([2, 5], "eu");
  const file = Buffer.concat([Buffer.alloc(2 * SECTOR_SIZE), encrypted]);
  const before = Buffer.from(file);
  let inPlace = 0;
  const range: TransformedRange = {
    start: 0,
    end: file.length,
    transform: (bytes, offset) => cipher.decrypt(bytes, offset),
    transformInPlace: (bytes, offset) => {
      inPlace++;
      cipher.decryptInPlace(bytes, offset);
    },
  };
  const from = 2 * SECTOR_SIZE + 100;
  // This source gives views of `file`.
  const views = memorySource(file);
  assert.ok(readTransformed(views, range, from, file.length).equals(plain.subarray(100)));
  assert.equal(inPlace, 0);
  assert.ok(file.equals(before), "the source's own bytes are untouched");

  const fresh = {
    ...views,
    readsFresh: true,
    read: (offset: number, length: number) => Buffer.from(views.read(offset, length)),
  };
  assert.ok(readTransformed(fresh, range, from, file.length).equals(plain.subarray(100)));
  assert.equal(inPlace, 1);
  assert.ok(file.equals(before));
});

test("settings strings are the base64url Buffer makes, whatever their text and length", () => {
  for (const text of ["", "a", "ab", "abc", "é日本🐗", "?>~\u007f\u00ff", "x".repeat(300_000)]) {
    const encoded = encodePayload("WS", { text });
    assert.equal(encoded, `WS${base64url(JSON.stringify({ text }))}`);
    assert.deepEqual(decodePayload("WS", encoded), { text });
  }
});

test("damaged settings strings are taken or refused as Buffer's decoding did", () => {
  const good = base64url('{"v":12}'); // 11 characters
  const whole = base64url('{"v":1234}x'.slice(0, 10) + "  "); // 16: one more holds no byte
  assert.deepEqual(decodePayload("WS", `WS${whole}A`), { v: 1234 });
  for (const bad of [
    `${good}=`,
    `${good}+`,
    `${good} A`,
    good.slice(0, -2),
    "",
    base64url("[1]"),
    base64url("null"),
    base64url("\ufeff{}"), // a byte order mark
  ]) {
    assert.throws(() => decodePayload("WS", `WS${bad}`), SettingsError, bad);
  }
});

test("checkDisc reads only the start of an encrypted EBOOT, and all of any other", () => {
  const check = (magic: string) => {
    const eboot = Buffer.concat([Buffer.from(magic), Buffer.alloc(10_000)]);
    const source = memorySource(
      buildIso([
        { path: "PSP_GAME/PARAM.SFO", data: buildSfo("ULES01213") },
        { path: "PSP_GAME/SYSDIR/EBOOT.BIN", data: eboot },
      ]),
    );
    const at = new Iso9660Reader(source).stat(EBOOT_PATH).lba * SECTOR_SIZE;
    const lengths: number[] = [];
    const counted = {
      ...source,
      read: (offset: number, length: number) => {
        if (offset === at) lengths.push(length);
        return source.read(offset, length);
      },
    };
    assert.equal(checkDisc(new Iso9660Reader(counted)).patched, false);
    return lengths;
  };
  assert.deepEqual(check("~PSP"), [4]);
  assert.deepEqual(check("\x7fELF"), [4, 10_004]);
});
