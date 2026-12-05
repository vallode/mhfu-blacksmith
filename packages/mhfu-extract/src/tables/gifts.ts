/**
 * Items people in Pokke Village and the Gathering Hall hand over once, read
 * from the code of `lobby_task.ovl` and `game_sub.ovl`, and the items the
 * save transfer brings over from Monster Hunter Freedom 2 (`edit_task.ovl`).
 * All addresses are the EU disc's.
 *
 * A gift, in `lobby_task` (loads at `0x09A5F200`):
 *
 * - After the greeting, `0x09A959A8` looks up the person's ID (`[npc+0x480]`)
 *   in a jump table to that person's check (`GIFT_GIVERS`). The check goes
 *   through its gifts in order: a condition, then a save flag that must still
 *   be clear, then `0x09A95FB8(this, action)`.
 * - The person says the action's line and `0x09A95FD8` runs the action's case
 *   (`ACTION_CASES`). A gift calls `0x09A9F888(this, item, amount)`, which
 *   puts the items in the pouch or Item Box and answers 1 if they fit, and
 *   then sets the save flag the check tested. So each is given once, and
 *   offered again until there is room.
 *
 * The conditions are in `game_sub` (loads at `0x09C19000`): `0x09C19080(n)`
 * is "the story has reached step n" and `0x09C19580(n)` a switch of single
 * conditions. Nearly all end in EBOOT `0x0884FE80(save, quest)`, whether the
 * hunter has cleared a quest. Running them with that answered here says which
 * quests a condition wants (`questsOf`). Two of the Peddler's ask for a hunted
 * monster (`huntOf`) and for known combinations (`alchemyOf`).
 *
 * The smithy has three pairs of gifts with a Village route and a Guild one:
 * the first comes once either quest is cleared and the second once both are.
 * Which route the first one took is in another save flag, which its action
 * sets, so a pair is read by playing the check through (`routesOf`).
 *
 * Who the IDs are is read off their dialogue, in DATA.BIN `npc_04_02.pac`
 * (village) and `npc_02.pac` (hall).
 */
import type { OvlFile } from "../container/ovl.js";
import { Cpu, Memory } from "../monsters/mips.js";

/** The people whose gifts are read, with their checks. */
export const GIFT_GIVERS = [
  { npc: "village-chief", check: 0x09a98568 },
  { npc: "smithy", check: 0x09a995a0 },
  { npc: "peddler", check: 0x09a9aca0 },
  { npc: "guild-manager", check: 0x09a9bba8 },
  { npc: "nekoht", check: 0x09a9e510 },
] as const;
export type GiftGiver = (typeof GIFT_GIVERS)[number]["npc"];

/** `0x67` case addresses, by action. */
export const ACTION_CASES = 0x09b0ecd0;
export const ACTION_COUNT = 0x67;
/** Where every case ends. */
export const ACTION_END = 0x09a98200;
/** `lobby_task`: go on to an action, and give an item. */
export const START_ACTION = 0x09a95fb8;
export const GIVE_ITEM = 0x09a9f888;
/** `lobby_task`: go on to ordinary talk instead, as a check does when nothing is due. */
export const JUST_TALK = 0x09a7e5d8;
/** EBOOT: a save flag's value, setting one, and whether a quest was cleared. */
export const TEST_FLAG = 0x0884fb38;
export const SET_FLAG = 0x0884fac4;
export const QUEST_CLEARED = 0x0884fe80;
/**
 * EBOOT: whether a monster was slain or captured a number of times (save,
 * monster, times), and how many combinations are known. The second argument
 * of the latter picks which are counted: 3 is the ones that need Alchemy.
 */
export const HUNTED = 0x08850044;
export const RECIPES_KNOWN = 0x0885b048;
const ALCHEMY_RECIPES = 3;
/** Combination recipes on the disc, so the most that can be known. */
const RECIPE_COUNT = 172;

/** The most quests a condition may want to be listed; "every Guild quest" wants dozens. */
const MAX_QUESTS = 2;
/** No check or case should come near this many instructions. */
const MAX_CODE = 0x800;

/** What a gift is for. */
export type GiftCondition =
  /** Quests that must all be cleared, or with `any` one of them. */
  | { quests: number[]; any?: true }
  /** A monster (emID) slain or captured once. */
  | { hunted: number }
  /** This many of the combinations that need Alchemy, tried at least once. */
  | { alchemy_recipes: number };

export type Gift = { npc: GiftGiver; item: number; amount: number } & GiftCondition;

const JR_RA = 0x03e00008;
const isJal = (w: number) => w >>> 26 === 3;
const jalTarget = (w: number) => ((w & 0x03ffffff) << 2) >>> 0;
/** `b`: `beq zero, zero`. */
const isB = (w: number) => w >>> 16 === 0x1000;
const A1 = 5;
const A2 = 6;

/** The instruction words from a vaddr on, as far as the overlay goes. */
function codeAt(ovl: OvlFile, vaddr: number, count: number): number[] {
  const at = ovl.vaddrToOffset(vaddr);
  const out: number[] = [];
  for (let i = 0; i < count && at >= 0 && at + i * 4 + 4 <= ovl.reader.length; i++)
    out.push(ovl.reader.u32(at + i * 4));
  return out;
}

/**
 * The constant a call at `code[i]` passes in a register: the `addiu reg,
 * zero, n` in its delay slot or just before it, or null.
 */
function argument(code: number[], i: number, reg: number): number | null {
  const load = (0x24000000 | (reg << 16)) >>> 0;
  for (const j of [i + 1, i - 1, i - 2, i - 3]) {
    const w = code[j];
    if (w !== undefined && (w & 0xffff0000) >>> 0 === load) return w & 0xffff;
    // `move a1, zero`
    if (w === ((reg << 11) | 0x21) || w === ((reg << 11) | 0x25)) return 0;
  }
  return null;
}

interface Call {
  target: number;
  /** Its constant second argument, if it has one. */
  a1: number | null;
}

/** One step of a check: the action it starts and the calls it makes first. */
interface CheckStep {
  action: number;
  calls: Call[];
}

/** A check's steps, up to the routine's end. */
function readCheck(ovl: OvlFile, vaddr: number): CheckStep[] {
  const code = codeAt(ovl, vaddr, MAX_CODE);
  const steps: CheckStep[] = [];
  let calls: Call[] = [];
  for (let i = 0; i < code.length; i++) {
    const w = code[i]!;
    if (w === JR_RA) break;
    if (!isJal(w)) continue;
    const call = { target: jalTarget(w), a1: argument(code, i, A1) };
    if (call.target !== START_ACTION) {
      calls.push(call);
      continue;
    }
    if (call.a1 !== null) steps.push({ action: call.a1, calls });
    calls = [];
  }
  return steps;
}

function caseAddress(ovl: OvlFile, action: number): number {
  return ovl.reader.u32(ovl.vaddrToOffset(ACTION_CASES) + action * 4);
}

/** Every save flag an action can set. */
function actionFlags(ovl: OvlFile, action: number): number[] {
  if (action >= ACTION_COUNT) return [];
  const code = codeAt(ovl, caseAddress(ovl, action), 0x40);
  const flags: number[] = [];
  for (let i = 0; i < code.length && !isB(code[i]!); i++) {
    if (!isJal(code[i]!) || jalTarget(code[i]!) !== SET_FLAG) continue;
    const flag = argument(code, i, A1);
    if (flag !== null) flags.push(flag);
  }
  return flags;
}

/** What an action gives and the flag it sets, or null when it gives nothing. */
function readAction(
  ovl: OvlFile,
  action: number,
): { item: number; amount: number; flag: number } | null {
  if (action >= ACTION_COUNT) return null;
  const code = codeAt(ovl, caseAddress(ovl, action), 0x40);
  let given: { item: number; amount: number } | null = null;
  for (let i = 0; i < code.length && !isB(code[i]!); i++) {
    if (!isJal(code[i]!)) continue;
    const target = jalTarget(code[i]!);
    const a1 = argument(code, i, A1);
    if (target === GIVE_ITEM) {
      const amount = argument(code, i, A2);
      if (given || a1 === null || amount === null) return null;
      given = { item: a1, amount };
    } else if (target === SET_FLAG) {
      return given && a1 !== null ? { ...given, flag: a1 } : null;
    }
  }
  return null;
}

/**
 * The quests a condition of `game_sub` wants cleared: those it asks about
 * when every answer is yes, if leaving any one out makes it false. Null for
 * a condition on anything else, or on more than `MAX_QUESTS`.
 */
export function questsOf(gameSub: OvlFile, condition: Call): number[] | null {
  const run = (without: number | null): { asked: Set<number>; met: boolean } => {
    const asked = new Set<number>();
    const met = runCondition(gameSub, condition, (cpu) =>
      cpu.hooks.set(QUEST_CLEARED, ({ r }) => {
        asked.add(r[A1]! & 0xffff);
        r[2] = (r[A1]! & 0xffff) === without ? 0 : 1;
        return true;
      }),
    );
    return { asked, met };
  };
  const all = run(null);
  if (!all.met || all.asked.size === 0 || all.asked.size > MAX_QUESTS) return null;
  const quests = [...all.asked].sort((a, b) => a - b);
  return quests.every((q) => !run(q).met) ? quests : null;
}

/** The monster a condition wants slain or captured once, or null for any other condition. */
export function huntOf(gameSub: OvlFile, condition: Call): number | null {
  const asked: { monster: number; times: number }[] = [];
  const run = (answer: number) =>
    runCondition(gameSub, condition, (cpu) =>
      cpu.hooks.set(HUNTED, ({ r }) => {
        asked.push({ monster: r[A1]! & 0xffff, times: r[A2]! & 0xffff });
        r[2] = answer;
        return true;
      }),
    );
  if (!run(1) || run(0)) return null;
  const [first, second] = asked;
  return asked.length === 2 && first!.times === 1 && second!.monster === first!.monster
    ? first!.monster
    : null;
}

/** How many Alchemy combinations a condition wants known, or null for any other condition. */
export function alchemyOf(gameSub: OvlFile, condition: Call): number | null {
  const wanted: number[] = [];
  for (let known = 0; known <= RECIPE_COUNT; known++) {
    let alchemy = false;
    const met = runCondition(gameSub, condition, (cpu) =>
      cpu.hooks.set(RECIPES_KNOWN, ({ r }) => {
        alchemy = (r[A1]! & 0xff) === ALCHEMY_RECIPES;
        r[2] = known;
        return true;
      }),
    );
    if (!alchemy) return null;
    if (met) wanted.push(known);
  }
  return wanted.length === 1 && wanted[0]! > 0 ? wanted[0]! : null;
}

/** Memory with the overlays, a save object whose story step is 0, and a stack. */
function memoryOf(...overlays: OvlFile[]): Memory {
  const memory = new Memory();
  memory.add(THIS, new Uint8Array(0x100));
  memory.add(STACK, new Uint8Array(0x1000));
  for (const ovl of overlays) memory.add(ovl.loadBase, new Uint8Array(ovl.reader.buf));
  return memory;
}
const THIS = 0x08000000;
const STACK = 0x0bf00000;
/** A return address no code has. */
const RETURN = 0x04;

/** Whether a condition of `game_sub` is met, with the EBOOT's answers given by `hook`. */
function runCondition(gameSub: OvlFile, condition: Call, hook: (cpu: Cpu) => void): boolean {
  if (!gameSub.isOwnVaddr(condition.target)) return false;
  const cpu = new Cpu(memoryOf(gameSub));
  hook(cpu);
  cpu.r[4] = THIS;
  cpu.r[A1] = condition.a1 ?? 0;
  cpu.r[29] = STACK + 0xf00;
  cpu.r[31] = RETURN;
  cpu.run(condition.target, RETURN);
  return (cpu.r[2]! & 0xff) === 1;
}

/**
 * The actions a person goes through with only `cleared` quests cleared,
 * talked to until there is nothing new. Flags that no action of theirs sets
 * (having met them) count as set.
 */
function playCheck(
  lobbyTask: OvlFile,
  gameSub: OvlFile,
  check: number,
  cleared: ReadonlySet<number>,
): Set<number> {
  const actions = readCheck(lobbyTask, check).map((step) => step.action);
  const settable = new Set(actions.flatMap((action) => actionFlags(lobbyTask, action)));
  const flags = new Set<number>();
  const done = new Set<number>();
  const memory = memoryOf(lobbyTask, gameSub);
  // Each action can be reached once, then its flag is set.
  for (let i = 0; i <= actions.length; i++) {
    let started: number | null = null;
    const cpu = new Cpu(memory);
    cpu.hooks.set(QUEST_CLEARED, ({ r }) => {
      r[2] = cleared.has(r[A1]! & 0xffff) ? 1 : 0;
      return true;
    });
    cpu.hooks.set(TEST_FLAG, ({ r }) => {
      r[2] = !settable.has(r[A1]!) || flags.has(r[A1]!) ? 1 : 0;
      return true;
    });
    cpu.hooks.set(SET_FLAG, ({ r }) => {
      flags.add(r[A1]!);
      return true;
    });
    cpu.hooks.set(START_ACTION, ({ r }) => {
      started = r[A1]!;
      return true;
    });
    cpu.hooks.set(GIVE_ITEM, ({ r }) => {
      r[2] = 1;
      return true;
    });
    const call = (pc: number, stop: number) => {
      cpu.r[4] = THIS;
      cpu.r[18] = THIS;
      cpu.r[29] = STACK + 0xf00;
      cpu.r[31] = RETURN;
      cpu.run(pc, stop);
    };
    call(check, RETURN);
    if (started === null || done.has(started)) break;
    done.add(started);
    call(caseAddress(lobbyTask, started), ACTION_END);
  }
  return done;
}

/**
 * What a gift with two quest conditions wants: one of the two quests or
 * both, whichever playing the check through shows. Null when it is neither.
 */
function routesOf(
  lobbyTask: OvlFile,
  gameSub: OvlFile,
  check: number,
  action: number,
  quests: readonly [number, number],
): GiftCondition | null {
  const given = (...cleared: number[]) =>
    playCheck(lobbyTask, gameSub, check, new Set(cleared)).has(action);
  const [a, b] = quests;
  if (given() || !given(a, b)) return null;
  const either = [given(a), given(b)];
  const sorted = [a, b].sort((x, y) => x - y);
  if (either.every(Boolean)) return { quests: sorted, any: true };
  return either.some(Boolean) ? null : { quests: sorted };
}

/** What a step's action is for, or null when it isn't one of `GiftCondition`. */
function conditionOf(
  lobbyTask: OvlFile,
  gameSub: OvlFile,
  check: number,
  { action, calls }: CheckStep,
  flag: number,
): GiftCondition | null {
  const flags = calls.filter((c) => c.target === TEST_FLAG);
  const conditions = calls.filter((c) => c.target !== TEST_FLAG);
  // The last flag it tests is the one the gift sets: given once.
  if (flags.at(-1)?.a1 !== flag) return null;
  const [first, second] = conditions;
  if (conditions.length === 2) {
    const [a, b] = [questsOf(gameSub, first!), questsOf(gameSub, second!)];
    if (a?.length !== 1 || b?.length !== 1) return null;
    return routesOf(lobbyTask, gameSub, check, action, [a[0]!, b[0]!]);
  }
  if (conditions.length !== 1 || flags.length !== 1) return null;
  const quests = questsOf(gameSub, first!);
  if (quests) return { quests };
  const hunted = huntOf(gameSub, first!);
  if (hunted !== null) return { hunted };
  const recipes = alchemyOf(gameSub, first!);
  return recipes === null ? null : { alchemy_recipes: recipes };
}

/**
 * Every gift of `GIFT_GIVERS` with a `GiftCondition`, in each check's order.
 * Steps with other conditions (hunts with friends, every Guild quest cleared,
 * a transferred save) are left out.
 */
export function readGifts(lobbyTask: OvlFile, gameSub: OvlFile): Gift[] {
  const gifts: Gift[] = [];
  for (const { npc, check } of GIFT_GIVERS) {
    const steps = readCheck(lobbyTask, check);
    // A check can open with the flag for having met them, and an introduction without it.
    const opening = steps[0]?.calls;
    if (opening?.[0]?.target === TEST_FLAG && opening[1]?.target === JUST_TALK)
      opening.splice(0, 2);
    for (const step of steps) {
      const given = readAction(lobbyTask, step.action);
      if (!given) continue;
      const condition = conditionOf(lobbyTask, gameSub, check, step, given.flag);
      if (condition) gifts.push({ npc, item: given.item, amount: given.amount, ...condition });
    }
  }
  return gifts;
}

/**
 * Comrade Tickets, which your own Felyne Comrade gives you.
 *
 * - A Comrade's save record (save `+0x69BEC`, 13 of `0x70` bytes) has an ID
 *   at `+0x60` that starts with the ID of the hunter it first worked for,
 *   and a count at `+0x4A` of the quests it has gone on. The quest-end
 *   routine (EBOOT `0x088795F4`) adds 1 at `0x08879F60`, whatever the quest
 *   or its result, up to 255. The copy sent to another hunter starts at 0
 *   (`0x0889DD8C`), so it counts quests with the hunter who has it now.
 * - Guild Cards list their hunter's Comrades with that count and ID
 *   (`game_sub` `0x09C26698`). Storing a card calls EBOOT `0x0885128C`,
 *   which looks for a listed Comrade whose ID starts with your own hunter's
 *   and is also one of yours: a copy of your Comrade that they raised.
 * - The count picks a tier (`0x08851340` to `0x08851404`). The highest tier
 *   not given yet is marked as waiting in your Comrade's record (`+0x20`),
 *   and that Comrade gives its tickets when you talk to them (`lobby_task`
 *   `0x09A98078`). Each tier is given once for each Comrade, so a later card
 *   can still bring a lower one.
 *
 * The counts and amounts are constants in that code, copied here;
 * `checkComradeTickets` compares them with the disc.
 */
export const COMRADE_TICKET = {
  item: 918,
  tiers: [
    { quests: 5, amount: 1 },
    { quests: 15, amount: 2 },
    { quests: 30, amount: 2 },
    { quests: 50, amount: 3 },
  ],
} as const;

/** The instruction holding each tier's count (EBOOT, `slti v1, a1, n`) and amount (`lobby_task`, `addiu s5, zero, n`). */
const COMRADE_TIER_CODE = [
  { quests: 0x08851400, amount: 0x09a980a4 },
  { quests: 0x088513b4, amount: 0x09a98098 },
  { quests: 0x08851374, amount: 0x09a9808c },
  { quests: 0x08851340, amount: 0x09a98080 },
];
/** `addiu a1, zero, n` of the call that gives the ticket. */
const COMRADE_GIVE_CODE = 0x09a98110;

/** True if the disc's code has `COMRADE_TICKET`'s numbers. `ebootWord` reads a word of the EBOOT by vaddr. */
export function checkComradeTickets(
  lobbyTask: OvlFile,
  ebootWord: (vaddr: number) => number,
): boolean {
  const lobby = (vaddr: number) => codeAt(lobbyTask, vaddr, 1)[0];
  return (
    lobby(COMRADE_GIVE_CODE) === 0x24050000 + COMRADE_TICKET.item &&
    COMRADE_TIER_CODE.every(
      ({ quests, amount }, i) =>
        ebootWord(quests) === 0x28a30000 + COMRADE_TICKET.tiers[i]!.quests &&
        lobby(amount) === 0x24150000 + COMRADE_TICKET.tiers[i]!.amount,
    )
  );
}

/**
 * Starting a hunter from a Monster Hunter Freedom 2 save (`edit_task.ovl`
 * `0x09A63568`) copies the pouch (24 slots, `0x09A6379C`) and the Item Box
 * (800 slots, `0x09A64000`), amounts unchanged. `0x09A66368` turns each
 * slot's Freedom 2 item ID into this game's through a u16 table of 960.
 */
export const MHF2_ITEMS = 0x09a66de8;
export const MHF2_ITEM_COUNT = 960;

/**
 * Items only a Freedom 2 save brings: Normal Ticket, Hard Ticket and
 * DemonKingTicket (681, 682 and 704 there). Nothing on the disc gives one:
 * none is in a quest's rewards (Japan's Event Quests included), a monster's,
 * a shop, a gathering or farm table, a combination or a Veggie Elder trade,
 * and no code passes one to a give routine. The EBOOT and the overlays
 * (`lobby_task`, `game_task`, `game_sub`, `edit_task`, `arcade_task`,
 * `download_task`) have their IDs only in recipes, the trade that takes the
 * DemonKingTicket, and lists of every item.
 */
export const MHF2_ONLY: readonly number[] = [909, 910, 936];

/** This game's ID of each Freedom 2 item, by its ID there (0: none), or null if the table isn't one. */
export function readMhf2Items(editTask: OvlFile, itemCount: number): number[] | null {
  const at = editTask.vaddrToOffset(MHF2_ITEMS);
  if (at < 0 || at + MHF2_ITEM_COUNT * 2 > editTask.reader.length) return null;
  const ids = Array.from({ length: MHF2_ITEM_COUNT }, (_, i) => editTask.reader.u16(at + i * 2));
  const items = ids.filter((id) => id > 0);
  // The first slot is "no item", and no two items become one.
  if (ids[0] !== 0 || items.length < MHF2_ITEM_COUNT / 2) return null;
  if (items.some((id) => id >= itemCount) || new Set(items).size !== items.length) return null;
  return ids;
}
