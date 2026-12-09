/**
 * The blob header has room for `MAX_HOOKS` entry points, `rf_hook0`… (see
 * `linkBlob`); the loader's stubs read hook N's word at `HEADER.hooks + 4N`.
 * These check that every game hook's number fits, that `HOOK` and `blob/rf.h`
 * agree, and that every `rf_hook<N>` the blob defines is a hook.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { HEADER, MAX_HOOKS, decodeObjects, linkBlob } from "../src/blob/link.js";
import { HOOK } from "../src/patches/game-hooks.js";
import { LINK_TEST_OBJECTS } from "./link-test-object.js";

const BLOB_DIR = new URL("../blob/", import.meta.url);
const RF_H = readFileSync(new URL("rf.h", BLOB_DIR), "utf8");

/** `questFrame` → `RF_HOOK_QUEST_FRAME`. */
const defineName = (key: string) =>
  `RF_HOOK_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;

/** `rf.h`'s `RF_HOOK_<NAME> <n>` defines; `RF_HOOKS` is `rf_on`'s count, not a hook. */
const RF_HOOK_DEFINES = new Map(
  [...RF_H.matchAll(/^#define (RF_HOOK_\w+) (\d+)\b/gm)].map((m) => [m[1]!, Number(m[2])]),
);

test("every HOOK number has a word in the blob header", () => {
  for (const [name, n] of Object.entries(HOOK)) {
    assert.ok(Number.isInteger(n) && n >= 0, `HOOK.${name} is ${n}`);
    assert.ok(n < MAX_HOOKS, `HOOK.${name} is ${n}; the header has room for 0…${MAX_HOOKS - 1}`);
  }
  const numbers = Object.values(HOOK);
  assert.equal(new Set(numbers).size, numbers.length, "two hooks share a number");
});

test("HOOK and rf.h's RF_HOOK_* defines agree, name for number", () => {
  const fromHook = new Map(Object.entries(HOOK).map(([key, n]) => [defineName(key), n]));
  assert.ok(RF_HOOK_DEFINES.size > 0, "no RF_HOOK_* defines read from rf.h");
  for (const [define, n] of fromHook) {
    assert.equal(RF_HOOK_DEFINES.get(define), n, `rf.h: ${define}`);
  }
  for (const [define, n] of RF_HOOK_DEFINES) {
    assert.equal(fromHook.get(define), n, `HOOK has no entry for rf.h's ${define} ${n}`);
  }
});

test("every rf_hook<N> the blob defines is a HOOK in the header", () => {
  const numbers = new Set<number>(Object.values(HOOK));
  const files = readdirSync(BLOB_DIR).filter((f) => f.endsWith(".c"));
  let found = 0;
  for (const file of files) {
    const source = readFileSync(new URL(file, BLOB_DIR), "utf8").replace(
      /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
      "",
    );
    // A definition: the name, its parameters, then the body's brace.
    for (const m of source.matchAll(/\brf_hook(\d+)\s*\([^;{)]*\)\s*\{/g)) {
      const n = Number(m[1]);
      found++;
      assert.ok(n < MAX_HOOKS, `${file}: rf_hook${n} is past the header (0…${MAX_HOOKS - 1})`);
      assert.ok(numbers.has(n), `${file}: rf_hook${n} has no HOOK entry`);
    }
  }
  assert.ok(found >= Object.keys(HOOK).length, `only ${found} rf_hook<N> definitions found`);
});

test("linkBlob puts the last hook in the header and refuses one past it", () => {
  const objects = decodeObjects(LINK_TEST_OBJECTS);
  const externs = { sceIoClose: 0x0890de70 };
  const last = `rf_hook${MAX_HOOKS - 1}`;
  const blob = linkBlob(objects, 0x09d65500, externs, Infinity, { [last]: Buffer.alloc(4) });
  assert.equal(blob.image.readUInt32LE(HEADER.hooks + (MAX_HOOKS - 1) * 4), blob.symbols.get(last));
  assert.throws(
    () =>
      linkBlob(objects, 0x09d65500, externs, Infinity, {
        [`rf_hook${MAX_HOOKS}`]: Buffer.alloc(4),
      }),
    new RegExp(
      `rf_hook${MAX_HOOKS}: the blob header has room for rf_hook0…rf_hook${MAX_HOOKS - 1}`,
    ),
  );
});
