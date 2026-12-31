/** The screen ratio's and HUD size's tests' game: ratio.c's hooks in a CPU, and the display lists they squash. */
import assert from "node:assert/strict";
import { PROJECT_SIGNATURE } from "../src/patches/damage.js";
import { writeEntryHook } from "../src/patches/game-hooks.js";
import { codeSegment } from "../src/patches/mips.js";
import {
  BOUNDS_CHECKS,
  LINK_SIGNATURE,
  MAP_SIGNATURE,
  PANEL_PROLOGUE,
  SOUND_SIGNATURE,
  findRatioSites,
  ratioObjects,
} from "../src/patches/ratio.js";
import type { Cpu } from "./mips-cpu.js";
import { BLOB, SAVE, VADDR, bootBlob, elfWith } from "./game.js";

export { BLOB, VADDR };

export const CODE = 0x100;

/** EU's linking routine and projection. */
export const LINK = 0x088596c8;

export const PROJECT = 0x08814674;

export const PROJECT_END = PROJECT + 0x14c;

export const STUBS = 0x09b00000;

/** Where the checks and the sound's call are, in the fake. */
export const CHECKS = [0x08835560, 0x08842678, 0x088394cc];

export const SOUND = 0x08884f74;

/** EU's HUD: the call to the gauges, and the calls and routines around it. */
export const GAUGES_CALL = 0x0883fa68;

export const PANEL = GAUGES_CALL - 0x70;

export const PANEL_CALL = 0x0883f84c;

export const NAMES_CALL = GAUGES_CALL + 0x18;

export const NAMES = 0x08842628;

export const CLOCK_CALL = GAUGES_CALL - 8;

export const CLOCK = 0x08840338;

export const PLATES_CALL = GAUGES_CALL + 0x10;

export const PLATES = 0x08841908;

export const MAP_CALLS = [0x0883fbb4, 0x0883fd18];

export const MAP = 0x08842ee8;

export const ITEMS_CALL = 0x0883fd20;

export const ITEMS = 0x08845a34;

/** The selection's overlay (the L-held list's cursor and arrows), called after the minimap's. */
export const SELECTION_CALL = PANEL_CALL + 0x10;

export const SELECTION = 0x0883fd44;

export const SCOPE_CALL = PANEL + 0x4c;

export const SCOPE = 0x0883fdf4;

export const HIDDEN_CALL = PANEL + 0xc4;

export const SHARPNESS_CALL = GAUGES_CALL + 8;

export const SHARPNESS = 0x08841100;

export const SHOTS_CALL = SHARPNESS + 0x90;

export const SHOTS = 0x088428ec;

/** The main loop's `jal padRead`, and the text printer its global holds. */
export const PAD = 0x08850000;

export const PRINTER_GLOBAL = 0x09200000;

export const PRINTER = 0x09210000;

export const TEXTS = 0x09240000;

/** The first pinned call's site on a disc with no other calls. */
export const PIN_SITE = 8;

export const jal = (target: number) => (0x0c000000 | ((target >>> 2) & 0x03ffffff)) >>> 0;

/** The lists object, the buffer being filled, and a block in it. */
export const LISTS = 0x09000000;

export const BUFFER = LISTS + 0x198 + 0x40000;

export const VERTICES = BUFFER + 0x100;

export const COMMANDS = BUFFER + 0x400;

export const LAYER = 10;

/** The layer's last link: two words the routine moves to the new block's end. */
export const TAIL = 0x09100000;

export function eboot(): Buffer {
  const elf = elfWith([], { offset: CODE, size: 0x100000 });
  const put = (at: number, words: number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, CODE + at - VADDR + k * 4));
  put(LINK, LINK_SIGNATURE);
  // The signature's masked words have their immediates zeroed, which matches.
  put(PROJECT, PROJECT_SIGNATURE);
  put(PROJECT_END, [0x03e00008, 0x27bd0020]);
  BOUNDS_CHECKS.forEach((check, k) => put(CHECKS[k]!, [...check.signature]));
  put(SOUND, SOUND_SIGNATURE);
  put(PANEL, PANEL_PROLOGUE);
  put(PANEL_CALL, [jal(PANEL)]);
  put(SELECTION_CALL, [jal(SELECTION), 0x02202021]);
  put(NAMES_CALL, [jal(NAMES), 0x02002021]);
  put(CLOCK_CALL, [jal(CLOCK), 0x02002021]);
  put(PLATES_CALL, [jal(PLATES), 0x02002021]);
  put(SCOPE_CALL, [jal(SCOPE), 0x02002021]);
  put(HIDDEN_CALL, [jal(SHOTS)]);
  put(SHARPNESS_CALL, [jal(SHARPNESS)]);
  put(SHOTS_CALL - 4, [0x02202021, jal(SHOTS)]);
  const map = [...MAP_SIGNATURE];
  map[3] = jal(MAP);
  map[5] = jal(ITEMS);
  put(ITEMS_CALL - 20, map);
  put(MAP_CALLS[0]!, [jal(MAP)]);
  // lui v0, hi; jal reset; lw a0, lo(printer)(v0).
  put(PAD + 8, [0x3c020000 | (PRINTER_GLOBAL >>> 16), jal(PAD), 0x8c440000]);
  return elf;
}

export const find = (elf: Buffer) =>
  findRatioSites(elf, { hud: CODE + GAUGES_CALL - VADDR, pad: PAD });

/** A CPU with the patched routines, the stubs, and the blob as it is at boot, with a feature's `extra`. */
export function game(
  edges = true,
  map = 0,
  hud = 0,
  extra: { objects: ReturnType<typeof ratioObjects>; externs: Record<string, number> } = {
    objects: [],
    externs: {},
  },
) {
  const elf = eboot();
  const sites = find(elf);
  assert.ok(typeof sites !== "string", String(sites));
  const { hooks, externs } = sites;
  const g = bootBlob({
    objects: [...ratioObjects(), ...extra.objects],
    externs: {
      ...externs,
      ...extra.externs,
      rf_ratio_pins: PIN_SITE,
      rf_ratio_edges: edges ? 2 : 1,
      rf_hud_width: extra.externs.rf_hud_width ?? 1,
      rf_show_mode: extra.externs.rf_show_mode ?? 1,
      rf_show_items_place: extra.externs.rf_show_items_place ?? 1,
      rf_minimap_size: map + 1,
      rf_hud_size: hud + 1,
    },
    hooks: { at: STUBS, entryHooks: hooks },
  });
  const { cpu, blob } = g;
  const stubs = g.hooks!;
  const segment = codeSegment(elf)!;
  hooks.forEach((h, k) => writeEntryHook(elf, segment, h, stubs.entryHooks[k]!));
  const code = (at: number, n: number) =>
    Array.from({ length: n }, (_, k) => elf.readUInt32LE(CODE + at - VADDR + k * 4));
  cpu.load(LINK, code(LINK, LINK_SIGNATURE.length));
  cpu.load(PROJECT_END, code(PROJECT_END, 2));
  const load = () => {
    cpu.write(BLOB, blob.image);
    g.init(0, SAVE);
  };
  const blobCall = (name: string, args: number[] = []) => cpu.call(blob.symbols.get(name)!, args);
  const set = (factor: number) => {
    cpu.f[12] = factor;
    blobCall("rf_ratio_set");
  };
  return { cpu, load, set, blobCall, symbol: g.symbol };
}

export const pair = (x: number, y: number) => ((x & 0xffff) | ((y & 0xffff) << 16)) >>> 0;

export const unpair = (w: number) => [(w << 16) >> 16, w >> 16];

export const float = (word: number) => {
  const bits = new DataView(new ArrayBuffer(4));
  bits.setUint32(0, word);
  return bits.getFloat32(0);
};

/** The vertices the GE draws from, by a block's base and address commands. */
export const vertexAddress = (cpu: Cpu, base: number) =>
  ((cpu.u32(base) & 0x0f0000) << 8) | (cpu.u32(base + 4) & 0xffffff);

/** A block of `sprites` as the HUD's fill writes one: colour and s16 positions. */
export function block(
  cpu: Cpu,
  corners: [number, number][],
  extra: number[] = [],
  at = VERTICES,
  layer = LAYER,
  commandsAt = COMMANDS,
) {
  corners.forEach(([x, y], k) => {
    cpu.setU32(at + k * 12, 0xffffffff);
    cpu.setU32(at + k * 12 + 4, pair(x, y));
    cpu.setU32(at + k * 12 + 8, 0);
  });
  const commands = [
    ...extra,
    0x1280011c, // through, colour 8888, s16 positions
    0x10000000 | ((at >>> 8) & 0x0f0000),
    0x01000000 | (at & 0xffffff),
    (0x04060000 | corners.length) >>> 0,
    0x10000000,
    0x08000000,
  ];
  cpu.load(commandsAt, commands);
  cpu.setU32(LISTS + 4, 1);
  cpu.setU32(LISTS + 0x148 + layer * 4, TAIL);
  cpu.setU32(TAIL, 0x10090000);
  cpu.setU32(TAIL + 4, 0x08123456);
  const link = () => cpu.call(LINK, [LISTS, commandsAt, commands.length, layer]);
  const read = () => corners.map((_, k) => unpair(cpu.u32(at + k * 12 + 4)));
  /** Where the GE draws it: the vertices and format the commands name after the link. */
  const drawn = () => {
    const type = cpu.u32(commandsAt + extra.length * 4);
    const from = vertexAddress(cpu, commandsAt + (extra.length + 1) * 4);
    const floats = (type & 0x180) === 0x180;
    return corners.map((_, k) =>
      floats
        ? [4, 8].map((n) => float(cpu.u32(from + k * 16 + n)))
        : unpair(cpu.u32(from + k * 12 + 4)),
    );
  };
  return { commands, link, read, drawn };
}

/** What the game's routine does: the block takes the tail's link, and the tail points to it. */
export function linked(cpu: Cpu, words: number) {
  const end = COMMANDS + (words - 2) * 4;
  assert.deepEqual([cpu.u32(end), cpu.u32(end + 4)], [0x10090000, 0x08123456]);
  assert.equal(cpu.u32(TAIL + 4) >>> 0, (0x08000000 | (COMMANDS & 0xffffff)) >>> 0);
  assert.equal(cpu.u32(LISTS + 0x148 + LAYER * 4), end);
}

export const SQUARE: [number, number][] = [
  [10, 20],
  [110, 236],
];

export const QUEUE = 0x09300000;

export const MENU = 0x09310000;

/** The HUD object a pinned call is about, unless the call has another first argument. */
export const HUD = 0x09320000;

export function pinned(g: ReturnType<typeof game>, k: number, target: number, args: number[] = []) {
  for (let n = 0; n < 4; n++) g.cpu.setU32(MENU + n * 4, args[n] ?? (n ? 0 : HUD));
  g.cpu.setU32(MENU + 24, PIN_SITE + k);
  g.cpu.setU32(MENU + 28, target);
  g.cpu.setU32(MENU + 32, 0);
  g.blobCall("rf_hook8", [MENU]);
  assert.equal(g.cpu.u32(MENU + 32), 1);
}

/** A printer with one string queued on layer 1 already, and room for one more. */
export function printer(cpu: Cpu) {
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(PRINTER + 0x134, 0x0100); // layer 1's count
  cpu.setU32(PRINTER + 0x138, 0);
  cpu.setU32(PRINTER + 0x13c, 0);
  cpu.setU32(PRINTER + 0x144, TEXTS);
  for (const k of [0, 1]) cpu.setU32(TEXTS + k * 12, pair(30, 100));
  cpu.setU32(PRINTER + 0x22b18 + 0x50, pair(30, 100));
  // lui t0; lbu/sb: one more string and one more icon on layer 1; jr ra.
  cpu.load(QUEUE, [
    0x3c080000 | (PRINTER >>> 16),
    0x24090002,
    0xa1090135,
    0x24090001,
    0xa109013b,
    0x03e00008,
    0,
  ]);
  const y = (at: number) => unpair(cpu.u32(at))[1];
  return () => [y(TEXTS), y(TEXTS + 12), y(PRINTER + 0x22b18 + 0x50)];
}

/** A string queued on layer 1 by the HUD's call `k`: 14-pixel glyphs, and a 16-pixel icon. */
export function queued(g: ReturnType<typeof game>, k: number, text: string, args: number[] = []) {
  const chars = 0x09260000;
  const at = TEXTS + 12;
  const icon = PRINTER + 0x22b18 + 0x50;
  printer(g.cpu);
  [...text, "\0"].forEach((c, n) => {
    g.cpu.setU8(chars + n * 2, c.charCodeAt(0) & 0xff);
    g.cpu.setU8(chars + n * 2 + 1, c.charCodeAt(0) >> 8);
  });
  g.cpu.setU32(at, pair(354, 244));
  g.cpu.setU32(at + 4, 0x0e000e0e);
  g.cpu.setU32(at + 8, chars);
  g.cpu.setU32(icon, pair(312, 220));
  g.cpu.setU32(icon + 4, 16);
  pinned(g, k, QUEUE, args);
  return {
    first: unpair(g.cpu.u32(TEXTS)),
    at: unpair(g.cpu.u32(at)),
    size: [4, 5, 7].map((n) => g.cpu.u8(at + n)),
    icon: [...unpair(g.cpu.u32(icon)), g.cpu.u32(icon + 4)],
  };
}
