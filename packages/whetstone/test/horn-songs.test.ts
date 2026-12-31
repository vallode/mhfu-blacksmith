import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  NOTE_ROUTINE,
  NOTE_SETS,
  NOTE_STAFF,
  findHornSongs,
  findNoteSprite,
  hornSongsObjects,
} from "../src/patches/horn-songs.js";
import { codeSegment, hi16, jalTo } from "../src/patches/mips.js";
import { BUTTON, GAME_TASK, VADDR, bootBlob, elfWith, overlayWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";
import { saved } from "./save-data.js";

const SAVE = 0x09200000;
const HUD = 0x09300000;
const HUNTER = 0x09310000;
const CTRL = 0x09320000;
const PRINTER_GLOBAL = 0x09320100;
const PRINTER = 0x09320200;
const PRINT = 0x09320300;
const WINDOW = 0x09320400;
const SETS = 0x09330000;
const SONGS = 0x09340000;
const SPRITE_RGBA = 0x09320500;
const ITEMS_MIDDLE = 0x09320600;
const HUD_SIZE = 0x09320700;
const COLOURS = 0x09350000;
const NOTE_SPRITE = 0x177;
/** The modes on the disc: off, notes, numbers, + 1. */
const [OFF, NOTES, NUMBERS] = [1, 2, 3];

const L = BUTTON.l;
const [W, P, B, Y, R, G, A] = [1, 2, 3, 4, 5, 6, 7];
/** A horn's set: white, aqua, blue. */
const HORN = 3;
/** A song's bytes, notes in playing order (the table has them last played first). */
const song = (...notes: number[]) => [...notes].reverse();

/** The songs, and an effect a song: one with an extra note, one the horn can't play. */
const TABLE: [number[], number][] = [
  [[W, W, W | 0x80], 0], // white white (and a white more): stored last first
  [song(P, P), 0], // no purple on this horn
  [song(W, B), 1],
  [song(A, B, W, A), 2],
  [song(B, B), 13],
];

function tables(cpu: {
  setU8(a: number, v: number): void;
  fill(a: number, n: number, v: number): void;
}) {
  cpu.fill(SETS, NOTE_SETS * 3, 0);
  for (let s = 0; s < NOTE_SETS; s++) [W, R, Y].forEach((n, k) => cpu.setU8(SETS + s * 3 + k, n));
  [W, A, B].forEach((n, k) => cpu.setU8(SETS + HORN * 3 + k, n));
  cpu.fill(SONGS, 0x100, 0);
  TABLE.forEach(([notes], s) => notes.forEach((n, k) => cpu.setU8(SONGS + s * 4 + k, n)));
  TABLE.forEach(([, effect], s) => cpu.setU8(SONGS + (TABLE.length + 1) * 4 + s, effect));
}

interface Drawn {
  rows: string[];
  /** The note sprites: x, y, w, h, r, g, b, alpha, sprite. */
  notes: number[][];
  /** The window: x, y, w, h, and its title. */
  window: number[] | null;
  title: string;
  /** How wide its letters are. */
  glyph: number;
}

function horn(
  options: { mode?: number; chosen?: number; count?: number; middle?: boolean; size?: number } = {},
) {
  const g = bootBlob({
    objects: hornSongsObjects(),
    externs: {
      rf_horn_songs: SONGS,
      rf_horn_song_count: options.count ?? TABLE.length,
      rf_horn_note_sets: SETS,
      rf_horn_note_draw: SPRITE_RGBA,
      rf_horn_note_colours: COLOURS,
      rf_horn_note_sprite: NOTE_SPRITE,
      rf_horn_songs_mode: options.mode ?? NUMBERS,
      rf_window: WINDOW,
      rf_printer: PRINTER_GLOBAL,
      rf_print: PRINT,
      ...(options.middle && { rf_show_items_middle: ITEMS_MIDDLE, rf_ratio_size: HUD_SIZE }),
    },
  });
  const { cpu } = g;
  cpu.fill(SAVE, 0x6af40, 0);
  cpu.fill(HUD, 0x2000, 0);
  cpu.fill(HUNTER, 0x2000, 0);
  cpu.fill(CTRL, 0x10, 0);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU8(HUNTER + 0x1e8, 8);
  cpu.setU8(HUNTER + 0x5f5, HORN);
  tables(cpu);
  // A colour's r, g, b, a: its number in r, ten times it in g.
  for (let c = 0; c < 8; c++)
    [c, c * 10, 200, 255].forEach((v, k) => cpu.setU8(COLOURS + c * 4 + k, v));
  cpu.native.set(ITEMS_MIDDLE, () => 1);
  cpu.native.set(HUD_SIZE, () => options.size ?? 0x10000);
  let drawn: Drawn = { rows: [], notes: [], window: null, title: "", glyph: 0 };
  cpu.native.set(SPRITE_RGBA, (c) => {
    assert.equal(c.reg[4]! >>> 0, HUD);
    const sp = c.reg[29]! >>> 0;
    drawn.notes.push([...c.reg.slice(5, 12).map((v) => v! >>> 0), c.u32(sp), c.u32(sp + 4)]);
    return 0;
  });
  cpu.native.set(PRINT, (c) => (drawn.rows.push(c.string(c.reg[8]! >>> 0)), 0));
  cpu.native.set(WINDOW, (c) => {
    const rect = c.reg[5]! >>> 0;
    drawn.window = [0, 2, 4, 6].map((o) => c.u16(rect + o));
    drawn.glyph = c.u8(rect + 8);
    drawn.title = c.string(c.reg[6]! >>> 0);
    return 0;
  });
  g.init(0, SAVE);
  if (options.chosen !== undefined) cpu.setU8(saved("horn_songs", SAVE), options.chosen);
  /** `frames` pad frames with `buttons` held. */
  const hold = (buttons: number, frames = 1) => {
    cpu.setU32(CTRL + 4, buttons);
    for (let k = 0; k < frames; k++) g.hook(2, CTRL);
  };
  /** One HUD frame: what it drew. */
  const frame = () => {
    drawn = { rows: [], notes: [], window: null, title: "", glyph: 0 };
    g.hook(1, HUD);
    return drawn;
  };
  return { cpu, hold, frame };
}

test("holding L with a horn lists its songs: numbered notes in their colours, then the effect", () => {
  const h = horn({ mode: NUMBERS });
  h.hold(L, 10);
  const d = h.frame();
  assert.equal(d.title, "~C05Songs~C00");
  assert.deepEqual(d.rows, [
    // The extra white is left out; purple isn't on the horn, so P P isn't listed.
    "~C001 ~C001     ~C00Movement Speed Up",
    "~C001 ~C223     ~C00Attack Up [Lo]",
    "~C042 ~C223 ~C001 ~C042 ~C00Attack Up [Hi]",
    "~C223 ~C223     ~C00Clairvoyance",
  ]);
  // At the bottom left: four rows under the title, as wide as the widest row (8 + 17 columns).
  const [x, y, w, hgt] = d.window!;
  assert.equal(x, 8);
  assert.equal(y! + hgt!, 264);
  assert.equal(hgt, 7 + 16 + 4 * 14 + 4);
  assert.equal(w, (8 + 17) * 6 + 16);
  assert.deepEqual(h.frame().notes, []);
});

test("with notes, each note is the staff's sprite in its colour, where its number would be", () => {
  const h = horn({ mode: NOTES });
  h.hold(L, 10);
  const d = h.frame();
  // Blanks where the notes go, and one more before the effects, which line up.
  assert.deepEqual(d.rows, [
    "         ~C00Movement Speed Up",
    "         ~C00Attack Up [Lo]",
    "         ~C00Attack Up [Hi]",
    "         ~C00Clairvoyance",
  ]);
  assert.equal(d.window![2], (9 + 17) * 6 + 16);
  const [x, y] = d.window!;
  const top = y! + 7 + 16;
  const note = (colour: number, k: number, row: number) => [
    x! + 8 + k * 12,
    top + row * 14,
    9,
    12,
    colour,
    colour * 10,
    200,
    255,
    NOTE_SPRITE,
  ];
  assert.deepEqual(d.notes, [
    note(W, 0, 0),
    note(W, 1, 0),
    note(W, 0, 1),
    note(B, 1, 1),
    note(A, 0, 2),
    note(B, 1, 2),
    note(W, 2, 2),
    note(A, 3, 2),
    note(B, 0, 3),
    note(B, 1, 3),
  ]);
});

test("with the item bar in the middle, a list that would reach it is tighter", () => {
  /** Four notes, then the longest name, as wide as a horn's list gets. */
  const longest = (h: ReturnType<typeof horn>) =>
    h.cpu.setU8(SONGS + (TABLE.length + 1) * 4 + 3, 11);
  for (const mode of [NOTES, NUMBERS]) {
    const list = (options: { middle?: boolean; size?: number }) => {
      const h = horn({ mode, ...options });
      longest(h);
      h.hold(L, 10);
      return h.frame();
    };
    const wide = list({});
    assert.ok(wide.window![0]! + wide.window![2]! > 160, "it would reach the bar");
    assert.equal(wide.glyph, 12);
    const tight = list({ middle: true });
    assert.equal(tight.window![0], 8);
    assert.equal(tight.window![0]! + tight.window![2]!, 156, "clear of the bar, at 160");
    assert.equal(tight.window![1], wide.window![1], "as low, and as tall");
    assert.equal(tight.glyph, 10);
    // The notes sit side by side, and end before the effect's column.
    const row = tight.rows[2]!.replace(/~C\d\d/g, "");
    assert.equal(row.search(/[A-Z]/), 8);
    if (mode === NOTES)
      assert.deepEqual(
        tight.notes.slice(4, 8).map((n) => n[0]),
        [12, 21, 30, 39],
      );
    // A smaller HUD's list doesn't reach the bar.
    assert.deepEqual(list({ middle: true, size: 0xc000 }), wide);
  }
});

test("the list waits a third of a second of L, and goes when L does", () => {
  const h = horn();
  h.hold(L, 9);
  assert.equal(h.frame().window, null);
  h.hold(L | BUTTON.circle, 1);
  assert.notEqual(h.frame().window, null);
  h.hold(0);
  assert.equal(h.frame().window, null);
  // Held again, it counts from the start.
  h.hold(L, 9);
  assert.equal(h.frame().window, null);
});

test("no list without a horn, with the HUD hidden, a menu open, paused or the setting off", () => {
  const shown = (setup: (h: ReturnType<typeof horn>) => void, options = {}) => {
    const h = horn(options);
    setup(h);
    h.hold(L, 10);
    return h.frame().window !== null;
  };
  assert.ok(shown(() => {}));
  assert.ok(!shown((h) => h.cpu.setU8(HUNTER + 0x1e8, 7)));
  assert.ok(!shown((h) => h.cpu.setU32(HUD + 0x530, 0)));
  assert.ok(!shown((h) => h.cpu.setU8(HUNTER + 0x5f5, NOTE_SETS)));
  assert.ok(!shown((h) => h.cpu.setU32(HUD + 0x1194, 2)));
  assert.ok(!shown((h) => h.cpu.setU8(HUD + 0x52d, 1)));
  assert.ok(!shown((h) => h.cpu.setU8(SAVE + 0x6af1a, 1)));
  assert.ok(!shown((h) => h.cpu.setU32(PRINTER_GLOBAL, 0)));
  // Off on the disc, or chosen off in game; chosen notes or numbers over the disc's off.
  assert.ok(!shown(() => {}, { mode: OFF }));
  assert.ok(!shown(() => {}, { chosen: 1 }));
  assert.ok(shown(() => {}, { mode: OFF, chosen: 2 }));
  assert.ok(shown(() => {}, { mode: OFF, chosen: 3 }));
  // A save's value past the modes is the disc's.
  assert.ok(shown(() => {}, { mode: NOTES, chosen: 4 }));
  assert.ok(!shown(() => {}, { mode: OFF, chosen: 4 }));
  // A horn that can play none of the songs shows no window.
  assert.ok(!shown((h) => [Y, R, G].forEach((n, k) => h.cpu.setU8(SETS + HORN * 3 + k, n))));
});

// --- The finder. ---

const ROUTINE = GAME_TASK + 0x1000;
const CHECK = GAME_TASK + 0x2000;
const TASK_SONGS = GAME_TASK + 0x3000;
const EBOOT_SETS = VADDR + 0x800;

const lo = (a: number) => a & 0xffff;

/** A game_task with the note routine, its song check and `songs` songs; an EBOOT with the note sets. */
function game(
  o: {
    routine?: boolean;
    check?: number;
    checkWords?: number[];
    songs?: number[][];
    ids?: number[];
    sets?: number[][];
  } = {},
) {
  const words: number[] = [...NOTE_ROUTINE];
  words[0] = 0x3c0c0000 | hi16(EBOOT_SETS);
  words[5] = 0x258c0000 | lo(EBOOT_SETS);
  words[38] = jalTo(o.check ?? CHECK);
  const songs = o.songs ?? Array.from({ length: 47 }, (_, k) => [1 + (k % 7), 1 + ((k + 1) % 7)]);
  const ids = o.ids ?? songs.map((_, k) => k >> 1);
  const table = Buffer.alloc((songs.length + 1) * 4 + songs.length);
  songs.forEach((s, k) => s.forEach((n, j) => (table[k * 4 + j] = n)));
  ids.forEach((id, k) => (table[(songs.length + 1) * 4 + k] = id));
  const check = o.checkWords ?? [
    0x27bdfff0,
    0xafbf000c,
    0xafb20008,
    0xafb10004,
    0xafb00000,
    0x3c100000 | hi16(TASK_SONGS),
    0x00809021,
    0x00008821,
    0x26100000 | lo(TASK_SONGS),
  ];
  const task = overlayWith(GAME_TASK, [
    ...(o.routine === false ? [] : [[ROUTINE, words] as const]),
    [CHECK, check],
    [TASK_SONGS, table],
  ]);
  const sets = Buffer.from((o.sets ?? Array.from({ length: 20 }, () => [1, 5, 4])).flat());
  const eboot = elfWith([[EBOOT_SETS, sets]]);
  return { task, eboot };
}

const find = (o: Parameters<typeof game>[0] = {}) => {
  const { task, eboot } = game(o);
  return findHornSongs(eboot, task);
};

test("finds the note sets and the songs through the note routine", () => {
  assert.deepEqual(find(), { noteSets: EBOOT_SETS, songs: TASK_SONGS, count: 47 });
});

// --- The staff's note, in the EBOOT. ---

const STAFF = VADDR + 0x1000;
const STAFF_COLOURS = VADDR + 0x3000;

function staff(o: { staff?: boolean; sprite?: number; alphas?: number[] } = {}) {
  const words: number[] = [...NOTE_STAFF];
  words[0] = 0x3c020000 | hi16(STAFF_COLOURS);
  words[1] = 0x24420000 | lo(STAFF_COLOURS);
  words[25] = 0x24020000 | (o.sprite ?? NOTE_SPRITE);
  words[34] = jalTo(VADDR + 0x2000);
  const colours = Buffer.alloc(32);
  (o.alphas ?? [0, 255, 255, 255, 255, 255, 255, 255]).forEach((a, c) => (colours[c * 4 + 3] = a));
  return elfWith([
    ...(o.staff === false ? [] : [[STAFF, words] as const]),
    [STAFF_COLOURS, colours],
  ]);
}

test("finds the staff's note: its colours and sprite", () => {
  assert.deepEqual(findNoteSprite(staff()), {
    colours: STAFF_COLOURS,
    sprite: NOTE_SPRITE,
  });
});

test("refuses an EBOOT whose staff or note colours don't match", () => {
  const why = "this game's Hunting Horn staff doesn't match";
  assert.equal(findNoteSprite(Buffer.alloc(16)), why);
  assert.equal(findNoteSprite(staff({ staff: false })), why);
  assert.equal(findNoteSprite(staff({ sprite: 0 })), why);
  assert.equal(findNoteSprite(staff({ sprite: 0x1000 })), why);
  assert.equal(
    findNoteSprite(staff({ alphas: [0, 255, 255, 0, 255, 255, 255, 255] })),
    "this game's note colours don't match",
  );
});

test("refuses a game whose note routine, song check, songs or note sets don't match", () => {
  assert.equal(find({ routine: false }), "this game's Hunting Horn notes code doesn't match");
  assert.equal(find({ check: GAME_TASK + 0x20000 }), "this game's song check doesn't match");
  assert.equal(
    find({ checkWords: [0x27bdfff0, 0, 0, 0, 0, 0, 0, 0, 0] }),
    "this game's song check doesn't match",
  );
  const songs = "this game's songs don't match";
  assert.equal(find({ songs: Array.from({ length: 29 }, () => [1, 1]) }), songs);
  assert.equal(find({ songs: Array.from({ length: 65 }, () => [1, 1]) }), songs);
  assert.equal(find({ songs: [[8, 1], ...Array.from({ length: 46 }, () => [1, 1])] }), songs);
  assert.equal(find({ songs: [[0, 0, 1], ...Array.from({ length: 46 }, () => [1, 1])] }), songs);
  assert.equal(find({ ids: [1, ...Array.from({ length: 46 }, () => 1)] }), songs);
  assert.equal(find({ ids: [0, 2, ...Array.from({ length: 45 }, () => 2)] }), songs);
  // The extra note's flag is a note still.
  assert.equal(
    typeof find({ songs: [[1, 1, 0x81], ...Array.from({ length: 46 }, () => [1, 1])] }),
    "object",
  );
  const sets = "this game's note sets don't match";
  assert.equal(find({ sets: [[1, 1, 4], ...Array.from({ length: 19 }, () => [1, 5, 4])] }), sets);
  assert.equal(find({ sets: [[1, 5, 0], ...Array.from({ length: 19 }, () => [1, 5, 4])] }), sets);
  assert.equal(find({ sets: [[1, 5, 8], ...Array.from({ length: 19 }, () => [1, 5, 4])] }), sets);
});

// --- On the EU disc: every horn's list is the site's. ---

const eu = realDisc("EU");
test(
  "on the EU disc every horn lists the site's songs, in its order",
  { skip: eu.skip },
  async () => {
    const source = openDisc(eu.path);
    const g = await loadGame(source, new PatchableImage(source).iso);
    const sites = findHornSongs(g.eboot, g.gameTask);
    assert.ok(typeof sites !== "string", String(sites));
    const code = codeSegment(g.eboot)!;
    const sets = g.eboot.subarray(code.offset + sites.noteSets - code.vaddr).subarray(0, 60);
    const base = g.gameTask.ovl.loadBase;
    const songs = g.gameTask.ovl.reader.buf.subarray(
      sites.songs - base,
      sites.songs - base + 0x200,
    );
    const colour = { w: 1, p: 2, b: 3, y: 4, r: 5, g: 6, a: 7 } as Record<string, number>;
    const data = JSON.parse(
      readFileSync(new URL("../../../data/weapons/hunting-horn.json", import.meta.url), "utf8"),
    ) as { weapons: { notes: string[]; melodies: { combo: string[] }[] }[] };
    const seen = new Set<string>();
    for (const weapon of data.weapons) {
      const key = weapon.notes.join("");
      if (seen.has(key)) continue;
      seen.add(key);
      const set = [...Array(NOTE_SETS).keys()].find((s) =>
        weapon.notes.every((n, k) => sets[s * 3 + k] === colour[n]),
      );
      assert.ok(set !== undefined, key);
      const h = horn({ mode: NUMBERS, count: sites.count });
      h.cpu.write(SETS, sets);
      h.cpu.write(SONGS, songs);
      h.cpu.setU8(HUNTER + 0x5f5, set);
      h.hold(L, 10);
      const numbers = h.frame().rows.map((r) =>
        r
          .replace(/~C\d\d/g, "")
          .match(/^[1-3 ]+/)![0]
          .trim(),
      );
      const site = weapon.melodies.map((m) =>
        m.combo.map((n) => weapon.notes.indexOf(n) + 1).join(" "),
      );
      assert.deepEqual(numbers, site, key);
    }
  },
);
