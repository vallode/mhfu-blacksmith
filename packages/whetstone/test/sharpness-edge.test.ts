import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import {
  findSharpnessEdge,
  findBlade,
  sharpnessEdgeObjects,
} from "../src/patches/sharpness-edge.js";
import { TABLES } from "../src/patches/colour-blind.js";
import type { HookSites } from "../src/patches/game-hooks.js";
import {
  EQUIPMENT_ICON_SIGNATURE,
  FILL_SIGNATURE,
  ITEM_ICON_SIGNATURE,
  ITEM_ICON_SIGNATURE_AT,
  TEXT_SETTERS,
  WINDOW_SIGNATURE,
} from "../src/patches/hud-text.js";
import { codeSegment, jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const SAVE = 0x09200000;
const HUD = 0x09300000;
const HUNTER = 0x09310000;
const FILL = 0x09320000;
const LEVEL = 0x09330000;
const COLOURS = 0x09340000;
const DRAWN = 0x09350000;
const BLADE = 0x09360000;
const MENU = 0x09370000;
/** `args` and `game` in `struct rf_menu` (`blob/rf.h`). */
const MENU_ARGS = 0;
const MENU_GAME = 0x1c;

/** What drawing the blade once fills of the edge: how many pixels in the colour, how many spent. */
function edge(sharpness: number, { max = 350, kind = 5, flags = 0, mode = 2 } = {}) {
  const level = Buffer.alloc(4);
  level.writeUInt32LE(LEVEL);
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...sharpnessEdgeObjects()],
    BLOB,
    { rf_edge_fill: FILL, rf_edge_colours: COLOURS, rf_edge_mode: mode, rf_edge_blade: BLADE },
    undefined,
    { rf_edge_level_fn: level },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(HUD, 0x2000, 0);
  cpu.fill(HUNTER, 0x2000, 0);
  cpu.fill(DRAWN, 0x40, 0);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(HUD + 0x1194, flags);
  cpu.setU8(HUNTER + 0x4e9, kind);
  cpu.setU16(HUNTER + 0x10f2, sharpness);
  cpu.setU16(HUNTER + 0x60c, max);
  // A level a hundred points, a colour's last one included: (sharpness - 1) / 100.
  // addiu v0, a1, -1; slt at, v0, zero; movn v0, zero, at; li v1, 100; divu v0, v1; jr ra; mflo v0
  cpu.load(
    LEVEL,
    [0x24a2ffff, 0x0040082a, 0x0001100b, 0x24030064, 0x0043001b, 0x03e00008, 0x00001012],
  );
  for (let k = 0; k < 7; k++) cpu.setU32(COLOURS + k * 4, 0xff102030 + k);
  // Adds the call's width (a3) to the spent pixels if its red (t1) is the spent grey, else to
  // the filled ones, keeping that colour.
  // lui v0; li v1, 0x38; bne t1, v1, +4; nop; lw v1, 4(v0); addu v1, a3; jr ra; sw v1, 4(v0)
  // lw v1, 0(v0); addu v1, a3; sw v1, 0(v0); sw t1, 8(v0); sw t2, 12(v0); jr ra; sw t3, 16(v0)
  cpu.load(
    FILL,
    [
      0x3c020935, 0x24030038, 0x15230005, 0x00000000, 0x8c430004, 0x00671821, 0x03e00008,
      0xac430004, 0x8c430000, 0x00671821, 0xac430000, 0xac490008, 0xac4a000c, 0x03e00008,
      0xac4b0010,
    ],
  );
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  cpu.load(BLADE, [0x03e00008, 0]); // jr ra
  // struct rf_menu: the call's game routine and its arguments.
  cpu.fill(MENU, 0x40, 0);
  cpu.setU32(MENU + MENU_GAME, BLADE);
  cpu.setU32(MENU + MENU_ARGS, HUD);
  cpu.call(blob.symbols.get("rf_hook8")!, [MENU]);
  const [filled, spent, ...rgb] = [0, 1, 2, 3, 4].map((k) => cpu.u32(DRAWN + k * 4));
  return { filled, spent, rgb };
}

test("the edge shows what's left of the current colour, in that colour", () => {
  assert.deepEqual(edge(300), { filled: 62, spent: 0, rgb: [0x10, 0x20, 0x32] });
  assert.deepEqual(edge(250), { filled: 32, spent: 30, rgb: [0x10, 0x20, 0x32] });
  // A colour's last point still shows; losing it starts the one below, full.
  assert.equal(edge(201).filled, 2);
  assert.deepEqual(edge(200), { filled: 62, spent: 0, rgb: [0x10, 0x20, 0x31] });
  assert.equal(edge(50).filled, 32);
});

test("the top colour is full at the bar's end, and nothing left is a spent edge", () => {
  assert.equal(edge(350).filled, 62);
  assert.equal(edge(325).filled, 32);
  assert.deepEqual([edge(0).filled, edge(0).spent], [0, 62]);
});

test("a Gunner, a hidden HUD or the setting off has no bar", () => {
  for (const options of [{ kind: 1 }, { flags: 0x10 }, { mode: 1 }]) {
    const { filled, spent } = edge(300, options);
    assert.deepEqual([filled, spent], [0, 0]);
  }
});

// --- Finding the game's code ---

const VADDR = 0x08804000;
const CODE = 0x100;
const SIZE = 0x8000;
const AT = {
  setters: VADDR + 0x1000,
  fill: VADDR + 0x1400,
  window: VADDR + 0x1800,
  itemIcon: VADDR + 0x1c00,
  equipmentIcon: VADDR + 0x2000,
  print: VADDR + 0x2400,
  pad: VADDR + 0x2800,
  level: VADDR + 0x2c00,
  colours: VADDR + 0x3000,
  blade: VADDR + 0x4000,
  call: VADDR + 0x5000,
};
/** EU's blade routine's start (0x08841100). */
const BLADE_WORDS = [
  0x27bdffd0, 0xafbf001c, 0xafb20018, 0xafb10014, 0xafb00010, 0x8c831194, 0x30630010, 0x146000fa,
  0x00808821, 0x8e300530,
];
/** EU's `level(hunter, sharpness)` (0x088DAB94). */
const LEVEL_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x908304e9, 0x24020005, 0x00a08021, 0x10620003,
  0x00808821, 0x10000022, 0x00001021, 0x3c0208a6, 0x8c442c54, 0x0e21733a, 0x262504e8, 0x304200ff,
  0x00022880, 0x3c020898, 0x2442923c, 0x00451021, 0x962304ea, 0x8c460000, 0x7c102620, 0x00031040,
  0x00431021, 0x000218c0, 0x3c020896, 0x24429fd4, 0x00431021, 0x90450000, 0x000518c0, 0x00651823,
  0x00031840, 0x00001021, 0x00c32821, 0x84a30000, 0x0064082a, 0x10200006, 0x00000000, 0x24420001,
  0x304200ff, 0x28430007, 0x1460fff8, 0x24a50002, 0x8fbf000c, 0x8fb10008, 0x8fb00004, 0x03e00008,
];

function eboot(
  change: (put: (vaddr: number, words: readonly number[]) => void) => void = () => {},
) {
  const elf = Buffer.alloc(CODE + SIZE);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(CODE, 0x38);
  elf.writeUInt32LE(VADDR, 0x3c);
  elf.writeUInt32LE(SIZE, 0x44);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + vaddr - VADDR + k * 4));
  put(AT.setters, TEXT_SETTERS);
  put(AT.fill, FILL_SIGNATURE);
  put(AT.window, WINDOW_SIGNATURE);
  put(AT.window + 0xfc, [jalTo(AT.print)]);
  put(AT.itemIcon, [0x27bdffb0]);
  put(AT.itemIcon + ITEM_ICON_SIGNATURE_AT, ITEM_ICON_SIGNATURE);
  put(AT.equipmentIcon, EQUIPMENT_ICON_SIGNATURE);
  put(AT.pad - 4, [0x3c0208a6, jalTo(AT.print), 0x8c442c64]);
  put(AT.pad + 8, [0x3c0208a6, jalTo(AT.print), 0x8c4431a8]);
  put(AT.level, LEVEL_WORDS);
  Buffer.from(TABLES.sharpness.bytes, "hex").copy(elf, CODE + AT.colours - VADDR);
  put(AT.blade, BLADE_WORDS);
  put(AT.call, [jalTo(AT.blade)]);
  change(put);
  return elf;
}

const sitesOf = (elf: Buffer) =>
  ({ segment: codeSegment(elf)!, pad: AT.pad }) as unknown as HookSites;

test("the blade routine and its one call are found, and handed to hook 8", () => {
  const elf = eboot();
  const found = findSharpnessEdge(elf, sitesOf(elf), true);
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.calls, [{ call: AT.call, target: AT.blade }]);
  assert.equal(found.externs.rf_edge_blade, AT.blade);
  assert.equal(found.externs.rf_edge_colours, AT.colours);
  assert.equal(found.externs.rf_edge_mode, 2);
});

test("a blade with no call, two calls or other fields is left alone", () => {
  const changes: Parameters<typeof eboot>[0][] = [
    (put) => put(AT.call, [0]),
    (put) => put(AT.call + 8, [jalTo(AT.blade)]),
    (put) => put(AT.blade + 0x14, [0x8c831198]),
    (put) => put(AT.blade + 0x24, [0x8e300534]),
  ];
  for (const change of changes) {
    const elf = eboot(change);
    assert.equal(findBlade(elf, sitesOf(elf)), null);
    assert.match(String(findSharpnessEdge(elf, sitesOf(elf), true)), /blade drawing/);
  }
});
