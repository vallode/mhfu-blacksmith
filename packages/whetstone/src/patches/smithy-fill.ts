/**
 * The smithy's lists without the wait (always in, with the START menu entry):
 * opening Armorcraft's list of a part froze the game for four frames, the
 * decorations' for three, and a weapon class's for two. The blob is
 * `blob/smithy-fill.c`; this finds the game's code per disc.
 *
 * What the game does (EU addresses; the same code elsewhere on US, JP and FUC):
 *
 * - Each list is filled by one call: `lobby_task`'s weapons (0x09AA2558),
 *   armor (0x09AA29B8, which its Blademaster/Gunner switch calls too) and
 *   decorations (0x09AA72C8), the only three that call the EBOOT's
 *   `creatable(_, table, entry, 0)` (0x0885DFA0), once for every entry.
 * - `creatable` counts each material in the pouch and then in the box:
 *   `count(_, item)` (0x0885C33C) walks every slot of it. The decorations'
 *   ask again, for those that can be made, with `holds(_, item, amount)`
 *   (`lobby_task`, 0x09AA48F8), which counts both the same way, and whether
 *   the box takes another with `room(_, item)` (0x0885C3DC), which walks it too.
 *
 * The calls of the three, and those of the box's count and room inside them, go through hook 8, where the runtime asks the blob first.
 */
import { decodeObjects } from "../blob/link.js";
import { SMITHY_FILL_OBJECTS } from "../blob/smithy-fill-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import {
  codeSegment,
  codeWordsOr0,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  op,
} from "./mips.js";
import { findSmithyCheck, findWeaponTreeSites } from "./weapon-tree.js";

/** The box's count (EU 0x0885C33C), all of it. */
export const BOX_COUNT_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x3c02089d, 0x8c44c438, 0x00a08821, 0x0e2143b1,
  0x249004a0, 0x7c023e20, 0x00001021, 0x18e00017, 0x00004021, 0x3226ffff, 0x00061840, 0x00661821,
  0x000320c0, 0x3c03089a, 0x2463d198, 0x00641821, 0x24650003, 0x240400ff, 0x96032f88, 0x54660008,
  0x25080001, 0x90a30000, 0x54640003, 0x86032f8a, 0x10000006, 0x240203e7, 0x00431021, 0x25080001,
  0x0107182a, 0x1460fff4, 0x26100004, 0x8fbf000c, 0x8fb10008, 0x8fb00004, 0x03e00008, 0x27bd0010,
];
/** Its words that hold addresses: the save's lui/lw, the call of the box's slots, the items' lui/addiu. */
const BOX_COUNT = { save: 4, slots: 7, items: 17 } as const;
const BOX_COUNT_ADDRESSES = new Set([4, 5, 7, 17, 18]);
/** The box's room for an item (EU 0x0885C3DC), all of it. */
export const BOX_ROOM_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x3c02089d, 0x8c44c438, 0x30b0ffff, 0x1200000b,
  0x249104a0, 0x00101040, 0x00501021, 0x000218c0, 0x3c02089a, 0x2442d19b, 0x00431021, 0x90430000,
  0x240200ff, 0x14620003, 0x00000000, 0x10000016, 0x00001021, 0x0e2143b1, 0x00000000, 0x7c022e20,
  0x00001021, 0x18a00010, 0x00003021, 0x24040063, 0x96232f88, 0x14700005, 0x00000000, 0x86232f8a,
  0x00831823, 0x10000004, 0x00431021, 0x54600003, 0x24c60001, 0x24420063, 0x24c60001, 0x00c5182a,
  0x1460fff3, 0x26310004, 0x8fbf000c, 0x8fb10008, 0x8fb00004, 0x03e00008, 0x27bd0010,
];
/** Its words that hold addresses, as the count's: the save's, the items', the call of the box's slots. */
const BOX_ROOM = { items: 12, slots: 21 } as const;
const BOX_ROOM_ADDRESSES = new Set([4, 5, 12, 13, 21]);
/**
 * The end of the decorations' "can it be made" (EU 0x09AA91C8), after its materials: `room` of the
 * jewel (`lhu $a1, 0xc($s3)`) against how many are made.
 */
export const ROOM_ASKED_CODE = [
  0x2a420004, 0x1440fff0, 0x26310004, 0x3c0208a6, 0x8c442c50, 0x0e2170f7, 0x9665000c, 0x0050082a,
  0x50200002, 0x2a020064, 0x00001021, 0x8fbf001c,
];
const ROOM_ASKED = 0x14;
/** `creatable`'s calls of it (`where` 0 and 2), in bytes from its start. */
const CREATABLE_COUNTS = [0x160, 0x190];

/** `holds` (EU 0x09AA48F8), all of it: whether the pouch and the box have `amount` of `item`. */
export const HOLDS_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x00a08021, 0x3202ffff, 0x14400003, 0x00c08821,
  0x1000000c, 0x24020001, 0x3c0208a6, 0x0c000000, 0x8c442c50, 0x02002821, 0x7c028620, 0x3c0208a6,
  0x0e2170cf, 0x8c442c50, 0x02021021, 0x0051102a, 0x38420001, 0x8fbf000c, 0x8fb10008, 0x8fb00004,
  0x03e00008, 0x27bd0010,
];
/** In it, the call of the box's count. */
const HOLDS_COUNT = 0x40;

/** The blob's externs and the calls it takes, or why not. */
export function findSmithyFill(
  game: Pick<GameData, "eboot" | "lobbyTask">,
): { externs: Record<string, number>; calls: LoaderCall[] } | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const sites = findWeaponTreeSites(game.lobbyTask);
  if (typeof sites === "string") return sites;
  const creatable = sites.externs.rf_tree_creatable!;
  // That `creatable`'s code is the one CREATABLE_COUNTS is of.
  const check = findSmithyCheck(game.eboot, creatable);
  if (typeof check === "string") return check;
  const eboot = codeWordsOr0(
    game.eboot.subarray(segment.offset, segment.offset + segment.size),
    segment.vaddr,
  );
  const counts = CREATABLE_COUNTS.map((at) => creatable + at);
  const [count, other] = counts.map((at) => (op(eboot(at)) === 3 ? jumpTarget(eboot(at), at) : 0));
  if (!count || count !== other) return "this game's smithy check doesn't match";
  const word = (k: number) => eboot(count + k * 4);
  /** Whether the EBOOT has `code` at `from`, but for the words at `addresses`, which move between discs. */
  const has = (from: number, code: readonly number[], addresses: ReadonlySet<number>) =>
    code.every((w, k) => {
      const now = eboot(from + k * 4);
      return addresses.has(k) ? maskImmediates(now) === maskImmediates(w) : now === w;
    });
  if (!has(count, BOX_COUNT_CODE, BOX_COUNT_ADDRESSES)) {
    return "this game's count of the Item Box doesn't match";
  }

  const { reader, loadBase } = game.lobbyTask.ovl;
  const code = reader.buf;
  const lobby = { offset: 0, vaddr: loadBase, size: code.length & ~3 };
  const at = codeWordsOr0(code, loadBase);
  const fills = jalsTo(code, lobby, creatable).map((call) => functionStart(code, lobby, call));
  const [weapons, armor, decorations] = fills;
  if (
    fills.length !== 3 ||
    weapons == null ||
    armor == null ||
    decorations == null ||
    new Set(fills).size !== 3
  ) {
    return "this game's smithy lists don't match";
  }
  const [holds, asked] = findUnique(
    code,
    lobby,
    [HOLDS_CODE, ROOM_ASKED_CODE].map((words) => words.map(maskImmediates)),
    maskImmediates,
  );
  const held = (holds ?? 0) + HOLDS_COUNT;
  if (holds == null || op(at(held)) !== 3 || jumpTarget(at(held), held) !== count) {
    return "this game's smithy materials check doesn't match";
  }
  const slots = jumpTarget(word(BOX_COUNT.slots), count + BOX_COUNT.slots * 4);
  const items = hiLo(word(BOX_COUNT.items), word(BOX_COUNT.items + 1));
  const roomCall = (asked ?? 0) + ROOM_ASKED;
  const room = asked == null || op(at(roomCall)) !== 3 ? 0 : jumpTarget(at(roomCall), roomCall);
  if (
    !room ||
    !has(room, BOX_ROOM_CODE, BOX_ROOM_ADDRESSES) ||
    jumpTarget(eboot(room + BOX_ROOM.slots * 4), room + BOX_ROOM.slots * 4) !== slots ||
    // This one's points at the byte in the first record.
    hiLo(eboot(room + BOX_ROOM.items * 4), eboot(room + BOX_ROOM.items * 4 + 4)) !== items + 3
  ) {
    return "this game's room in the Item Box doesn't match";
  }
  const overlay = game.lobbyTask;
  const calls = [weapons, armor, decorations].map((target) =>
    jalsTo(code, lobby, target).map((call): LoaderCall => ({ call, target, overlay })),
  );
  if (calls.some((c) => c.length === 0)) return "this game's smithy lists don't match";
  return {
    externs: {
      rf_fill_weapons: weapons,
      rf_fill_armor: armor,
      rf_fill_decorations: decorations,
      rf_fill_box_count: count,
      rf_fill_box_room: room,
      rf_fill_box_slots: slots,
      rf_fill_items: items,
    },
    calls: [
      ...calls.flat(),
      ...counts.map((call) => ({ call, target: count })),
      { call: held, target: count, overlay },
      { call: roomCall, target: room, overlay },
    ],
  };
}

export const smithyFillObjects = () => decodeObjects(SMITHY_FILL_OBJECTS);

export const smithyFill: LoaderFeature = {
  title: "Faster smithy lists",
  prepare: ({ game }) => {
    const found = findSmithyFill(game);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: smithyFillObjects(),
      report: {
        title: "Faster smithy lists",
        notes: ["The smithy's lists of weapons, armor and decorations open without a freeze."],
        lines: [],
        summary: "Faster smithy lists",
      },
    };
  },
};
