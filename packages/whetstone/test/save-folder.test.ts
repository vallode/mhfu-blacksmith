import assert from "node:assert/strict";
import { test } from "node:test";
import {
  patchSaveFolder,
  saveFolderReport,
  whetstoneSaveFolder,
} from "../src/patches/save-folder.js";

/** An EBOOT with the game's copies of `id` and the save's file name after one. */
function eboot(id: string, extra = ""): Buffer {
  const text = `${id}\0\0\0\0\0\0\0MHP2NDG.BIN\0\0${id}DAT\0MHP2Q0\0${id}\0${extra}`;
  return Buffer.from(text.padEnd(0x100, "\0"), "latin1");
}

function patched(source: Buffer, id: string) {
  const copy = Buffer.from(source);
  const result = patchSaveFolder(source, id, { eboot: () => copy } as never);
  return { result, copy };
}

test("each disc gets its own folder", () => {
  const names = [
    whetstoneSaveFolder("ULES01213", false),
    whetstoneSaveFolder("ULUS10391", false),
    whetstoneSaveFolder("ULJM05500", false),
    whetstoneSaveFolder("ULJM05500", true),
  ];
  assert.equal(new Set(names).size, 4);
  for (const name of names) assert.ok(name && name.length <= 11);
});

test("only the save's copy of the ID is renamed", () => {
  const source = eboot("ULES01213");
  const { result, copy } = patched(source, "ULES01213");
  assert.deepEqual(result, { from: "ULES01213", to: "WHSTONE_EU", where: "in place" });
  assert.equal(copy.toString("latin1", 0, 11), "WHSTONE_EU\0");
  assert.equal(copy.indexOf("MHP2NDG.BIN"), source.indexOf("MHP2NDG.BIN"));
  assert.equal(copy.indexOf("ULES01213DAT"), source.indexOf("ULES01213DAT"));
  assert.equal(copy.toString("latin1").split("ULES01213").length - 1, 2);
});

test("FUComplete's EBOOT is told apart from JP's", () => {
  const jp = patched(eboot("ULJM05500"), "ULJM05500").result;
  assert.deepEqual(jp, { from: "ULJM05500", to: "WHSTONE_JP", where: "in place" });
  assert.equal(whetstoneSaveFolder("ULJM05500", true), "WHSTONE_FUC");
});

const VADDR = 0x08804000;
const CODE = 0x100;
const at = (vaddr: number) => CODE + vaddr - VADDR;
const ID_ADDRESS = VADDR + 0x400;
const PAD_ADDRESS = VADDR + 0x1c;

/** A FUComplete-like EBOOT: a function with padding after it, and code loading the ID's string. */
function fucEboot(): Buffer {
  const elf = Buffer.alloc(CODE + 0x600);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(0x600, 0x44);
  elf.writeUInt32LE(0x03e00008, at(VADDR + 0x14)); // jr ra
  elf.writeUInt32LE(0x27bd0010, at(VADDR + 0x18)); // delay slot
  elf.writeUInt32LE(0x27bdffe0, at(VADDR + 0x28)); // the next function
  // Two places load the ID's string: lui a1, hi; addiu a1, a1, lo.
  for (const site of [0x100, 0x200]) {
    elf.writeUInt32LE(0x3c050000 | (((ID_ADDRESS + 0x8000) >>> 16) & 0xffff), at(VADDR + site));
    elf.writeUInt32LE(0x24a50000 | (ID_ADDRESS & 0xffff), at(VADDR + site + 8));
  }
  Buffer.from("ULJM05500\0\0\0\0\0\0\0MHP2NDG.BIN\0").copy(elf, at(ID_ADDRESS));
  Buffer.from("disc0:/FUC/PRELOAD.BIN\0").copy(elf, at(VADDR + 0x500));
  return elf;
}

test("FUComplete's name goes in padding that the code is pointed at", () => {
  const source = fucEboot();
  const { result, copy } = patched(source, "ULJM05500");
  assert.deepEqual(result, { from: "ULJM05500", to: "WHSTONE_FUC", where: "padding" });
  assert.equal(copy.toString("latin1", at(PAD_ADDRESS), at(PAD_ADDRESS) + 12), "WHSTONE_FUC\0");
  // The ID's own string, which FUC overwrites at boot, is left alone.
  assert.equal(copy.toString("latin1", at(ID_ADDRESS), at(ID_ADDRESS) + 9), "ULJM05500");
  for (const site of [0x100, 0x200]) {
    const hi = copy.readUInt16LE(at(VADDR + site));
    const lo = (copy.readUInt16LE(at(VADDR + site + 8)) << 16) >> 16;
    assert.equal(((hi << 16) + lo) >>> 0, PAD_ADDRESS);
  }
});

test("an EBOOT without the save string is reported, not changed", () => {
  const source = Buffer.from("nothing here".padEnd(64, "\0"));
  const { result, copy } = patched(source, "ULES01213");
  assert.equal(typeof result, "string");
  assert.ok(copy.equals(source));
  assert.match(saveFolderReport(result).summary ?? "", /not separated/);
});
