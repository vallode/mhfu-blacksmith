/**
 * The Request Board: the Gathering Hall's quest board, which the game only
 * opens online (`findHallQuestBoard`), and the per-disc table the blob's
 * own board reads (`buildRequestDiscTable`, `rf_req_disc_table`).
 *
 * What the game does (EU addresses; US, JP and FUC have the same code
 * elsewhere):
 *
 * - Opening an interaction point switches on its type, as the Item Box's
 *   opening does (`hall-equipment.ts`): `lw $s2, 0x554($s1); lhu $v1,
 *   2($s2); sltiu $at, $v1, 0x16` (`lobby_task`, EU 0x09AAD950), then a
 *   jump table. Type 9 is the hall's quest board (EU 0x09AADDF0).
 * - Its case reads the game's online word: `lui $v1, hi; lw $a1, lo($v1)`
 *   gives the net state's base (EU 0x08A631A0, `blob/net.h`'s
 *   `rf_net_state`), `li $a0, 1; lui $v1, 0xf8; addu $v1, $a1, $v1; lw
 *   $v1, lo($v1)` the word at the online offset (EU 0xF7A57C, JP
 *   0xF7A3BC), `andi $v1, $v1, 1; sltu $v1, $zero, $v1` its bit. Offline
 *   it's 0: `bne $v1, $a0, out` skips the whole case. Online the case
 *   starts the board — `sb $a0, 8($s0); jal open(town); move $a0, $s0`
 *   (EU 0x09A7B8D8) — which first marks the town's object up: `li $v0, 1;
 *   sb $v0, 8($a0); sw $v0, 0($a0)`. Every case's way out is the one
 *   epilogue the case's closing `b` reaches.
 * - The EBOOT's prompt for the board makes the same check over the same
 *   word (EU 0x08836D00), and its own `bne` (EU 0x08836D20) skips the
 *   prompt offline.
 *
 * The patch (`patches/requests-board.ts`) NOPs both `bne`s (`lobbyGate`,
 * `ebootGate`) so the board opens offline too, and the blob reads the word
 * itself (`netStateGlobal + onlineOffset`, bit 0) to know whether the game
 * is online.
 */
import { BESTIARY_ART } from "./bestiary-art.js";
import type { GameData, LoadedOverlay } from "./game/load.js";
import { monsterNames } from "./names.js";
import { CROWN_CHECK_SIGNATURE, CROWN_GROUPS_SIGNATURE } from "./patches/monster-hp.js";
import {
  ADDIU,
  BNE,
  branchTarget,
  codeSegment,
  findUnique,
  hiLo,
  imm,
  jumpTarget,
  LHU,
  LUI,
  LW,
  maskImmediates,
  op,
  R,
  rs,
  rt,
  segmentWords,
  SLTIU,
} from "./patches/mips.js";

/** The game's monster species (`EM_SPECIES` in `blob/game.h`): emIDs 0..89, 0 no monster. */
export const EM_SPECIES = 90;
/** `struct entry` in `blob/requests.h`: one per emID. */
export const REQUEST_ENTRY_SIZE = 8;

/** The hunter's interaction point (`hall-equipment.ts`): `lw $s2, 0x554($s1)`, its type at `+2`. */
const POINT = 0x554;
/** The hall's quest board, by interaction point type (`findHallBoxInit`'s boxes are 6 and 7). */
const BOARD = 9;

/**
 * The EBOOT's prompt online gate (EU's words; only the addresses move between
 * discs), immediates masked for `findUnique`. The words that never move are
 * then checked exactly at the site it finds.
 */
const EBOOT_GATE_CODE = [
  0x3c0308a6, // lui $v1, hi: the net state's base
  0x8c650000, // lw $a1, lo($v1)
  0x24040001, // li $a0, 1
  0x3c0300f8, // lui $v1, 0xf8
  0x00a31821, // addu $v1, $a1, $v1
  0x8c630000, // lw $v1, lo($v1): the online word
  0x30630001, // andi $v1, $v1, 1
  0x0003182b, // sltu $v1, $zero, $v1
  0x14640000, // bne $v1, $a0, out
  0x00000000, // nop
  0x3c020000, // lui $v0, hi: the code the gate skips to
];
const EBOOT_GATE_SIGNATURE = EBOOT_GATE_CODE.map(maskImmediates);
/** [word, value]: the constants every disc's gate keeps, as the masked search can't. */
const EBOOT_GATE_EXACT: readonly (readonly [number, number])[] = [
  [2, 0x24040001], // li $a0, 1
  [3, 0x3c0300f8], // lui $v1, 0xf8
  [4, 0x00a31821], // addu $v1, $a1, $v1
  [6, 0x30630001], // andi $v1, $v1, 1
  [7, 0x0003182b], // sltu $v1, $zero, $v1
  [9, 0x00000000], // nop
];

/**
 * Reads each monster's stylized icon cell `(u, v)` on cockpit texture `0x8002`
 * (set 11, 36×36 cells) from the EBOOT's crown-group and Monster List tables,
 * as the Bestiary does (`patches/bestiary.ts`). Returns an empty map if the
 * EBOOT doesn't carry those tables (e.g. unit-test fixtures).
 */
function readMonsterIconUvs(eboot: Buffer): Map<number, readonly [number, number]> {
  const out = new Map<number, readonly [number, number]>();
  const segment = codeSegment(eboot);
  if (!segment) return out;
  const at32 = segmentWords(eboot, segment);
  const [groupsSite, checkSite] = findUnique(
    eboot,
    segment,
    [CROWN_GROUPS_SIGNATURE, CROWN_CHECK_SIGNATURE],
    maskImmediates,
  );
  if (groupsSite == null || checkSite == null) return out;
  const groupsTbl = hiLo(at32(groupsSite + 8), at32(groupsSite + 12));
  const crownTbl = hiLo(at32(checkSite + 4), at32(checkSite + 8));
  const primaryToUv = new Map<number, readonly [number, number]>();
  const CROWN_ENTRIES = 62;
  const segEnd = segment.vaddr + segment.size;
  if (crownTbl < segment.vaddr || crownTbl + CROWN_ENTRIES * 14 > segEnd) return out;
  for (let i = 0; i < CROWN_ENTRIES; i++) {
    const off = segment.offset + (crownTbl - segment.vaddr) + i * 14;
    primaryToUv.set(eboot[off + 3]!, [eboot[off + 1]!, eboot[off + 2]!]);
  }
  for (const { id } of BESTIARY_ART) {
    const ptrAt = groupsTbl + id * 4;
    if (ptrAt < segment.vaddr || ptrAt + 4 > segEnd) continue;
    const ptr = at32(ptrAt);
    if (ptr < segment.vaddr || ptr >= segEnd) continue;
    const uv = primaryToUv.get(eboot[segment.offset + (ptr - segment.vaddr)]!);
    if (uv) out.set(id, uv);
  }
  return out;
}

/** The text the table holds: no '~' (the printer's codes) and no control characters (`bestiary.ts`). */
const clean = (text: string) => text.replace(/~/g, "-").replace(/[\0-\x09\x0b-\x1f]/g, " ");

/**
 * Builds `rf_req_disc_table`: `EM_SPECIES` 8-byte entries by emID — the
 * offset from the table's start of the monster's NUL-terminated English name
 * (0 for none: emID 0 is no monster), then its icon cell on texture `0x8002`
 * — followed by the names themselves, deduplicated, packed. About 1.8 KB.
 */
export function buildRequestDiscTable(game: GameData, eboot: Buffer): Buffer {
  const names = monsterNames(game);
  const iconUvs = readMonsterIconUvs(eboot);
  const entries = Buffer.alloc(EM_SPECIES * REQUEST_ENTRY_SIZE);
  const blobs: Buffer[] = [];
  const offsets = new Map<string, number>();
  let tail = entries.length;
  for (let em = 1; em < EM_SPECIES; em++) {
    const entry = em * REQUEST_ENTRY_SIZE;
    const name = clean(names(em));
    let at = offsets.get(name);
    if (at === undefined) {
      at = tail;
      offsets.set(name, at);
      const bytes = Buffer.from(`${name}\0`, "utf8");
      blobs.push(bytes);
      tail += bytes.length;
    }
    entries.writeUInt32LE(at, entry);
    const icon = iconUvs.get(em);
    if (icon) {
      entries.writeUInt8(icon[0], entry + 4);
      entries.writeUInt8(icon[1], entry + 5);
      entries.writeUInt8(1, entry + 6);
    }
    // The pad byte stays 0.
  }
  return Buffer.concat([entries, ...blobs]);
}

/** What `findHallQuestBoard` finds: the board's two online gates and its opening. */
export interface HallQuestBoard {
  /** `lobby_task`: the type 9 case's `bne` over the board offline, to NOP. */
  lobbyGate: number;
  /** The EBOOT's prompt: the same `bne`, to NOP. */
  ebootGate: number;
  /** `lobby_task`: the case's `jal open(town)`, hook 8's call. */
  openCall: number;
  openTarget: number;
  /** The word both gates read: online is bit 0 of `*(u32 *)(netStateGlobal + onlineOffset)`. */
  netStateGlobal: number;
  onlineOffset: number;
}

/**
 * The hall's quest board in `lobby_task` and the EBOOT's prompt for it, or
 * why not. The patch NOPs both gates so the board opens offline; the blob
 * reads the net state word itself.
 */
export function findHallQuestBoard(
  eboot: Buffer,
  lobbyTask: LoadedOverlay,
): HallQuestBoard | string {
  const lobby = findLobbyBoard(lobbyTask);
  if (typeof lobby === "string") return lobby;
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [site] = findUnique(eboot, segment, [EBOOT_GATE_SIGNATURE], maskImmediates);
  if (site == null) return "this EBOOT's quest board prompt doesn't match";
  const at = segmentWords(eboot, segment);
  const w = (k: number) => at(site + k * 4);
  // The masked search pins the registers; the constants are checked here.
  if (
    EBOOT_GATE_EXACT.some(([k, exact]) => w(k) !== exact) ||
    op(w(8)) !== BNE ||
    rs(w(8)) !== R.v1 ||
    rt(w(8)) !== R.a0
  ) {
    return "this EBOOT's quest board prompt doesn't match";
  }
  // Both gates read the same word: anything else and NOPing them isn't the one gate.
  if (hiLo(w(0), w(1)) !== lobby.netStateGlobal || hiLo(w(3), w(5)) !== lobby.onlineOffset) {
    return "the EBOOT's prompt reads another online word than the hall's board";
  }
  return { ...lobby, ebootGate: site + 8 * 4 };
}

/** The type 9 case in `lobby_task`'s interaction switch: its gate, opening and online word, or why not. */
function findLobbyBoard(lobbyTask: LoadedOverlay): Omit<HallQuestBoard, "ebootGate"> | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const inOverlay = (vaddr: number) => vaddr >= base && vaddr + 4 <= base + code.length;
  const at = (vaddr: number) => (inOverlay(vaddr) ? code.readUInt32LE(vaddr - base) : 0);
  const mismatch = "this game's hall quest board doesn't match";

  // The interaction switch's jump table, as the Item Box's finder finds it.
  const tables: number[] = [];
  for (let pc = base; pc + 0x24 <= base + code.length; pc += 4) {
    const point = at(pc);
    const type = at(pc + 4);
    const bound = at(pc + 8);
    if (op(point) !== LW || imm(point) !== POINT) continue;
    if (op(type) !== LHU || imm(type) !== 2 || rs(type) !== rt(point)) continue;
    if (op(bound) !== SLTIU || rs(bound) !== rt(type) || imm(bound) <= BOARD) continue;
    // beqz $at, out; nop; lui $r, hi; sll; addiu $r, $r, lo; addu; lw; jr.
    const lui = at(pc + 0x14);
    const lo = at(pc + 0x1c);
    if (op(lui) !== LUI || op(lo) !== ADDIU || rs(lo) !== rt(lui)) continue;
    tables.push(hiLo(lui, lo));
  }
  if (tables.length !== 1) return mismatch;
  const table = tables[0]!;
  const caseAt = at(table + BOARD * 4);
  const w = (k: number) => at(caseAt + k * 4);
  // The case's way out, shared with the switch's other cases (its epilogue).
  const out = branchTarget(w(13), caseAt + 13 * 4);
  // The online check, its gate, and the board's opening, word for word.
  if (
    op(w(0)) !== LUI ||
    rt(w(0)) !== R.v1 ||
    op(w(1)) !== LW ||
    rs(w(1)) !== R.v1 ||
    rt(w(1)) !== R.a1 ||
    w(2) !== 0x24040001 || // li $a0, 1
    w(3) !== 0x3c0300f8 || // lui $v1, 0xf8
    w(4) !== 0x00a31821 || // addu $v1, $a1, $v1
    op(w(5)) !== LW ||
    rs(w(5)) !== R.v1 ||
    rt(w(5)) !== R.v1 ||
    w(6) !== 0x30630001 || // andi $v1, $v1, 1
    w(7) !== 0x0003182b || // sltu $v1, $zero, $v1
    op(w(8)) !== BNE ||
    rs(w(8)) !== R.v1 ||
    rt(w(8)) !== R.a0 ||
    branchTarget(w(8), caseAt + 8 * 4) !== out ||
    w(9) !== 0 || // nop
    w(10) !== 0xa2040008 || // sb $a0, 8($s0)
    op(w(11)) !== 3 || // jal open(town)
    w(12) !== 0x02002021 || // move $a0, $s0
    w(13) >>> 16 !== 0x1000 || // b out
    w(14) !== 0 // nop
  ) {
    return mismatch;
  }
  const openCall = caseAt + 11 * 4;
  const openTarget = jumpTarget(w(11), openCall);
  // open(town) first marks the town's object up: li $v0, 1; sb $v0, 8($a0); sw $v0, 0($a0).
  if (
    at(openTarget) !== 0x24020001 ||
    at(openTarget + 4) !== 0xa0820008 ||
    at(openTarget + 8) !== 0xac820000
  ) {
    return mismatch;
  }
  return {
    lobbyGate: caseAt + 8 * 4,
    openCall,
    openTarget,
    netStateGlobal: hiLo(w(0), w(1)),
    onlineOffset: hiLo(w(3), w(5)),
  };
}
