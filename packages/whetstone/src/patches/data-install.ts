/**
 * No data install: a Whetstone disc reads every file from the disc, never
 * from a data install on the memory stick, as FUComplete does. Always on;
 * not a setting.
 *
 * What the game does (EU addresses; US is the same build, JP the same code):
 *
 * - Options' "Install" (the save's byte at `*0x089CC438 + 0x6ADDE`) copies
 *   most of DATA.BIN (6339 of its 6657 files, 577 MB) as raw sectors into
 *   `SAVEDATA/ULES01213DAT/%08d` (`ULUS10391DAT`, `ULJM05500DAT`). Which
 *   files and where they go is worked out at boot from the disc in use
 *   (0x0884F440): a file is installed if its entry in the EBOOT's table of
 *   SHA-1s (0x08979804, 20 bytes a file) isn't zero, packed in order into
 *   files of at most 0x370000 bytes.
 * - The loader thread (0x0884DE3C) reads that byte before each file
 *   (0x0884DEE4, `lb $v0, -0x5222($v0)`): set, it reads the file from the
 *   install. It checks a file's SHA-1 against the table on only about one
 *   load in 20. A failed open or check turns the install off, shows a system
 *   message and reads the disc instead.
 * - The Options toggle reads it back once switched (0x08839C88, the same
 *   load) and, when on, starts the install.
 *
 * Whetstone edits files in place, and the overlays (its code) are never
 * installed, so with an install made from the unmodified game (and the
 * option on in a save copied over) a Whetstone disc ran Whetstone's code on
 * the vanilla copies of the files it edits: Pokke's Item Box, the button
 * icons and quest changes were lost (seen in PPSSPP). An install made from a
 * Whetstone disc would go stale with the next release, and wasted 577 MB:
 * a Whetstone disc is an ISO on the memory stick already, so the install
 * saved no seeks.
 *
 * Both loads of the byte become `li $v0, 0`, as FUComplete's EBOOT has them
 * (JP 0x0884DE28 and 0x08839D04), so nothing is read from an install, even
 * for a save that has the option on.
 *
 * And the title screen loses its two ways in, and DOWNLOAD, as on
 * FUComplete:
 *
 * - The Game Menu (`demo_task`, EU 0x09A61530) lists six entries, DOWNLOAD
 *   and DATA INSTALL the last two, each only starting a task of its own
 *   (`download_task`, `install_task`); its cursor is the save's word at
 *   +0x498. The wrap up from the first (0x09A6164C, `li $v0, 5`), the wrap
 *   down (0x09A616B0, `slti $v0, $v0, 6`), the confirm's jump table
 *   (0x09A617F8, `sltiu $at, $v0, 6`) and the drawing (0x09A61B2C,
 *   `slti $v1, $s2, 6`) each go two fewer, so it lists four. A save left
 *   on either shows none picked until the cursor moves. The four are spread
 *   over the six's place, as FUComplete's overlay has them: from y 88, not
 *   70 (0x09A61948, `li $s0, 70`), and 40 apart, not 32 (0x09A61B38,
 *   `addiu $s0, 0x20`). The picked one's bar is placed from the same y.
 * - Options (`option_task`) has eight rows on EU and US (LANGUAGE first)
 *   and seven on JP, DATA INSTALL the one before DEFAULT SETTINGS, which
 *   the cursor skips when every setting is already its default (EU
 *   0x09A60448). Its cursor is the task's +0x20. Up (EU 0x09A5F6D8) and
 *   down (0x09A5F758) step over the install row, through new code where
 *   the install was started, and the wrap up to DEFAULT SETTINGS when it is
 *   skipped goes back two (0x09A5F708). The drawing loop's step (EU
 *   0x09A600A4) moves on two rows after the one before the install row,
 *   but the line down only one, so DEFAULT SETTINGS takes its place. Rows
 *   keep their numbers, so the settings and their help are as they were.
 *
 * With neither task left to start, the EBOOT code only they reach, from the
 * download's first function to the function after its last (17278 words),
 * is given to the code loader's cave (`addCaveRoom`).
 *
 * FUComplete's discs, which have all of this already, are left as they are.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { Edits } from "../edits.js";
import type { Report } from "../report.js";
import { isFuComplete } from "./fucomplete.js";
import { addCaveRoom } from "./guild-card-space.js";
import {
  NOP,
  branchTarget,
  isBranch,
  li,
  codeSegment,
  findAll,
  findUnique,
  imm,
  jTo,
  maskWord,
  rs,
  rt,
} from "./mips.js";

/** `lb $v0, -0x5222($v0)`: the install option's byte, from the save's base plus 0x70000. */
const LOAD_OPTION = 0x8042adde;
/** `li $v0, 0` (`ori $v0, $zero, 0`), the word FUComplete has there. */
const OFF = 0x34020000;

/** The loader: `lui $v0, 7; addu $v0, $v1, $v0; lb; bnel $v0, $zero, +4; li $v0, 1; li $v0, 7`. */
const LOADER = [0x3c020007, 0x00621021, LOAD_OPTION, 0x54400004, 0x24020001, 0x24020007].map(
  maskWord,
);
/** The Options toggle: `lw $v1, …($v1); addu $v0, $v1, $v0; lb; beql $v0, $zero, +13; sw $zero, 0($sp)`. */
const TOGGLE = [0x8c630000, 0x00621021, LOAD_OPTION, 0x5040000d, 0xafa00000].map(maskWord);

/** Branches' offsets and jumps' targets masked: overlays' code differs between discs in those. */
const branchMask = (word: number): number => {
  const op = word >>> 26;
  if (op === 0x02 || op === 0x03) return (word & 0xfc000000) >>> 0;
  if (isBranch(word)) return (word & 0xffff0000) >>> 0;
  return word >>> 0;
};
/** `null` is any word. */
type Signature = readonly (number | null)[];
const sig = (words: Signature): Signature => words.map((w) => (w === null ? null : branchMask(w)));

/** Every match of `signature` in an overlay's code, as vaddrs. */
function findIn(o: LoadedOverlay, signature: Signature): number[] {
  const buf = o.ovl.reader.buf;
  return findAll(buf, signature, 0x80, buf.length, branchMask).map((at) => o.ovl.loadBase + at);
}
const one = (o: LoadedOverlay, signature: Signature): number | null => {
  const found = findIn(o, signature);
  return found.length === 1 ? found[0]! : null;
};
const wordAt = (o: LoadedOverlay, vaddr: number): number =>
  o.ovl.reader.buf.readUInt32LE(vaddr - o.ovl.loadBase);

const BGEZ_V0 = 0x04410000;
const BNEZ_V0 = 0x14400000;
const B = 0x10000000;

/** The Game Menu's six entries, in `demo_task`. */
const MENU_UP = sig([0x8c420498, BGEZ_V0, NOP, 0x24020005, B, 0xac620000]); // lw; bgez; nop; li $v0, 5; b; sw $v0, 0($v1)
const MENU_DOWN = sig([0x8c420498, 0x28420006, BNEZ_V0, NOP, B, 0xac600000]); // lw; slti $v0, $v0, 6; bnez; nop; b; sw $zero, 0($v1)
const MENU_CONFIRM = sig([0x8c420498, 0x2c410006, 0x10200000, NOP]); // lw; sltiu $at, $v0, 6; beqz $at; nop
const MENU_DRAW = sig([0x26520001, 0x2a430006, 0x26310002, 0x14600000, 0x26100020]); // addiu $s2, 1; slti $v1, $s2, 6; addiu $s1, 2; bnez $v1; addiu $s0, 0x20
/** Before the drawing loop: `lui $s1, …; move $s2, $zero; addiu $s1, …; li $s0, 70`, the first entry's y. */
const MENU_TOP = sig([null, 0x00009021, null, 0x24100046]);
/** The entries left: NEW GAME, CONTINUE, GALLERY and OPTIONS. */
const MENU_ENTRIES = 4;
/** Where FUComplete draws its four: the first one's y, and how far apart they are. */
const MENU_TOP_Y = 88;
const MENU_SPACING = 40;

/**
 * The download's code in the EBOOT: its first function's first words, and
 * the next function's after its last. `download_task` and `install_task`
 * are all that reach it (`test/data-install.test.ts` checks every overlay on
 * the real discs), and neither runs once the Game Menu and Options can't
 * start them.
 */
const DOWNLOAD_FIRST = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c830014, 0x2462ff33, 0x2c410002, 0x10200017, 0x00808021,
  0x92020040, 0x54400015, 0x240200cf, 0x8e030078, 0x8e020060, 0x0062082b,
].map(maskWord);
const DOWNLOAD_NEXT = [
  0x27bdffe0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0xc4820198, 0xc4810194, 0xc4800190,
  0x00a08821, 0x00809021, 0x26450090, 0x00c08021, 0xf38380a0, 0xf8a00000,
].map(maskWord);
const DOWNLOAD_WORDS = 17278;

/**
 * Options' up: `lw $v0, 0x20($s0); addiu $v0, -1; bgez $v0, done; sw; li $v0, last; bne $v0,
 * $v0, done; sw; jal defaults; move $a0, $s0; andi $v1, $v0, 0xFF; li $v0, 1; bne $v1, $v0,
 * done; nop; lw $v0, 0x20($s0); addiu $v0, -1; b done; sw`.
 */
const OPTIONS_UP = sig([
  0x8e020020,
  0x2442ffff,
  BGEZ_V0,
  0xae020020,
  null,
  0x14420000,
  0xae020020,
  0x0c000000,
  0x02002021,
  0x304300ff,
  0x24020001,
  0x14620000,
  NOP,
  0x8e020020,
  0x2442ffff,
  B,
  0xae020020,
]);
const UP_LAST = 4;
const UP_BACK = 14;
/** Options' down: `lw $v0, 0x20($s0); addiu $v1, $v0, 1; slti $v0, $v1, rows; bnez $v0, last; sw; b done; sw $zero; li $v0, last; bne $v1, $v0, done`. */
const OPTIONS_DOWN = sig([
  0x8e020020,
  0x24430001,
  null,
  BNEZ_V0,
  0xae030020,
  B,
  0xae000020,
  null,
  0x14620000,
]);

/**
 * What starts the install when the cursor is on its row (after left or right): `bne $v1, $v0,
 * done; nop; lui; lw $v1; lui $v0, 7; addu; lb; beqz $v0, done; nop; li $v0, 2; sw $v0,
 * 0x1C($s0); lui; lw $a0; li $a1, 0x80; jal; move $a2, $zero; lui; jal; lw $a0; b done; nop`.
 * The cursor never gets there now, so the 19 words after the `bne` and its `nop` hold the new code.
 */
const INSTALL_START = sig([
  0x14620000,
  NOP,
  null,
  null,
  0x3c020007,
  0x00621021,
  LOAD_OPTION,
  0x10400000,
  NOP,
  0x24020002,
  0xae02001c,
  null,
  null,
  0x24050080,
  0x0c000000,
  0x00003021,
  null,
  0x0c000000,
  null,
  B,
  NOP,
]);
/**
 * The new code's words, in the install's start after its `bne`/`nop`: up 5,
 * down 5, then the drawing step's 9, 19 of the 19 words before its `b`.
 */
const UP_WORDS = 5;
const DOWN_WORDS = 5;

/** Options' drawing loop's step: `addiu row; slti $v0, row, rows; addiu $fp, 2; addiu labels, 4; addiu index, 1; bnez $v0, top; addiu y, height`. */
interface DrawStep {
  at: number;
  words: number[];
}
function findDrawStep(o: LoadedOverlay, rows: number): DrawStep[] {
  const found: DrawStep[] = [];
  const buf = o.ovl.reader.buf;
  const addiu = (w: number, by: number) => w >>> 26 === 0x09 && rs(w) === rt(w) && imm(w) === by;
  for (let off = 0x80; off + 28 <= buf.length; off += 4) {
    // Most words fail the first test or the fixed `addiu $fp, 2`: read the rest only then.
    if (!addiu(buf.readUInt32LE(off), 1) || buf.readUInt32LE(off + 8) !== 0x27de0002) continue;
    const w = Array.from({ length: 7 }, (_, k) => buf.readUInt32LE(off + k * 4));
    const [count, slti, fp, labels, index, bnez, y] = w as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (
      addiu(count, 1) &&
      slti === ((0x0a << 26) | (rt(count) << 21) | (2 << 16) | rows) >>> 0 &&
      fp === 0x27de0002 &&
      addiu(labels, 4) &&
      addiu(index, 1) &&
      branchMask(bnez) === BNEZ_V0 &&
      y >>> 26 === 0x09 &&
      rs(y) === rt(y)
    )
      found.push({ at: o.ovl.loadBase + off, words: w });
  }
  return found;
}

export interface Sites {
  menu: { up: number; down: number; confirm: number; top: number; draw: number };
  options: {
    /** The install row's number on the cursor; DEFAULT SETTINGS is the next. */
    install: number;
    up: number;
    down: number;
    draw: DrawStep;
    /** The install's start, made room for the new code. */
    hole: number;
  };
}

export function findMenu(demoTask: LoadedOverlay): Sites["menu"] | string {
  const [up, down, confirm, top, draw] = [
    MENU_UP,
    MENU_DOWN,
    MENU_CONFIRM,
    MENU_TOP,
    MENU_DRAW,
  ].map((s) => one(demoTask, s));
  if (up == null || down == null || confirm == null || top == null || draw == null)
    return "the Game Menu's six entries weren't found";
  return { up, down, confirm, top, draw };
}

export function findOptions(optionTask: LoadedOverlay): Sites["options"] | string {
  const up = one(optionTask, OPTIONS_UP);
  const down = one(optionTask, OPTIONS_DOWN);
  if (up == null || down == null) return "the Options cursor's moves weren't found";
  const start = one(optionTask, INSTALL_START);
  if (start == null) return "the Options install's start wasn't found";
  const last = wordAt(optionTask, up + UP_LAST * 4);
  const rows = wordAt(optionTask, down + 8);
  const lastDown = wordAt(optionTask, down + 28);
  // `li $v0, last` twice, and `slti $v0, $v1, last + 1`.
  if (
    last >>> 16 !== 0x2402 ||
    lastDown !== last ||
    rows >>> 16 !== 0x2862 ||
    imm(rows) !== imm(last) + 1 ||
    imm(last) < 2
  )
    return "the Options rows weren't as expected";
  const draw = findDrawStep(optionTask, imm(rows));
  if (draw.length !== 1) return "the Options drawing loop wasn't found";
  return { install: imm(last) - 1, up, down, draw: draw[0]!, hole: start + 8 };
}

/** Options' new code: up, down and the drawing loop's step, each skipping the install row. */
function optionsCode(
  options: Sites["options"],
  optionTask: LoadedOverlay,
  caves: { up: number; down: number; draw: number },
): { up: number[]; down: number[]; draw: number[] } {
  const { install } = options;
  const bne = (a: number, b: number, from: number, to: number) =>
    ((0x05 << 26) | (a << 21) | (b << 16) | (((to - from - 4) >> 2) & 0xffff)) >>> 0;
  const V0 = 2;
  const V1 = 3;
  const SW_V1_CURSOR = 0xae030020; // sw $v1, 0x20($s0)

  // Up: one row past the install row goes to the one before it.
  const done = branchTarget(wordAt(optionTask, options.up + 8), options.up + 8);
  const up = [
    li(V1, install),
    bne(V0, V1, caves.up + 4, done),
    li(V1, install - 1),
    jTo(done),
    SW_V1_CURSOR,
  ];
  // Down: onto the install row goes to DEFAULT SETTINGS, and on to the game's own check of it.
  // The `addiu` also runs when the branch is taken, from a row before the install row: the
  // cursor was stored already, and the check after it sees a row that isn't DEFAULT SETTINGS.
  const back = branchTarget(wordAt(optionTask, options.down + 12), options.down + 12);
  const down = [
    li(V0, install),
    bne(V1, V0, caves.down + 4, back),
    0x24630001, // addiu $v1, $v1, 1
    jTo(back),
    SW_V1_CURSOR,
  ];
  // The drawing loop's step, after its `addiu row, 1` and `addiu $fp, 2`: past the install row,
  // a second step, but not of the line, then back to the step's own `addiu labels, 4`.
  const [count, slti, fp, labels, index] = options.draw.words as [
    number,
    number,
    number,
    number,
    number,
  ];
  const c = caves.draw;
  const draw = [
    li(V0, install),
    bne(rt(count), V0, c + 4, c + 28),
    NOP,
    count,
    fp,
    labels,
    index,
    jTo(options.draw.at + 12),
    slti,
  ];
  return { up, down, draw };
}

/**
 * The download's code in the EBOOT, `[from, to)`, from where its first
 * function and the one after its last were found: EU and US 0x088DEE1C to
 * 0x088EFC14, JP 0x088E2104 to 0x088F2EFC, 17278 words on each. Null if
 * either wasn't found once, or they're another size apart.
 */
const downloadCode = (
  first: number | null | undefined,
  next: number | null | undefined,
): { from: number; to: number } | null =>
  first != null && next != null && next - first === DOWNLOAD_WORDS * 4
    ? { from: first, to: next }
    : null;

export interface DataInstallResult {
  /** All of it done, or `fucomplete` when the disc already had it. */
  done: "patched" | "fucomplete";
  /** The download's EBOOT code, given to the cave; null where it wasn't found. */
  room?: { from: number; to: number } | null;
}

export interface DataInstallGame {
  eboot: Buffer;
  demoTask?: LoadedOverlay | null;
  optionTask?: LoadedOverlay | null;
}

/** Turns the data install off and takes it from the title's menus (see above), or says why not. */
export function patchDataInstall(
  game: DataInstallGame,
  edits: Pick<Edits, "eboot" | "overlay" | "caveRooms">,
): DataInstallResult | string {
  const { eboot: vanillaEboot, demoTask, optionTask } = game;
  if (isFuComplete(vanillaEboot)) return { done: "fucomplete" };
  const seg = codeSegment(vanillaEboot);
  if (!seg) return "the EBOOT isn't an ELF";
  const [loader, toggle, first, next] = findUnique(vanillaEboot, seg, [
    LOADER,
    TOGGLE,
    DOWNLOAD_FIRST,
    DOWNLOAD_NEXT,
  ]);
  if (loader == null) return "the loader's read of the install option wasn't found";
  if (toggle == null) return "the Options toggle's read of the install option wasn't found";
  if (!demoTask || !optionTask) return "the title's overlays couldn't be read";
  const menu = findMenu(demoTask);
  if (typeof menu === "string") return `demo_task.ovl: ${menu}`;
  const options = findOptions(optionTask);
  if (typeof options === "string") return `option_task.ovl: ${options}`;
  const room = downloadCode(first, next);
  const caves = {
    up: options.hole,
    down: options.hole + UP_WORDS * 4,
    draw: options.hole + (UP_WORDS + DOWN_WORDS) * 4,
  };
  const code = optionsCode(options, optionTask, caves);

  const eboot = edits.eboot();
  // The load is the third word of each signature.
  const write = (at: number, value: number) =>
    eboot.writeUInt32LE(value, seg.offset + (at + 8 - seg.vaddr));
  write(loader, OFF);
  write(toggle, OFF);

  const demo = edits.overlay(demoTask);
  const inDemo = (vaddr: number) => vaddr - demoTask.ovl.loadBase;
  // Six entries become four, DOWNLOAD and DATA INSTALL the two left out: each site's count.
  demo.writeUInt32LE(0x24020000 | (MENU_ENTRIES - 1), inDemo(menu.up + 12));
  demo.writeUInt32LE(0x28420000 | MENU_ENTRIES, inDemo(menu.down + 4));
  demo.writeUInt32LE(0x2c410000 | MENU_ENTRIES, inDemo(menu.confirm + 4));
  demo.writeUInt32LE(0x2a430000 | MENU_ENTRIES, inDemo(menu.draw + 4));
  // And the four spread out over the six's place.
  demo.writeUInt32LE(0x24100000 | MENU_TOP_Y, inDemo(menu.top + 12));
  demo.writeUInt32LE(0x26100000 | MENU_SPACING, inDemo(menu.draw + 16));

  const opt = edits.overlay(optionTask);
  const inOpt = (vaddr: number) => vaddr - optionTask.ovl.loadBase;
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => opt.writeUInt32LE(w >>> 0, inOpt(vaddr + k * 4)));
  put(caves.up, code.up);
  put(caves.down, code.down);
  put(caves.draw, code.draw);
  const retarget = (at: number, to: number) => {
    const w = opt.readUInt32LE(inOpt(at));
    opt.writeUInt32LE(((w & 0xffff0000) | (((to - at - 4) >> 2) & 0xffff)) >>> 0, inOpt(at));
  };
  retarget(options.up + 8, caves.up);
  retarget(options.down + 12, caves.down);
  // Wrapping up onto a skipped DEFAULT SETTINGS goes back two, past the install row.
  put(options.up + UP_BACK * 4, [0x2442fffe]);
  // The step's `slti` becomes a jump to the new step, the `addiu $fp` after it its delay slot.
  put(options.draw.at + 4, [jTo(caves.draw)]);

  // Nothing can start the download or the install now: their EBOOT code is room.
  if (room) addCaveRoom(edits, room.from, room.to);
  return { done: "patched", room };
}

export function dataInstallReport(result: DataInstallResult | string): Report {
  const title = "Data install";
  if (typeof result === "string") {
    return {
      title,
      notes: [`The data install couldn't be turned off on this image: ${result}.`],
      lines: [],
      summary: `${title}: not turned off (${result})`,
    };
  }
  const room = result.room;
  return {
    title,
    notes: [
      result.done === "fucomplete"
        ? "FUComplete already reads every file from the disc, never from a data install, and has no DATA INSTALL on its title screen."
        : "Every file is read from the disc, never from a data install on the memory stick, so one made from the unmodified game can't replace Whetstone's files; the Game Menu has no DOWNLOAD or DATA INSTALL, and Options no DATA INSTALL.",
      ...(result.done === "fucomplete"
        ? []
        : room
          ? [
              `The download's EBOOT code (${(room.to - room.from) / 4} words at 0x${room.from.toString(16).toUpperCase()}) is room for the code loader's cave.`,
            ]
          : ["The download's EBOOT code wasn't found, so it isn't room for the cave."]),
    ],
    lines: [],
    summary: `${title}: off`,
  };
}
