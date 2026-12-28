import assert from "node:assert/strict";
import { test } from "node:test";
import {
  patchSaveFolder,
  saveFolderMoved,
  saveFolderReport,
  whetstoneSaveFolder,
} from "../src/patches/save-folder.js";
import { VADDR, elfWith } from "./game.js";

const CODE = 0x100;
const at = (vaddr: number) => CODE + vaddr - VADDR;
const ID_ADDRESS = VADDR + 0x400;
const NONE_ADDRESS = ID_ADDRESS + 12;
const PAD_ADDRESS = VADDR + 0x1c;
/** Where the save's parameters are filled in, and where the data install's are, which has no save name of ours. */
const SITES = [0x100, 0x200];
const OTHER_SITE = 0x300;
const hi = (address: number) => ((address + 0x8000) >>> 16) & 0xffff;

/** The game's strings: the ID, the `<>` for no save name and the file's name, then the ID's other copies. */
const strings = (id: string) => `${id}\0\0\0<>\0\0MHP2NDG.BIN\0${id}DAT\0MHP2Q0\0${id}\0`;
/** `lui a1, hi; nop; addiu a1, a1, lo`, as the game loads a string to copy. */
const loadOf = (address: number) => [0x3c050000 | hi(address), 0, 0x24a50000 | (address & 0xffff)];

type Part = [number, readonly number[] | Buffer];
type Shape = { fuc?: boolean; loader?: string; pad?: number; saveNames?: boolean; shared?: number };
/** `shared`: a load whose `lui` a second instruction uses too. */
function eboot(
  id: string,
  { fuc = false, loader = "PRELOAD.BIN", pad = 4, saveNames = true, shared }: Shape = {},
): Buffer {
  const parts: Part[] = [
    [VADDR + 0x14, [0x03e00008]], // jr ra
    [VADDR + 0x18, [0x27bd0010]], // delay slot
    [PAD_ADDRESS + pad * 4, [0x27bdffe0]], // the next function
    [VADDR + OTHER_SITE, loadOf(NONE_ADDRESS)],
    [ID_ADDRESS, Buffer.from(strings(id), "latin1")],
  ];
  for (const site of SITES) {
    parts.push([VADDR + site, loadOf(ID_ADDRESS)]);
    if (saveNames) parts.push([VADDR + site + 0x10, loadOf(NONE_ADDRESS)]);
  }
  if (shared) parts.push([VADDR + shared + 4, [0x8ca20000]]); // lw v0, 0(a1)
  if (fuc) parts.push([VADDR + 0x500, Buffer.from(`disc0:/FUC/${loader}\0`)]);
  return elfWith(parts, { size: 0x600 });
}

function patched(source: Buffer, id: string) {
  const copy = Buffer.from(source);
  const result = patchSaveFolder(source, id, { eboot: () => copy } as never);
  return { result, copy };
}

/** The string the code at `site` loads. */
function loaded(elf: Buffer, site: number): string {
  const low = (elf.readUInt16LE(at(VADDR + site + 8)) << 16) >> 16;
  const from = at(((elf.readUInt16LE(at(VADDR + site)) << 16) + low) >>> 0);
  return elf.toString("latin1", from, elf.indexOf(0, from));
}

const DISCS = [
  ["ULES01213", false],
  ["ULUS10391", false],
  ["ULJM05500", false],
  ["ULJM05500", true],
] as const;

test("each disc gets its own folder", () => {
  const names = DISCS.map(([id, fuc]) => whetstoneSaveFolder(id, eboot(id, { fuc })));
  assert.deepEqual(names, ["WHSTONE_EU", "WHSTONE_US", "WHSTONE_JP", "WHSTONE_FUC"]);
});

test("the folder is asked for as a game's and a save's name a PSP takes", () => {
  for (const [id, fuc] of DISCS) {
    const { result, copy } = patched(eboot(id, { fuc }), id);
    const to = whetstoneSaveFolder(id, eboot(id, { fuc }));
    assert.deepEqual(result, { from: id, to, where: fuc ? "padding" : "in place" });
    for (const site of SITES) {
      const game = loaded(copy, site);
      const save = loaded(copy, site + 0x10);
      // The firmware's rule: anything but A to Z and 0 to 9 here is 0x80110308 on a load.
      assert.match(game, /^[A-Z0-9]{1,12}$/);
      assert.ok(save.length < 20);
      assert.equal(game + save, to);
    }
    // The other users of the empty name, and the name itself, are left alone.
    assert.equal(loaded(copy, OTHER_SITE), "<>");
  }
});

test("only the save's copy of the ID is renamed", () => {
  const source = eboot("ULES01213");
  const { copy } = patched(source, "ULES01213");
  const from = at(NONE_ADDRESS);
  const end = at(ID_ADDRESS) + strings("ULES01213").length;
  assert.ok(copy.subarray(from, end).equals(source.subarray(from, end)));
});

test("FUComplete's names go in padding, as its loader overwrites the ID at boot", () => {
  const { result, copy } = patched(eboot("ULJM05500", { fuc: true }), "ULJM05500");
  assert.equal(copy.toString("latin1", at(PAD_ADDRESS), at(PAD_ADDRESS) + 13), "WHSTONE\0_FUC\0");
  assert.equal(copy.toString("latin1", at(ID_ADDRESS), at(ID_ADDRESS) + 9), "ULJM05500");
  assert.match(saveFolderReport(result).notes[0]!, /, not ULUS10391 or ULES01213, /);
});

test("a FUComplete disc saves in WHSTONE_FUC once its loader has put its ID over the game's", () => {
  // 1.4.0's loader, then 1.3's.
  for (const loader of ["PRELOAD.BIN", "loader.bin"]) {
    for (const region of ["ULUS10391", "ULES01213"]) {
      const { copy } = patched(eboot("ULJM05500", { fuc: true, loader }), "ULJM05500");
      copy.write(`${region}\0`, at(ID_ADDRESS), "latin1");
      for (const site of SITES) {
        assert.equal(loaded(copy, site) + loaded(copy, site + 0x10), "WHSTONE_FUC", loader);
      }
    }
  }
});

test("FUComplete 1.2, a JP disc with the US or EU ID in its EBOOT, saves in WHSTONE_FUC too", () => {
  for (const id of ["ULUS10391", "ULES01213"]) {
    const { result, copy } = patched(eboot(id), "ULJM05500");
    assert.deepEqual(result, { from: id, to: "WHSTONE_FUC", where: "padding" });
    assert.match(saveFolderReport(result).notes[0]!, new RegExp(`, not ${id}, `));
    for (const site of SITES) {
      assert.equal(loaded(copy, site) + loaded(copy, site + 0x10), "WHSTONE_FUC");
    }
  }
});

test("only FUComplete before 1.4.0 saved elsewhere on earlier discs", () => {
  const moved = (id: string, shape: Shape = {}, discId = "ULJM05500") =>
    saveFolderMoved(discId, eboot(id, shape));
  assert.equal(moved("ULJM05500", { fuc: true, loader: "loader.bin" }), true);
  assert.equal(moved("ULUS10391"), true);
  assert.equal(moved("ULJM05500", { fuc: true }), false);
  assert.equal(moved("ULJM05500"), false);
  assert.equal(moved("ULUS10391", {}, "ULUS10391"), false);
});

test("an EBOOT it can't patch is reported, not changed", () => {
  const cases: [Buffer, string, RegExp][] = [
    [Buffer.from("nothing here".padEnd(64, "\0")), "ULES01213", /found 0 times/],
    [eboot("ULES01213"), "ULES01500", /no folder is set/],
    [eboot("ULJM05500", { fuc: true, saveNames: false }), "ULJM05500", /no save name after it/],
    [eboot("ULJM05500", { fuc: true, shared: SITES[0] }), "ULJM05500", /is shared/],
    [eboot("ULJM05500", { fuc: true, shared: SITES[0]! + 0x10 }), "ULJM05500", /is shared/],
    // Too few zeros, and more than padding has.
    [eboot("ULJM05500", { fuc: true, pad: 3 }), "ULJM05500", /no padding/],
    [eboot("ULJM05500", { fuc: true, pad: 5 }), "ULJM05500", /no padding/],
  ];
  for (const [source, id, why] of cases) {
    const { result, copy } = patched(source, id);
    assert.match(String(result), why);
    assert.ok(copy.equals(source));
    assert.match(saveFolderReport(result).summary ?? "", /not separated/);
    assert.match(saveFolderReport(result).notes.join(" "), /isn't in this image/);
  }
});

test("a disc whose names can't be split still saves apart from the unmodified game", () => {
  const cases: [Buffer, RegExp][] = [
    [Buffer.from(strings("ULES01213"), "latin1"), /isn't an ELF/],
    [Buffer.from(strings("ULES01213").replace("<>", "\0\0"), "latin1"), /isn't an ELF/],
    [eboot("ULES01213", { saveNames: false }), /no save name after it/],
    [eboot("ULES01213", { shared: SITES[1]! + 0x10 }), /is shared/],
  ];
  for (const [source, why] of cases) {
    const { result, copy } = patched(source, "ULES01213");
    assert.ok(typeof result !== "string");
    assert.equal(result.to, "WHSTONE_EU");
    assert.match(result.whole ?? "", why);
    const from = source.indexOf("ULES01213\0");
    assert.equal(copy.toString("latin1", from, from + 12), "WHSTONE_EU\0\0");
    // Nothing else changes, and the log says what's missing.
    source.copy(copy, from, from, from + 12);
    assert.ok(copy.equals(source));
    assert.match(saveFolderReport(result).notes.join(" "), /PS Vita isn't in this image/);
  }
});

test("a shared load the patch doesn't rewrite is no problem", () => {
  for (const shared of [OTHER_SITE, SITES[0]!]) {
    const { result } = patched(eboot("ULES01213", { shared }), "ULES01213");
    assert.deepEqual(result, { from: "ULES01213", to: "WHSTONE_EU", where: "in place" });
  }
});
