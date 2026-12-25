import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { crashSite } from "../scripts/hunt/batch.js";
import {
  codeSections,
  locate,
  nameAddress,
  symbolsFor,
  townPart,
  type Symbols,
} from "../scripts/hunt/symbols.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { LINK_TEST_OBJECTS } from "./link-test-object.js";
import { BLOB, runtimeObjects } from "./game.js";
import { tempDir } from "./temp.js";
import { TOWN_CODE_TEST_OBJECTS } from "./town-code-test-object.js";

test("functions are found in a linked image where the linker put them", () => {
  const objects = decodeObjects(LINK_TEST_OBJECTS);
  const blob = linkBlob(objects, BLOB, { sceIoClose: 0x0890de70 });
  const found = locate(
    blob.image,
    objects.flatMap((o) => codeSections(o.name, o.data)),
  );
  const globals = found.filter((f) => blob.symbols.has(f.name.split(" ")[1]!));
  assert.ok(globals.some((f) => f.name.endsWith(".c rf_init")));
  for (const f of globals) {
    assert.equal(BLOB + f.at, blob.symbols.get(f.name.split(" ")[1]!), f.name);
    assert.ok(f.size > 0, f.name);
  }
});

test("the town bank's functions are found in the file after the image, at the bank's address", () => {
  const objects = decodeObjects(TOWN_CODE_TEST_OBJECTS);
  const bank = {
    at: 0x09b23b40,
    room: 0x10000,
    objects: new Set(["town-code.o"]),
    guarded: { "town-code-resident.o": ["rf_test_town_fn"] },
  };
  const blob = linkBlob([...runtimeObjects(), ...objects], BLOB, {}, Infinity, {}, bank);
  const town = townPart(blob.file, blob.image)!;
  assert.equal(town.at, bank.at);
  const sections = objects.flatMap((o) => codeSections(o.name, o.data));
  const init = locate(town.bytes, sections).find((f) => f.name.endsWith(" rf_improve_pips_init"))!;
  assert.equal(town.at + init.at, blob.symbols.get("rf_improve_pips_init"));
  assert.equal(townPart(blob.image, blob.image), null, "a file without a bank");
});

test("an object the image doesn't hold names nothing", () => {
  const code = Buffer.alloc(16, 0xab);
  const section = { code, masks: new Uint32Array(4).fill(0xffffffff), functions: [] };
  const functions = [{ offset: 0, size: 16, name: "gone.c gone" }];
  assert.deepEqual(locate(Buffer.alloc(0x100), [{ ...section, functions }]), []);
});

test("a crash in a quest isn't put on a town feature, whose addresses the quest's code has", () => {
  const dir = tempDir();
  const symbols: Symbols = {
    base: 0x09d00000,
    end: 0x09d01000,
    functions: [
      { at: 0x09b30000, size: 0x40, name: "weapon-tree.c hook" },
      { at: 0x09d00100, size: 0x40, name: "pact.c draw_window" },
    ],
    variables: [],
  };
  writeFileSync(path.join(dir, "symbols.json"), JSON.stringify(symbols));
  const crash = { check: "crash", what: "", time: 1, pc: 0x09b30010, ra: 0x09d0011c };
  assert.equal(crashSite({ ...crash, place: "town" }, dir), "weapon-tree.c hook");
  for (const place of ["quest", "loading", undefined] as const) {
    assert.equal(crashSite({ ...crash, place }, dir), "pact.c draw_window", place);
  }
});

test("an address is named by its function, or else by its part of memory", () => {
  const symbols: Symbols = {
    base: 0x09d00000,
    end: 0x09d01000,
    functions: [
      { at: 0x09b30000, size: 0x40, name: "weapon-tree.c hook" },
      { at: 0x09d00100, size: 0x40, name: "pact.c draw_window" },
    ],
    variables: [],
  };
  const name = (address: number) => nameAddress(address, symbols);
  assert.equal(name(0x09d0011c), "pact.c draw_window+0x1c");
  assert.equal(name(0x09d00140), "blob+0x140");
  assert.equal(name(0x08864348), "EBOOT");
  assert.equal(name(0x09b30010), "weapon-tree.c hook+0x10, if in town");
  assert.equal(nameAddress(0x09b30010, symbols, "town"), "weapon-tree.c hook+0x10");
  assert.equal(nameAddress(0x09b30010, symbols, "quest"), "overlay");
  assert.equal(name(0x09c19000), "overlay");
  assert.equal(name(0x09d01000), "not code");
  assert.equal(name(0), "not code");
  assert.equal(nameAddress(0x09d0011c), "overlay");
});

test("symbols kept from before variables were in them are made again only when asked for", async () => {
  const dir = tempDir();
  const iso = path.join(dir, "whetstone.iso");
  const file = path.join(dir, "symbols.json");
  const old = { base: 16, end: 32, functions: [{ at: 16, size: 4, name: "a.c f" }] };
  writeFileSync(iso, "no disc");
  writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(await symbolsFor(dir, iso, "/none"), { ...old, variables: [] });
  // Asking reads the disc, which this isn't, and leaves what's kept alone.
  await assert.rejects(symbolsFor(dir, iso, "/none", true));
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), old);
  const whole = { ...old, variables: [{ at: 20, size: 4, name: "a.c v" }] };
  writeFileSync(file, JSON.stringify(whole));
  assert.deepEqual(await symbolsFor(dir, iso, "/none", true), whole);
});
