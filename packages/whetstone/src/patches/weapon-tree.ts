/**
 * The weapon tree (`smithy.weaponTree`): the smithy's Weaponcraft opens a
 * full-screen tree of every weapon of a class in place of its menu (Create
 * Weapon / Improve Weapon), laid out as the Blacksmith site's weapon trees are:
 * each weapon under the one it improves from, with its rarity, attack,
 * element, slots, sharpness and what creating or improving it takes, and
 * which the hunter owns or can make now. × on one that can be made goes to
 * the smithy's own "make this?" for it, and back to the tree after. The blob
 * code is `blob/weapon-tree.c`, on a call of hook 8; this finds the game's
 * addresses per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - The town's frame runs the smithy's task, `smithy(object)` (EU
 *   0x09AA1A18), from one call (EU 0x09A7AB84) while the town's state is the
 *   smithy's (11); the object is the town's `+0x40` (EU 0x09B10000). Its
 *   state (`+0x20`) is 2 while its menus run, and then `run(object)` (EU
 *   0x09AA1B70) works by the screen (`+0x23`, 3 the decorations) and its
 *   step (`+0x21`): 1 the first menu (Weaponcraft, Armorcraft, Decorations;
 *   its cursor `+0x24`), 2 the second (Create, Improve; its cursor `+0x25`),
 *   3 Create's class list, 6 Improve's box picker. Each frame it ends by
 *   drawing its windows with the town's HUD into layers 9 to 11.
 * - × on the first menu goes to step 2; ○ there calls `first(object)` (EU
 *   0x09AA23F0), which sets the first menu's rows, takes 1 off the flags at
 *   `+0x4C` and goes back to step 1.
 * - The menus read the pad with `poll(object)` (EU 0x09A7EA20): the pad's
 *   newly pressed buttons, with the d-pad repeating, from `trigger(pad)` (EU
 *   0x0884FB6C, the pad a global), then the town's sound for the confirm
 *   or back, `sfx(town, event)` (EU 0x09A7BA50).
 *
 * The blob takes the task's call, and opens the tree when the task gets to
 * Weaponcraft's step 2, before it draws. While the tree is open it runs and
 * draws the tree in place of the task, so nothing of the smithy runs or
 * draws. ○ does what it does on step 2.
 *
 * To make a weapon it calls what the steps themselves call, as if the hunter
 * had picked it from the menus, then lets the task run from step 8:
 *
 * - `list(object)` (EU 0x09AA2408) fills the list at `+0x6C` (`+0x10` points
 *   at it, `+0x48` has its length; 16 bytes each: u32 zenny, the name, s16 0
 *   when it can be picked, u16 kind, u16 ID, u16 create entry): Create's
 *   weapons of the class list's row (`+0x26`), or Improve's box (`+0x1C` the
 *   slot under the cursor). It leaves out a weapon the hunter hasn't met the
 *   materials of, and lets none be picked when the box is full.
 * - `viewer(object)` (EU 0x09A85B08) puts away the weapon viewer's model.
 * - `view(object)` (EU 0x09A85510) is that viewer's frame, which SELECT on
 *   Create's list starts: with 1 at `+0x2C` it asks for the model of the
 *   weapon under the list's cursor, with 2 it waits for it and makes it (then
 *   `+0x2B` and `+0x2C` are 0), and after that it turns it. The screen's drawer
 *   (EU 0x09A85B90) has the model (`+0x9E0C`) drawn with
 *   `queue(drawer, 16, model, 1)`, at a place and in a clip of its own.
 * - `choose(object)` (EU 0x09AA3958) is × on the list's `+0x40`: for Create
 *   the confirm's message and weapon, for Improve the list of what the slot's
 *   weapon improves into (at `+0x4F3C`).
 * - `target(object)` (EU 0x09AA51F0) is × on one of those.
 *
 * Step 8 is "make this?": Yes takes the zenny and materials, gives the weapon
 * and asks whether to equip it (steps 9 to 13); all ways out lead to step 6,
 * or 7 for No on an improvement. `creatable(_, 1, entry, 0)` (EU 0x0885DFA0)
 * is the list's own check of a create entry: 2 when the hunter can make it.
 * `weaponClass(_, kind, id)` (EU 0x0885CD18) is its class.
 *
 * Ten create entries (819 to 828, the Ancient and Rusted shards, one each)
 * have IDs from 1,501 up, past the weapons': the list names them "??????",
 * for 1,000z, and step 8's Yes swaps in one of three weapons by lot (EU
 * 0x09AA6410). Nothing else makes those weapons, so the tree lists the
 * entries too.
 *
 * The tree is the blob's to build, when a class is shown, from the EBOOT's
 * own tables, which the game has in memory as they are on disc: the
 * weapons' records (class by model, rarity, price, attack, affinity,
 * elements), the upgrade table (what each weapon improves into, and
 * what improving into it takes), the create table, the class multipliers
 * and dual elements. The names are the game's text (the
 * text getter's groups 3 and 5), so a weapon this disc names "dummy" isn't
 * in it (the EU disc's Japanese collaborations, were they not named by
 * `japan-names.ts`).
 */
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { equipmentCreateLayout, equipmentUpgradeLayout } from "mhfu-extract/src/tables/recipes.js";
import {
  EQUIP_CREATE_ENTRY_SIZE,
  TABLE_COUNTS,
  resolveTableOffset,
} from "mhfu-extract/src/tables/offsets.js";
import { decodeObjects } from "../blob/link.js";
import { WEAPON_TREE_OBJECTS } from "../blob/weapon-tree-object.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { HookCall } from "./game-hooks.js";
import { EQUIPMENT_ICON_SIGNATURE } from "./hud-text.js";
import {
  codeSegment,
  findUnique,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  op,
  segmentWords,
  codeWordsOr0,
  hiLo,
  maskCall,
} from "./mips.js";
import { TEXT_GROUPS } from "./game-sites.js";

/** The smithy's task (EU 0x09AA1A18), its first 32 words: the state switch and the start. */
export const TASK_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x80850020, 0x24030004, 0x10a30046, 0x00808021, 0x24030003,
  0x50a3003a, 0x3c0209b2, 0x24030002, 0x10a30024, 0x00000000, 0x24030001, 0x50a30018, 0x3c0209b2,
  0x10a00003, 0x00000000, 0x10000040, 0x8fbf000c, 0x0e69ffde, 0x00000000, 0xa2000027, 0x24020002,
  0xa2020023, 0x24020001, 0xae020044, 0x0e6a150a, 0x02002021, 0x0e6a9aae, 0x02002021, 0x3c0209b2,
];
/** Its words that name the object's fields: `lb $a1, 0x20($a0)` (the state), `sb $v0, 0x23($s0)` (the screen). */
const TASK_STATE = 3;
const TASK_SCREEN = 24;
/**
 * The menus' run (EU 0x09AA1B70), its first 16 words: the decorations'
 * screen (`lb $v1, 0x23($a0)`), then the step (`lb $a1, 0x21($s0)`) and its
 * jump table.
 */
export const RUN_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x80830023, 0x24020003, 0x14620005,
  0x00808021, 0x0e6a9ad0, 0x00000000, 0x1000020f, 0x8fbf000c, 0x82050021, 0x2ca1000e, 0x50200204,
];
const RUN_STEP = 13;
/** Where the task calls the run, in its state 2: `jal run; nop`. */
const TASK_RUN_CALL = 0xc0;
/**
 * The menus' poll (EU 0x09A7EA20), its first 17 words: the pad's buttons
 * from `trigger(pad)`, then on confirm `sfx(town, 0)`.
 */
export const POLL_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x00808021, 0x3c02089d, 0x0e213edb, 0x8c44c438, 0x3043ffff,
  0x30624000, 0x50400009, 0x30622000, 0x24020006, 0xae020018, 0x3c0209b2, 0x8c442d70, 0x0e69ee94,
  0x00002821,
];
const POLL = { padLui: 4, trigger: 5, padLw: 6, sfx: 15 } as const;
/**
 * The smithy's draw (EU 0x09A80560), its first 16 words: it loads the town's
 * HUD (`lui; lw $s0`), then the layer's jump table.
 */
export const DRAW_CODE = [
  0x27bdffd0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x3c02089d, 0x8c50bbec,
  0x2ca10006, 0x10200019, 0x00809821, 0x3c0309b1, 0x2463e8d8, 0x00051080, 0x00431021, 0x8c420000,
];
const DRAW_HUD = 6;

/** The weapon viewer's frame (EU 0x09A85510), its first 23 words: the list's weapon, then its state. */
export const VIEW_CODE = [
  0x27bdffe0, 0xafbf001c, 0xafb50018, 0xafb40014, 0xafb30010, 0xafb2000c, 0xafb10008, 0xafb00004,
  0x8c860040, 0x8c830010, 0x8085002c, 0x00063100, 0x00c31821, 0x9074000a, 0x9473000c, 0x24030002,
  0x10a30042, 0x0080a821, 0x24030001, 0x50a30020, 0x02602821, 0x50a00003, 0x8ea3004c,
];
/**
 * Where the viewer's window has the model drawn (EU 0x09A85D4C): the drawer, a
 * global, the 3D layer and the object's model; in the drawer's code, after the frame's.
 */
export const VIEW_QUEUE_CODE = [
  0x3c02089d, 0x8c44bffc, 0x24050010, 0x3c020001, 0x02621021, 0x8c469e0c, 0x0e21326e, 0x24070001,
];
const VIEW_QUEUE_CALL = 6;
/** Its words that differ between discs. */
const VIEW_QUEUE_MOVES = [0, 1, VIEW_QUEUE_CALL];
/** How far after the viewer's frame that is, at most. */
const VIEW_QUEUE_WITHIN = 0x1000;

/**
 * The run's steps, at their offsets in it: × on Create's class list (which
 * calls `list` and `viewer` and goes to step 4), × on the list (`choose`, then
 * step 8, or `viewer` and step 7), and × on a target (`target`, then step 8).
 * Their fields are the ones the blob sets.
 */
export const STEP_CODE = {
  classes: {
    at: 0x220,
    words: [
      0xae00001c, 0xa6000032, 0xae000040, 0xa2000030, 0x02002021, 0x0e6a8902, 0xa2000050,
      0x0e6a16c2, 0x02002021, 0x24020004, 0x10000180, 0xa2020021,
    ],
  },
  pick: {
    at: 0x33c,
    words: [
      0x2402ffef, 0x02002021, 0x00621024, 0x0e6a8e56, 0xae02004c, 0x8203002a, 0x24020002,
      0x50620018, 0x24020001, 0x24020001, 0x5062000b, 0x02002021, 0x50600003, 0xa2000028,
      0x10000135, 0x00000000, 0x8e03004c, 0x24020008, 0x34630008, 0xae03004c, 0x1000012f,
      0xa2020021, 0x0e6a16c2, 0x00000000, 0x8e03004c, 0x2402fffb, 0x00621024, 0xae02004c,
      0x82020021, 0x24420001, 0x10000125, 0xa2020021,
    ],
  },
  target: {
    at: 0x41c,
    words: [
      0x2402ffef, 0x02002021, 0x00621024, 0x0e6a947c, 0xae02004c, 0x8203002a, 0x24020002,
      0x50620010, 0x24020001, 0x24020001, 0x50620006, 0x82020021, 0x10600003, 0x00000000,
      0x100000fd, 0x00000000, 0x82020021, 0x24420001, 0xa2020021, 0xa2000028, 0x8e02004c,
      0x34420008, 0x100000f5, 0xae02004c,
    ],
  },
} as const;
/** The steps' calls, by word. */
const CALLS = {
  classesList: 5,
  classesViewer: 7,
  pickChoose: 3,
  pickViewer: 22,
  target: 3,
} as const;
/** Where `list` calls Create's builder, and the builder's code that checks a class and an entry. */
const LIST_BUILDER = 0x80;
const BUILDER_AT = 0x110;
export const BUILDER_CODE = [
  0x97a60026, 0x0e217346, 0x8c442c54, 0x82a40026, 0x3c0309b0, 0x246378f0, 0x00042040, 0x00642021,
  0x80830000, 0x7c022c20, 0x10a3000b, 0x00000000, 0x80830001, 0x10a30008, 0x00000000, 0x1000004f,
  0x26730001, 0x24030006, 0x10830003, 0x00000000, 0x1000004a, 0x26730001, 0x3c0208a6, 0x8c442c54,
  0x7c133620, 0x24050001, 0x0e2177e8, 0x00003821,
];
const BUILDER = { weaponClass: 1, row: 3, classes: 4, creatable: 26 } as const;
/**
 * The run's end, at its offset: `draw(object, 1)`, then what goes over it,
 * `drawOver(object, 2)`. The blob takes both calls, to leave out a list the
 * tree is about to replace.
 */
export const RUN_END = {
  at: 0x84c,
  words: [
    0x02002021, 0x0e6a0158, 0x24050001, 0x02002021, 0x0e6a025a, 0x24050002, 0x24020002, 0x8fbf000c,
  ],
} as const;
const RUN_END_CALLS = { draw: 1, drawOver: 4 } as const;
/** The class list's first four rows, two classes each (WepTypeID); the fifth is every ranged weapon. */
export const CLASS_ROWS = [0, 7, 4, 6, 2, 8, 3, 9];

/**
 * `creatable(_, table, entry, where)` (EBOOT, EU 0x0885DFA0), whole (EU's, the
 * same masked on US, JP and FUC). The blob doesn't call it: it counts the
 * pouch for each material, so asking it of every entry at once made a lag
 * spike on opening the smithy. `blob/smithy-check.h` gives its answer with
 * the blob's own counts instead, which is right only while its code is this.
 * It calls `found(_, item)` for each material and, for a G rank entry,
 * `gate(*save, 14)`.
 */
export const CREATABLE_CODE = [
  0x27bdffc0, 0xafbf002c, 0xafbe0028, 0xafb70024, 0xafb60020, 0xafb5001c, 0xafb40018, 0xafb30014,
  0xafb20010, 0xafb1000c, 0x30a3ffff, 0x24020002, 0xafb00008, 0x1062001a, 0x00e0a821, 0x24020001,
  0x5062000e, 0x7c061e20, 0x50600003, 0x7c061e20, 0x1000001d, 0x0000b021, 0x00031040, 0x00431021,
  0x00021080, 0x00431021, 0x00021840, 0x3c020894, 0x2442b818, 0x10000013, 0x0043f021, 0x00031040,
  0x00431021, 0x00021080, 0x00431021, 0x00021840, 0x3c020895, 0x2442932c, 0x1000000a, 0x0043f021,
  0x7c061e20, 0x00031040, 0x00431021, 0x00021080, 0x00431021, 0x00021840, 0x3c020895, 0x2442e628,
  0x0043f021, 0x0000b021, 0x0000b821, 0x00008821, 0x0000a021, 0x03c08021, 0x96050004, 0x50a00005,
  0x24020001, 0x86020006, 0x54400007, 0x3c0208a6, 0x24020001, 0x02821004, 0x304200ff, 0x02221025,
  0x1000003a, 0x305100ff, 0x0e217173, 0x8c442c50, 0x304200ff, 0x38420001, 0x2c420001, 0xafa2003c,
  0x24020002, 0x52a20018, 0x3c0208a6, 0x24020001, 0x52a2000f, 0x3c0208a6, 0x52a00003, 0x3c0208a6,
  0x10000017, 0x03d41021, 0x96050004, 0x0e216bb4, 0x8c442c50, 0x7c029e20, 0x3c0208a6, 0x96050004,
  0x0e2170cf, 0x8c442c50, 0x1000000c, 0x00409021, 0x96050004, 0x0e216bb4, 0x8c442c50, 0x7c029e20,
  0x10000006, 0x00009021, 0x8c442c50, 0x96050004, 0x0e2170cf, 0x00009821, 0x00409021, 0x03d41021,
  0x90420014, 0x10400008, 0x02722021, 0x8fa2003c, 0x26e30001, 0x304200ff, 0x18400003, 0x307700ff,
  0x26c20001, 0x305600ff, 0x86020006, 0x0082102a, 0x54400007, 0x26940001, 0x24020001, 0x02821004,
  0x304200ff, 0x02221025, 0x305100ff, 0x26940001, 0x2a820004, 0x1440ffb8, 0x26100004, 0x93c30001,
  0x24020002, 0x5462000b, 0x322300ff, 0x3c02089d, 0x8c44c438, 0x0e215ea0, 0x2405000e, 0x304200ff,
  0x14400003, 0x00000000, 0x10000012, 0x00001021, 0x322300ff, 0x2402000f, 0x54620003, 0x32e300ff,
  0x1000000c, 0x24020002, 0x50600007, 0x93c20001, 0x32c200ff, 0x14620003, 0x00000000, 0x10000005,
  0x24020001, 0x93c20001, 0x50400002, 0x00001021, 0x24020001, 0x8fbf002c, 0x8fbe0028, 0x8fb70024,
  0x8fb60020, 0x8fb5001c, 0x8fb40018, 0x8fb30014, 0x8fb20010, 0x8fb1000c, 0x8fb00008, 0x03e00008,
  0x27bd0040,
];
/**
 * The words that hold addresses, which move between discs: the tables' lui/addiu,
 * the save's and the gate's lui/lw, and the calls. The rest must be as they are.
 */
const CREATABLE_ADDRESSES = new Set([
  27, 28, 36, 37, 46, 47, 59, 66, 67, 74, 77, 79, 83, 84, 86, 88, 89, 93, 94, 98, 100, 131, 132,
  133,
]);
/** Its words: each table's lui/addiu (armor, weapons), the found call, the gate's lui/lw/call. */
const CREATABLE = {
  armor: 27,
  weapons: 36,
  found: 66,
  gateLui: 131,
  gateLw: 132,
  gate: 133,
} as const;
/** `found` (EU 0x0885C5CC): loads its own first argument (the save's) and goes on to the lookup. */
const FOUND_CODE = [0x3c02089d, 0x8c42c438, 0x08000000, 0x244404a0];

/** What `smithy-check.h` calls, and the create tables `creatable` reads; or why not. */
export function findSmithyCheck(
  eboot: Buffer,
  creatable: number,
): { externs: Record<string, number>; armor: number; weapons: number } | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const end = segment.vaddr + segment.size;
  const at = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= end ? segmentWords(eboot, segment)(vaddr) : 0;
  const word = (k: number) => at(creatable + k * 4);
  const same = (w: number, k: number) =>
    CREATABLE_ADDRESSES.has(k) ? maskImmediates(word(k)) === maskImmediates(w) : word(k) === w;
  if (!CREATABLE_CODE.every(same)) {
    return "this game's smithy check doesn't match";
  }
  const called = (k: number) => jumpTarget(word(k), creatable + k * 4);
  const found = called(CREATABLE.found);
  if (!FOUND_CODE.every((w, k) => maskImmediates(at(found + k * 4)) === maskImmediates(w))) {
    return "this game's smithy check doesn't match";
  }
  const table = (k: number) => hiLo(word(k), word(k + 1));
  return {
    externs: {
      rf_tree_found: found,
      rf_tree_gate: called(CREATABLE.gate),
      rf_tree_gate_save: luiLwAddress(word(CREATABLE.gateLui), word(CREATABLE.gateLw)),
    },
    armor: table(CREATABLE.armor),
    weapons: table(CREATABLE.weapons),
  };
}

/** The task, its call in the town's frame, and the pad, sound and HUD the blob needs; or why not. */
export function findWeaponTreeSites(
  lobbyTask: LoadedOverlay,
): { externs: Record<string, number>; calls: HookCall[] } | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + code.length;
  const at = codeWordsOr0(code, base, end);
  const find = (signature: readonly number[]) => {
    const masked = signature.map(maskImmediates);
    const hits: number[] = [];
    for (let pc = base; pc + masked.length * 4 <= end; pc += 4) {
      if (masked.every((w, k) => maskImmediates(at(pc + k * 4)) === w)) hits.push(pc);
    }
    return hits.length === 1 ? hits[0]! : null;
  };
  const task = find(TASK_CODE);
  const run = find(RUN_CODE);
  const poll = find(POLL_CODE);
  const draw = find(DRAW_CODE);
  if (task == null || run == null) return "this game's smithy doesn't match";
  if (poll == null || draw == null) return "this game's smithy menus don't match";
  // The object's fields as the blob reads them.
  if (
    at(task + TASK_STATE * 4) !== TASK_CODE[TASK_STATE] ||
    at(task + TASK_SCREEN * 4) !== TASK_CODE[TASK_SCREEN] ||
    at(run + RUN_STEP * 4) !== RUN_CODE[RUN_STEP] ||
    at(run + 5 * 4) !== RUN_CODE[5] ||
    op(at(task + TASK_RUN_CALL)) !== 3 ||
    jumpTarget(at(task + TASK_RUN_CALL), task + TASK_RUN_CALL) !== run
  ) {
    return "this game's smithy doesn't match";
  }
  // The town's one call of the task.
  const calls = jalsTo(code, { offset: 0, vaddr: base, size: code.length }, task);
  if (calls.length !== 1) return "this game's town doesn't run the smithy as expected";
  // What the steps call to make a weapon.
  for (const { at: offset, words } of Object.values(STEP_CODE)) {
    if (!words.every((w, k) => maskCall(at(run + offset + k * 4)) === maskCall(w))) {
      return "this game's smithy steps don't match";
    }
  }
  const called = (pc: number) => jumpTarget(at(pc), pc);
  const step = (name: keyof typeof STEP_CODE, word: number) =>
    called(run + STEP_CODE[name].at + word * 4);
  const list = step("classes", CALLS.classesList);
  const viewer = step("classes", CALLS.classesViewer);
  if (step("pick", CALLS.pickViewer) !== viewer || op(at(list + LIST_BUILDER)) !== 3) {
    return "this game's smithy steps don't match";
  }
  const builder = called(list + LIST_BUILDER) + BUILDER_AT;
  if (
    !BUILDER_CODE.every((w, k) => maskImmediates(at(builder + k * 4)) === maskImmediates(w)) ||
    at(builder + BUILDER.row * 4) !== BUILDER_CODE[BUILDER.row]
  ) {
    return "this game's Create list doesn't match";
  }
  const rows = luiLwAddress(
    at(builder + BUILDER.classes * 4),
    at(builder + (BUILDER.classes + 1) * 4),
  );
  if (!CLASS_ROWS.every((type, k) => rows + k < end && code[rows + k - base] === type)) {
    return "this game's Create list doesn't match";
  }
  // What the run draws with.
  const drawCall = run + RUN_END.at + RUN_END_CALLS.draw * 4;
  const drawOverCall = run + RUN_END.at + RUN_END_CALLS.drawOver * 4;
  if (
    !RUN_END.words.every((w, k) => maskCall(at(run + RUN_END.at + k * 4)) === maskCall(w)) ||
    called(drawCall) !== draw
  ) {
    return "this game's smithy doesn't draw as expected";
  }
  const drawOver = called(drawOverCall);
  // The weapon viewer, for the info's preview.
  const view = find(VIEW_CODE);
  if (view == null || !VIEW_CODE.every((w, k) => at(view + k * 4) === w)) {
    return "this game's weapon viewer doesn't match";
  }
  let queue = view + VIEW_CODE.length * 4;
  const queued = (pc: number) =>
    VIEW_QUEUE_CODE.every((w, k) =>
      VIEW_QUEUE_MOVES.includes(k)
        ? maskImmediates(at(pc + k * 4)) === maskImmediates(w)
        : at(pc + k * 4) === w,
    );
  while (queue < view + VIEW_QUEUE_WITHIN && !queued(queue)) queue += 4;
  if (!queued(queue)) return "this game's weapon viewer doesn't match";
  const trigger = poll + POLL.trigger * 4;
  const sfx = poll + POLL.sfx * 4;
  return {
    externs: {
      rf_tree_smithy: task,
      rf_tree_trigger: jumpTarget(at(trigger), trigger),
      rf_tree_pad: luiLwAddress(at(poll + POLL.padLui * 4), at(poll + POLL.padLw * 4)),
      rf_tree_sfx: jumpTarget(at(sfx), sfx),
      rf_tree_hud: luiLwAddress(at(draw + DRAW_HUD * 4), at(draw + (DRAW_HUD + 1) * 4)),
      rf_tree_list: list,
      rf_tree_viewer: viewer,
      rf_tree_view: view,
      rf_tree_queue: called(queue + VIEW_QUEUE_CALL * 4),
      rf_tree_drawer: luiLwAddress(at(queue), at(queue + 4)),
      rf_tree_choose: step("pick", CALLS.pickChoose),
      rf_tree_target: step("target", CALLS.target),
      rf_tree_class: called(builder + BUILDER.weaponClass * 4),
      rf_tree_creatable: called(builder + BUILDER.creatable * 4),
      rf_tree_draw: draw,
      rf_tree_draw_over: drawOver,
    },
    calls: [
      { call: calls[0]!, target: task },
      { call: drawCall, target: draw },
      { call: drawOverCall, target: drawOver },
    ].map((call) => ({ ...call, overlay: lobbyTask })),
  };
}

/** A box slot's kind byte: the melee table's weapons, the ranged table's. */
export const KIND_MELEE = 5;
export const KIND_RANGED = 6;

/** The EBOOT's tables' sizes, as `blob/weapon-tree.c` has them. */
export const MELEE_WEAPONS = 1150;
export const RANGED_WEAPONS = 354;
export const MELEE_CREATES = 511;
export const RANGED_CREATES = 305;
const MODELS = 553;
const DUALS = 15;

/** The create sections of each table, in the order the extractor groups them. */
const CREATE_SECTIONS = {
  melee: [
    "greatSwordLongSword",
    "lanceGunlance",
    "swordAndShieldDualBlades",
    "hammerHuntingHorn",
    "ancientRustBlademaster",
  ],
  ranged: ["lightBowgun", "heavyBowgun", "bow", "ancientRustGunner"],
} as const;

/**
 * Where the blob reads the EBOOT's weapon tables, which the game has in
 * memory as they are on disc (the extractor's `tables/` readers find them),
 * or why not.
 */
export function findWeaponTables(
  game: Pick<GameData, "eboot" | "resolver">,
): Record<string, number> | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const reader = new BinaryReader(game.eboot);
  let create: ReturnType<typeof equipmentCreateLayout>;
  let upgrade: ReturnType<typeof equipmentUpgradeLayout>;
  const offsets: Record<string, number> = {};
  try {
    create = equipmentCreateLayout(reader, game.resolver);
    upgrade = equipmentUpgradeLayout(reader, game.resolver);
    for (const name of [
      "weaponsBlademaster",
      "weaponsGunner",
      "modelToWeaponType",
      "weaponClassModifiers",
      "dualAttributeWeapons",
    ] as const) {
      offsets[name] = resolveTableOffset(name, reader, game.resolver);
    }
  } catch (error) {
    if (error instanceof Error) return "this EBOOT's weapon tables can't be read";
    throw error;
  }
  if (
    TABLE_COUNTS.weaponsBlademaster !== MELEE_WEAPONS ||
    TABLE_COUNTS.weaponsGunner !== RANGED_WEAPONS ||
    TABLE_COUNTS.modelToWeaponType !== MODELS ||
    TABLE_COUNTS.dualAttributeWeapons !== DUALS ||
    upgrade.blademaster.count !== MELEE_WEAPONS ||
    upgrade.gunner.count !== RANGED_WEAPONS
  ) {
    return "this EBOOT's weapon tables aren't the sizes expected";
  }
  // The create sections run on, melee then ranged, as the blob reads them.
  const first = create.greatSwordLongSword.offset;
  let next = first;
  for (const name of [...CREATE_SECTIONS.melee, ...CREATE_SECTIONS.ranged]) {
    if (create[name].offset !== next) return "this EBOOT's create table doesn't match";
    next += create[name].count * EQUIP_CREATE_ENTRY_SIZE;
  }
  if ((next - first) / EQUIP_CREATE_ENTRY_SIZE !== MELEE_CREATES + RANGED_CREATES) {
    return "this EBOOT's create table doesn't match";
  }
  const melee = CREATE_SECTIONS.melee.reduce((n, name) => n + create[name].count, 0);
  if (melee !== MELEE_CREATES) return "this EBOOT's create table doesn't match";

  const inSegment = (offset: number) =>
    offset >= segment.offset && offset < segment.offset + segment.size;
  const vaddr = (offset: number) => segment.vaddr + (offset - segment.offset);
  const tables = [
    first,
    upgrade.blademaster.offset,
    upgrade.gunner.offset,
    ...Object.values(offsets),
  ];
  if (!tables.every(inSegment)) return "this EBOOT's weapon tables aren't where expected";
  return {
    rf_tree_create: vaddr(first),
    rf_tree_melee_upgrade: vaddr(upgrade.blademaster.offset),
    rf_tree_ranged_upgrade: vaddr(upgrade.gunner.offset),
    rf_tree_melee_values: vaddr(offsets.weaponsBlademaster!),
    rf_tree_ranged_values: vaddr(offsets.weaponsGunner!),
    rf_tree_model_type: vaddr(offsets.modelToWeaponType!),
    rf_tree_class_mods: vaddr(offsets.weaponClassModifiers!),
    rf_tree_dual: vaddr(offsets.dualAttributeWeapons!),
  };
}

/** The text getter's stubs (`TEXT_GROUPS`): 12 bytes each, group 1 the items' names, 3 the melee
 * weapons', 5 the ranged weapons'. */
const TEXT_STUB = 12;
const GROUP_ITEMS = 1;
const GROUP_MELEE = 3;
const GROUP_RANGED = 5;
/** Each stub's place: 12 bytes each, but group 4's, which looks its ID up first (32). */
const GROUP_OFFSETS: Readonly<Record<number, number>> = { 1: 12, 3: 36, 5: 80 };

/** The EBOOT's `name(_, id)` of the items', melee weapons' and ranged weapons' names, or why not. */
export function findTextNames(eboot: Buffer): Record<string, number> | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWords(eboot, segment);
  const [groups] = findUnique(eboot, segment, [TEXT_GROUPS.map((w) => w ?? 0x08000000)], (w) =>
    op(w) === 2 ? 0x08000000 : w,
  );
  if (groups == null) return "this EBOOT's text lookups don't match";
  const text = jumpTarget(at(groups + 4), groups + 4);
  const stub = (group: number) => {
    const start = groups + GROUP_OFFSETS[group]!;
    return at(start) === TEXT_GROUPS[0] &&
      jumpTarget(at(start + 4), start + 4) === text &&
      at(start + 8) === (0x24050000 | group)
      ? start
      : null;
  };
  const items = stub(GROUP_ITEMS);
  const melee = stub(GROUP_MELEE);
  const ranged = stub(GROUP_RANGED);
  if (items == null || melee == null || ranged == null || items !== groups + TEXT_STUB) {
    return "this EBOOT's text lookups don't match";
  }
  return { rf_tree_melee_name: melee, rf_tree_ranged_name: ranged, rf_tree_item_name: items };
}

/**
 * The Create screen's own routines (EU addresses; US the same, JP and FUC
 * a little later), masked, which the tree draws with as that screen does
 * (its drawer, EU 0x09A80560, traced from a savestate):
 *
 * - `titleBar(hud, x, y, w, h)` (EU 0x08830FAC): the bar at the top that
 *   holds the screen's title (the Create screen's at 220, 0, 140 x 24).
 * - `frame(hud, x, y, w, h, alpha)` (EU 0x0882DCA0): a window's frame, its
 *   lower-left one's (8, 104, 224 x 152). The routine is the first of two
 *   entries that set the frame's style, then jump to the drawing.
 * - `zenny(hud)` (EU 0x0883E400): the zenny box at the top right, its frame
 *   and the hunter's zenny.
 * - `pages(hud, x, y, page, pages)` (EU 0x08837D54): "1/15" and the arrows
 *   either side, on the list window's title row (410, 32).
 *
 * And those of its weapon card (EU 0x0881EE84):
 *
 * - `gauge(hud, hunter, piece, x, y)` (EU 0x08821080): the sharpness gauge,
 *   98 x 16. It has the hunter (the HUD's `+0x530`) hold the piece for the
 *   call, so their skills count, and prints `+1` or `-1` after the gauge if
 *   they change its sharpness.
 * - `slots(hud, piece, x, y, plain)` (EU 0x088229B8): ○ a free slot, ● a
 *   decoration in its colour, － none, after the card's "Slots:" at x.
 * - `rarityColour(_, rarity - 1)` (EU 0x088303A0): the `~C` colour the card
 *   prints the rarity in. Its signature starts at the routine before it,
 *   which gives the icons' tint.
 * - `cardWindow(hud, piece, x, y, flags, other, size)` (EU 0x08830078): the
 *   info window (□ on the Create screen), with the card in it: the flags' low
 *   three bits are the page, `other` a piece to compare with, the size 0 for
 *   256 x 126 or 1 for 240 x 120. Page 1 is the stats (a Hunting Horn's
 *   notes, a Gunlance's shelling, a Bowgun's reload and recoil), 2 the
 *   description and the rest, then a Bowgun's shots, or a Bow's charges and
 *   its coatings.
 * - `cardPages(hud, piece, flags, other)` (EU 0x088303E8): how many pages
 *   it has; the window calls it for its "1/ 2".
 * - `material(hud, x, y, item, amount)` (EU 0x088380B4): a line of the Create
 *   screen's window of what a weapon takes, "icon name : pouch (box) /
 *   amount". That window (EU 0x09A83BD8) is a frame with a line each 16.
 * - `attributes(hud, piece, x, y, other)` (EU 0x088232A0): the card's element
 *   and defence lines. The tree prints its own and calls what this calls for
 *   the values: `keep(hud, hunter)`, `hold(hud, hunter, piece)`, then
 *   `read(hud, hunter, piece, value, code, defence)` (the element's value
 *   over 10 with the hunter's skills, its code from 0 or -1, the defence) or,
 *   for a dual-element weapon, `scale(hunter, flag, value)` for each, and
 *   `restore(hud, hunter)`. The card prints an element green when a skill
 *   raises it, else white.
 * - `affinity(hud, hunter, piece, x, y, other)` (EU 0x088226F0): its affinity
 *   line. Between the same `keep`, `hold` and `restore` it asks
 *   `keen(hud, hunter)` whether there's one to show and `special(hunter, 8)`
 *   for it, with the hunter's skills.
 */
export const TITLE_BAR_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000,
  0x00a0a021, 0x3c110000, 0x30f00000, 0x32820000, 0x26310000, 0x00501821, 0x86220000, 0x01009021,
  0x0080a821, 0x00621023, 0x00c09821, 0x24070000, 0x0c000000, 0x30450000, 0x86220000, 0x02a02021,
];
export const FRAME_SIGNATURE = [
  0x08000000, 0x240a0000, 0x08000000, 0x240a0000, 0x27bd0000, 0xafbf0000, 0xafbe0000, 0xafb70000,
  0xafb60000, 0xafb50000, 0xafb40000, 0x0140a021, 0x00141040, 0x00541021, 0x00021880, 0xafb30000,
];
export const ZENNY_SIGNATURE = [
  0x27bd0000, 0x3c060000, 0xafbf0000, 0x24c60000, 0x27a50000, 0x24040000, 0x84c30000, 0x84c20000,
  0x24840000, 0xa4a30000, 0xa4a20000, 0x24c60000, 0x1c800000, 0x24a50000, 0x3c020000, 0x8c440000,
  0x24050000, 0x0c000000, 0x00a03021, 0x3c020000, 0x8c440000, 0x0c000000, 0x00002821, 0x3c020000,
  0x8c440000, 0x97a50000, 0x97a60000, 0x97a70000, 0x97a80000, 0x0c000000,
];
export const PAGES_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000,
  0x00a0a821, 0x00c09821, 0x00e09021, 0x01008821, 0x0c000000, 0x00808021, 0xafa20000, 0x3c020000,
  0x7c118e20, 0x34420000, 0x00510018, 0x00111fc2, 0x00001010, 0x00021143, 0x00431021, 0x50400000,
];

export const GAUGE_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafbe0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000,
  0xafb20000, 0xafb10000, 0xafb00000, 0x0080a821, 0x90c40000, 0x24030000, 0x00a08021, 0x00e0f021,
  0xa7a80000, 0x14830000, 0x00c09821, 0x3c020000, 0x8c440000, 0x0c000000, 0x02602821, 0x90520000,
];
export const SLOTS_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000,
  0xafb10000, 0xafb00000, 0x3c020000, 0x8c440000, 0x00c0a821, 0x00e0b821, 0x01009021, 0x0c000000,
  0x00a09821, 0x30510000, 0x3c020000, 0x8c440000, 0x0c000000, 0x02602821, 0x02228023, 0x3c020000,
];
export const RARITY_SIGNATURE = [
  0x30e20000, 0x50400000, 0x30c20000, 0x24a20000, 0x30450000, 0x30c20000, 0x00021e00, 0x3c020000,
  0x30a40000, 0x24420000, 0x00441021, 0x90440000, 0x3c020000, 0x24420000, 0x00042080, 0x00441021,
  0x8c420000, 0x03e00008, 0x00621025, 0x3c020000, 0x30a30000, 0x24420000, 0x00431021, 0x03e00008,
  0x90420000,
];
export const CARD_WINDOW_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafbe0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000,
  0xafb20000, 0xafb10000, 0x0140b021, 0x3c020000, 0xafb00000, 0x01208021, 0x001618c0, 0x24420000,
  0x0043b821, 0x3c020000, 0x24420000, 0x01008821, 0x00e09021, 0x0043f021, 0x00c09821, 0x00a0a021,
];
/** Its call of `cardPages`, at its offset. */
export const CARD_PAGES_CALL = 0x16c;
export const MATERIAL_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000,
  0xafb10000, 0xafb00000, 0x00a08021, 0x3c030000, 0x90650000, 0x00809021, 0x00e0b021, 0x3c030000,
  0x90640000, 0xa3a50000, 0x00c0a821, 0x3c030000, 0x90650000, 0xa3a40000, 0x0100b821, 0x3c030000,
  0x90640000, 0xa3a50000, 0x3c030000, 0x90650000, 0xa3a40000, 0x3c030000, 0x90640000, 0xa3a50000,
];
export const ATTRIBUTES_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafbe0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000,
  0xafb20000, 0xafb10000, 0xafb00000, 0x8c930000, 0x00a08021, 0x0080a821, 0x3c020000, 0x8c440000,
  0xa7a60000, 0x24050000, 0x00e0a021, 0x0100b021, 0x0c000000, 0x00a03021, 0x02a02021, 0x0c000000,
  0x02602821, 0x02a02021, 0x02602821, 0x0c000000, 0x02003021, 0x02a02021, 0x02602821, 0x02003021,
  0x27a70000, 0x27a80000, 0x0c000000, 0x27a90000,
];
/** Its calls, at their offsets. */
export const ATTRIBUTES_CALLS = {
  rf_tree_keep: 0x5c,
  rf_tree_hold: 0x6c,
  rf_tree_read: 0x88,
  rf_tree_scale: 0x16c,
  rf_tree_restore: 0x190,
} as const;
export const AFFINITY_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb70000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000,
  0xafb10000, 0xafb00000, 0x00809021, 0x90c40000, 0x24030000, 0x00a08821, 0x00e08021, 0x0100b821,
  0x0120a021, 0x10830000, 0x00c09821, 0x24030000, 0x54830000, 0x8fbf0000, 0x02402021, 0x0c000000,
  0x02202821, 0x02603021, 0x02402021, 0x02202821, 0x24160000, 0x0c000000, 0x00009821, 0x02402021,
];
/** And its. */
export const AFFINITY_CALLS = { rf_tree_keen: 0x84, rf_tree_special: 0xa0 } as const;
/** From the icons' tint to the text's colour. */
export const RARITY_COLOUR = 0x4c;

/** The Create screen's routines and the HUD's equipment icon, or why not. */
export function findScreenParts(eboot: Buffer): Record<string, number> | string {
  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [titleBar, frame, zenny, pages] = findUnique(
    eboot,
    segment,
    [TITLE_BAR_SIGNATURE, FRAME_SIGNATURE, ZENNY_SIGNATURE, PAGES_SIGNATURE],
    maskImmediates,
  );
  const [gauge, slots, rarity, attributes] = findUnique(
    eboot,
    segment,
    [GAUGE_SIGNATURE, SLOTS_SIGNATURE, RARITY_SIGNATURE, ATTRIBUTES_SIGNATURE],
    maskImmediates,
  );
  const [cardWindow, material, affinity] = findUnique(
    eboot,
    segment,
    [CARD_WINDOW_SIGNATURE, MATERIAL_SIGNATURE, AFFINITY_SIGNATURE],
    maskImmediates,
  );
  const [icon] = findUnique(eboot, segment, [EQUIPMENT_ICON_SIGNATURE]);
  if (titleBar == null || frame == null || zenny == null || pages == null || icon == null) {
    return "this EBOOT's Create screen code doesn't match";
  }
  if (gauge == null || slots == null || rarity == null || attributes == null || affinity == null) {
    return "this EBOOT's weapon card doesn't match";
  }
  if (cardWindow == null || material == null) return "this EBOOT's info window doesn't match";
  const calls: Record<string, number> = {};
  for (const [name, pc] of [
    ...Object.entries(ATTRIBUTES_CALLS).map(([name, at]) => [name, attributes + at] as const),
    ...Object.entries(AFFINITY_CALLS).map(([name, at]) => [name, affinity + at] as const),
    ["rf_tree_card_pages", cardWindow + CARD_PAGES_CALL] as const,
  ]) {
    const word = eboot.readUInt32LE(segment.offset + (pc - segment.vaddr));
    if (op(word) !== 3) return "this EBOOT's weapon card doesn't match";
    calls[name] = jumpTarget(word, pc);
  }
  return {
    rf_tree_title_bar: titleBar,
    rf_tree_frame: frame,
    rf_tree_zenny: zenny,
    rf_tree_pages: pages,
    rf_tree_gauge: gauge,
    rf_tree_slots: slots,
    rf_tree_rarity_colour: rarity + RARITY_COLOUR,
    rf_tree_card: cardWindow,
    rf_tree_material: material,
    ...calls,
    rf_equipment_icon: icon,
  };
}

export interface WeaponTreeFeature {
  externs: Record<string, number>;
  /** Hook 8's calls: the town's of the smithy's task, and the task's two of its drawing. */
  calls: HookCall[];
  /** The armor's create entries, as the smithy's check reads them (new gear's). */
  armorCreate: number;
}

/** The smithy's call and the blob's externs, or why not. */
export function prepareWeaponTree(
  game: Pick<GameData, "eboot" | "resolver" | "lobbyTask">,
): WeaponTreeFeature | string {
  const sites = findWeaponTreeSites(game.lobbyTask);
  if (typeof sites === "string") return sites;
  const names = findTextNames(game.eboot);
  if (typeof names === "string") return names;
  const tables = findWeaponTables(game);
  if (typeof tables === "string") return tables;
  const screen = findScreenParts(game.eboot);
  if (typeof screen === "string") return screen;
  const check = findSmithyCheck(game.eboot, sites.externs.rf_tree_creatable!);
  if (typeof check === "string") return check;
  if (check.weapons !== tables.rf_tree_create) return "this game's smithy check doesn't match";
  return {
    externs: { ...sites.externs, ...tables, ...names, ...screen, ...check.externs },
    calls: sites.calls,
    armorCreate: check.armor,
  };
}

export const weaponTreeObjects = () => decodeObjects(WEAPON_TREE_OBJECTS);

export const weaponTree: LoaderFeature = {
  title: "Weapon tree",
  on: (settings) => settings["smithy.weaponTree"],
  prepare: ({ game }) => {
    const found = prepareWeaponTree(game);
    if (typeof found === "string") return found;
    const confirm = game.region === "jp" ? "○" : "×";
    return {
      externs: found.externs,
      calls: found.calls,
      objects: weaponTreeObjects(),
      report: {
        title: "Weapon tree",
        notes: [
          `The smithy's Create Weapon opens a tree, like the Blacksmith site's and drawn as the game's Create screen: every weapon of a class under the one it improves from, with its rarity, attack, element, slots and sharpness, what creating or improving it takes, and which you own or can make now. L and R change the class, □ shows the weapon itself, with SELECT there for its info (notes, shots, coatings) and what it takes by name, ${confirm} on a weapon you can make goes to the smithy's own question to create or improve it, then back to the tree. △ changes how a weapon's made, when there's more than one way. Ancient and Rusted shards are polished at the end of their class's tree.`,
        ],
        lines: [],
        summary: "Weapon tree: in the smithy's Weaponcraft",
      },
    };
  },
};
