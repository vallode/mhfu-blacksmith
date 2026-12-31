/**
 * Keeps the HUD, menus and text in shape on another screen ratio
 * (`camera.aspect`), pins the quest HUD to a narrower screen's top and bottom
 * (`camera.hudEdges`) and draws the quest HUD smaller (`hud.size`,
 * `hud.minimapSize`): two hooks and eleven calls for `blob/ratio.c`, found here
 * on each disc.
 *
 * What the game does (EU addresses; the code is the same on every disc):
 *
 * - Everything drawn flat is "through" vertices in screen pixels, written
 *   into the frame's display list buffer, and a block of GE commands that
 *   one routine, `link(lists, commands, words, layer)` (EU 0x088596C8),
 *   chains into its layer. The lists object (`*0x08A62C40`) keeps which
 *   buffer is being filled (+4) and two 256 KB buffers from +0x198.
 * - The world-to-screen projection, `project(camera, out, in)` (EU
 *   0x08814674), places what's drawn flat over the world.
 *
 * Moving the projection's point moves it for whoever asked, so three of the
 * game's checks that it's on screen get wider bounds (`BOUNDS_CHECKS`), and
 * the one caller that isn't drawing, the sound's panning (EU 0x08884F6C), is
 * told apart by where the projection returns to.
 *
 * The routine's first two words and the projection's `jr $ra` jump to
 * stubs in the blob (`game-hooks.ts`) that run `rf_hook9` or `rf_hook10`. They
 * leave the drawing alone until a save is loaded, so the title screens stretch.
 *
 * The quest HUD's update draws it a layer's routine at a time. The blob takes
 * the call to the hunter's panel (EU 0x0883F84C), both to the minimap and the
 * one to the item bar, and, from inside the panel's, those that draw away
 * from the top: the names over the world (0x0883FA80), a bowgun's scope
 * (0x0883FA44) and the loaded shots (0x0883FABC and, from the sharpness
 * gauge's routine, 0x08841190), which are mid-screen while the HUD object's
 * +0x57B is 0. Text is queued on the printer (strings and button icons, a
 * list a layer) and drawn at the end of the frame, so the blob moves what
 * each call queued.
 *
 * The minimap's calls also draw it smaller (`hud.minimapSize`): what they draw
 * flat shrinks towards its top right corner, (468, 32). The routine draws the
 * map 152 × 152 at (316, 32), in both views, and prints nothing.
 *
 * The clock's call and the name plates' (0x0883FA60, 0x0883FA78) let those
 * parts of the panel leave on their own (`hud.show`), as the HUD
 * hook between them does the sharpness: `blob/hud-show.c`.
 *
 * The panel and the item bar do the same towards (8, 8) and (472, 260)
 * (`hud.size`), with the text they queue: a string's 12 bytes are x and y
 * (s16), its glyphs' width and height (u8), its colour, its line height and
 * its characters (UTF-16, half a glyph wide when narrow: EU 0x08894874); a
 * button icon's 8 are x, y and its size (s16), its colour and a byte more.
 */
import { decodeObjects } from "../blob/link.js";
import { HUD_SHOW_OBJECTS } from "../blob/hud-show-object.js";
import { RATIO_OBJECTS } from "../blob/ratio-object.js";
import type { LoaderPlan } from "../loader-plan.js";
import { notApplied, type Report } from "../report.js";
import type { WhetstoneSettings } from "../settings.js";
import { PROJECT_SIGNATURE } from "./damage.js";
import { HOOK, type EntryHook, type HookCall, type HookSites } from "./game-hooks.js";
import { findPrinter } from "./hud-text.js";
import { findUnitManager } from "./two-comrades.js";
import {
  codeSegment,
  findUnique,
  jalsTo,
  jTo,
  jumpTarget,
  maskWord,
  type Segment,
  segmentWords,
  segmentOffset,
  JR_RA,
} from "./mips.js";

/** The linking routine, whole: exact words. */
export const LINK_SIGNATURE = [
  0x00071080, 0x00444021, 0x24c2fffe, 0x00021080, 0x00a23021, 0x3c02ff00, 0x00a21024, 0x00051a00,
  0x8d070148, 0x00022202, 0x3c021000, 0x8ce50000, 0x00822025, 0x00031a02, 0xacc50000, 0x8ce50004,
  0x3c020800, 0x00621025, 0xacc50004, 0xace40000, 0xace20004, 0xad060148, 0x03e00008, 0x24020001,
];
/** `jr $ra` in the projection, from its start, and the words there. */
const PROJECT_RETURN = 0x14c;
const PROJECT_DELAY = 0x27bd0020; // addiu $sp, $sp, 0x20

/**
 * The game's checks that a projected point is on screen, whose bounds have to
 * take the point the hook moved: each bound's `lui` goes to where the widest
 * ratio would put it. What's further off screen is only drawn and clipped.
 */
export const BOUNDS_CHECKS = [
  {
    // EU 0x08835560: -60 < x < 700, -20 < y < 500.
    signature: [
      0x3c02433e, 0x4482d000, 0x3c023f80, 0x4482c800, 0x3c02442f, 0x4482c000, 0x3c02c270,
      0x4482b800, 0x3c0243fa, 0x4482b000, 0x3c02c1a0, 0x00009021, 0x4482a800, 0x4480a000,
    ],
    words: [
      [4, 0x3c024492], // x < 1168
      [6, 0x3c02c3b8], // x > -368
      [8, 0x3c02441c], // y < 624
      [10, 0x3c02c290], // y > -72
    ],
  },
  {
    // EU 0x08842678: -50 < x < 562, -20 < y < 272.
    signature: [
      0x3c024348, 0x4482d000, 0x3c023f80, 0x4482c800, 0x3c02440c, 0x34428000, 0x4482b800,
      0x3c02c248, 0x4482b000, 0x3c024388, 0x4482a800, 0x3c02c1a0, 0x00008821, 0x4480c000,
      0x4482a000,
    ],
    words: [
      [4, 0x3c02445f], // x < 894
      [7, 0x3c02c3ae], // x > -348
      [9, 0x3c02439f], // y < 318
      [11, 0x3c02c290], // y > -72
    ],
  },
  {
    // EU 0x088394CC: culls an x over 0xFFFF as unsigned, so any negative one.
    // Compared signed, those are drawn.
    signature: [
      0x24038000, 0x4600000d, 0x44040000, 0x00831825, 0x02c3082b, 0x14200059, 0x00000000,
      0x92430480, 0x2402001c, 0x5462000f, 0x92030016, 0x82030003,
    ],
    words: [[4, 0x02c3082a]], // slt for sltu
  },
] as const;
/** What follows the sound panning's call of the projection (EU 0x08884F74). */
export const SOUND_SIGNATURE = [
  0xc7a10030, 0x44800000, 0x4600083c, 0x00000000, 0x45020003, 0xc7a00030, 0xe7a00030, 0xc7a00030,
  0x3c0343f0, 0x44830800, 0x4601003f, 0x00000000,
];

/** The hunter's panel's routine, from its start to its `jal gauges`, and its first words. */
const PANEL_GAUGES = 0x70;
export const PANEL_PROLOGUE = [0x27bdfff0, 0xafbf000c, 0xafb00008];
/** From `jal gauges` to the call that draws the names over the world. */
const GAUGES_NAMES = 0x18;
/** And to the clock's call before it, and the name plates' after it. */
const GAUGES_CLOCK = -0x08;
const GAUGES_PLATES = 0x10;
const MOVE_A0_S0 = 0x02002021;
/** Calls in the panel's routine, from its start: the scope's overlay and the shots with the HUD off. */
const PANEL_SCOPE = 0x4c;
const PANEL_SHOTS = 0xc4;
/** From `jal gauges` to the sharpness gauge's call, and in its routine to its call for the shots. */
const GAUGES_SHARPNESS = 0x08;
const SHARPNESS_SHOTS = 0x90;
const MOVE_A0_S1 = 0x02202021;
/** From the panel's call in the HUD's update to the call after the minimap's: the selection's overlay. */
const SELECTION_CALL = 0x10;
/** The menu layer's last two calls, the minimap and the item bar (EU 0x0883FD0C), masked. */
export const MAP_SIGNATURE = [
  0x92020554, 0x14400005, 0x00000000, 0x0c000000, 0x02002021, 0x0c000000, 0x02002021,
];

/**
 * The calls `blob/ratio.c` pins the HUD by, in its order: the panel, the
 * minimap's two, the item bar, the names over the world, the scope, the shots' two, the
 * selection's overlay, the clock and the name plates.
 */
function findPins(eboot: Buffer, segment: Segment, gauges: number): HookCall[] | string {
  const at = segmentWords(eboot, segment);
  const isCall = (word: number) => word >>> 26 === 0x03;
  const callsTo = (target: number): HookCall[] =>
    jalsTo(eboot, segment, target).map((call) => ({ call, target }));
  const panel = gauges - PANEL_GAUGES;
  const names = gauges + GAUGES_NAMES;
  const clock = gauges + GAUGES_CLOCK;
  const plates = gauges + GAUGES_PLATES;
  const call = (vaddr: number): HookCall => ({
    call: vaddr,
    target: jumpTarget(at(vaddr), vaddr),
  });
  const scope = panel + PANEL_SCOPE;
  const hidden = panel + PANEL_SHOTS;
  const sharpness = gauges + GAUGES_SHARPNESS;
  if (![names, scope, hidden, sharpness, clock, plates].every((vaddr) => isCall(at(vaddr)))) {
    return "this EBOOT's HUD code doesn't match";
  }
  const shots = call(sharpness).target + SHARPNESS_SHOTS;
  const panelCalls = callsTo(panel);
  const [map] = findUnique(eboot, segment, [MAP_SIGNATURE]);
  if (
    PANEL_PROLOGUE.some((w, k) => at(panel + k * 4) !== w) ||
    panelCalls.length !== 1 ||
    [names, clock, plates].some((vaddr) => at(vaddr + 4) !== MOVE_A0_S0) ||
    at(scope + 4) !== MOVE_A0_S0 ||
    at(shots - 4) !== MOVE_A0_S1 ||
    at(shots) !== at(hidden) ||
    map == null
  ) {
    return "this EBOOT's HUD code doesn't match";
  }
  // The selection's overlay: the L-held list's cursor, arrows and button icons, called from the HUD's update after the item bar's own call.
  const selection = panelCalls[0]!.call + SELECTION_CALL;
  if (!isCall(at(selection))) return "this EBOOT's HUD code doesn't match";
  const maps = callsTo(jumpTarget(at(map + 12), map + 12));
  const items = callsTo(jumpTarget(at(map + 20), map + 20));
  if (maps.length !== 2 || items.length !== 1) return "this EBOOT's HUD code doesn't match";
  return [
    panelCalls[0]!,
    ...maps,
    items[0]!,
    ...[names, scope, hidden, shots].map(call),
    ...[selection, clock, plates].map(call),
  ];
}

export interface RatioSites {
  hooks: EntryHook[];
  /** The HUD's calls, which go through hook 8 from the site `rf_ratio_pins` says. */
  calls: HookCall[];
  externs: Record<string, number>;
  /** Widens the on-screen checks; goes in with the hooks. */
  patch: (eboot: Buffer) => void;
}

/** The hooks' sites and the rest in the vanilla EBOOT, or why not. */
export function findRatioSites(
  vanillaEboot: Buffer,
  hud: Pick<HookSites, "hud" | "pad">,
): RatioSites | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [link, project] = findUnique(vanillaEboot, segment, [
    LINK_SIGNATURE.map(maskWord),
    PROJECT_SIGNATURE,
  ]);
  if (link == null) return "this EBOOT's drawing code doesn't match";
  const offsetOf = segmentOffset(segment);
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(offsetOf(vaddr));
  const end = project == null ? null : project + PROJECT_RETURN;
  if (end == null || at(end) !== JR_RA || at(end + 4) !== PROJECT_DELAY) {
    return "this EBOOT's projection code doesn't match";
  }
  const [sound, ...checks] = findUnique(
    vanillaEboot,
    segment,
    [SOUND_SIGNATURE, ...BOUNDS_CHECKS.map((c) => c.signature)],
    (word) => word,
  );
  if (sound == null) return "this EBOOT's sound code doesn't match";
  if (checks.some((c) => c == null)) return "this EBOOT's on-screen checks don't match";
  const calls = findPins(vanillaEboot, segment, segment.vaddr + (hud.hud - segment.offset));
  if (typeof calls === "string") return calls;
  const printer = findPrinter(vanillaEboot, { segment, pad: hud.pad });
  if (printer == null) return "this EBOOT's main loop doesn't match";
  return {
    hooks: [
      // The two words it loses run in the stub, which goes on at the third.
      { hook: HOOK.draw, site: link, words: 2, resume: [at(link), jTo(link + 8), at(link + 4)] },
      // Its delay slot stays; the stub returns for it.
      { hook: HOOK.project, site: end, words: 1, resume: [JR_RA, 0], caller: true },
    ],
    calls,
    externs: { rf_ratio_sound: sound, rf_printer: printer },
    patch: (eboot) => {
      BOUNDS_CHECKS.forEach(({ words }, k) => {
        for (const [n, word] of words) eboot.writeUInt32LE(word, offsetOf(checks[k]! + n * 4));
      });
    },
  };
}

export const ratioObjects = () => [
  ...decodeObjects(RATIO_OBJECTS),
  ...decodeObjects(HUD_SHOW_OBJECTS),
];

type HudSize = WhetstoneSettings["hud.size"];
/** The HUD's sizes as `blob/ratio.c`'s `sizes` has them: the save keeps a place here + 1. */
export const HUD_SIZES: readonly HudSize[] = ["100", "75", "50"];
export const hudSizeChoice = (size: HudSize) => HUD_SIZES.indexOf(size);

/** The HUD's parts with a size of their own: what each one's setting changes. */
const HUD_PARTS = [
  {
    key: "hud.size",
    title: "HUD size",
    note: (size: HudSize) =>
      `In a quest, the hunter's health, sharpness and name are drawn at ${size}% of their size, and so is the item bar.`,
  },
  {
    key: "hud.minimapSize",
    title: "Minimap size",
    note: (size: HudSize) =>
      `The quest's minimap is drawn at ${size}% of its size, in the top right corner.`,
  },
] as const;

type HudShow = WhetstoneSettings["hud.show"];
/** When a part shows, as `blob/hud-show.c`'s MODE_* have it: the save keeps a place here + 1. */
export const HUD_SHOWS: readonly HudShow[] = ["always", "auto", "held"];
type ItemBarPlace = WhetstoneSettings["hud.itemBarPlace"];
/** The item bar's places, the same. */
export const ITEM_BAR_PLACES: readonly ItemBarPlace[] = ["right", "middle"];

export interface HudChoice {
  title: string;
  choice: string;
  note: string;
}

/** What the settings change of the quest HUD: a part's size, when it shows, the item bar's place. */
export const hudChoices = (settings: WhetstoneSettings): HudChoice[] => [
  ...HUD_PARTS.filter(({ key }) => settings[key] !== "100").map(({ key, title, note }) => ({
    title,
    choice: `${settings[key]}%`,
    note: note(settings[key]),
  })),
  ...(settings["hud.show"] !== "always"
    ? [
        {
          title: "HUD display",
          choice: settings["hud.show"] === "auto" ? "auto" : "while L is held",
          note:
            settings["hud.show"] === "auto"
              ? "In a quest, each part of the HUD shows as it's needed, and all of them while L is held."
              : "In a quest, the HUD shows only while L is held.",
        },
      ]
    : []),
  ...(settings["hud.itemBarPlace"] === "middle"
    ? [
        {
          title: "Item bar position",
          choice: "middle",
          note: "In a quest, the item bar sits in the middle of the screen's bottom.",
        },
      ]
    : []),
];

export function hudChoiceReport({ title, choice, note }: HudChoice, inGame: boolean): Report {
  return {
    title,
    summary: `${title}: ${choice}`,
    notes: [
      note,
      ...(inGame ? ["It can be changed in game, from the START menu's Whetstone entry."] : []),
    ],
    lines: [],
  };
}

/** `camera.hudWidth`'s step in `blob/ratio.c`: a tenth of the way from 16:9's sides to the screen's. */
export const hudWidthStep = (percent: number) =>
  Math.min(10, Math.max(0, Math.round(percent / 10)));

/** The screen ratio's HUD, and the HUD's and the minimap's sizes: one object's. */
export function prepareScreenRatio(plan: LoaderPlan) {
  const { game, settings } = plan.context;
  const { sites, externs, reports } = plan;
  if (typeof sites === "string") {
    for (const { title } of plan.hudChoices) reports.push(notApplied(title, sites));
    return;
  }
  const found = findRatioSites(game.eboot!, sites);
  if (typeof found === "string") {
    plan.ratioWhy = found;
    for (const { title } of plan.hudChoices) reports.push(notApplied(title, found));
    return;
  }
  plan.ratio = found;
  Object.assign(externs, found.externs);
  // Without it the names don't show for a hurt partner; the rest does.
  const units = findUnitManager(game.gameTask);
  if (units !== null) externs.rf_show_units = units;
  // The disc's choice + 1: an extern's address is never 0 (`blob/ratio.c`).
  externs.rf_ratio_edges = settings["camera.hudEdges"] ? 2 : 1;
  externs.rf_hud_width = hudWidthStep(settings["camera.hudWidth"]) + 1;
  externs.rf_minimap_size = hudSizeChoice(settings["hud.minimapSize"]) + 1;
  externs.rf_hud_size = hudSizeChoice(settings["hud.size"]) + 1;
  externs.rf_show_mode = HUD_SHOWS.indexOf(settings["hud.show"]) + 1;
  externs.rf_show_items_place = ITEM_BAR_PLACES.indexOf(settings["hud.itemBarPlace"]) + 1;
  (plan.ratioWanted ? plan.objects : plan.optional).push(...ratioObjects());
}
