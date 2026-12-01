/**
 * Monster combos (`monsterAi.combos`): Tigrex chains its moves into combos
 * that punish what a hunter does after the first one, cuts the recovery
 * between a combo's moves, and winds its big attacks up faster. Blob code
 * (`blob/combos.c`, on the shared monster boosts) puts new AI scripts in
 * when Tigrex's overlay is loaded; this builds them from the disc's own.
 *
 * What the game does (EU disc; `docs/monster-ai.md`, "Tigrex", has the map):
 *
 * - Tigrex has one AI root (`emChunk` pointers 3–19, all the same) in
 *   `em75.ovl`, which Nargacuga, Akantor and Ukanlos share. Its state 3 is
 *   the fight: op `81 3` (enraged, op `35`) or `81 4` jumps to a combat
 *   script through the root's `+4` table. Each combat script switches on
 *   the hunter's distance (op `83`, bands at 450, 1000, 2700 and 5000
 *   units) and in each band makes one weighted choice of an attack
 *   sub-script, `82 3 n`; it has two sets of these, picked by bit 29 of the
 *   quest's type (op `43`, G rank).
 * - An attack sub-script turns to the hunter (action 1.2), runs one to six
 *   actions (`05 g i 00`), and returns (`ff 02`). Op `82 a n` calls entry
 *   `n` of the table at root `+0x3C + 4a`; groups 5 and 6 (root `+0x50`,
 *   `+0x54`) aren't used by Tigrex.
 * - Op `05` starts an action and stops the AI; the game keeps where to go on
 *   at `+0x4CC` (or `+0x4D0`, `+0x4D4`, `+0x4D8` by the flags at `+0x4C1`),
 *   and the action's code sets the "think now" flag `+0x4B5` when it's
 *   done. Setting it sooner is the action ending there: the idle cap
 *   (`aggression.ts`) does so.
 *
 * The em overlays share one load address and the disc's `em75.ovl` has no
 * room, so the new scripts live in the blob: once Tigrex's overlay is in
 * (its root and tables are where the disc has them), the blob points the
 * `+4` table's entries 3 and 4 at copies of the combat scripts whose band
 * choices also pick combos, and root `+0x50` at the combos' table (`82 5
 * n`). Without the blob, Tigrex is the game's own.
 *
 * Action names come from the Tigrex map in the docs: 1.2 the turn, 1.4 the
 * charge, 1.5 the faster charge after a U-turn, 1.7 the slide to a stop,
 * 1.8 the U-turn, 0.5 the roar, 3.0 the spin, 3.3 the bite, 3.5 the lunge
 * and double bite, 3.6 the pounce, 3.11 the lunging bite that steers, 3.27
 * the leap back, 3.37 the big rocks.
 */
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import { COMBOS_OBJECTS } from "../blob/combos-object.js";
import { decodeObjects } from "../blob/link.js";
import { MONSTERS_OBJECTS } from "../blob/monsters-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import { CHOICE_TOTAL, findChoices, locateScripts } from "./monster-ai.js";

export const TIGREX = 75;

/** Root offsets: the op `81` table, and op `82` group 5's (unused by Tigrex). */
const CALLS = 4;
const GROUP5 = 0x3c + 5 * 4;
/** The `81` table's entries for the enraged and the normal combat scripts. */
const ENRAGED = 3;
const NORMAL = 4;
/** The bytes that close a combat script: `43 02` (end of the G-rank if), `09 02`, `ff 01`. */
const COMBAT_END = Buffer.from([0x43, 0x02, 0x09, 0x02, 0xff, 0x01]);
/** The most a combat script can run before its end (they're about 0x3F0 bytes). */
const MAX_COMBAT = 0x800;
/** Distance bands: `83 0k` for k = 1 (nearest) to 5. */
const BANDS = 5;

const turn = [0x05, 0x01, 0x02, 0x00];
const act = (group: number, id: number) => [0x05, group, id, 0x00];
const RETURN = [0xff, 0x02];
/** The most entries a choice may have: the game's instruction lengths know `80 k` up to 13. */
const MAX_ENTRIES = 12;
/** `83 00 04 83 01 <near> 83 02 <…> 83 05 <far> 83 ff`: the distance switch, bodies by band. */
const byBand = (bodies: readonly (readonly number[])[]) => [
  0x83,
  0x00,
  0x04,
  ...bodies.flatMap((body, k) => [0x83, k + 1, ...body]),
  0x83,
  0xff,
];

export interface Combo {
  name: string;
  /** What it punishes, for the README and the report. */
  punishes: string;
  /** Bands (1 nearest, 5 farthest) whose choices pick it. */
  bands: readonly number[];
  /** Its moves, as a choice entry's body (the picker returns after it). */
  bytes: readonly number[];
}

const charge = act(1, 4);
const fastCharge = act(1, 5);
const stop = act(1, 7);
const uTurn = act(1, 8);
const roar = act(0, 5);
const spin = act(3, 0);
const bite = act(3, 3);
const lungeBites = act(3, 5);
const pounce = act(3, 6);
const steeredBite = act(3, 11);
const leapBack = act(3, 27);
const bigRocks = act(3, 37);
const chargeAgain = [...uTurn, ...fastCharge, ...stop];

/**
 * Tigrex's combos. Each band's choice gets one more entry, `82 5 k`, which
 * calls band k's picker: a choice between the combos for that band, then
 * `ff 02`. (A band choice can't simply list them: some already have 10 of
 * the 13 entries a choice can have.)
 */
export const TIGREX_COMBOS: readonly Combo[] = [
  {
    name: "Brake spin",
    punishes: "chasing the end of a charge",
    bands: [2, 3],
    bytes: [...turn, ...charge, ...stop, ...spin],
  },
  {
    name: "Bite chain",
    punishes: "staying at its head after a bite",
    bands: [1, 2],
    bytes: [...turn, ...bite, ...bite, ...steeredBite],
  },
  {
    name: "Landing spin",
    punishes: "running in when a pounce lands",
    bands: [3, 4],
    bytes: [...turn, ...pounce, ...spin],
  },
  {
    name: "Spin, then pounce",
    punishes: "backing off after a spin",
    bands: [1, 2],
    bytes: [...turn, ...spin, ...turn, ...pounce],
  },
  {
    name: "Rocks, then charge",
    punishes: "sidestepping the rocks",
    bands: [3, 4, 5],
    bytes: [...turn, ...bigRocks, ...fastCharge, ...stop],
  },
  {
    name: "Roar, then charge",
    punishes: "a hunter held by the roar",
    bands: [1, 2],
    bytes: [...turn, ...roar, ...fastCharge, ...stop],
  },
  {
    name: "Charge that reads you",
    punishes: "every way out of a charge: close gets a spin, near a lunge, far another charge",
    bands: [2, 3, 4, 5],
    bytes: [
      ...turn,
      ...charge,
      ...byBand([[...stop, ...spin], lungeBites, chargeAgain, chargeAgain, chargeAgain]),
    ],
  },
  {
    name: "Leap back, double charge",
    punishes: "closing in as it leaps away",
    bands: [1, 2],
    bytes: [...turn, ...leapBack, ...charge, ...chargeAgain],
  },
];

/**
 * How much of each band's 32 goes to combos: a third normally, half when
 * enraged. The game's own moves keep the rest, in their old proportions.
 */
export const COMBO_SHARE = { normal: 11, enraged: 16 } as const;

/**
 * Where a combo's move ends early: motion record (`+0x324` - 1000) and the
 * frame (60 a second, `+0x90`) to go on to the next move from, a few frames
 * past its last hit (`monster-motions.ts`), or for the slide, about halfway.
 * Only inside a combo.
 */
export const TIGREX_CANCELS: readonly (readonly [number, number])[] = [
  [9, 90], // the slide to a stop after a charge
  [40, 106], // bite
  [41, 146], // lunging bite
  [43, 192], // spin
  [45, 100], // rocks
  [46, 150], // roar, once the hunter is held
  [48, 32], // a pounce's landing
  [57, 36], // the landing of a leap back
];

/** Its attacks' wind-ups: record and the frame of its first hit, played faster up to there. */
export const TIGREX_WINDUPS: readonly (readonly [number, number])[] = [
  [40, 60], // bite
  [41, 90], // lunging bite
  [43, 114], // spin
  [45, 46], // rocks
  [47, 34], // pounce
];
/** Percent faster through a wind-up. */
export const WINDUP_HASTE = 25;

/** A choice's entry bodies with their weights, from the `80 00 N` at `at`. */
function readEntries(buf: Buffer, weightAt: readonly number[]) {
  const entries: { weight: number; body: Buffer }[] = [];
  for (let k = 0; k < weightAt.length; k++) {
    const from = weightAt[k]! + 1;
    const to =
      k + 1 < weightAt.length ? weightAt[k + 1]! - 2 : buf.indexOf(Buffer.from([0x80, 0xff]), from);
    if (to < from) return null;
    entries.push({ weight: buf[weightAt[k]!]!, body: buf.subarray(from, to) });
  }
  return entries;
}

/**
 * `weights` scaled to `total`, each that was above 0 at least 1, by largest
 * remainder: what's left of a band's 32 once the combos have their share.
 */
export function scaleWeights(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  const live = weights.filter((w) => w > 0).length;
  if (!sum || live > total) throw new Error(`can't fit ${live} moves in ${total}`);
  const exact = weights.map((w) => (w * total) / sum);
  const out = exact.map((x, k) => (weights[k]! > 0 ? Math.max(1, Math.floor(x)) : 0));
  // What each is short of its exact share (a move raised to 1 may be over it).
  const byRemainder = exact
    .map((x, k) => ({ k, r: x - out[k]! }))
    .filter(({ k }) => weights[k]! > 0)
    .sort((a, b) => b.r - a.r || a.k - b.k);
  let left = total - out.reduce((s, w) => s + w, 0);
  for (let i = 0; left > 0; i = (i + 1) % byRemainder.length, left--) out[byRemainder[i]!.k]!++;
  // Minimums can overshoot: take back from the largest.
  while (left < 0) {
    const k = out.indexOf(Math.max(...out));
    out[k]!--;
    left++;
  }
  return out;
}

/** A band's choice rebuilt: the game's moves (weight-0 ones dropped), and its picker of combos. */
function rebuildChoice(
  entries: readonly { weight: number; body: Buffer }[],
  band: number,
  share: number,
): Buffer {
  const own = entries.filter((e) => e.weight > 0);
  const weights = scaleWeights(
    own.map((e) => e.weight),
    CHOICE_TOTAL - share,
  );
  return choice([
    ...own.map((e, k) => ({ weight: weights[k]!, body: e.body })),
    { weight: share, body: Buffer.from([0x82, 0x05, band]) },
  ]);
}

/** `80 00 N`, the entries `80 k w <body>`, `80 ff`. */
function choice(entries: readonly { weight: number; body: Buffer | readonly number[] }[]): Buffer {
  if (entries.length > MAX_ENTRIES) throw new Error(`a choice of ${entries.length} entries`);
  if (entries.reduce((s, e) => s + e.weight, 0) !== CHOICE_TOTAL)
    throw new Error("a choice's weights don't add up to 32");
  return Buffer.concat([
    Buffer.from([0x80, 0x00, entries.length]),
    ...entries.flatMap((e, k) => [Buffer.from([0x80, k + 1, e.weight]), Buffer.from(e.body)]),
    Buffer.from([0x80, 0xff]),
  ]);
}

/** Band k's picker (`82 5 k`): an even choice between its combos, then back. */
export function bandPicker(band: number): Buffer {
  const combos = TIGREX_COMBOS.filter((c) => c.bands.includes(band));
  const even = Math.floor(CHOICE_TOTAL / combos.length);
  return Buffer.concat([
    choice(
      combos.map((c, k) => ({
        weight: even + (k < CHOICE_TOTAL % combos.length ? 1 : 0),
        body: c.bytes,
      })),
    ),
    Buffer.from(RETURN),
  ]);
}

/**
 * A combat script with its band choices rebuilt. Each must be a plain
 * choice of `82 3 n` calls straight after an `83 0k`; the rest is copied.
 */
function rebuildCombat(ovl: OvlFile, root: number, start: number, share: number): Buffer | string {
  const buf = ovl.reader.buf;
  const from = ovl.vaddrToOffset(start);
  const end = buf.indexOf(COMBAT_END, from);
  if (end < 0 || end - from > MAX_COMBAT) return "its combat script's end wasn't found";
  const to = end + COMBAT_END.length;
  const choices = findChoices(ovl, [root])
    .filter((c) => c.offset > from && c.offset < to)
    .filter(
      (c) => buf[c.offset - 2] === 0x83 && buf[c.offset - 1]! >= 1 && buf[c.offset - 1]! <= BANDS,
    );
  // Two sets (G rank or not) of five bands.
  if (choices.length !== BANDS * 2)
    return `its combat script has ${choices.length} band choices, not 10`;
  const parts: Buffer[] = [];
  let at = from;
  for (const c of choices) {
    const entries = readEntries(buf, c.weightAt);
    if (!entries?.every((e) => e.body.length === 3 && e.body[0] === 0x82 && e.body[1] === 0x03))
      return "a band choice isn't a choice of attack sub-scripts";
    const close = buf.indexOf(Buffer.from([0x80, 0xff]), c.weightAt[c.weightAt.length - 1]!);
    parts.push(buf.subarray(at, c.offset), rebuildChoice(entries, buf[c.offset - 1]!, share));
    at = close + 2;
  }
  parts.push(buf.subarray(at, to));
  return Buffer.concat(parts);
}

/** `TIGREX_CANCELS` and the like as the blob reads them: a count, then record and frame bytes. */
const pairs = (list: readonly (readonly [number, number])[]) => {
  for (const [record, frame] of list) {
    if (record > 0xff || frame < 1 || frame > 0xff)
      throw new Error(`${record}:${frame} doesn't fit`);
  }
  return Buffer.from([list.length, ...list.flat()]);
};

/** The header's u32 fields, in order (`blob/combos.c` reads them by index). */
const FIELDS = [
  "root",
  "calls",
  "enraged",
  "normal",
  "group5",
  "enragedAt",
  "normalAt",
  "combosAt",
  "combosEnd",
  "tableAt",
  "cancelsAt",
  "windupsAt",
  "species",
  "haste",
] as const;

export interface CombosData {
  /** `rf_combo_data`: the header, the scripts and tables after it. */
  data: Buffer;
  /** The game's combat scripts' and the combos' sizes, for the report. */
  sizes: { enraged: number; normal: number; combos: number };
}

/**
 * Tigrex's combos as `blob/combos.c` reads them (`rf_combo_data`), from the
 * disc's own scripts: its root, the vanilla words the blob checks before it
 * writes, and the new scripts. A string says why not.
 */
export function buildTigrexCombos(
  gameTask: LoadedOverlay,
  emOverlays: ReadonlyMap<number, LoadedOverlay>,
): CombosData | string {
  const { files } = locateScripts(gameTask, emOverlays);
  const holders = files.filter((f) => f.rootsBy.has(TIGREX));
  const roots = holders.flatMap((f) => f.rootsBy.get(TIGREX)!);
  if (holders.length !== 1 || roots.length !== 1) return "Tigrex's AI scripts weren't found";
  const ovl = holders[0]!.file.ovl;
  const root = roots[0]!;
  const buf = ovl.reader.buf;
  const word = (vaddr: number) => buf.readUInt32LE(ovl.vaddrToOffset(vaddr));
  const calls = word(root + CALLS);
  if (!ovl.isOwnVaddr(calls)) return "Tigrex's script table wasn't found";
  const enraged = word(calls + ENRAGED * 4);
  const normal = word(calls + NORMAL * 4);
  if (!ovl.isOwnVaddr(enraged) || !ovl.isOwnVaddr(normal))
    return "Tigrex's combat scripts weren't found";
  const enragedScript = rebuildCombat(ovl, root, enraged, COMBO_SHARE.enraged);
  if (typeof enragedScript === "string") return `enraged: ${enragedScript}`;
  const normalScript = rebuildCombat(ovl, root, normal, COMBO_SHARE.normal);
  if (typeof normalScript === "string") return normalScript;

  const header = Buffer.alloc(FIELDS.length * 4);
  const parts: Buffer[] = [header];
  let size = header.length;
  const place = (b: Buffer, align = 1) => {
    const pad = (align - (size % align)) % align;
    if (pad) parts.push(Buffer.alloc(pad));
    size += pad;
    const at = size;
    parts.push(b);
    size += b.length;
    return at;
  };
  const enragedAt = place(enragedScript);
  const normalAt = place(normalScript);
  const combosAt = size;
  const comboAt = Array.from({ length: BANDS }, (_, k) => place(bandPicker(k + 1)));
  const combosEnd = size;
  const table = Buffer.alloc((comboAt.length + 1) * 2);
  table.writeUInt16LE(comboAt.length, 0);
  comboAt.forEach((at, k) => table.writeUInt16LE(at, 2 + k * 2));
  const tableAt = place(table, 2);
  const cancelsAt = place(pairs(TIGREX_CANCELS));
  const windupsAt = place(pairs(TIGREX_WINDUPS));
  const values: Record<(typeof FIELDS)[number], number> = {
    root,
    calls,
    enraged,
    normal,
    group5: word(root + GROUP5),
    enragedAt,
    normalAt,
    combosAt,
    combosEnd,
    tableAt,
    cancelsAt,
    windupsAt,
    species: TIGREX,
    haste: WINDUP_HASTE,
  };
  FIELDS.forEach((f, k) => header.writeUInt32LE(values[f] >>> 0, k * 4));
  return {
    data: Buffer.concat(parts),
    sizes: {
      enraged: enragedScript.length,
      normal: normalScript.length,
      combos: combosEnd - combosAt,
    },
  };
}

/** The combos' blob code and the shared monster boosts it registers with. */
export const combosObjects = () => [
  ...decodeObjects(COMBOS_OBJECTS),
  ...decodeObjects(MONSTERS_OBJECTS),
];

export function combosReport(): Report {
  return {
    title: "Monster combos",
    notes: [
      `Tigrex: ${TIGREX_COMBOS.length} combos, ${Math.round((COMBO_SHARE.normal / CHOICE_TOTAL) * 100)}% of its attack picks (${Math.round((COMBO_SHARE.enraged / CHOICE_TOTAL) * 100)}% enraged), wind-ups ${WINDUP_HASTE}% faster.`,
    ],
    lines: TIGREX_COMBOS.map((c) => ({
      where: "Tigrex",
      text: `${c.name}: punishes ${c.punishes}`,
    })),
    summary: `Monster combos: Tigrex, ${TIGREX_COMBOS.length} combos`,
  };
}
