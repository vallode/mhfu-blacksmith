/**
 * What a Shock Trap and a Flash Bomb do to each monster: how long it is
 * held or blinded, in game ticks (30 a second), or that it is immune.
 *
 * Shock Trap: the monster's `emChunk` byte +0x14C (s8) picks a hold time
 * from a table of four in game_task (0x09BCF168: 240, 300, 450, 600 ticks);
 * -1 is immune. The trap's hit carries reaction 9, which the monster's
 * reaction classifier (0x09AC7908) turns into the shocked state only where
 * the byte isn't -1 (0x09AD8210); 0x09AD81B0 copies the time into the
 * monster's timer (+0x414).
 *
 * Flash Bomb: each frame 0x09AD3DF8 (monster, flash) flags the monster as
 * flashed (+0x638 bit 0x1000) when it is in the flash's area, in range and
 * facing it, unless its species is on a list there (the Fatalis trio, Lao-
 * Shan Lung, Khezu, Gypceros, Plesioth, Kirin, the Hermitaurs, Lavasioth
 * and others) or it is one of the burrowing ones (Diablos, Monoblos,
 * Ukanlos) and under ground (mode +0x280 4). The classifier clears the flag
 * and calls its class's flash method (vtable +0xE4), which blinds it for
 * `emChunk` +0x154 (s16) ticks; some classes' method does nothing (an empty
 * `jr $ra`), so those are never blinded. The check is run here in the MIPS
 * sandbox once per species, as on the ground and as under ground, with the
 * flash placed so that range and facing always pass.
 *
 * Meat: a placed meat joins the monster manager's list (+0x88) with its kind
 * (raw, poisoned, drugged, tainted). Only species on a list of emID compares
 * in the monster's think step (0x09AC5D34) look for it (0x09AD20E8), and once
 * the monster has noticed a hunter (+0x4B9) only the species on a second list
 * (0x09AC5E70) still do. The search also waits until the monster's stamina
 * (+0x494) is down to its `emChunk` +0x14D row's threshold (60% of its most).
 * Eating it (0x09AD6150) adds a buildup from a table in game_sub (0x09CE9D30)
 * to the meat's status: poison, sleep or paralysis.
 *
 * Sonic Bomb: the item (66) is thrown as kind 9 (pair table 0x09BB7788);
 * 16 frames on it bursts into blast 0xD, whose attack row (0x09C026E0 row
 * 0x0E) does no damage and carries reaction 0x1E. A hit with reaction
 * 0x16..0x1E only lands on hurtbox records (`emChunk` +0x50, 0x28 bytes each,
 * id -1 ends) whose byte +8 has bit 2 (game_sub 0x09C42A80), so a species
 * with none is never touched. The classifier turns the reaction into result
 * 0x0F, which each family's state machine handles in its own code: what it
 * does there is `SONIC_REACTIONS`, written from reading those cases. The
 * records are read from the disc and checked against that table.
 *
 * Pitfall Trap: the trap's hit (attack row 0x09C03830) does no damage and
 * carries reaction 8, which lands only on hurtbox records whose byte +8 has
 * bit 1 (game_sub 0x09C429B0). The classifier turns it into result 4 unless
 * the monster is in a trap already (+0x5F0), and each family's code for
 * that calls 0x09AD85A8 (monster, &combat state before the hit) for the
 * hold time (+0x77A): set times for Tigrex, Nargacuga and the Rajangs, else
 * longer if it hadn't noticed a hunter and shorter if enraged (+0x638 bit
 * 0x20). That function runs here in the MIPS sandbox for each species in
 * each state; what each family does with result 4 (held, gets out, or
 * ignores it) is `PITFALL_REACTIONS`, written from reading those cases.
 *
 * The addresses are the EU disc's (ULES01213).
 */
import {
  SPAWN_SWITCH,
  type ImageSegment,
  MANAGER_GLOBAL,
  overlayForVtable,
  vtableOfCase,
} from "./attacks.js";
import { familyOverlayId } from "./families.js";
import { MONSTER_CHUNK_SIZE } from "./hitzones.js";
import { Cpu, Memory, StepLimitError } from "./mips.js";

/** Shock Trap hold times in ticks, by the chunk's +0x14C index. */
const SHOCK_TRAP_TIMES = 0x09bcf168;
const SHOCK_TRAP_TIME_COUNT = 4;
const SHOCK_TRAP_INDEX = 0x14c;
const FLASH_DURATION = 0x154;
/** FLASH_CHECK(monster, flash): sets FLASHED in +0x638 if this flash blinds it. */
const FLASH_CHECK = 0x09ad3df8;
const FLAGS = 0x638;
const FLASHED = 0x1000;
/** The class vtable's flash method. */
const FLASH_METHOD = 0xe4;
const MODE = 0x280;
const UNDER_GROUND = 4;

/** `lbu $v1, 0x1e8($s2)`: the emID the meat lists compare. */
const LOAD_EM_ID = 0x924301e8;
/** Every species that looks for meat: `addiu $v0, $zero, emID` + a branch on `$v1 == $v0`, to the end. */
const MEAT_EATERS = [0x09ac5d34, 0x09ac5e1c] as const;
/** The species that still look for meat once they've noticed a hunter. */
const MEAT_IN_COMBAT = [0x09ac5e70, 0x09ac5ea4] as const;
/** s16 buildup per meat kind: raw, poisoned, drugged, tainted. */
const MEAT_BUILDUP = 0x09ce9d30;
/** 24-byte stamina rows by `emChunk` +0x14D: s32 most, start, hungry-at, then drains. */
const STAMINA_ROWS = 0x09bc7e90;
const STAMINA_INDEX = 0x14d;
const STAMINA_ROW_SIZE = 24;

/** `emChunk` +0x50: the species' hurtbox records. */
const HURTBOXES = 0x50;
const HURTBOX_SIZE = 0x28;
const MAX_HURTBOXES = 200;
/** Record byte +8 bit 2: a reaction 0x16..0x1E hit (the Sonic Bomb's) can land here. */
const SONIC_RECEPTOR = 2;
/** Record byte +8 bit 1: a reaction 8 hit (the Pitfall Trap's) can land here. */
const PIT_RECEPTOR = 1;
/** PITFALL_HOLD(monster, &combatState): writes the ticks a Pitfall Trap holds it to +0x77A. */
const PITFALL_HOLD = 0x09ad85a8;
const HOLD = 0x77a;
/** +0x638 bit 0x20: it is enraged. */
const ENRAGED = 0x20;
const EM_OVERLAY_BASE = 0x09d1a180;
/** em14 (Diablos family): `addiu $v0, $zero, ticks` then `sh $v0, 0x77a($s0)`, the time it stays stuck once a Sonic Bomb forces it out. */
const DIABLOS_STUCK = 0x09d24040;
const SH_V0_STUCK = 0xa602077a;

/** When a Sonic Bomb affects a species: always, or only in one state. */
export type SonicOnly = "burrowed" | "swimming" | "invisible" | "flying" | "some_moves";

/**
 * What each species' family does with a Sonic Bomb's hit (result 0x0F), by
 * emID; null where its hurtboxes take the hit but its code ignores it.
 * `stuck`: the Diablos family's stuck time, read from em14.
 */
const SONIC_REACTIONS: ReadonlyMap<number, { only?: SonicOnly; stuck?: true } | null> = new Map([
  // em14 0x09D1A720: only burrowed (+0x280 4), forced out (4,6), then stuck.
  ...[14, 26, 43, 44].map((id) => [id, { only: "burrowed", stuck: true }] as const),
  // game_task 0x09AE5AE4: only in the sand (+0x280 4), knocked out (4,0x12).
  ...[8, 34].map((id) => [id, { only: "burrowed" }] as const),
  // em75 0x09D360A4: Akantor and Ukanlos only under ground near the surface (4,0x10).
  ...[76, 88].map((id) => [id, { only: "burrowed" }] as const),
  // em21 0x09D1A734: only in the water (+0x280 4), leaps out (4,0x11).
  ...[21, 46].map((id) => [id, { only: "swimming" }] as const),
  // em59 0x09D24BD0: only while invisible (+0x794): knocked down in the air, flinches on the ground.
  [59, { only: "invisible" }],
  // game_task 0x09B5AC58: only flying (+0x280 2), knocked down (4,4).
  [63, { only: "flying" }],
  // game_task 0x09B1E684: needs +0x634, a 10-tick window Daimyo's own moves open (0x09B224DC).
  ...[48, 86].map((id) => [id, { only: "some_moves" }] as const),
  // em20 0x09D1A70C: knocked down in the air (4,8), stunned on the ground (4,0xF).
  ...[6, 38].map((id) => [id, {}] as const),
  // em75 0x09D360A4: Nargacuga (4,0x1D..0x1F) by its state.
  [81, {}],
  // game_task 0x09B1E684: the small Hermitaur and Ceanataur (4,7).
  ...[66, 73].map((id) => [id, {}] as const),
  // game_task 0x09B1E684 returns first for Shogun and Terra Shogun Ceanataur.
  ...[67, 87].map((id) => [id, null] as const),
]);

/**
 * The state in which a species gets out of a Pitfall Trap at once. The
 * family code also checks the monster's +0x521, the status ailment it is in
 * (0 none, 1 tranquilized, 2 asleep, 4 paralyzed, 5 knocked out; set by
 * game_task 0x09ACC480, 0x09ACC3A0, 0x09ACC728 and 0x09ACC8A0 when the
 * tolerance slots at chunk +0x12E, +0x124, +0x110 and +0x11A fill, cleared
 * on waking by 0x09ACC640, 0x09ACC558, 0x09ACC7B8 and 0x09ACC930): while one
 * has hold of it, it is held after all.
 */
export type PitfallEscape = "enraged" | "calm";

/**
 * What each species' family does with a Pitfall Trap's hit (result 4), by
 * emID; null where its hurtboxes take the hit but its code ignores it.
 * `stumbles`: it trips and flies straight out, with no hold.
 */
const PITFALL_REACTIONS: ReadonlyMap<number, { escapes?: PitfallEscape; stumbles?: true } | null> =
  new Map([
    // em01 0x09D29D98, em20 0x09D1A5FC, em15 0x09D1A670, em17 0x09D1A41C, em21 0x09D1A5A8,
    // em82 0x09D1B818, em83 0x09D1A5CC: held (4,0xC).
    ...[1, 11, 37, 41, 42, 49, 6, 38, 20, 39, 15, 45, 17, 22, 47, 21, 46, 82, 83].map(
      (id) => [id, {}] as const,
    ),
    // em40 0x09D1A3E4: enraged, with no ailment (+0x521 clear), it jumps out (4,0x10).
    ...[40, 78].map((id) => [id, { escapes: "enraged" }] as const),
    // em75 0x09D356C0: Tigrex held; Nargacuga dodges (4,0x1C) unless enraged or in an ailment.
    [75, {}],
    [81, { escapes: "calm" }],
    // game_task 0x09B40620: Blangonga and Congalala held (Congalala's gas variant when
    // enraged); Rajang gets out (4,0x18) unless enraged or in an ailment, Furious
    // Rajang unless calm or in an ailment.
    ...[51, 84, 52, 85].map((id) => [id, {}] as const),
    [53, { escapes: "calm" }],
    [89, { escapes: "enraged" }],
    // em54 0x09D2B644: trips on the ground (4,0xD/0xE) and flies out, no timer.
    ...[54, 60, 64, 65].map((id) => [id, { stumbles: true }] as const),
    // em02, em07, em55: result 4 does nothing.
    ...[2, 36, 71, 7, 50, 55].map((id) => [id, null] as const),
  ]);

// Scratch memory no game code uses.
const SCRATCH = 0x0c000000;
const MONSTER = SCRATCH + 0x1000;
const MANAGER = SCRATCH + 0x3000;
const FLASH = SCRATCH + 0x4000;
const FLASH_ARG = SCRATCH + 0x4100;
const COMBAT_STATE = SCRATCH + 0x4200;
const STACK_TOP = SCRATCH + 0xf000;
const RETURN = SCRATCH + 0xff00;
const STEP_LIMIT = 100_000;

export interface FlashBomb {
  /** Ticks it stays blinded. */
  duration: number;
  /** A flash doesn't reach it while it is under ground. */
  except_burrowed?: true;
}

export interface SonicBomb {
  /** It is only affected in this state. */
  only?: SonicOnly;
  /** Ticks it stays stuck once forced out (the Diablos family). */
  duration?: number;
}

export interface PitfallTrap {
  /** Ticks it is held; left out where it only trips and flies out. */
  duration?: number;
  /** Ticks it is held if it hadn't noticed a hunter when it fell in, where that's different. */
  unnoticed?: number;
  /** Ticks it is held while enraged, where that's different. */
  enraged?: number;
  /** It gets out at once in this state (see `PitfallEscape`). */
  escapes?: PitfallEscape;
  /** It trips and flies straight out. */
  stumbles?: true;
}

export interface Meat {
  /** Buildup a Poisoned, Drugged or Tainted Meat adds to its poison, sleep or paralysis. */
  buildup: number;
  /** It still looks for meat after it has noticed a hunter. */
  in_combat?: true;
}

/** A monster's `item_effects`: null where it is immune (or, for meat, doesn't eat it). */
export interface ItemEffects {
  pitfall_trap: PitfallTrap | null;
  /** Ticks a Shock Trap holds it. */
  shock_trap: number | null;
  flash_bomb: FlashBomb | null;
  sonic_bomb: SonicBomb | null;
  meat: Meat | null;
}

/** The emIDs a compare chain from `start` (its `lbu` of the emID) up to `end` tests. */
function emIdChain(memory: Memory, [start, end]: readonly [number, number]): Set<number> {
  if (memory.code(start) !== LOAD_EM_ID)
    throw new Error(`No emID load at 0x${start.toString(16)}: is this the EU disc?`);
  const ids = new Set<number>();
  for (let pc = start + 4; pc <= end; pc += 4) {
    const word = memory.code(pc) ?? 0;
    const next = (memory.code(pc + 4) ?? 0) >>> 16;
    // addiu $v0, $zero, imm; then beq / beql / bne $v1, $v0
    if (word >>> 16 === 0x2402 && (next === 0x1062 || next === 0x5062 || next === 0x1462))
      ids.add(word & 0xffff);
  }
  if (ids.size === 0) throw new Error(`No emID compares at 0x${start.toString(16)}`);
  return ids;
}

const JR_RA = 0x03e00008;

/**
 * Each species' item effects, by emID. `image` is the game with no monster
 * overlay (the EBOOT's segments, game_task and game_sub), `overlays` the
 * `emNN.ovl` files by number; `chunks` the
 * address of `MonChunk[90]`. A species is left out (with `warn` told why)
 * if its class, its hurtbox records, the flash check or the Pitfall Trap
 * hold can't be followed, rather than shown immune to what wasn't read;
 * `warn` also hears of a species whose meat threshold isn't the usual 60%.
 */
export function findItemEffects(
  image: ImageSegment[],
  overlays: ReadonlyMap<number, ImageSegment>,
  chunks: number,
  emIds: number[],
  warn: (emId: number, reason: string) => void = () => {},
): Map<number, ItemEffects> {
  const memory = new Memory();
  for (const { base, bytes } of image) memory.add(base, bytes.slice());
  memory.add(SCRATCH, new Uint8Array(0x10000));
  const s16 = (address: number) => (memory.u16(address) << 16) >> 16;
  const s8 = (address: number) => (memory.u8(address) << 24) >> 24;

  const shockTimes = Array.from({ length: SHOCK_TRAP_TIME_COUNT }, (_, i) =>
    s16(SHOCK_TRAP_TIMES + 2 * i),
  );
  if (shockTimes.some((t, i) => t <= 0 || (i > 0 && t < shockTimes[i - 1]!)))
    throw new Error(
      `Shock Trap times at 0x${SHOCK_TRAP_TIMES.toString(16)} look wrong: ${shockTimes}`,
    );

  const eaters = emIdChain(memory, MEAT_EATERS);
  const inCombat = emIdChain(memory, MEAT_IN_COMBAT);
  for (const id of inCombat)
    if (!eaters.has(id)) throw new Error(`emID ${id} eats meat in combat but not out of it`);
  const buildups = [1, 2, 3].map((kind) => s16(MEAT_BUILDUP + 2 * kind));
  if (buildups.some((b) => b <= 0 || b !== buildups[0]))
    throw new Error(`Meat buildups at 0x${MEAT_BUILDUP.toString(16)} look wrong: ${buildups}`);
  const buildup = buildups[0]!;

  /** `n` bytes at `address`, from the game or, past its end, the species' overlay. */
  const bytesAt = (overlay: ImageSegment | undefined, address: number, n: number) => {
    if (address < EM_OVERLAY_BASE)
      return Uint8Array.from({ length: n }, (_, i) => memory.u8(address + i));
    if (!overlay || address + n > overlay.base + overlay.bytes.length) return null;
    return overlay.bytes.subarray(address - overlay.base, address - overlay.base + n);
  };
  /** Whether a hit needing `receptor` can land on the species at all; null if its records can't be read. */
  const receptive = (
    chunk: number,
    overlay: ImageSegment | undefined,
    receptor: number,
  ): boolean | null => {
    const first = memory.u32(chunk + HURTBOXES);
    if (first === 0) return false;
    for (let i = 0; i < MAX_HURTBOXES; i++) {
      const record = bytesAt(overlay, first + i * HURTBOX_SIZE, HURTBOX_SIZE);
      if (!record) return null;
      if (record[0] === 0xff && record[1] === 0xff) return false;
      if (record[8]! & receptor) return true;
    }
    return null;
  };
  let diablosStuck: number | undefined;
  {
    const em14 = overlays.get(14);
    const code = em14 && bytesAt(em14, DIABLOS_STUCK, 8);
    const view = code && new DataView(code.buffer, code.byteOffset, 8);
    if (
      view &&
      view.getUint32(0, true) >>> 16 === 0x2402 &&
      view.getUint32(4, true) === SH_V0_STUCK
    )
      diablosStuck = view.getUint32(0, true) & 0xffff;
    else warn(14, `no Sonic Bomb stuck time at 0x${DIABLOS_STUCK.toString(16)}`);
  }

  // One flash, in every area's list slot 0, wide enough to face from anywhere.
  memory.w32(MANAGER_GLOBAL, MANAGER);
  memory.w8(MANAGER + 0x20a, 1); // flashes are on
  memory.w32(MANAGER + 0x188, FLASH);
  memory.wf32(FLASH + 0x10, 1e6); // radius
  memory.w32(FLASH_ARG, FLASH);
  memory.w16(FLASH_ARG + 0xc, 0x8000); // half the arc it reaches: all of it
  memory.mark();

  /** Ticks a Pitfall Trap holds species `emId`, by whether it had noticed a hunter and is enraged. */
  const pitfallHold = (emId: number, noticed: boolean, enraged: boolean): number => {
    memory.rollback();
    memory.w8(MONSTER + 0x1e8, emId);
    memory.w8(COMBAT_STATE, noticed ? 1 : 0);
    memory.w32(MONSTER + FLAGS, enraged ? ENRAGED : 0);
    const cpu = new Cpu(memory);
    cpu.r[29] = STACK_TOP;
    cpu.r[31] = RETURN;
    cpu.r[4] = MONSTER;
    cpu.r[5] = COMBAT_STATE;
    cpu.run(PITFALL_HOLD, RETURN, STEP_LIMIT);
    return s16(MONSTER + HOLD);
  };

  /** Whether the check flags species `emId` in `mode`. */
  const flashed = (emId: number, mode: number): boolean => {
    memory.rollback();
    memory.w8(MONSTER + 0x1e8, emId);
    memory.w8(MONSTER + 0x6db, 1); // it's in play
    memory.w8(MONSTER + MODE, mode);
    const cpu = new Cpu(memory);
    cpu.r[29] = STACK_TOP;
    cpu.r[31] = RETURN;
    cpu.r[4] = MONSTER;
    cpu.r[5] = FLASH_ARG;
    cpu.run(FLASH_CHECK, RETURN, STEP_LIMIT);
    return (memory.u32(MONSTER + FLAGS) & FLASHED) !== 0;
  };

  const out = new Map<number, ItemEffects>();
  for (const emId of emIds) {
    const chunk = chunks + emId * MONSTER_CHUNK_SIZE;
    const index = s8(chunk + SHOCK_TRAP_INDEX);
    if (index < -1 || index >= SHOCK_TRAP_TIME_COUNT) {
      warn(emId, `Shock Trap index ${index} is outside the table`);
      continue;
    }
    const vtable = vtableOfCase(memory, memory.u32(SPAWN_SWITCH + emId * 4));
    if (vtable === null) {
      warn(emId, "no class vtable in its spawn case");
      continue;
    }
    const overlayId = overlayForVtable(memory, vtable, overlays, familyOverlayId(emId));
    const overlay = overlayId === undefined ? undefined : overlays.get(overlayId);
    const sonicReceptive = receptive(chunk, overlay, SONIC_RECEPTOR);
    const pitReceptive = receptive(chunk, overlay, PIT_RECEPTOR);
    if (sonicReceptive === null || pitReceptive === null) {
      warn(emId, "its hurtbox records can't be read");
      continue;
    }
    const reaction = SONIC_REACTIONS.get(emId);
    if (sonicReceptive && reaction === undefined)
      warn(emId, "takes a Sonic Bomb's hit, but what it does isn't in SONIC_REACTIONS");
    else if (!sonicReceptive && reaction)
      warn(emId, "SONIC_REACTIONS has it, but no hurtbox takes the hit");
    const sonic: SonicBomb | null =
      sonicReceptive && reaction
        ? {
            ...(reaction.only ? { only: reaction.only } : {}),
            ...(reaction.stuck && diablosStuck ? { duration: diablosStuck } : {}),
          }
        : null;
    const pit = PITFALL_REACTIONS.get(emId);
    if (pitReceptive && pit === undefined)
      warn(emId, "takes a Pitfall Trap's hit, but what it does isn't in PITFALL_REACTIONS");
    else if (!pitReceptive && pit)
      warn(emId, "PITFALL_REACTIONS has it, but no hurtbox takes the hit");
    let pitfall: PitfallTrap | null = null;
    if (pitReceptive && pit) {
      if (pit.stumbles) pitfall = { stumbles: true };
      else {
        let times: [number, number, number];
        try {
          times = [
            pitfallHold(emId, true, false),
            pitfallHold(emId, false, false),
            pitfallHold(emId, true, true),
          ];
        } catch (err) {
          if (!(err instanceof StepLimitError)) throw err;
          warn(emId, "the Pitfall Trap hold ran away");
          continue;
        }
        const [duration, unnoticed, enraged] = times;
        if (times.some((t) => t <= 0)) {
          warn(emId, `Pitfall Trap hold times look wrong: ${times}`);
          continue;
        }
        pitfall = {
          duration,
          ...(unnoticed !== duration ? { unnoticed } : {}),
          ...(enraged !== duration ? { enraged } : {}),
          ...(pit.escapes ? { escapes: pit.escapes } : {}),
        };
      }
    }
    const method = memory.u32(vtable + FLASH_METHOD);
    // A method in a monster overlay isn't in `image`: those all blind.
    const noMethod = memory.code(method) === JR_RA && memory.code(method + 4) === 0;
    let onGround: boolean;
    let underGround: boolean;
    try {
      onGround = flashed(emId, 0);
      underGround = flashed(emId, UNDER_GROUND);
    } catch (err) {
      if (!(err instanceof StepLimitError)) throw err;
      warn(emId, "the flash check ran away");
      continue;
    }
    const duration = s16(chunk + FLASH_DURATION);
    if (eaters.has(emId)) {
      const row = STAMINA_ROWS + s8(chunk + STAMINA_INDEX) * STAMINA_ROW_SIZE;
      const most = memory.u32(row);
      const hungry = memory.u32(row + 8);
      // The Status tab says "60%"; tell if a species differs.
      if (hungry * 5 !== most * 3)
        warn(emId, `looks for meat at stamina ${hungry} of ${most}, not 60%`);
    }
    out.set(emId, {
      pitfall_trap: pitfall,
      shock_trap: index === -1 ? null : shockTimes[index]!,
      flash_bomb:
        noMethod || !onGround || duration <= 0
          ? null
          : { duration, ...(underGround ? {} : { except_burrowed: true as const }) },
      sonic_bomb: sonic,
      meat: eaters.has(emId)
        ? { buildup, ...(inCombat.has(emId) ? { in_combat: true as const } : {}) }
        : null,
    });
  }
  memory.rollback();
  return out;
}
