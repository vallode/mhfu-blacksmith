/**
 * Guild perks (`guild.perks`): Guild Points, which the game otherwise only
 * counts towards an award, buy perks that last, on a tree the Guild Hall
 * Felyne keeps in place of her chat. The blob code is `blob/perks.c`, on two
 * calls of hook 8 (the Felyne's talk and the map's check) and the pad hook;
 * this finds them and the game's addresses per disc.
 *
 * What the game does (EU, from live RAM in PPSSPP; the JP (FUC) disc's code
 * matches the signatures below, with the same offsets):
 *
 * - The town's NPC talks run on one `lobby_task` object (EU 0x09B0FFC0).
 *   While a chat NPC (one who only talks) talks, `lobby_task` calls the chat
 *   talk (EU 0x09A95B70) with it once a frame, from one place. The talk
 *   returns 2 to go on and 0 or 3 to end.
 * - On its first frame (`+0x39` 0) the talk sets up: `+0x3B` is the NPC's
 *   talk ID (the NPC's own `+0x480`; the Guild Hall's Felyne is 0x14), and
 *   `+0x39` 1. From then on it shows its pages with the EBOOT's
 *   `show_message(hud, text, progress, kind, flag)` (EU 0x0883095C), whose
 *   `progress` counts the characters typed (-1 shows them all). The box is
 *   22 columns a line and reads `~C` colours and `~B` button icons. The HUD
 *   is a global (EU 0x089CBBEC) the talk loads before its call.
 * - Guild Points are the save's u32 at `+0x696EC`.
 * - The quest's minimap asks `has_map(_, hunter)` (EBOOT, EU 0x08844654)
 *   from one place (EU 0x08843260) whether to draw: the Map skill (skill
 *   value 0x33 at 0x85) or a Map (item 0x35F) in the pouch.
 *
 * A test build (`perksBoard`, extern `rf_perks_board` 2) opens a design
 * board at the Felyne instead: the seals in their states, the gates' marks,
 * and a page of fills to find how many the HUD takes; on its chart the
 * gates' progress is made up (`blob/perks.c`).
 */
import { decodeObjects } from "../blob/link.js";
import { PERKS_OBJECTS } from "../blob/perks-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findUnique, hiLo, jumpTarget, maskImmediates } from "./mips.js";
import { findSoundExterns } from "./send-all.js";

/** The Guild Hall Felyne's talk ID (`blob/perks.c`'s `FELYNE`). */
export const PERKS_NPC = 0x14;

const masked = (words: readonly number[]) => words.map(maskImmediates);

/** The chat NPC talk (EU 0x09A95B70), every immediate masked. */
export const CHAT_TALK_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x3c02089d, 0x8c43c438, 0x00808021, 0x3c0209a5, 0x90650028,
  0x0e2373af, 0x8c44f0c4, 0x8c4502f4, 0x54a00004, 0x82030039, 0xae000000, 0x10000013, 0x24020003,
  0x24020001, 0x5062000b, 0x02002021, 0x50600003, 0x02002021, 0x1000000c, 0x24020002,
]);
/** The talk's `lb $v1, 0x39($s0)`: its step. */
const CHAT_TALK_STEP = [0x30, 0x82030039] as const;
/** The talk's setup, its `jal` (from its start): it stores the NPC's ID at `+0x3B`. */
const CHAT_TALK_SETUP_CALL = 0x5c;
/** The setup's `lbu $a1, 0x480($a1)` and `sb $v0, 0x3b($s1)`. */
const SETUP_WORDS = [
  [0x20, 0x90a50480],
  [0x3c, 0xa222003b],
] as const;

/** `show_message(hud, text, progress, kind, flag)` (EU 0x0883095C), immediates masked. */
export const SHOW_MESSAGE_SIGNATURE = masked([
  0x27bdffc0, 0xafbf002c, 0xafb60028, 0xafb50024, 0xafb40020, 0xafb3001c, 0xafb20018, 0xafb10014,
  0xafb00010, 0x90820604, 0x00a0a021, 0x00e09821, 0x0100b021, 0x10400003, 0x0080a821, 0x100000de,
  0x2402ffff, 0x24020003, 0x56620005, 0x24020004, 0x24020010, 0xa2a205f0,
]);
/** `show_message`'s store of what it shows: `+0x5F0`. */
const SHOW_MESSAGE_WORDS = [[0x54, 0xa2a205f0]] as const;

/** `has_map(_, hunter)` (EU 0x08844654), immediates masked. */
export const HAS_MAP_SIGNATURE = masked([
  0x27bdfff0, 0x00a02021, 0xafbf000c, 0x0e235ab2, 0x24050033, 0x304200ff, 0x50400004, 0x3c02089d,
  0x38420085, 0x10000005, 0x2c420001, 0x8c44c438, 0x0e215a2b, 0x2405035f, 0x0002102b, 0x8fbf000c,
  0x03e00008, 0x27bd0010,
]);
/** Its `li $a1, 0x33` (the Map skill's value), `xori 0x85` and `li $a1, 0x35F` (the Map). */
const HAS_MAP_WORDS = [
  [0x10, 0x24050033],
  [0x20, 0x38420085],
  [0x34, 0x2405035f],
] as const;

/** How far before a `jal show_message` its `$a0`'s `lw` and `lui` may be. */
const HUD_WINDOW = 8;

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/** The global a `jal` at `at` loads its `$a0` from: `lui r, hi` then `lw $a0, lo(r)` before it. */
function argGlobal(buf: Buffer, at: number): number | null {
  for (let lw = at; lw >= Math.max(0, at - HUD_WINDOW * 4); lw -= 4) {
    const l = word(buf, lw);
    if (l >>> 26 !== 0x23 || ((l >>> 16) & 31) !== 4) continue;
    const reg = (l >>> 21) & 31;
    for (let lui = lw - 4; lui >= Math.max(0, lw - HUD_WINDOW * 4); lui -= 4) {
      const u = word(buf, lui);
      if (u >>> 26 === 0x0f && ((u >>> 16) & 31) === reg) return hiLo(u, l);
    }
    return null;
  }
  return null;
}

/** The `jal`s to `target` in `buf` (code loaded at `base`): their offsets. */
function callsTo(buf: Buffer, base: number, target: number, from = 0, size = buf.length): number[] {
  const calls: number[] = [];
  for (let at = from; at + 4 <= from + size; at += 4) {
    const w = word(buf, at);
    if (w >>> 26 === 0x03 && jumpTarget(w, base + (at - from)) === target) calls.push(at);
  }
  return calls;
}

export interface Perks {
  externs: Record<string, number>;
  /** Its calls of hook 8, in order: the chat talk's in `lobby_task`, then the map draw's `has_map`. */
  calls: HookCall[];
}

/** The perks' calls and externs, or why they can't be found. */
export function preparePerks(
  vanillaEboot: Buffer,
  lobbyTask: LoadedOverlay,
  sites: HookSites,
): Perks | string {
  const mismatch = "this game's town talk code doesn't match";
  const { reader, loadBase: base } = lobbyTask.ovl;
  const lobby = reader.buf;
  const [talk] = findUnique(
    lobby,
    { offset: 0, vaddr: base, size: lobby.length },
    [CHAT_TALK_SIGNATURE],
    maskImmediates,
  );
  if (talk == null) return mismatch;
  const start = talk - base;
  if (word(lobby, start + CHAT_TALK_STEP[0]) !== CHAT_TALK_STEP[1]) return mismatch;
  const setupCall = word(lobby, start + CHAT_TALK_SETUP_CALL);
  if (setupCall >>> 26 !== 0x03) return mismatch;
  const setup = jumpTarget(setupCall, talk + CHAT_TALK_SETUP_CALL) - base;
  if (setup < 0 || setup + 0x40 > lobby.length) return mismatch;
  if (SETUP_WORDS.some(([at, w]) => word(lobby, setup + at) !== w)) return mismatch;
  const talkCalls = callsTo(lobby, base, talk);
  if (talkCalls.length !== 1) return mismatch;

  const { segment } = sites;
  const offsetOf = (vaddr: number) => segment.offset + (vaddr - segment.vaddr);
  const [showMessage, hasMap] = findUnique(
    vanillaEboot,
    segment,
    [SHOW_MESSAGE_SIGNATURE, HAS_MAP_SIGNATURE],
    maskImmediates,
  );
  if (showMessage == null) return "this EBOOT's message code doesn't match";
  if (SHOW_MESSAGE_WORDS.some(([at, w]) => word(vanillaEboot, offsetOf(showMessage) + at) !== w)) {
    return "this EBOOT's message code doesn't match";
  }
  if (
    hasMap == null ||
    HAS_MAP_WORDS.some(([at, w]) => word(vanillaEboot, offsetOf(hasMap) + at) !== w)
  ) {
    return "this EBOOT's map check doesn't match";
  }
  const mapCalls = callsTo(vanillaEboot, segment.vaddr, hasMap, segment.offset, segment.size);
  if (mapCalls.length !== 1) return "this EBOOT's map check doesn't match";

  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const sound = findSoundExterns(vanillaEboot, segment);
  if (typeof sound === "string") return sound;

  // The HUD: what `lobby_task` loads `$a0` from before its calls to `show_message`.
  const huds = new Map<number, number>();
  for (const at of callsTo(lobby, base, showMessage)) {
    // The `lw` may be in the delay slot.
    const hud = argGlobal(lobby, at + 4);
    if (hud != null) huds.set(hud, (huds.get(hud) ?? 0) + 1);
  }
  const [[hud, uses] = [0, 0]] = [...huds].sort((a, b) => b[1] - a[1]);
  if (uses < 2) return mismatch;

  return {
    externs: {
      ...text,
      ...sound,
      rf_chat_talk: talk,
      rf_show_message: showMessage,
      rf_town_hud: hud,
    },
    calls: [
      { call: base + talkCalls[0]!, target: talk, overlay: lobbyTask },
      { call: segment.vaddr + (mapCalls[0]! - segment.offset), target: hasMap },
    ],
  };
}

export const perksObjects = () => decodeObjects(PERKS_OBJECTS);

export const perksReport = (): Report => ({
  title: "Guild perks",
  notes: [
    "A preview: the Guild Hall Felyne shows the tree of perks Guild Points will buy for good, in place of her chat, opened by hunting each monster, questing in each area and more. Its perks can't be bought yet.",
  ],
  lines: [],
  summary: "Guild perks: the tree of perks Guild Points will buy",
});
