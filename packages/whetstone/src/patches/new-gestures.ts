/**
 * New gestures (`hunter.gestures`): a second page in the game's Gestures, with
 * Shrug on it. The blob code is `blob/new-gestures.c`, on eight calls of hook
 * 8; the motions are `src/gestures/`.
 *
 * What the game does (EU addresses; the code is the same on every disc):
 *
 * - The page is the EBOOT's, for the village's START menu, the hall's and a
 *   quest's. `draw(hud)` (0x0883B870) draws a window, the cursor and the 12
 *   names, message IDs in a table (0x089AD030) looked up one by one.
 *   `input(hud, buttons)` (0x0883BA38) moves the cursor (`+0x57F`), coming
 *   round at each edge, and × puts it plus one in the hunter's `+0x565`.
 *   Each has two calls.
 * - The hunter's idle, and most gestures, hand that to `start(hunter)`
 *   (0x088DAA54), which takes an action from 13 bytes (0x089B64FC, 0 for no
 *   choice) and starts it in action group 6. Three zero bytes follow them.
 * - A started action is sent to the other hunters: the hall's packet has a
 *   byte for it (0x09AB0804), a quest's 7 bits (0x09A70B38).
 * - Each frame the group goes to `actions(hunter)`: `lobby_task`'s
 *   (0x09AAFBF0), which passes over an action it doesn't know, and
 *   `game_task`'s (0x09A8BBB0), which has the hunter stand for one. Bow (9)
 *   sets motion 621 on its first frame, and stands when it has played.
 * - A motion is found (0x088D6108) through a global (0x09A4F0C4), whose `+0x40`
 *   is the table of tables: 634 to 639 and 734 to 739 are empty on every disc.
 */
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { decodeObjects } from "../blob/link.js";
import { NEW_GESTURES_OBJECTS } from "../blob/new-gestures-object.js";
import type { GameData, LoadedOverlay } from "../game/load.js";
import { buildGestureMotions } from "../gestures/motions.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { HookSites, LoaderCall } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import {
  findAll,
  findUnique,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  masked,
  maskCall,
  type Segment,
  segmentWords,
} from "./mips.js";
import { findSoundExterns } from "./send-all.js";

/** The draw's names (EU 0x0883B97C): `lui; sll; addiu`, the table's address, on to its look-up. */
export const NAMES_CODE = [
  0x3c02089b, 0x00131840, 0x2442d030, 0x00009021, 0x00008821, 0x00438021, 0x00111040, 0x02021021,
  0x94450000, 0x3c02089d, 0x0e214547, 0x8c44c438,
];
const NAME_CALL = 10;
/** The draw's first instruction, from there, and its four loads of the window's place (`lui; lhu`). */
const DRAW_START = -0x10c;
const RECT_LUI = 4;
const RECT_LHU = 8;

/** `input` (EU 0x0883BA38) as far as the first move of the cursor. */
export const INPUT_CODE = [
  0x27bdffe0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x9082057f, 0x00a08021, 0x00808821, 0x00021082,
  0xa3a2001e, 0x9083057f, 0x04610004, 0x30620003,
];
/** Its last words, exactly: `lbu $v1, 0x57F($s1); lw $v0, 0x530($s1); addiu $v1, 1; sb $v1, 0x565($v0)`. */
const CHOICE = 0xb0;
export const CHOICE_CODE = [0x9223057f, 0x8e220530, 0x24630001, 0xa0430565];

/** `start` (EU 0x088DAA54): the choice, `lui; addiu` of the actions, and the hunter's own call. */
export const START_CODE = [
  0x27bdfff0, 0xafbf000c, 0x90830565, 0x5060000b, 0x8fbf000c, 0x3c02089b, 0x8c990000, 0x244264fc,
  0x00431021, 0x90460000, 0x8f39006c, 0x24050006,
];
const ACTIONS_LUI = 5;
const ACTIONS_ADDIU = 7;
/** The actions of no choice and the 12 gestures, and the free bytes after them. */
export const ACTIONS = [0, 2, 9, 0xf, 0x10, 0xb, 7, 0xe, 8, 5, 0xa, 0xd, 3, 0, 0, 0];

/** The motions' look-up (EU 0x088D6108): the global (`lui; lw`), then its `+0x40`. */
export const MOTION_CODE = [
  0x27bdfff0, 0x2ca203e8, 0x14400005, 0xafbf000c, 0x0e219495, 0x00000000, 0x10000028, 0x8fbf000c,
  0x3c0209a5, 0x8c42f0c4, 0x54400005, 0x8c470040,
];
const BANK_LUI = 8;

/** `actions`, from its first instruction: the town's (EU 0x09AAFBF0) and a quest's (EU 0x09A8BBB0). */
export const TOWN_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x90830299, 0x2c610012, 0x1020003e, 0x00808021,
];
export const QUEST_CODE = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0c000000, 0x00808021, 0x92020299, 0x2c410011,
];

const overlaySegment = ({ ovl }: LoadedOverlay): Segment => ({
  offset: 0,
  vaddr: ovl.loadBase,
  size: ovl.reader.buf.length,
});

/** The page's and the gestures' code, or why it can't be found. */
export function findGestures(
  game: Pick<GameData, "eboot" | "lobbyTask" | "gameTask">,
  { segment }: Pick<HookSites, "segment">,
): { externs: Record<string, number>; calls: LoaderCall[] } | string {
  const why = "this game's Gestures page doesn't match";
  const at = segmentWords(game.eboot, segment);
  const [names, input, start, motion] = findUnique(
    game.eboot,
    segment,
    [NAMES_CODE, INPUT_CODE, START_CODE, MOTION_CODE].map(masked),
    maskImmediates,
  );
  if (names == null || input == null || start == null || motion == null) return why;
  const draw = names + DRAW_START;
  const actions = hiLo(at(start + ACTIONS_LUI * 4), at(start + ACTIONS_ADDIU * 4));
  const free = ACTIONS.every(
    (action, k) => ((at(actions + (k & ~3)) >>> ((k & 3) * 8)) & 0xff) === action,
  );
  if (!free || !CHOICE_CODE.every((w, k) => at(input + CHOICE + k * 4) === w)) return why;

  const calls: LoaderCall[] = [];
  for (const target of [input, draw]) {
    const found = jalsTo(game.eboot, segment, target);
    if (found.length !== 2) return why;
    calls.push(...found.map((call) => ({ call, target })));
  }
  const nameCall = names + NAME_CALL * 4;
  calls.push({
    call: nameCall,
    target: jumpTarget(at(nameCall), nameCall),
    site: "rf_gestures_name_site",
  });
  const groups = [
    { overlay: game.lobbyTask, code: TOWN_CODE, calls: 2 },
    { overlay: game.gameTask, code: QUEST_CODE, calls: 1 },
  ].map(({ overlay, code, calls: count }) => {
    const { buf } = overlay.ovl.reader;
    const found = findAll(buf, code, 0, buf.length, maskCall);
    const target = overlay.ovl.loadBase + found[0]!;
    const from = found.length === 1 ? jalsTo(buf, overlaySegment(overlay), target) : [];
    calls.push(...from.map((call) => ({ call, target, overlay })));
    return from.length === count ? target : null;
  });
  const [town, quest] = groups;
  if (town == null || quest == null) return "this game's gestures don't match";
  return {
    externs: {
      rf_gestures_input: input,
      rf_gestures_draw: draw,
      rf_gestures_names: hiLo(at(names), at(names + 8)),
      rf_gestures_rect: hiLo(at(draw + RECT_LUI), at(draw + RECT_LHU)),
      rf_gestures_actions: actions,
      rf_gestures_town: town,
      rf_gestures_quest: quest,
      rf_gestures_bank: hiLo(at(motion + BANK_LUI * 4), at(motion + BANK_LUI * 4 + 4)),
    },
    calls,
  };
}

/** The new gestures' motions, with the breathing of this disc's hunter, or why they can't be made. */
export function gestureMotions(game: GameData): Buffer | string {
  const files = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
  try {
    return buildGestureMotions((name) => {
      const index = files.get(name);
      if (index === undefined || index >= game.dataBin.fileCount)
        throw new Error(`no ${name} on the disc`);
      return game.dataBin.read(index);
    });
  } catch (error) {
    // A disc with the hunter's motions modded gets the rest of Whetstone all the same.
    return `the hunter's motions can't be read (${error instanceof Error ? error.message : String(error)})`;
  }
}

export const newGesturesObjects = () => decodeObjects(NEW_GESTURES_OBJECTS);

const TITLE = "New gestures";
const report: Report = {
  title: TITLE,
  summary: "New gestures: Shrug, on a second page of Gestures",
  notes: [
    "Gestures in the START menu has a second page, past the first's edge or with L and R, with a new gesture: Shrug.",
  ],
  lines: [],
};

export const newGestures: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["hunter.gestures"],
  prepare: ({ game, sites }) => {
    if (typeof sites === "string") return sites;
    const found = findGestures(game, sites);
    if (typeof found === "string") return found;
    const text = findTextExterns(game.eboot, sites);
    if (typeof text === "string") return text;
    const sound = findSoundExterns(game.eboot, sites.segment);
    if (typeof sound === "string") return sound;
    const motions = gestureMotions(game);
    if (typeof motions === "string") return motions;
    return {
      objects: newGesturesObjects(),
      externs: {
        ...found.externs,
        rf_printer: text.rf_printer!,
        rf_print: text.rf_print!,
        rf_fill: text.rf_fill!,
        rf_sound: sound.rf_sound!,
        rf_sound_object: sound.rf_sound_object!,
      },
      calls: found.calls,
      data: { rf_new_gesture_motions: motions },
      report,
    };
  },
};
