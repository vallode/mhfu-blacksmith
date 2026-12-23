/**
 * Game hooks for blob code (see `docs/code-loader.md`): game calls pointed at
 * stubs in the blob (`assembleHooks`) that make the call, then run the blob's
 * `rf_hookN`. The blob is loaded at boot, before any of them can be made
 * (`code-loader.ts`); until a save is loaded no feature has registered for a
 * hook, so a stub makes the game's call alone. Blob features register for
 * them in C (`blob/rf.h`, `blob/runtime.c`).
 *
 * What the game does (found on the EU and JP discs):
 *
 * - `game_task.ovl` (quests) updates the HUD once a frame through an EBOOT
 *   function on the HUD object (EU 0x0883F270), from two places: its frame
 *   step, and the step it runs while paused. The HUD object is a global; it
 *   sits right after the save struct.
 * - That update draws the HUD in layers. The hunter's health and stamina
 *   gauges are one EBOOT function (EU 0x088405E4), called from one place
 *   (EU 0x0883FA68) only when the gauges show: not in cutscenes or when the
 *   HUD is hidden. The function returns at once when bit 1 of the HUD's
 *   `+0x1194` is set.
 * - The main loop reads the pad once a frame, before it runs the current
 *   task, with an EBOOT function on the pad object (EU 0x08868F50, from EU
 *   0x0888FD5C): the raw PSP buttons go to the object's first halfword, the
 *   stick to `+2` and `+4`, and what the game works out from the stick to
 *   the words after. It gets them from the system's controller read (its
 *   one call, padRead `+0x14`, into a `SceCtrlData` on its stack: buttons a
 *   u32 at `+4`, the stick bytes at `+8`, `+9`). When the game wants no input
 *   (shops, dialogues, menus) it sets the object's `+0x17`, and the function
 *   clears the first 16 bytes instead, so the hunter stands still.
 * - A completed quest's rewards are rolled into the save's reward box by an
 *   EBOOT function (EU 0x0886F894; see `poogie-luck.ts`), called once, from
 *   the EBOOT's quest results step (EU 0x08875284) that `game_task` runs
 *   before the reward screen. It ends by sorting the box.
 *
 * Hooks, by index (`rf_hookN`):
 *
 * 0. Quest frame: both `game_task` calls to the HUD update.
 * 1. HUD: the call to the gauge function. Blob code drawing here with the
 *    HUD's routines draws in the gauges' layer.
 * 2. Pad: the pad read's call to the controller read, once a frame in every
 *    task. Blob code gets the raw `SceCtrlData`, so it sees the buttons even
 *    while it keeps them from the game with the pad object's `+0x17`.
 * 3. Quest load (optional, `quests.unknown`): the two calls to the quest
 *    loader, below. The hook runs before and after the call with a
 *    `struct rf_load` (`blob/rf.h`); before, it may change the quest ID.
 * 4. Rewards: the call to the reward roll, once a completed quest, just
 *    after the box is filled and before the reward screen shows it.
 * 5. Pick (optional, `poogie.enabled`): not a call but the EBOOT's weighted
 *    picker itself (see `poogie-luck.ts`). Its first two words jump to a
 *    stub that tail-calls the blob's `rf_hook5` with the picker's own
 *    arguments when the blob defines one, and otherwise runs those two words
 *    and goes on with the game's picker.
 * 6. Quest card (optional, `quests.keyLabel`): `lobby_task`'s one call to
 *    the quest counter's card (see `key-quests.ts`), every frame the card
 *    shows. The hook gets the counter object.
 * 7. Hit (optional, `hud.damageNumbers`): a call in the monster
 *    hit function, below, just after it adds a hit's damage to the part's
 *    damage for the frame. The hook gets a `struct rf_hit` (`blob/rf.h`).
 *    With it goes hook 16, on the call where the function asks whether another
 *    console runs the monster and, if so, stops before the damage.
 * 8. Menu (optional, Whetstone's settings): three calls in the quest START
 *    menu (below), so its unused last entry becomes Whetstone's. The hook
 *    gets a `struct rf_menu` (`blob/rf.h`).
 *
 * The quest loader (EU 0x08870AEC) is `(quest, u16 id, buf)`, a two-step
 * state machine the caller runs every frame until it returns 1: step 0
 * (`quest+0x716`) maps the ID to its DATA.BIN file and, unless `quest+0x714`
 * says that file is already loaded, starts reading it; step 1 waits, then
 * decrypts the quest into `buf` (0 is a default buffer, EU 0x08A5C440).
 * `lobby_task` calls it once (accepting a quest), and `game_task` once
 * (departing on it, with the default buffer).
 *
 * `game_sub.ovl` (quests) works out a hit on a monster in one function (EU
 * 0x09C43458), EABI `(attack, hunter, monster, ?, hitbox, position)`: it
 * keeps the attack in `$s5`, the hunter in `$s4`, the monster in `$s3`, the
 * hitbox in `$s2` and its hitzone row in `$s0`, adds the element's share
 * (a float in `$f26`) to the raw damage, and with the sum in `$s1` adds it to
 * the monster's part damage (`+0x3B8`, s16 per hitbox part & 7). Its next
 * call, delay slot after that store, is the status buildup `(monster,
 * attack)`; hook 7 takes that call, so every register above is still the hit
 * function's.
 *
 * The quest START menu is EBOOT code on the HUD object (EU 0x09A04BA0). It
 * has 12 entries on two pages of six; the last is a placeholder, its label
 * "--------" (message table 1, string 120), always greyed out, and choosing
 * it is refused. Hook 8 takes three calls, each the only call of its
 * function:
 *
 * - The list draw (EU 0x08818C94) gets each row's label with
 *   `jal msg1(obj, id)` (game_task), the IDs from a u16 table in the EBOOT
 *   (EU 0x089B54E0), with `$s0` pointing at the row's colour byte. For the
 *   placeholder's ID the stub dispatches `RF_MENU_LABEL`; when the blob
 *   gives a label, it returns that and clears the row's grey.
 * - The list's ×: `jal select(hud, cursor)` (EU 0x08849120), 0 to open the
 *   entry, else refused with a buzz. For the last entry the stub dispatches
 *   `RF_MENU_SELECT`, whose result (-1 unless the blob takes it) it returns.
 * - While an entry runs, `jal run(hud, cursor, buttons)` (EU 0x08849214)
 *   every frame, with the buttons pressed or auto-repeated: its result's 8
 *   closes the menu, 0x2000 goes back to the list (Options returns
 *   `buttons & 0x2008`). For the last entry the stub dispatches
 *   `RF_MENU_RUN` and returns its result.
 *
 * 9. Draw (with the camera, `ratio.ts`): not a call but the first two words
 *    of the routine that links each flat draw into the display list. An
 *    entry hook (`EntryHook`): they jump to a stub that calls the blob's
 *    `rf_hook9` with the routine's arguments, then runs those words.
 * 10. Project (with hook 9): the `jr $ra` of the world-to-screen
 *    projection, the same way; `rf_hook10` gets the camera, the point and
 *    (in $a3) where the projection returns to.
 *
 * Other calls can go through the same stub (`calls`), as sites from 8 on
 * (`CALL_SITE`): the reward screen's label getter (`send-all.ts`), the
 * follow camera's yaw read (`target-camera.ts`) and, in `lobby_task`, the box
 * picker's grid (`improve-pips.ts`).
 *
 * A stub saves the call's arguments' first register and its result, so the
 * hook gets the HUD object (the `SceCtrlData` for hook 2, the results step's
 * object for hook 4) in `$a0` and the
 * caller its `$v0`. Everything is
 * found by code signatures, which match the EU and JP (FUC) discs.
 */
import { HEADER } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import { QUEST_REWARD_SIGNATURE } from "./poogie-luck.js";
import {
  ADDIU,
  Assembler,
  ANDI,
  BEQ,
  JALR,
  JR,
  LUI,
  LW,
  R,
  RA,
  S,
  SLL,
  SP,
  SW,
  codeSegment,
  findUnique,
  functionStart,
  hi16,
  hiLo,
  jalsTo,
  jalTo,
  jTo,
  jumpTarget,
  maskImmediates,
  type Segment,
  word,
  segmentWords,
  segmentOffset,
} from "./mips.js";

export const HOOK = {
  questFrame: 0,
  hud: 1,
  pad: 2,
  questLoad: 3,
  rewards: 4,
  pick: 5,
  questCard: 6,
  hit: 7,
  menu: 8,
  draw: 9,
  project: 10,
  flash: 11,
  icon: 12,
  heal: 13,
  wardrobePlayers: 14,
  wardrobeSave: 15,
  hitElsewhere: 16,
} as const;

/**
 * A hook on a place in the EBOOT that isn't a call: `words` of its code at
 * `site` jump to a stub (then nops), and `resume` is the code that does
 * what they did and goes on, run by the stub after the blob's
 * `rf_hook<hook>` (with the game's $a0-$a3). With
 * `caller`, the blob gets the game's $ra in place of $a3.
 */
export interface EntryHook {
  hook: number;
  site: number;
  words: 1 | 2;
  resume: readonly number[];
  caller?: boolean;
  /**
   * The blob's hook gets a pointer in `$a0` to the routine's registers saved
   * by the stub, as `u32[10]`: `$a0`-`$a3`, `$v0`, `$ra`, `$t0`-`$t3`; for a
   * routine of more than four arguments.
   */
  regs?: boolean;
}

/** `struct rf_menu`'s phase (`blob/rf.h`). */
export const MENU_PHASE = { label: 0, select: 1, run: 2, draw: 3 } as const;
/**
 * Other game calls hook 8's stub takes (`assembleHooks`' `calls`), by the
 * `site` it gives them: the first is 8, after both menus' four.
 */
export const CALL_SITE = { rewardLabel: 8 } as const;
export const FIRST_CALL_SITE = 8;
/** A call site no call has, for a feature whose call didn't go in. */
export const NO_SITE = 0xffff;

/** A call of the game's that goes through hook 8 (`blob/rf.h`'s `rf_hook8`). */
export interface LoaderCall extends HookCall {
  /** The extern given the call's number (`rf_menu`'s `site`), for blob code that tells it by that. */
  site?: string;
  /**
   * Under `share: "address"`, given the earlier call's number as its `site`
   * all the same, where it would be left unset: for a call two features
   * share (Hunter marks' and Signal bars' quest name plate icon).
   */
  siteWhenShared?: boolean;
}

/**
 * Some of hook 8's calls, as one feature or track brings them. `numberCalls`
 * numbers a list of groups in its order: that order is on the disc, and blob
 * code that knows a call by its site depends on it.
 */
export interface CallGroup {
  /** Its calls, in order: each call's `site` extern gets the call's number. */
  calls: readonly LoaderCall[];
  /** An extern given the first call's number, or `NO_SITE` when the group has no calls. */
  site?: string;
  /**
   * Whether a call that an earlier one already took is shared rather than
   * hooked again: when it's at the same address in the same `file` (the
   * EBOOT or an overlay), given that one's number; or at the same `address`
   * in any file, its site then left unset, as the START menu features' calls
   * always were (Weapon names' `rf_history_site`, a weak extern, stays 0 where
   * Favorites takes its call first). Left out, each of its calls is hooked.
   */
  share?: "address" | "file";
}

/** A group whose first call's number is `site` (`NO_SITE` when it has none). */
export const callTrack = (site: string, calls: readonly LoaderCall[]): CallGroup => ({
  calls,
  site,
});

/**
 * Hook 8's calls for `assembleHooks`, from `groups` in their order (each
 * call's number is `FIRST_CALL_SITE` plus its place), and the site externs
 * the groups name.
 */
export function numberCalls(groups: readonly CallGroup[]): {
  calls: LoaderCall[];
  sites: Record<string, number>;
} {
  const calls: LoaderCall[] = [];
  const sites: Record<string, number> = {};
  for (const group of groups) {
    const numbers = group.calls.map((call): number | undefined => {
      const { share } = group;
      const k = !share
        ? -1
        : calls.findIndex(
            (other) =>
              other.call === call.call &&
              (share === "address" || other.overlay?.index === call.overlay?.index),
          );
      if (k < 0) return FIRST_CALL_SITE + calls.push(call) - 1;
      return share === "address" && !call.siteWhenShared ? undefined : FIRST_CALL_SITE + k;
    });
    if (group.site) sites[group.site] = numbers[0] ?? NO_SITE;
    group.calls.forEach((call, k) => {
      if (call.site && numbers[k] !== undefined) sites[call.site] = numbers[k];
    });
  }
  return { calls, sites };
}

/** The game's picker (hook 5): its address and its first two words, which the stub runs instead. */
export interface PickSite {
  picker: number;
  prologue: readonly [number, number];
}

/** `struct rf_load`'s phase (`blob/rf.h`). */
export const QUEST_LOAD_PHASE = { accept: 0, depart: 1, after: 2 } as const;

/** The HUD update (EU 0x0883F270), masked (see `maskWord`). */
export const HUD_UPDATE_SIGNATURE = [
  0x27bdffe0, 0xafbf0000, 0xafb10000, 0xafb00000, 0x3c030000, 0x8c630000, 0x8c630000, 0x14600184,
  0x00808821, 0x3c020000, 0x8c440000, 0x0c000000, 0x24050000, 0x304300ff,
];
/**
 * The health and stamina gauges (EU 0x088405E4): it returns at once when
 * `lw $v1, 0x1194($a0)` has bit 1 set.
 */
export const GAUGES_SIGNATURE = [
  0x27bdffd0, 0xafbf0000, 0xafb20000, 0xafb10000, 0xafb00000, 0x8c830000, 0x30630002, 0x14600169,
  0x00809021, 0x3c020000, 0x3442c010, 0xafa20000, 0x3c020000, 0x3442f000, 0xafa20000, 0x3c020000,
  0x8c420000, 0x8c440000, 0x8c990000, 0x8f390000, 0x0320f809, 0x8e510000, 0x9043003c, 0x24020000,
];

/** The pad read (EU 0x08868F50), masked: it reads the pad and checks the object's `+0x17`. */
/** padRead's call to the controller read (`jal`; `li $a1, 1`), from its start. */
const CTRL_READ_CALL = 0x14;
export const PAD_READ_SIGNATURE = [
  0x27bdffd0, 0xafbf0000, 0xafb00000, 0x00808021, 0x27a40020, 0x0c000000, 0x24050000, 0x58400010,
  0x92030017, 0x8fa40000, 0x3c030000, 0x00831824,
];
/** The quest loader (EU 0x08870AEC), masked: it starts with `lbu $v0, 0x716($a0)`. */
export const QUEST_LOADER_SIGNATURE = [
  0x27bdfff0, 0xafbf0000, 0xafb20000, 0xafb10000, 0xafb00000, 0x90820716, 0x24030000, 0x00c08821,
  0x00809021, 0x10430065, 0x00008021, 0x50400003, 0x30a2ffff, 0x1000007d, 0x02001021, 0x34010000,
  0x0041082a, 0x50200078, 0x307000ff, 0x28412710,
];
/** Loader words that pin the quest object's fields (`lhu`/`sh` of 0x714, `sb $zero` of 0x716). */
const QUEST_LOADER_WORDS = [
  [0x12c, 0x96430714],
  [0x1a8, 0xa6510714],
  [0x220, 0xa2400716],
] as const;
/** `lui $s1` / `addiu $s1` of the default buffer, in the loader. */
const DEFAULT_BUFFER_WORDS = [0x1e4, 0x1e8] as const;

/**
 * The hit function where it adds the damage to the part's (EU 0x09C44C14),
 * masked: `lh $v0, 6($s2)` (the hitbox's part), the part's `+0x3B8`, `addu
 * $v0, $v0, $s1`, then `jal` the status buildup with `sh` in its delay slot.
 */
export const HIT_SITE_SIGNATURE = [
  0x86420006, 0x02602021, 0x02a02821, 0x30420007, 0x00021040, 0x00531821, 0x846203b8, 0x00511021,
  0x0c000000, 0xa46203b8, 0x92a2000f,
];
/** The `jal` in `HIT_SITE_SIGNATURE`. */
const HIT_CALL = 0x20;
/**
 * The hit function where it asks whether another console runs the monster
 * (EU 0x09C447CC), masked: `move $a0, $s3; jal; nop; andi $a0, $v0, 0xff;
 * addiu $v1, $zero, 1; bnel $a0, $v1`, on to the damage when it doesn't.
 */
export const ELSEWHERE_SIGNATURE = [
  0x02602021, 0x0c000000, 0x00000000, 0x304400ff, 0x24030000, 0x54830034, 0x92a3001e, 0xae750000,
];
/** The `jal` in `ELSEWHERE_SIGNATURE`. */
const ELSEWHERE_CALL = 0x4;
/**
 * The element's share added to the raw damage (EU 0x09C44A4C): `trunc.w.s
 * $f0, $f26; andi $v1, $fp, 0xff; mfc1 $a0, $f0; addu $a0, $s1, $a0`.
 */
export const ELEMENT_ADD_SIGNATURE = [0x4600d00d, 0x33c300ff, 0x44040000, 0x02242021];

/** `mfc1 $rt, $fs`, with rt and fs zero. */
const MFC1 = 0x44000000;
const isJalTo = (w: number, pc: number, target: number) =>
  w >>> 26 === 0x03 && jumpTarget(w, pc) === target;

/**
 * The pad hook's sites (hook 2) alone: all a blob needs when it only counts
 * frames or reads the pad, like Poogie's luck, so it doesn't depend on the
 * HUD and reward code matching too.
 */
export interface PadSites {
  segment: Segment;
  padRead: number;
  /** The controller read padRead calls, and that call's vaddr (padRead `+0x14`). */
  ctrlRead: number;
  ctrl: number;
}

export interface HookSites extends PadSites {
  hudUpdate: number;
  gauges: number;
  /** File offsets in `game_task.ovl` of its `jal hudUpdate`s. */
  questFrame: number[];
  /** ELF offset of the EBOOT's `jal gauges`. */
  hud: number;
  /** The main loop's `jal padRead`, a vaddr: `lui; jal; lw $a0` (the pad object's global). */
  pad: number;
  /** The quest reward roll, and the vaddr of its one call. */
  rewardRoll: number;
  rewards: number;
}

export interface QuestLoadSites {
  loader: number;
  /** Where the loader decrypts with `buf` 0. */
  defaultBuffer: number;
  /** File offsets of the `jal loader` in `lobby_task.ovl` and `game_task.ovl`. */
  lobby: number;
  game: number;
}

/** The quest loader and its two calls (hook 3), or why they can't be found. */
export function findQuestLoadSites(
  vanillaEboot: Buffer,
  segment: Segment,
  lobbyTask: Buffer,
  lobbyTaskBase: number,
  gameTask: Buffer,
  gameTaskBase: number,
): QuestLoadSites | string {
  const [loader] = findUnique(vanillaEboot, segment, [QUEST_LOADER_SIGNATURE]);
  if (loader == null) return "this EBOOT's quest loader doesn't match";
  const at = segment.offset + (loader - segment.vaddr);
  if (QUEST_LOADER_WORDS.some(([offset, w]) => word(vanillaEboot, at + offset) !== w)) {
    return "this EBOOT's quest loader doesn't match";
  }
  const [lui, addiu] = DEFAULT_BUFFER_WORDS.map((offset) => word(vanillaEboot, at + offset));
  if (lui! >>> 16 !== 0x3c11 || addiu! >>> 16 !== 0x2631) {
    return "this EBOOT's quest loader doesn't match";
  }
  const lobby = jalsTo(
    lobbyTask,
    { offset: 0, vaddr: lobbyTaskBase, size: lobbyTask.length },
    loader,
  );
  const game = jalsTo(gameTask, { offset: 0, vaddr: gameTaskBase, size: gameTask.length }, loader);
  if (lobby.length !== 1 || game.length !== 1) return "this game's quest loading calls don't match";
  return {
    loader,
    defaultBuffer: hiLo(lui!, addiu!),
    lobby: lobby[0]! - lobbyTaskBase,
    game: game[0]! - gameTaskBase,
  };
}

/** The pad hook's site (hook 2), or why it can't be found. */
export function findPadSites(vanillaEboot: Buffer): PadSites | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [padRead] = findUnique(vanillaEboot, segment, [PAD_READ_SIGNATURE]);
  if (padRead == null) return "this EBOOT's pad code doesn't match";
  const ctrl = padRead + CTRL_READ_CALL;
  const ctrlCall = word(vanillaEboot, segment.offset + (ctrl - segment.vaddr));
  if (ctrlCall >>> 26 !== 0x03) return "this EBOOT's pad code doesn't match";
  return { segment, padRead, ctrlRead: jumpTarget(ctrlCall, ctrl), ctrl };
}

export interface HitSite {
  /** File offset in `game_sub.ovl` of the hit function's `jal` (hook 7). */
  call: number;
  /** The status buildup it calls. */
  target: number;
  /**
   * Its call that asks whether another console runs the monster (hook 16),
   * and that check; left out where it isn't found.
   */
  elsewhere?: { call: number; target: number };
}

/** The hit function's call for hook 7, or why it can't be found. */
export function findHitSite(gameSub: Buffer, gameSubBase: number): HitSite | string {
  const segment = { offset: 0, vaddr: gameSubBase, size: gameSub.length & ~3 };
  const [site, element, asks] = findUnique(gameSub, segment, [
    HIT_SITE_SIGNATURE,
    ELEMENT_ADD_SIGNATURE,
    ELSEWHERE_SIGNATURE,
  ]);
  // The element is added shortly before, in the same function.
  if (site == null || element == null || element > site || site - element > 0x400) {
    return "this game's monster hit code doesn't match";
  }
  const call = site - gameSubBase + HIT_CALL;
  const target = jumpTarget(word(gameSub, call), gameSubBase + call);
  // Asked shortly before the element's add, in the same function.
  if (asks == null || asks > element || element - asks > 0x400) return { call, target };
  const at = asks - gameSubBase + ELSEWHERE_CALL;
  const elsewhere = { call: at, target: jumpTarget(word(gameSub, at), gameSubBase + at) };
  return { call, target, elsewhere };
}

/**
 * The quest START menu's row loop (EU 0x08818EF0), immediates masked: `lui;
 * addiu` the label ID table, then per row `lhu $a1` its ID, `jal msg1` with
 * the message object loaded in the delay slot, and `print` the row in its
 * colour (`lb $a3, 0($s0)`).
 */
export const MENU_LABEL_SIGNATURE = [
  0x3c020000, 0x00101840, 0x24420000, 0x87b30000, 0x00009021, 0x00438821, 0x27b00000, 0x3c020000,
  0x96250000, 0x0c000000, 0x8c440000, 0x3c030000, 0x87a50000, 0x8c640000, 0x82070000, 0x02603021,
  0x0c000000, 0x00404021, 0x87a40000, 0x26520000, 0x2a430000, 0x02642021, 0x26310000, 0x26100000,
  0x14600000, 0x7c049e20,
];
/** The menu input's ×: `andi 0x4000; beqzl; andi 0x2008; lbu $a1, cursor; jal select; move $a0`. */
export const MENU_SELECT_SIGNATURE = [
  0x32030000, 0x50600000, 0x32030000, 0x92250000, 0x0c000000, 0x02202021, 0x54400000, 0xafa00000,
  0x92230000, 0x3c020000, 0x00002821, 0x24630000,
];
/** The menu input, an entry running: `lbu $a1, cursor; jal run; move $a2, buttons`, then its flags. */
export const MENU_RUN_SIGNATURE = [
  0x92250000, 0x0c000000, 0x02003021, 0x30440000, 0x30830000, 0x50600000, 0x30830000, 0x0c000000,
  0x02202021, 0xafa00000, 0x3c020000,
];
/** The HUD update's layer draws (EU 0x0883F830): the menu's layer 10 is `jal` at +0x24, `move $a0, hud`. */
export const MENU_DRAW_SIGNATURE = [
  0x0c000000, 0x00000000, 0x02202021, 0x0c000000, 0x00000000, 0x0c000000, 0x02202021, 0x0c000000,
  0x02202021, 0x0c000000, 0x02202021, 0x0c000000, 0x02202021, 0x3c020000, 0x0c000000, 0x8c440000,
];
/**
 * The village START menu's list draw (EU 0x08834978): seven rows' colours
 * cleared, then on the first page `lui $s2` (+0x2C) and `addiu $s2` (+0x48)
 * its label ID table, a u16 per entry, in `lobby_task`.
 */
export const VILLAGE_LIST_SIGNATURE = [
  0x32220000, 0xa3a00000, 0xa3a00000, 0xa3a00000, 0xa3a00000, 0xa3a00000, 0xa3a00000, 0x14400000,
  0xa3a00000, 0x3c020000, 0x8c430000, 0x3c120000, 0x3c020000, 0x00621021, 0x8c420000, 0x30420000,
  0x0002102b, 0x14400000, 0x26520000,
];
/** Its row loop (EU 0x08834A8C): `lhu $a1, 0($s2)`, `jal` lobby_task's getter at +0x10, the row's colour at `$s0`. */
export const VILLAGE_LABEL_SIGNATURE = [
  0x00008821, 0x27b00000, 0x3c020000, 0x96450000, 0x0c000000, 0x8c440000, 0x97a40000, 0x3c080000,
  0x97aa0000, 0x02240018, 0x3c030000, 0x87a50000, 0x82070000, 0x00404821, 0x00003012, 0x01461021,
  0x8c640000, 0x25080000, 0x0c000000, 0x7c023620, 0x26310000, 0x2a230000, 0x26520000, 0x14600000,
  0x26100000,
];
/** The village menu input's × (EU 0x08834B6C): `jal select` at +0x18, `move $a0, hud`. */
export const VILLAGE_SELECT_SIGNATURE = [
  0x92040000, 0x32430000, 0x30620000, 0x10400000, 0xa6240000, 0x92050000, 0x0c000000, 0x02202021,
  0x54400000, 0xafa00000, 0x92030000,
];
/** The village menu input, an entry running (EU 0x08834C4C): `jal run; move $a2, buttons`. */
export const VILLAGE_RUN_SIGNATURE = [
  0x0c000000, 0x02403021, 0x30430000, 0x8e220000, 0x14400000, 0x00000000, 0x30630000, 0x30620000,
];
/** The village HUD's layer 10 (EU 0x08834694): the menu's draw, `jal` at +0x2C, `move $a0, hud`. */
export const VILLAGE_DRAW_SIGNATURE = [
  0x92030000, 0x50600000, 0x3c030000, 0x0c000000, 0x02002021, 0x10000000, 0x8fbf0000, 0x8c630000,
  0x90630000, 0x10600000, 0x00000000, 0x0c000000, 0x02002021,
];

/** Which START menu (`struct rf_menu`'s `menu`, `blob/rf.h`). */
export const MENU = { quest: 0, village: 1 } as const;
/** Each menu's entries; the last is a placeholder Whetstone takes. */
export const MENU_ENTRIES = { quest: 12, village: 14 } as const;
/** `sltiu` of select's (quest) or run's (village) jump table, from the function's start. */
const MENU_BOUNDS = {
  quest: [0x8, 0x2c61000c],
  village: [0x10, 0x2c41000d],
} as const;

/** A call a hook stub replaces: the `jal`'s vaddr and what it calls. */
export interface HookCall {
  call: number;
  target: number;
  /** The overlay the call is in, when it isn't the EBOOT's (its `call` an address in it). */
  overlay?: LoadedOverlay;
}

/** One START menu's calls for hook 8. */
export interface MenuSites {
  /** `MENU`. */
  menu: number;
  /** Whetstone's entry: the placeholder's index. */
  entry: number;
  /**
   * The row label getter's call, and what names the placeholder's row: the
   * quest's label ID (`$a1`), the village's ID's address (`$s2`).
   */
  label: HookCall;
  placeholder: number;
  /** The quest's Abandon Quest's label ID, the row before. */
  abandon?: number;
  /** The quest's Combine's label ID, its second row. */
  combine?: number;
  select: HookCall;
  run: HookCall;
  /** The menu's layer draw, which draws nothing for the placeholder. */
  draw: HookCall;
  /** Confirm button mask for this disc (0x4000 × on EU/US, 0x2000 ○ on JP). */
  confirm?: number;
}

/** Both START menus' calls for hook 8, or why they can't be found. */
export function findMenuSites(vanillaEboot: Buffer, segment: Segment): MenuSites[] | string {
  const at = segmentWords(vanillaEboot, segment);
  const inSegment = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size;
  const found = findUnique(
    vanillaEboot,
    segment,
    [
      MENU_LABEL_SIGNATURE,
      MENU_SELECT_SIGNATURE,
      MENU_RUN_SIGNATURE,
      MENU_DRAW_SIGNATURE,
      VILLAGE_LIST_SIGNATURE,
      VILLAGE_LABEL_SIGNATURE,
      VILLAGE_SELECT_SIGNATURE,
      VILLAGE_RUN_SIGNATURE,
      VILLAGE_DRAW_SIGNATURE,
    ],
    maskImmediates,
  );
  if (found.some((f) => f == null)) return "this EBOOT's START menus don't match";
  const [loop, select, run, draw, vList, vLoop, vSelect, vRun, vDraw] = found as number[];
  const call = (vaddr: number): HookCall => ({ call: vaddr, target: jumpTarget(at(vaddr), vaddr) });
  const bounded = (fn: number, [offset, w]: readonly [number, number]) =>
    inSegment(fn + offset) && at(fn + offset) === w;
  const quest = {
    menu: MENU.quest,
    entry: MENU_ENTRIES.quest - 1,
    label: call(loop! + 0x24),
    select: call(select! + 0x10),
    run: call(run! + 0x4),
    draw: call(draw! + 0x24),
  };
  const village = {
    menu: MENU.village,
    entry: MENU_ENTRIES.village - 1,
    label: call(vLoop! + 0x10),
    select: call(vSelect! + 0x18),
    run: call(vRun!),
    draw: call(vDraw! + 0x2c),
  };
  if (
    !bounded(quest.select.target, MENU_BOUNDS.quest) ||
    !bounded(village.run.target, MENU_BOUNDS.village)
  ) {
    return "this EBOOT's START menus don't have the entries Whetstone expects";
  }
  // The quest's placeholder by its label ID ($a1), read from the EBOOT's table.
  const ids = hiLo(at(loop!), at(loop! + 8));
  const last = ids + quest.entry * 2;
  if (!inSegment(last & ~3)) return "this EBOOT's START menu labels weren't found";
  const id = vanillaEboot.readUInt16LE(segment.offset + (last - segment.vaddr));
  const abandon = vanillaEboot.readUInt16LE(segment.offset + (last - 2 - segment.vaddr));
  const combine = vanillaEboot.readUInt16LE(segment.offset + (ids + 2 - segment.vaddr));
  // The village's by where its ID is ($s2), in lobby_task's table.
  const villageIds = hiLo(at(vList! + 0x2c), at(vList! + 0x48));
  // Village menu select checks `andi v0, v1, confirm` at vSelect + 8 (0x4000 EU/US, 0x2000 JP).
  const confirm = at(vSelect! + 8) & 0xffff;
  const confirmMask = confirm === 0x2000 || confirm === 0x4000 ? confirm : undefined;
  return [
    {
      ...quest,
      placeholder: id,
      abandon,
      combine,
      ...(confirmMask !== undefined && { confirm: confirmMask }),
    },
    {
      ...village,
      placeholder: villageIds + village.entry * 2,
      ...(confirmMask !== undefined && { confirm: confirmMask }),
    },
  ];
}

/** The hooks' call sites, or why they can't be found. */
export function findHookSites(
  vanillaEboot: Buffer,
  gameTask: Buffer,
  gameTaskBase: number,
): HookSites | string {
  const padSites = findPadSites(vanillaEboot);
  if (typeof padSites === "string") return padSites;
  const { segment, padRead } = padSites;
  const [hudUpdate, gauges, rewardWalk] = findUnique(vanillaEboot, segment, [
    HUD_UPDATE_SIGNATURE,
    GAUGES_SIGNATURE,
    QUEST_REWARD_SIGNATURE,
  ]);
  if (hudUpdate == null || gauges == null) return "this EBOOT's HUD code doesn't match";
  const rewardRoll = rewardWalk == null ? null : functionStart(vanillaEboot, segment, rewardWalk);
  if (rewardRoll == null) return "this EBOOT's quest reward code doesn't match";
  const offsetOf = segmentOffset(segment);
  if (word(vanillaEboot, offsetOf(gauges) + 0x14) !== 0x8c831194) {
    return "this EBOOT's HUD code doesn't match";
  }

  const hud: number[] = [];
  const pad: number[] = [];
  const rewards: number[] = [];
  for (let at = segment.offset; at + 4 <= segment.offset + segment.size; at += 4) {
    const vaddr = segment.vaddr + (at - segment.offset);
    if (isJalTo(word(vanillaEboot, at), vaddr, gauges)) hud.push(at);
    if (isJalTo(word(vanillaEboot, at), vaddr, rewardRoll)) rewards.push(vaddr);
    if (
      isJalTo(word(vanillaEboot, at), vaddr, padRead) &&
      word(vanillaEboot, at - 4) >>> 26 === 0x0f &&
      word(vanillaEboot, at + 4) >>> 21 === ((0x23 << 5) | 2) // lw $a0, lo($v0)
    ) {
      pad.push(vaddr);
    }
  }
  const questFrame = jalsTo(
    gameTask,
    { offset: 0, vaddr: gameTaskBase, size: gameTask.length },
    hudUpdate,
  ).map((vaddr) => vaddr - gameTaskBase);
  if (hud.length !== 1 || questFrame.length !== 2) return "this game's HUD calls don't match";
  if (pad.length !== 1) return "this EBOOT's main loop doesn't match";
  if (rewards.length !== 1) return "this EBOOT's quest reward code doesn't match";
  return {
    ...padSites,
    hudUpdate,
    gauges,
    questFrame,
    hud: hud[0]!,
    pad: pad[0]!,
    rewardRoll,
    rewards: rewards[0]!,
  };
}

/** Where each call a hook takes enters the hook code. */
export interface HookEntries {
  /** `originals`' stubs, in order. */
  stubs: number[];
  questLoad?: { accept: number; depart: number };
  hit?: number;
  hitElsewhere?: number;
  menus: MenuStubs[];
  /** Each of `calls`' entry. */
  calls: number[];
  /** The picker's entry (hook 5), which its first word jumps to. */
  pick?: number;
  /** Each of `entryHooks`' entry. */
  entryHooks: number[];
}

/**
 * The hook code at `at`: `dispatch(arg, hook)` jumps to the blob's
 * `rf_hookN` when it defines one; then a stub
 * per hook that makes the game's call and dispatches. `questLoader` and
 * `hit` (the status buildup the hit site calls) add hooks 3 and 7,
 * `elsewhere` (the hit site's check of who runs the monster) hook 16, `menus`
 * and `calls` hook 8, and `entryHooks` their own. The code loader links it into the blob.
 */
export function assembleHooks(
  at: number,
  blob: number,
  originals: readonly { hook: number; target: number }[],
  questLoader?: number,
  hit?: number,
  menus: readonly MenuSites[] = [],
  calls: readonly HookCall[] = [],
  pick?: PickSite,
  entryHooks: readonly EntryHook[] = [],
  elsewhere?: number,
): HookEntries & { code: number[] } {
  const a = new Assembler();
  const { zero, v0, a0, a1, a2, t0, t3, t4, t9 } = R;
  const nop = () => a.emit(0);

  for (const [k, { hook, target }] of originals.entries()) {
    // A 32-byte frame: sp+0..15 stay free for the O32 blob code it reaches.
    a.label(`stub${k}`);
    a.i(ADDIU, SP, SP, -32);
    a.i(SW, SP, RA, 24);
    a.jal(target);
    a.i(SW, SP, a0, 16);
    a.i(SW, SP, v0, 20);
    a.i(LW, SP, a0, 16);
    a.jalLabel("dispatch");
    a.i(ADDIU, zero, a1, hook);
    a.i(LW, SP, v0, 20);
    a.i(LW, SP, RA, 24);
    a.r(RA, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, 32);
  }

  if (questLoader !== undefined) {
    // The quest loader's calls: `struct rf_load` at sp+16 (quest, id, buf,
    // result, phase), dispatched before the call, which reloads its
    // arguments from it, and after. $t4 carries the phase in.
    const load = { quest: 16, id: 20, buf: 24, result: 28, phase: 32, ra: 40, size: 48 } as const;
    a.label("acceptLoad");
    a.branch(BEQ, zero, zero, "questLoad");
    a.i(ADDIU, zero, t4, QUEST_LOAD_PHASE.accept);
    a.label("departLoad");
    a.i(ADDIU, zero, t4, QUEST_LOAD_PHASE.depart);
    a.label("questLoad");
    a.i(ADDIU, SP, SP, -load.size);
    a.i(SW, SP, RA, load.ra);
    a.i(SW, SP, a0, load.quest);
    a.i(SW, SP, a1, load.id);
    a.i(SW, SP, a2, load.buf);
    a.i(SW, SP, zero, load.result);
    a.i(SW, SP, t4, load.phase);
    a.i(ADDIU, SP, a0, load.quest);
    a.jalLabel("dispatch");
    a.i(ADDIU, zero, a1, HOOK.questLoad);
    a.i(LW, SP, a0, load.quest);
    a.i(LW, SP, a1, load.id);
    a.jal(questLoader);
    a.i(LW, SP, a2, load.buf);
    a.i(SW, SP, v0, load.result);
    a.i(ADDIU, zero, t4, QUEST_LOAD_PHASE.after);
    a.i(SW, SP, t4, load.phase);
    a.i(ADDIU, SP, a0, load.quest);
    a.jalLabel("dispatch");
    a.i(ADDIU, zero, a1, HOOK.questLoad);
    a.i(LW, SP, v0, load.result);
    a.i(LW, SP, RA, load.ra);
    a.r(RA, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, load.size);
  }

  if (hit !== undefined) {
    // The hit: `struct rf_hit` at sp+16 from the hit function's registers
    // (monster, attack, hunter, hitbox, zone, damage, element, $s6) and
    // room for `added`, which the runtime sets, dispatched before the status
    // buildup call it replaces.
    const frame = { hit: 16, ra: 52, a0: 56, a1: 60, size: 64 } as const;
    const [s0, s1, s2, s3, s4, s5] = S;
    a.label("hit");
    a.i(ADDIU, SP, SP, -frame.size);
    a.i(SW, SP, RA, frame.ra);
    a.i(SW, SP, a0, frame.a0);
    a.i(SW, SP, a1, frame.a1);
    for (const [k, reg] of [s3, s5, s4, s2, s0, s1].entries()) a.i(SW, SP, reg, frame.hit + k * 4);
    a.emit(MFC1 | (t0 << 16) | (26 << 11)); // mfc1 $t0, $f26
    a.i(SW, SP, t0, frame.hit + 24);
    a.i(SW, SP, 22, frame.hit + 28); // $s6
    a.i(ADDIU, SP, a0, frame.hit);
    a.jalLabel("dispatch");
    a.i(ADDIU, zero, a1, HOOK.hit);
    a.i(LW, SP, a0, frame.a0);
    a.jal(hit);
    a.i(LW, SP, a1, frame.a1);
    a.i(LW, SP, RA, frame.ra);
    a.r(RA, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, frame.size);
  }

  if (elsewhere !== undefined) {
    // A hit on a monster another console runs: `struct rf_hit_elsewhere` at
    // sp+16 from the hit function's registers (hook 7's but the damage, then
    // $f29, $f27 and $fp), dispatched only when the check it replaces says so.
    const frame = { hit: 16, more: 52, ra: 64, v0: 68, size: 80 } as const;
    const [s0, , s2, s3, s4, s5] = S;
    const fromFpu = (fs: number, to: number) => {
      a.emit(MFC1 | (t0 << 16) | (fs << 11));
      a.i(SW, SP, t0, to);
    };
    a.label("hitElsewhere");
    a.i(ADDIU, SP, SP, -frame.size);
    a.i(SW, SP, RA, frame.ra);
    a.jal(elsewhere);
    nop();
    a.i(SW, SP, v0, frame.v0);
    a.i(ANDI, v0, t0, 0xff);
    a.branch(BEQ, t0, zero, "hitHere");
    nop();
    for (const [k, reg] of [s3, s5, s4, s2, s0, zero].entries()) {
      a.i(SW, SP, reg, frame.hit + k * 4);
    }
    fromFpu(26, frame.hit + 24);
    a.i(SW, SP, 22, frame.hit + 28); // $s6
    a.i(SW, SP, zero, frame.hit + 32);
    fromFpu(29, frame.more);
    fromFpu(27, frame.more + 4);
    a.i(SW, SP, 30, frame.more + 8); // $fp
    a.i(ADDIU, SP, a0, frame.hit);
    a.jalLabel("dispatch");
    a.i(ADDIU, zero, a1, HOOK.hitElsewhere);
    a.label("hitHere");
    a.i(LW, SP, v0, frame.v0);
    a.i(LW, SP, RA, frame.ra);
    a.r(RA, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, frame.size);
  }

  if (menus.length || calls.length) {
    // The START menus: each call goes through two words that name it (its
    // menu * 4 + MENU_PHASE, or FIRST_CALL_SITE + k for `calls`) to one stub, which dispatches a `struct
    // rf_menu` at sp+16: the call's $a0-$a3, $s0 and $s2 (the label loops'
    // row), the site, the game's function, and `handled` and `result`. The
    // blob does the rest, the game's call included; unless it sets
    // `handled`, the stub jumps to the game's function as if called. The
    // game passes arguments five to eight in $t0-$t3 (Equipment Details'
    // card takes its page there), so the struct's `more` carries those too.
    const f = {
      args: 16,
      s0: 32,
      s2: 36,
      site: 40,
      game: 44,
      handled: 48,
      result: 52,
      t: 56,
      ra: 72,
    };
    const size = 80;
    const moreArgs = [R.t0, R.t1, R.t2, R.t3];
    const [s0, , s2] = S;
    const { t5, t6, a3 } = R;
    for (const [k, menu] of menus.entries()) {
      for (const [name, phase] of Object.entries(MENU_PHASE)) {
        a.label(`menu${k}${name}`);
        a.branch(BEQ, zero, zero, "menu");
        a.i(ADDIU, zero, t4, menu.menu * 4 + phase);
      }
    }
    for (const k of calls.keys()) {
      a.label(`call${k}`);
      a.branch(BEQ, zero, zero, "menu");
      a.i(ADDIU, zero, t4, FIRST_CALL_SITE + k);
    }
    a.label("menu");
    a.i(ADDIU, SP, SP, -size);
    a.i(SW, SP, RA, f.ra);
    for (const [k, reg] of [a0, a1, a2, a3].entries()) a.i(SW, SP, reg, f.args + k * 4);
    for (const [k, reg] of moreArgs.entries()) a.i(SW, SP, reg, f.t + k * 4);
    a.i(SW, SP, s0, f.s0);
    a.i(SW, SP, s2, f.s2);
    a.i(SW, SP, t4, f.site);
    a.r(zero, t4, t5, 2, SLL);
    a.addressOf(t6, "menuGame");
    a.r(t6, t5, t6, 0, 0x21);
    a.i(LW, t6, t5, 0);
    a.i(SW, SP, t5, f.game);
    a.i(SW, SP, zero, f.handled);
    a.i(ADDIU, SP, a0, f.args);
    a.jalLabel("dispatch");
    a.i(ADDIU, zero, a1, HOOK.menu);
    a.i(LW, SP, t0, f.handled);
    a.branch(BEQ, t0, zero, "menuGame0");
    a.i(LW, SP, v0, f.result);
    a.i(LW, SP, RA, f.ra);
    a.r(RA, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, size);
    a.label("menuGame0");
    for (const [k, reg] of [a0, a1, a2, a3].entries()) a.i(LW, SP, reg, f.args + k * 4);
    for (const [k, reg] of moreArgs.entries()) a.i(LW, SP, reg, f.t + k * 4);
    a.i(LW, SP, t5, f.game);
    a.i(LW, SP, RA, f.ra);
    a.r(t5, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, size);
    // The game's functions, by site.
    a.label("menuGame");
    const game: number[] = [];
    for (const menu of menus) {
      game[menu.menu * 4 + MENU_PHASE.label] = menu.label.target;
      game[menu.menu * 4 + MENU_PHASE.select] = menu.select.target;
      game[menu.menu * 4 + MENU_PHASE.run] = menu.run.target;
      game[menu.menu * 4 + MENU_PHASE.draw] = menu.draw.target;
    }
    for (const [k, call] of calls.entries()) game[FIRST_CALL_SITE + k] = call.target;
    for (let k = 0; k < game.length; k++) a.emit(game[k] ?? 0);
  }

  if (pick !== undefined) {
    // Hook 5, the picker: its first two words jump here. With `rf_hook5` defined it calls
    // that in a 32-byte frame (the O32 code may use sp+0..15) with the
    // picker's $a0 and $a1 and returns its $v0 to the picker's caller;
    // otherwise it runs the two words and goes on at the picker's third. The
    // picker is a leaf of the game's (it only calls the RNG), so the
    // temporaries are free at its entry.
    a.label("pick");
    a.i(LUI, zero, t0, hi16(blob));
    a.i(ADDIU, t0, t0, blob & 0xffff);
    a.i(LW, t0, t9, HEADER.hooks + HOOK.pick * 4);
    a.branch(BEQ, t9, zero, "pickGame");
    nop();
    a.i(ADDIU, SP, SP, -32);
    a.i(SW, SP, RA, 24);
    a.r(t9, zero, RA, 0, JALR);
    nop();
    a.i(LW, SP, RA, 24);
    a.r(RA, zero, zero, 0, JR);
    a.i(ADDIU, SP, SP, 32);
    a.label("pickGame");
    a.emit(pick.prologue[0]);
    a.j(pick.picker + 8);
    a.emit(pick.prologue[1]);
  }

  // An entry hook: the blob's own entry point with the game's arguments, then
  // what the game's words did.
  for (const [k, { hook, resume, caller, regs }] of entryHooks.entries()) {
    const { a3, t1, t2 } = R;
    const kept = [a0, a1, a2, a3, v0, RA, t0, t1, t2, t3];
    a.label(`entry${k}`);
    a.i(ADDIU, SP, SP, -64);
    for (const [n, reg] of kept.entries()) a.i(SW, SP, reg, 16 + n * 4);
    if (caller) a.r(RA, zero, a3, 0, 0x21);
    a.i(LUI, zero, t0, hi16(blob));
    a.i(ADDIU, t0, t0, blob & 0xffff);
    a.i(LW, t0, t9, HEADER.hooks + hook * 4);
    a.branch(BEQ, t9, zero, `entry${k}done`);
    nop();
    if (regs) {
      a.r(t9, zero, RA, 0, JALR);
      a.i(ADDIU, SP, a0, 16);
    } else {
      a.r(t9, zero, RA, 0, JALR);
      nop();
    }
    a.label(`entry${k}done`);
    for (const [n, reg] of kept.entries()) a.i(LW, SP, reg, 16 + n * 4);
    a.i(ADDIU, SP, SP, 64);
    for (const word of resume) a.emit(word);
  }

  a.label("dispatch");
  a.i(LUI, zero, t0, hi16(blob));
  a.i(ADDIU, t0, t0, blob & 0xffff);
  a.r(zero, a1, t3, 2, SLL);
  a.r(t3, t0, t3, 0, 0x21);
  a.i(LW, t3, t9, HEADER.hooks);
  a.branch(BEQ, t9, zero, "none");
  nop();
  a.r(t9, zero, zero, 0, JR);
  nop();
  a.label("none");
  a.r(RA, zero, zero, 0, JR);
  nop();

  const code = a.link(at);
  const addressOf = (label: string) => at + a.offsetOf(label) * 4;
  return {
    code,
    stubs: originals.map((_, k) => addressOf(`stub${k}`)),
    ...(questLoader !== undefined && {
      questLoad: { accept: addressOf("acceptLoad"), depart: addressOf("departLoad") },
    }),
    ...(hit !== undefined && { hit: addressOf("hit") }),
    ...(elsewhere !== undefined && { hitElsewhere: addressOf("hitElsewhere") }),
    menus: menus.map((_, k) => ({
      label: addressOf(`menu${k}label`),
      select: addressOf(`menu${k}select`),
      run: addressOf(`menu${k}run`),
      draw: addressOf(`menu${k}draw`),
    })),
    calls: calls.map((_, k) => addressOf(`call${k}`)),
    ...(pick !== undefined && { pick: addressOf("pick") }),
    entryHooks: entryHooks.map((_, k) => addressOf(`entry${k}`)),
  };
}

/** A START menu's hook 8 stubs, by the call each takes. */
export interface MenuStubs {
  label: number;
  select: number;
  run: number;
  draw: number;
}

/** Points an entry hook's site at its stub. */
export function writeEntryHook(
  eboot: Buffer,
  segment: Segment,
  hook: EntryHook,
  entry: number,
): void {
  const offset = segment.offset + (hook.site - segment.vaddr);
  eboot.writeUInt32LE(((0x02 << 26) | ((entry >>> 2) & 0x03ffffff)) >>> 0, offset);
  if (hook.words === 2) eboot.writeUInt32LE(0, offset + 4);
}

/** Points a START menu's four calls at its hook 8 stubs. */
export function writeMenuCalls(
  eboot: Buffer,
  segment: Segment,
  sites: MenuSites,
  stubs: MenuStubs,
): void {
  const offsetOf = segmentOffset(segment);
  for (const key of ["label", "select", "run", "draw"] as const) {
    eboot.writeUInt32LE(jalTo(stubs[key]), offsetOf(sites[key].call));
  }
}

/** Points the picker's first two words at hook 5's stub. */
export function writePickHook(eboot: Buffer, segment: Segment, site: PickSite, stub: number): void {
  const offset = segment.offset + (site.picker - segment.vaddr);
  eboot.writeUInt32LE(jTo(stub), offset);
  eboot.writeUInt32LE(0, offset + 4);
}

/** Points the hit function's calls at the hooks' entries. */
export function writeHitCalls(
  gameSub: Buffer,
  site: HitSite,
  entries: { hit: number; hitElsewhere?: number },
): void {
  gameSub.writeUInt32LE(jalTo(entries.hit), site.call);
  if (site.elsewhere && entries.hitElsewhere !== undefined) {
    gameSub.writeUInt32LE(jalTo(entries.hitElsewhere), site.elsewhere.call);
  }
}

/** Points the quest loader's calls at the hook's entries. */
export function writeQuestLoadCalls(
  lobbyTask: Buffer,
  gameTask: Buffer,
  sites: QuestLoadSites,
  entries: { accept: number; depart: number },
): void {
  lobbyTask.writeUInt32LE(jalTo(entries.accept), sites.lobby);
  gameTask.writeUInt32LE(jalTo(entries.depart), sites.game);
}

const hasAllSites = (sites: PadSites | HookSites): sites is HookSites => "gauges" in sites;

/** The calls the stubs make: every hook's, or the pad's alone. */
export const hookCode = (sites: PadSites | HookSites) =>
  hasAllSites(sites)
    ? [
        { hook: HOOK.questFrame, target: sites.hudUpdate },
        { hook: HOOK.hud, target: sites.gauges },
        { hook: HOOK.pad, target: sites.ctrlRead },
        { hook: HOOK.rewards, target: sites.rewardRoll },
      ]
    : [{ hook: HOOK.pad, target: sites.ctrlRead }];

/** Points the game's calls at the stubs (`stubs` in `hookCode` order). */
export function writeHookCalls(
  eboot: Buffer,
  gameTask: Buffer | null,
  sites: PadSites | HookSites,
  stubs: readonly number[],
): void {
  const offsetOf = segmentOffset(sites.segment);
  if (!hasAllSites(sites)) {
    eboot.writeUInt32LE(jalTo(stubs[0]!), offsetOf(sites.ctrl));
    return;
  }
  if (!gameTask) throw new Error("The quest frame hook needs game_task");
  for (const at of sites.questFrame) gameTask.writeUInt32LE(jalTo(stubs[0]!), at);
  eboot.writeUInt32LE(jalTo(stubs[1]!), sites.hud);
  eboot.writeUInt32LE(jalTo(stubs[2]!), offsetOf(sites.ctrl));
  eboot.writeUInt32LE(jalTo(stubs[3]!), offsetOf(sites.rewards));
}
