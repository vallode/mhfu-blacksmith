/**
 * A fifth hunter (for testing in game, `ModsOptions.extraHunter`): a
 * prototype of more than four hunters on a quest, offline. The blob code is
 * `blob/extra-hunter.c`.
 *
 * What the game does (EBOOT and `game_task.ovl`, EU addresses):
 *
 * - The players table (`*0x089CC438`, the save struct) holds six player
 *   records of 0x8C bytes from `+0x30`; `+0` of one is "present". The first
 *   is the hunter's own; online, others fill 1-3.
 * - Departing, `game_task`'s quest start (EU 0x09A62878, a state machine)
 *   runs, among others, two loaders over the players (EU 0x088DBEE0 and
 *   0x088DC16C: `slti $at, $a1, 4`, one player a call, counted at the unit
 *   manager's `+0x3C`), which load each present player's equipment into
 *   resource slots `player * 8 + part` of 48: room for six. Then
 *   `spawnAll(units)` (EU 0x088DB990) spawns a hunter for each present
 *   record of all six into the same unit slot (`units + 0xC`, 6 pointers).
 * - The loaders' per-player steps (`units + 0x24`, 6 words) are for six too,
 *   and an absent player's first step is done at once; only their bounds
 *   stop at four.
 *
 * - The equipment goes into fixed buffers, one per resource slot, cut from
 *   one pool at the quest's start (`game_task`, EU 0x09A5F310): the pool is
 *   allocated 0xA6000 bytes (`setPool(area, 0xA6000, 0x6A000)`), and the
 *   slots are set up from a template of 48 (kind, size) entries (EU
 *   0x09BB7180) whose last 16 are empty. A player's 8 parts take 0x29000
 *   bytes; a slot without an entry has no buffer, and loading into it
 *   writes to address 0.
 *
 * - A hunter that isn't the local one (its `+0x1E6` isn't the players
 *   table's `+0x28`) is hidden each frame (`+0x4` bit 2, which the draw
 *   list skips) unless its `+0x111C` bit 1 is set (`game_task`, EU
 *   0x09A66198), which nothing offline sets; setting it by hand stops the
 *   game's frames.
 *
 * - Each player's textures have a fixed slice of a VRAM pool sized for four
 *   (see `TEXTURE`).
 *
 * The patch raises both bounds to six, shows a hunter that isn't the local
 * one whatever its `+0x111C`, gives the fifth player the first's eight
 * template entries and grows the pool by their size, and lets the fifth
 * player use the second's texture slice; the blob fills the fifth record.
 *
 * Monsters don't see the fifth hunter: their presence and aggro loops
 * (game_task, EU 0x09ACCAF8 among ~60) go over players 0-3, and their
 * per-hunter fields (`+0x53C` on) are four wide.
 */
import { decodeObjects } from "../blob/link.js";
import { EXTRA_HUNTER_OBJECTS } from "../blob/extra-hunter-object.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findQuestLoadSites } from "./game-hooks.js";
import {
  codeSegment,
  hiLo,
  jalTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  word,
  segmentOffset,
  findAllInSegment,
} from "./mips.js";

/**
 * Each loader's start: `addiu $sp, -16; sw $ra; sw $s0; lw $a1, 0x3c($a0);
 * slti $at, $a1, 4; beqz $at; move $s0, $a0; jal step`. Two match.
 */
const LOADER = [0x27bdfff0, 0xafbf000c, 0xafb00008, 0x8c85003c, 0x28a10004] as const;
const BOUND_AT = 4;
const STEP_AT = 7;
const BOUND = 0x28a10004;
const SIX = 0x28a10006;
/** The equipment step's `lui $v0; lw $s2, players($v0)`, in words from its start. */
const PLAYERS_LUI = 10;
const PLAYERS_LW = 11;

/**
 * The quest start's pool and template: `lui $v0, 0xA; ori $a1, $v0, 0x6000;
 * lui $v0, 6; jal setPool; ori $a2, $v0, 0xA000; lui $v0; lw $a0, area($v0);
 * lui $a1, hi; jal setSlots; addiu $a1, $a1, lo` (immediates masked).
 */
const POOL = [
  0x3c020000, 0x34450000, 0x3c020000, 0x0c000000, 0x34460000, 0x3c020000, 0x8c440000, 0x3c050000,
  0x0c000000, 0x24a50000,
] as const;
const POOL_LUI = 0;
const POOL_ORI = 1;
const TEMPLATE_LUI = 7;
const TEMPLATE_ADDIU = 9;
const SLOTS = 48;
const PARTS = 8;
const ENTRY = 8;
const FIFTH = 4;

/** An overlay's pool setup: the size's `lui` and `ori`, and the slot template, as file offsets. */
export interface Pool {
  overlay: LoadedOverlay;
  lui: number;
  ori: number;
  template: number;
}

export function findPool(overlay: LoadedOverlay): Pool | string {
  const code = overlay.ovl.reader.buf;
  const found: number[] = [];
  for (let at = 0; at + POOL.length * 4 <= code.length; at += 4) {
    if (POOL.every((w, k) => maskImmediates(code.readUInt32LE(at + k * 4)) === w)) found.push(at);
  }
  if (found.length !== 1) return `${found.length} resource pool setups match in an overlay, not 1`;
  const at = found[0]!;
  const template =
    hiLo(code.readUInt32LE(at + TEMPLATE_LUI * 4), code.readUInt32LE(at + TEMPLATE_ADDIU * 4)) -
    overlay.ovl.loadBase;
  if (template < 0 || template + SLOTS * ENTRY > code.length) {
    return "a slot template isn't in its overlay";
  }
  for (let k = FIFTH * PARTS * ENTRY; k < SLOTS * ENTRY; k += 4) {
    if (code.readUInt32LE(template + k) !== 0)
      return "a slot template's spare entries aren't empty";
  }
  return { overlay, lui: at + POOL_LUI * 4, ori: at + POOL_ORI * 4, template };
}

/**
 * The visibility update's test: `lw $v0, 0x111c($s1); andi $v0, 2; sltu;
 * bnez $v0, +4; nop; lw $v0, 4($s1); ori $v0, 4; sw $v0, 4($s1)`. The
 * `bnez` becomes a `b`.
 */
const HIDE_REMOTE = [
  0x8e22111c, 0x30420002, 0x0002102b, 0x14400004, 0x00000000, 0x8e220004, 0x34420004, 0xae220004,
] as const;
const HIDE_BRANCH = 3;
const SHOW = 0x10000004;

/**
 * A player's texture address (EU 0x08866B8C): `n * 0x1A800` (n * 53, by
 * shifts and adds, `<< 11`) past the VRAM pool's base (area `+0x8023C`),
 * plus a part's offset from a table. The pool has room for four, and VRAM
 * has none to grow it (town fails to start). Offline, players 1-3 have no
 * textures, so the fifth (n = 4) borrows the second's slice: the multiply
 * becomes `n | n >> 2`, `& 3`, `* 0xD400`, `<< 1`; the rest is moved down.
 */
const TEXTURE = [
  0x00051040, 0x00451021, 0x00021080, 0x00451021, 0x00021080, 0x00451021, 0x00022ac0, 0x3c020008,
  0x00821021, 0x8c44023c, 0x00061880, 0x3c020000, 0x24420000, 0x00431021, 0x8c420000, 0x00851821,
  0x03e00008, 0x00621021,
] as const;
const TEXTURE_SHARED = [
  0x00051082, // srl $v0, $a1, 2
  0x00a22825, // or $a1, $a1, $v0
  0x30a50003, // andi $a1, $a1, 3
  0x3402d400, // ori $v0, $zero, 0xD400
  0x00a20018, // mult $a1, $v0
] as const;
/** After the moved `lui $v0, 8` ... `lw $v0, 0($v0)` (words 7-14). */
const TEXTURE_TAIL = [0x00002812, 0x00052840] as const; // mflo $a1; sll $a1, $a1, 1

export interface ExtraHunterSites {
  /** The two loaders' bounds, ELF offsets. */
  bounds: number[];
  /** lobby_task's and game_task's pool setups. */
  pools: Pool[];
  /** game_task's offset of the visibility test's branch. */
  hide: number;
  /** The texture address function, an ELF offset. */
  texture: number;
  externs: Record<string, number>;
}

/** The unit manager's global, from game_task's call of the first player loader. */
function unitsFrom(task: Buffer, first: number): number | string {
  // game_task: `lui $v0, hi; jal first; lw $a0, units($v0)`.
  const jal = jalTo(first);
  let units = 0;
  for (let at = 4; at + 8 <= task.length; at += 4) {
    if (task.readUInt32LE(at) !== jal) continue;
    const found = luiLwAddress(task.readUInt32LE(at - 4), task.readUInt32LE(at + 4));
    if (units && found !== units) return "game_task's unit manager global doesn't match";
    units = found;
  }
  if (!units) return "game_task doesn't call the player loader";
  return units;
}

/** The global holding the unit manager, whose slots are the hunters and Comrades; or why it isn't found. */
export function findUnits(game: GameData): number | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const loaders = findAllInSegment(game.eboot, segment, LOADER);
  if (loaders.length !== 2) return `${loaders.length} player loaders match, not 2`;
  return unitsFrom(game.gameTask.ovl.reader.buf, loaders[0]!);
}

export function findExtraHunter(game: GameData): ExtraHunterSites | string {
  const elf = game.eboot;
  const segment = codeSegment(elf);
  if (!segment) return "the EBOOT isn't an ELF";
  const off = segmentOffset(segment);
  const loaders = findAllInSegment(elf, segment, LOADER);
  if (loaders.length !== 2) return `${loaders.length} player loaders match, not 2`;
  const [first] = loaders as [number, number];
  const stepAt = first + STEP_AT * 4;
  const step = jumpTarget(word(elf, off(stepAt)), stepAt);
  const players = luiLwAddress(
    word(elf, off(step + PLAYERS_LUI * 4)),
    word(elf, off(step + PLAYERS_LW * 4)),
  );
  if (players >>> 24 !== 0x08) return "the equipment step's players global doesn't match";
  const task = game.gameTask.ovl.reader.buf;
  const units = unitsFrom(task, first);
  if (typeof units === "string") return units;
  const textures = findAllInSegment(elf, segment, TEXTURE.map(maskImmediates), maskImmediates);
  if (textures.length !== 1) return `${textures.length} texture address functions match, not 1`;
  const pools = [game.lobbyTask, game.gameTask].map(findPool);
  for (const pool of pools) if (typeof pool === "string") return pool;
  const hides: number[] = [];
  for (let at = 0; at + HIDE_REMOTE.length * 4 <= task.length; at += 4) {
    if (HIDE_REMOTE.every((w, k) => task.readUInt32LE(at + k * 4) === w)) hides.push(at);
  }
  if (hides.length !== 1) return `${hides.length} hunter visibility tests match, not 1`;
  return {
    hide: hides[0]! + HIDE_BRANCH * 4,
    texture: off(textures[0]!),
    bounds: loaders.map((at) => off(at + BOUND_AT * 4)),
    pools: pools as Pool[],
    externs: { rf_extra_players: players, rf_extra_units: units },
  };
}

/** Adds `by` to the `lui` + `ori` pair's value at `lui` and `ori`. */
function grow(code: Buffer, lui: number, ori: number, by: number): void {
  const size = ((code.readUInt32LE(lui) & 0xffff) << 16) + (code.readUInt32LE(ori) & 0xffff) + by;
  code.writeUInt32LE(((code.readUInt32LE(lui) & 0xffff0000) | (size >>> 16)) >>> 0, lui);
  code.writeUInt32LE(((code.readUInt32LE(ori) & 0xffff0000) | (size & 0xffff)) >>> 0, ori);
}

/**
 * Rewrites the texture address function (at an ELF offset) so players past
 * the fourth borrow the second's slice (`n | n >> 2`, `& 3`). Once only.
 */
export function shareTextures(eboot: Buffer, at: number): void {
  if (eboot.readUInt32LE(at) !== TEXTURE[0]) return; // already shared
  const old = Array.from({ length: TEXTURE.length }, (_, k) => eboot.readUInt32LE(at + k * 4));
  const shared = [...TEXTURE_SHARED, ...old.slice(7, 15), ...TEXTURE_TAIL, ...old.slice(15)];
  shared.forEach((w, k) => eboot.writeUInt32LE(w, at + k * 4));
}

/** Gives each of `players` the first player's eight template entries, and grows the pool by their size; a player that has entries is skipped. */
export function addPlayers(
  code: Buffer,
  { lui, ori, template }: Pool,
  players: readonly number[],
): void {
  let size = 0;
  for (const player of players) {
    if (code.readUInt32LE(template + player * PARTS * ENTRY + 4) !== 0) continue; // already added
    for (let k = 0; k < PARTS; k++) {
      const from = template + k * ENTRY;
      const to = template + (player * PARTS + k) * ENTRY;
      code.writeUInt32LE(code.readUInt32LE(from), to);
      code.writeUInt32LE(code.readUInt32LE(from + 4), to + 4);
      size += code.readUInt32LE(from + 4);
    }
  }
  grow(code, lui, ori, size);
}

const report = (applied: boolean, why?: string): Report => ({
  title: "Fifth hunter (testing)",
  notes: [
    applied
      ? "A copy of your hunter goes on every quest with you, in the fifth player slot. It stands beside you and does nothing."
      : `Not on this disc: ${why ?? "the code loader isn't on it"}.`,
  ],
  lines: [],
  summary: applied ? "Fifth hunter: on (testing)" : "Fifth hunter: not applied",
});

export const extraHunter: LoaderFeature = {
  title: "Fifth hunter (testing)",
  prepare: ({ game, edits, sites }) => {
    const found = findExtraHunter(game);
    if (typeof found === "string") return found;
    if (typeof sites === "string") return sites;
    const questLoad = findQuestLoadSites(
      game.eboot,
      sites.segment,
      game.lobbyTask.ovl.reader.buf,
      game.lobbyTask.ovl.loadBase,
      game.gameTask.ovl.reader.buf,
      game.gameTask.ovl.loadBase,
    );
    if (typeof questLoad === "string") return questLoad;
    return {
      objects: decodeObjects(EXTRA_HUNTER_OBJECTS),
      externs: found.externs,
      questLoad,
      finish: (applied) => {
        if (applied) {
          const eboot = edits.eboot();
          for (const at of found.bounds) {
            if (eboot.readUInt32LE(at) === BOUND) eboot.writeUInt32LE(SIX, at);
          }
          edits.overlay(game.gameTask).writeUInt32LE(SHOW, found.hide);
          shareTextures(eboot, found.texture);
          for (const pool of found.pools) addPlayers(edits.overlay(pool.overlay), pool, [FIFTH]);
        }
        return report(applied);
      },
    };
  },
};
