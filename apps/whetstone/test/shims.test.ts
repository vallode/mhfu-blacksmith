import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { shimmed } from "../bundle.js";
import * as shim from "../shims/crypto.js";

for (const algorithm of ["sha1", "sha256"] as const) {
  test(`the browser build's ${algorithm} matches Node across lengths and chunk splits`, () => {
    // Lengths around the 64-byte block and its 55/56-byte padding edge, plus multi-block inputs.
    const lengths = [
      0,
      1,
      3,
      55,
      56,
      57,
      63,
      64,
      65,
      119,
      120,
      127,
      128,
      129,
      1000,
      70_000,
      2 * 1024 * 1024 + 17,
    ];
    for (const length of lengths) {
      const data = Buffer.from(Array.from({ length }, (_, i) => (i * 31 + length) & 0xff));
      const expected = createHash(algorithm).update(data).digest("hex");
      assert.equal(
        shim.createHash(algorithm).update(data).digest("hex"),
        expected,
        `${algorithm} of ${length} bytes in one update`,
      );
      // One digest as bytes matches Node's Buffer, and the same hash can be digested again.
      const hash = shim.createHash(algorithm).update(data);
      assert.deepEqual(hash.digest(), createHash(algorithm).update(data).digest());
      assert.equal(hash.digest("hex"), expected, `${algorithm} of ${length} bytes, second digest`);
    }

    // Every kind of split, including empty updates between pieces and odd chunk sizes.
    const data = Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * 17 + 3) & 0xff));
    const expected = createHash(algorithm).update(data).digest("hex");
    for (const size of [0, 1, 7, 55, 56, 63, 64, 65, 128, 333, 2000]) {
      const node = createHash(algorithm);
      const shimHash = shim.createHash(algorithm);
      for (let at = 0; at < data.length; at += size || data.length) {
        const part = data.subarray(at, at + (size || data.length));
        node.update(part);
        shimHash.update(part);
      }
      shimHash.update(new Uint8Array(0));
      assert.equal(
        shimHash.digest("hex"),
        expected,
        `${algorithm} split every ${size || "all"} bytes`,
      );
      assert.equal(node.digest("hex"), expected);
    }
  });
}

test("the browser build's hashes match Node on UTF-8 strings", () => {
  const text = "Whetstone — Pokke Village 村 🐱";
  for (const algorithm of ["sha1", "sha256"] as const) {
    const expected = createHash(algorithm).update(text, "utf8").digest("hex");
    assert.equal(
      shim.createHash(algorithm).update("Whetstone — ").update("Pokke Village 村 🐱").digest("hex"),
      expected,
    );
    assert.equal(shim.createHash(algorithm).update(text, "utf8").digest("hex"), expected);
    assert.equal(
      shim.createHash(algorithm).update("whetstone/", "utf8").update("ICONS").digest("hex"),
      createHash(algorithm).update("whetstone/ICONS").digest("hex"),
    );
  }
  // A string with an explicit non-utf8 encoding, as Node's createHash accepts.
  assert.equal(
    shim.createHash("sha256").update("77686574", "hex").digest("hex"),
    createHash("sha256").update("77686574", "hex").digest("hex"),
  );
  assert.throws(() => shim.createHash("md5"), /only has sha1 and sha256/);
});

test("sha1() and sha256() match Node directly", () => {
  const data = new Uint8Array([1, 2, 3, 4, 5]);
  assert.deepEqual(Buffer.from(shim.sha1(data)), createHash("sha1").update(data).digest());
  assert.deepEqual(Buffer.from(shim.sha256(data)), createHash("sha256").update(data).digest());
});

test("randomBytes returns random bytes of the requested size", () => {
  const zero = shim.randomBytes(0);
  assert.ok(Buffer.isBuffer(zero));
  assert.equal(zero.length, 0);

  for (const size of [1, 33, 70_000]) {
    const bytes = shim.randomBytes(size);
    assert.ok(Buffer.isBuffer(bytes));
    assert.equal(bytes.length, size);
    // A single random byte is zero one time in 256.
    assert.ok(
      size === 1 || bytes.some((byte) => byte !== 0),
      `randomBytes(${size}) was all zeroes`,
    );
  }
  assert.throws(() => shim.randomBytes(-1), RangeError);
});

interface FsShim {
  provideFile(suffix: string, data: Uint8Array): void;
  readFileSync(path: string): Buffer;
  readFileSync(path: string, encoding: BufferEncoding): string;
  existsSync(path: string): boolean;
}

/** The fs shim as the build bundles it (it imports a CSV and a JSON file). */
async function fsShim(): Promise<FsShim> {
  const result = await build({
    ...shimmed,
    entryPoints: [fileURLToPath(new URL("../shims/fs.ts", import.meta.url))],
    globalName: "fs",
    write: false,
    logLevel: "silent",
  });
  return vm.runInNewContext(`${result.outputFiles[0]!.text};fs`, {}) as FsShim;
}

test("the fs shim serves embedded files with string and Buffer overloads", async () => {
  const fs = await fsShim();
  const csv = fs.readFileSync("/whetstone/vendor/fuctool/filelist.csv");
  assert.ok(ArrayBuffer.isView(csv));
  const csvText = fs.readFileSync("/whetstone/vendor/fuctool/filelist.csv", "utf8");
  assert.equal(typeof csvText, "string");
  assert.equal(csv.toString("utf8"), csvText);

  const names = fs.readFileSync("/whetstone/strings/names-en.json", "utf-8");
  assert.equal(typeof names, "string");
  assert.equal(typeof JSON.parse(names), "object");
  assert.equal(fs.readFileSync("/whetstone/strings/names-en.json", "utf8"), names);
  assert.equal(
    fs.readFileSync("/whetstone/vendor/fuctool/filelist.csv", "base64"),
    csv.toString("base64"),
  );
  assert.ok(fs.existsSync("/anything/names-en.json"));
  assert.ok(!fs.existsSync("/anything/missing.bin"));
  assert.throws(
    () => fs.readFileSync("/anything/missing.bin"),
    /No file system in the browser \(\/anything\/missing\.bin\)/,
  );
});

test("provideFile shares the bytes without copying, including a sub-view", async () => {
  const fs = await fsShim();
  const backing = new Uint8Array([9, 10, 11, 12, 13, 14]);
  const view = backing.subarray(1, 4);
  fs.provideFile("assets/test-icon.bin", view);
  const got = fs.readFileSync("/disc/assets/test-icon.bin");
  assert.ok(ArrayBuffer.isView(got));
  assert.deepEqual([...got], [10, 11, 12]);
  assert.equal(got.buffer, backing.buffer);
  assert.equal(got.byteOffset, 1);
  assert.equal(got.byteLength, 3);
  assert.equal(fs.readFileSync("/disc/assets/test-icon.bin", "hex"), "0a0b0c");
});
