/**
 * The smithy and shop show the weapon or armor under the cursor by
 * themselves, with no SELECT. Always on; not a setting.
 *
 * The game does this already, but only with its data install, which every
 * Whetstone disc turns off (`data-install.ts`): `lobby_task` reads the
 * install option's byte (the save's `+0x6ADDE`) to choose. Its viewer's
 * state is the object's `+0x2B` and `+0x2C` (`weapon-tree.ts`). EU addresses:
 *
 * - The viewer's window (0x09A85B90) writes its SELECT prompt only without
 *   an install (0x09A85C94).
 * - The three lists' steps (0x09AA09D0, 0x09AA2DE0 and the one read from
 *   0x09AA49D0) each read it three times. Without an install they take no
 *   buttons while a model loads, and load one on SELECT. With one they ask
 *   for the model of whatever the cursor is on (once: `+0x9E1A`), ask again
 *   when it moves, and keep taking buttons.
 *
 * Those ten loads become `li …, 1`. The option itself stays off, so the
 * files still come from the disc. Six more reads, before the viewer in the
 * overlay, are the House's hair styles, left as they are. FUComplete's
 * overlay has the same word at the same ten places (JP 0x09A80E1C to
 * 0x09A9FCC0) already.
 *
 * The game's own bugs there are fixed on every disc:
 *
 * - The models load through the lobby's queue of eight requests, which also
 *   has other hunters arriving (type 1) and leaving (2) and the hunter's own
 *   new gear (3), each asked for once. The lists empty all of it but the
 *   first (0x09A7D3C0) as a preview is asked for, the cursor moves or an
 *   entry is picked, and a hunter waiting there would never show, or never
 *   go. They leave it alone now, and ask for a preview only once it's empty.
 * - △ (whose armor) puts the cursor back on the first row, and with the
 *   cursor there already the model stayed the last list's. It counts as a
 *   move now.
 * - The model is drawn over the scene's depth, which its draw (0x09AB5790)
 *   first covers with a clear sprite at the farthest depth. It set neither the
 *   depth writes nor an alpha test that lets a clear sprite by, so with either
 *   as something drawn before left it, the hunters and the ground behind the
 *   window cut through the model. It sets both now.
 */
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import { type Report, notApplied } from "../report.js";
import { isFuComplete } from "./fucomplete.js";
import { NOP, findAll, rs, rt } from "./mips.js";
import { VIEW_CODE } from "./weapon-tree.js";

/** `lb rt, -0x5222(rt)`, for $v0 and $v1, and `li rt, 1` as FUComplete has there. */
const LOADS = [0x8042adde, 0x8063adde];
const INSTALLED = 0x34000001;
/** The window's read, and three in each of the three lists' steps. */
const READS = 10;
const LISTS = 3;

const LBU_ASKED = 0x90429e1a; // lbu $v0, -0x61e6($v0)
const SB_ASKED = 0xa0439e1a; // sb $v1, -0x61e6($v0)
const LI_V1_1 = 0x24030001;
const LUI_V0_1 = 0x3c020001;
/**
 * Each list's request, unless it has asked: `addu $v0, object, $v0; lbu; bnez
 * $v0, +14; nop`, then the viewer hidden, the queue emptied (`lui; jal; lw`),
 * and `+0x9E1A` and `+0x2C` set.
 */
const REQUEST = [
  ...[null, LBU_ASKED, 0x1440000e, NOP, null, null, null, null, null],
  ...[LUI_V0_1, LI_V1_1, null, SB_ASKED, 0x7c001420, null, 0x24420001, null],
];
const REQUEST_BODY = 4;
const REQUEST_QUEUE = { lui: 6, clear: 7, lw: 8 } as const;
/** Emptying the queue elsewhere: `sb $zero, -0x61e6($v0); lui; jal; lw`. */
const FORGET = [0xa0409e1a, null, null, null];
const FORGET_CLEAR = 2;
/** The cursor moving and an entry being picked: in each list, and twice more. */
const FORGETS = 5;
/** △'s cursor to the first row, `sh $zero, 0x3c($s4)` twice; then the list is made again. */
const WHOSE = [0xa680003a, 0xa6800032, 0xa680003c, 0xae800040, 0xa680003c, 0x24020001, 0xa2820050];
const WHOSE_AGAIN = 4;
/** `li $s0, -1`: the cursor's place as the step began, which its end compares with the new one. */
const LI_S0_NONE = 0x2410ffff;

/**
 * The sprite's state in the model's draw: its alpha test (`lui; ori 6`, above
 * 0), blending on, and the blend's mode. That mode is spare: the game opens the
 * last HUD layer (14) with the same one every frame, whatever is in it, and
 * nothing is drawn between that layer and the model's (16).
 */
const COVER = [
  ...[0x3c06dbff, 0x34dec007, null, 0x25070004, null, 0x34c50006, 0xad050004, null, null],
  ...[0x3c062100, null, 0x25070004, null, 0x34c50001, 0xad050004, null, null],
  ...[0x3c07df00, 0x34e70032, null, 0x25280004, null, 0xad270004],
];
/** The test becomes `ori 1`, always, and the mode the depth writes, on. */
const COVERED: readonly Write[] = [
  [5 * 4, 0x34c50001],
  [17 * 4, 0x3c07e700],
  [18 * 4, 0x34e70000],
];

/** One word written: its place in the overlay, and what goes there. */
type Write = readonly [at: number, word: number];

/** A list's request, but only once the queue's first place is empty (the next frame asks again). */
function requestWhenFree(buf: Buffer, at: number): Write[] {
  const word = (k: number) => buf.readUInt32LE(at + k * 4);
  const object = rs(word(0)) << 21;
  return [
    word(REQUEST_QUEUE.lui),
    word(REQUEST_QUEUE.lw), // $a0, the queue
    0x8c820000, // lw $v0, 0($a0)
    0x14400009, // bnez $v0, past the request
    LI_V1_1,
    0xa003002b | object, // sb $v1, 0x2b(object): hidden
    0xa003002c | object, // sb $v1, 0x2c(object): asked for
    LUI_V0_1,
    word(0), // addu $v0, object, $v0
    SB_ASKED,
    NOP,
    NOP,
    NOP,
  ].map((w, k) => [at + (REQUEST_BODY + k) * 4, w >>> 0] as const);
}

/** What to write, or why the overlay isn't as expected. */
function previewWrites(lobbyTask: LoadedOverlay, fucomplete: boolean): Write[] | string {
  const { buf } = lobbyTask.ovl.reader;
  const [view, ...others] = findAll(buf, VIEW_CODE, 0x80);
  if (view === undefined || others.length) return "the weapon viewer wasn't found";
  const find = (words: readonly (number | null)[]) => findAll(buf, words, view);

  const reads = LOADS.flatMap((load) => find([load]));
  const wanted = fucomplete ? 0 : READS;
  if (reads.length !== wanted) {
    return `${reads.length} reads of the install option, not ${wanted}`;
  }
  const requests = find(REQUEST);
  const clear = requests.length ? buf.readUInt32LE(requests[0]! + REQUEST_QUEUE.clear * 4) : 0;
  const forgets = find(FORGET).filter((at) => buf.readUInt32LE(at + FORGET_CLEAR * 4) === clear);
  const whose = find(WHOSE);
  if (
    requests.length !== LISTS ||
    !requests.every((at) => buf.readUInt32LE(at + REQUEST_QUEUE.clear * 4) === clear) ||
    forgets.length !== FORGETS ||
    whose.length !== 1
  ) {
    return "the lists' steps don't match";
  }
  const [cover, ...covers] = find(COVER);
  if (cover === undefined || covers.length) return "the model's draw doesn't match";
  return [
    ...reads.map((at): Write => [at, (INSTALLED | (rt(buf.readUInt32LE(at)) << 16)) >>> 0]),
    ...requests.flatMap((at) => requestWhenFree(buf, at)),
    ...forgets.map((at): Write => [at + FORGET_CLEAR * 4, NOP]),
    [whose[0]! + WHOSE_AGAIN * 4, LI_S0_NONE],
    ...COVERED.map(([at, word]): Write => [cover + at, word]),
  ];
}

/** Has the previews load by themselves (see above); returns null, or why not. */
export function patchEquipmentPreviews(
  { eboot, lobbyTask }: { eboot: Buffer; lobbyTask: LoadedOverlay },
  edits: Pick<Edits, "overlay">,
): string | null {
  const writes = previewWrites(lobbyTask, isFuComplete(eboot));
  if (typeof writes === "string") return writes;
  const lobby = edits.overlay(lobbyTask);
  for (const [at, word] of writes) lobby.writeUInt32LE(word, at);
  return null;
}

export function equipmentPreviewsReport(why: string | null): Report {
  const title = "Equipment previews";
  if (why !== null) return notApplied(title, why);
  return {
    title,
    notes: ["The smithy and shop show the weapon or armor under the cursor by themselves."],
    lines: [],
    summary: `${title}: on`,
  };
}
