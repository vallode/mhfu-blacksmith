import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { felyneRenameObjects } from "../src/patches/felyne-rename.js";
import { SAVE, bootBlob } from "./game.js";

const ROSTER = SAVE + 0x69bec;
const NAME = SAVE + 0x6a210;
const LIST = 0x09b40000;
const MESSAGES = 0x09b05300;
const FILES = 0x09a0b540;
const FILE = 0x09c00000;
const GROUP = FILE + 0x41; // unaligned, as the file's groups can be
const KEYBOARD = 0x09b30000;
const KEYBOARD_DATA = 0x09b32000;
const HUD = 0x09b33000;
const GAME = 0x09b20000;
const OPEN = GAME + 0x100;
const PRESSED = GAME + 0x108;
const GET_FILE = GAME + 0x110;
const FLUSH = GAME + 0x200;
const ROW = 0x09c25df0;
const BUTTONS = 0x09b35000;
const PAD_READ = GAME + 0x120;
const FIRST_MESSAGE = 601;
const SELECT = 1;
const PLATE_COLUMNS = 11;
const CALLS = [0, 1, 2].map((k) => ({ call: 0x09a60000 + k * 8, target: GAME + k * 8 }));
const NAMES = ["Wanamaker", "Remy", "Satin"];

function setup(columns = PLATE_COLUMNS) {
  const g = bootBlob({
    objects: felyneRenameObjects(),
    externs: {
      rf_rename_list_site: FIRST_CALL_SITE,
      rf_rename_row_site: FIRST_CALL_SITE + 1,
      rf_rename_plate_site: FIRST_CALL_SITE + 2,
      rf_rename_plate_columns: columns,
      rf_rename_pressed: PRESSED,
      rf_rename_messages: MESSAGES,
      rf_rename_first: FIRST_MESSAGE,
      rf_rename_files: FILES,
      rf_rename_file: GET_FILE,
      rf_rename_row_x: ROW,
      rf_rename_row_w: ROW + 4,
      rf_rename_row_text: ROW + 8,
      sceKernelDcacheWritebackAll: FLUSH,
      sceKernelIcacheInvalidateAll: FLUSH + 8,
      rf_keyboard: OPEN,
      rf_keyboard_object: HUD - 8,
      rf_keyboard_busy: 0x74,
    },
    hooks: {
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
      calls: CALLS,
    },
    stubs: [PAD_READ],
  });
  const { cpu } = g;
  const hooks = g.hooks!;
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  const half = (a: number, v: number) => (cpu.setU8(a, v & 0xff), cpu.setU8(a + 1, v >> 8));
  const record = (i: number) => ROSTER + i * 0x70;

  for (let id = 0; id < 192; id++) half(MESSAGES + id * 2, FIRST_MESSAGE + id);
  cpu.setU32(FILES, 0x09b34000);
  cpu.setU32(FILE + 8, GROUP - FILE);
  const offset = (id: number) => GROUP + (FIRST_MESSAGE + id) * 4;
  const read = (a: number) => [0, 1, 2, 3].reduce((v, k) => v + cpu.u8(a + k) * 256 ** k, 0);
  /** Reads the town's text file again, as each load of the town does. */
  const loadTown = () => {
    NAMES.forEach((name, id) => {
      const at = 0x1000 + id * 0x20;
      cpu.write(GROUP + at, Buffer.from(`${name}\0`));
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32LE(at);
      cpu.write(offset(id), bytes);
    });
  };
  loadTown();
  /** The name any screen of the town prints for name byte `id`. */
  const shown = (id: number) => cpu.string((GROUP + read(offset(id))) >>> 0);

  cpu.setU32(HUD - 8, KEYBOARD);
  cpu.setU32(KEYBOARD + 0x34, KEYBOARD_DATA);
  let buttons = 0;
  cpu.write(BUTTONS, Buffer.from("~B01Select ~B00Cancel\0"));
  let opened = { text: "", out: 0, chars: 0 };
  const ucs2 = (a: number) => {
    let s = "";
    for (let k = a; cpu.u8(k) || cpu.u8(k + 1); k += 2) {
      s += String.fromCharCode(cpu.u8(k) | (cpu.u8(k + 1) << 8));
    }
    return s;
  };
  cpu.native.set(GET_FILE, () => FILE);
  cpu.native.set(PRESSED, () => buttons);
  cpu.native.set(FLUSH, () => 0);
  cpu.native.set(FLUSH + 8, () => 0);
  cpu.native.set(OPEN, () => {
    opened = { text: ucs2(arg(3)), out: cpu.reg[8]! >>> 0, chars: cpu.reg[9]! >>> 0 };
    cpu.setU8(KEYBOARD + 0x74, 1);
    return 0;
  });
  cpu.native.set(CALLS[0]!.target, () => 7);
  cpu.native.set(CALLS[1]!.target, () => BUTTONS);
  let plate = 0;
  cpu.native.set(CALLS[2]!.target, () => ((plate = arg(1)), 0));
  /** Where a quest's name plate prints the save's name from. */
  const plated = () => (cpu.call(hooks.calls[2]!, [0, NAME]), plate);

  g.init();
  NAMES.forEach((_, i) => {
    cpu.setU8(record(i), 0x48);
    cpu.setU8(record(i) + 1, i);
    half(record(i) + 0x2a, 7000);
  });
  /** The buttons' box as drawn: its x, width, text x and text. */
  const row = () => {
    const text = cpu.string(cpu.call(hooks.calls[1]!, [0, 0]) >>> 0);
    return [...[0, 4, 8].map((k) => cpu.u32(ROW + k) & 0xffff), text] as const;
  };
  /** A frame of the list: what its update answers, and whether the box offers SELECT. */
  const list = (cursor = 0, press = 0) => {
    buttons = press;
    cpu.setU8(LIST + 0x154, cursor);
    cpu.setU8(LIST + 0x157, 4);
    const result = cpu.call(hooks.calls[0]!, [LIST]);
    const drawn = row();
    return { result, hint: String(drawn[3]).endsWith("~B07Rename"), box: drawn.slice(0, 3) };
  };
  const frame = () => cpu.call(hooks.stubs[0]!, [0]);
  /** The keyboard closes with `text`; `changed` false is a cancel. */
  const type = (text: string, changed = true) => {
    for (let k = 0; k <= text.length; k++) half(opened.out + k * 2, text.charCodeAt(k) || 0);
    cpu.setU32(KEYBOARD_DATA + 0x2c, changed ? 2 : 1);
    cpu.setU8(KEYBOARD + 0x74, 0);
    list();
  };
  /** Names record `i`'s Comrade. */
  const rename = (i: number, text: string) => {
    list(i, SELECT);
    type(text);
  };
  return {
    cpu,
    record,
    half,
    list,
    row,
    frame,
    type,
    rename,
    shown,
    loadTown,
    opened: () => opened,
    plated,
  };
}

test("SELECT at full Fondness opens the keyboard on the name, and the town shows the new one", () => {
  const { cpu, list, type, shown, opened, loadTown, frame } = setup();
  assert.deepEqual(list(1), { result: 7, hint: true, box: [248, 224, 258] });
  list(1, SELECT);
  assert.equal(opened().text, "Remy");
  assert.equal(list(1).result, 2, "the list waits while the keyboard is up");
  type("  Biscuit ");
  assert.equal(shown(1), "Biscuit");
  assert.equal(shown(0), "Wanamaker");
  loadTown();
  assert.equal(shown(1), "Remy");
  frame();
  assert.equal(shown(1), "Biscuit");
  assert.equal(cpu.string(NAME), "", "it isn't coming, so the save's name is another's");
});

test("the buttons' box is wider with SELECT, and as the game has it on other screens", () => {
  const { list, row } = setup();
  assert.deepEqual(list(0).box, [248, 224, 258]);
  // Off a Comrade, the box is the game's.
  assert.deepEqual(row(), [248, 224, 258, "~B01Select ~B00Cancel ~B07Rename"]);
  assert.deepEqual(list(3).box, [312, 160, 322]);
});

test("once the list stops running, the box is the game's again", () => {
  const { list, row, frame } = setup();
  list(0);
  frame(); // the list ran in the frame before
  assert.deepEqual(row(), [248, 224, 258, "~B01Select ~B00Cancel ~B07Rename"]);
  frame();
  assert.deepEqual(row(), [312, 160, 322, "~B01Select ~B00Cancel"]);
});

test("a name holds 16 characters, in the save's copy too, fewer when many are accented", () => {
  const { cpu, record, rename, shown, opened } = setup();
  cpu.setU8(record(0), 0x4a);
  rename(0, "Sir Whiskers Jun");
  assert.equal(opened().chars, 17, "with its 0");
  assert.equal(shown(0), "Sir Whiskers Jun");
  assert.equal(cpu.string(NAME), "Sir Whiskers Jun");
  rename(0, "é".repeat(16));
  assert.equal(Buffer.from(shown(0), "latin1").toString(), "é".repeat(9), "whole letters only");
});

test("a quest's name plate cuts a name wider than it, each plate's its own", () => {
  const { cpu, plated } = setup();
  const name = (text: string) => {
    cpu.write(NAME, Buffer.from(`${text}\0`));
    return plated();
  };
  const read = (at: number) => Buffer.from(cpu.string(at), "latin1").toString();
  assert.equal(name("Eleven chrs"), NAME, "one that fits is the game's own print");
  const first = name("Sir Whiskers Jun");
  const second = name("Éléonore été");
  assert.equal(read(first), "Sir Whisk..");
  assert.equal(read(second), "Éléonore ..");
  assert.equal(read(NAME), "Éléonore été", "the save's stays whole");
});

test("the Japanese build's plate fits its own names whole", () => {
  const { cpu, plated } = setup(14);
  cpu.write(NAME, Buffer.from("スコーピオン\0"));
  assert.equal(plated(), NAME);
});

test("a name keeps no % or ~, which the game would read as its own", () => {
  const { rename, shown } = setup();
  rename(0, "%s~C05Tom%");
  assert.equal(shown(0), "sC05Tom");
  rename(0, "%~");
  assert.equal(shown(0), "Wanamaker");
});

test("no hint or keyboard short of full Fondness, off a Comrade, or over a window", () => {
  const { cpu, record, half, list, opened } = setup();
  half(record(0) + 0x2a, 6999);
  assert.equal(list(0, SELECT).hint, false);
  assert.equal(list(3, SELECT).hint, false, "No Comrade's row");
  cpu.setU8(record(1), 0);
  assert.equal(list(1, SELECT).hint, false, "an empty record");
  for (const flag of [0x152, 0x160]) {
    cpu.setU8(LIST + flag, 1);
    assert.equal(list(2, SELECT).hint, false);
    cpu.setU8(LIST + flag, 0);
  }
  assert.equal(opened().out, 0);
});

test("the save's name follows the chosen Comrade, and an empty name gives its own back", () => {
  const { cpu, record, rename, shown } = setup();
  cpu.setU8(record(0), 0x4a);
  rename(0, "Biscuit");
  assert.equal(cpu.string(NAME), "Biscuit");
  rename(0, "");
  assert.equal(shown(0), "Wanamaker");
  assert.equal(cpu.string(NAME), "Wanamaker");
});

test("a cancelled keyboard changes nothing, and a dismissed Comrade's name is dropped", () => {
  const { cpu, record, list, type, rename, shown, frame } = setup();
  list(2, SELECT);
  type("Nope", false);
  assert.equal(shown(2), "Satin");
  rename(2, "Pepper");
  cpu.setU8(record(2), 0);
  frame();
  assert.equal(shown(2), "Satin");
  // Another with the same name byte starts with the game's name.
  cpu.setU8(record(2), 0x48);
  frame();
  assert.equal(shown(2), "Satin");
});
