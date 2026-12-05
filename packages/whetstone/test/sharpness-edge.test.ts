import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { sharpnessEdgeObjects } from "../src/patches/sharpness-edge.js";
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

/** What a HUD frame fills of the edge: how many pixels in the colour, how many spent. */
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
  // Adds the call's width (a3) to the spent columns if its red (t1) is the spent grey, else to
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
