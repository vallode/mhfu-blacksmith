/**
 * Colour-blind mode (`mods.colourBlind`): for a colour-blind player, what the
 * game tells by colour alone gets colours further apart, and the quest's
 * sharpness a letter beside its blade. Switchable in game, so it goes in
 * even when it's off (`blob/colour-blind.c`).
 *
 * The EBOOT keeps these colours in tables it reads as it draws, the same
 * bytes on EU, US, JP and FUC (EU addresses; `TABLES` has their layouts):
 *
 * - The sharpness bar's seven (0x0893AC9C), by the weapon card's gauge
 *   (0x08821080).
 * - The glow on the quest HUD's blade (0x08938860), by the sharpness routine
 *   (0x08841100). Red and orange have a blade of their own (the sprites
 *   just before it); yellow to purple share one, and from green only the
 *   glow tells them apart.
 * - The eleven item tints (0x0893AA5C).
 * - The equipment icons' tints by rarity (0x0893AECC), then the same darker.
 * - The text's `~C` colours (0x08931B3C). The text printer copies them when
 *   it's made, each through its setter (0x08890C94), which swaps red and
 *   blue, into `+0x168`; so the blob changes both.
 *
 * The blob writes the chosen set over them when a save is loaded and when the
 * setting changes; "off" writes the disc's own back.
 *
 * Each set keeps every colour near its own hue, so a red is still called red,
 * and takes it lighter or darker until no two that matter together look alike
 * to the vision it's for, while staying light enough to read on the game's
 * dark windows and the sharpness bar's black. `test/colour-blind.test.ts`
 * measures both, after Machado et al.'s 2009 simulation: OKLab distances
 * (× 100) of 12 or more, and contrast with black.
 */
import { decodeObjects } from "../blob/link.js";
import { COLOUR_BLIND_OBJECTS } from "../blob/colour-blind-object.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import type { WhetstoneSettings } from "../settings.js";
import type { HookSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findUnique, maskWord, type Segment } from "./mips.js";
import { encodeOptionalFn, findSharpnessLevel } from "./pact.js";

export type ColourBlindMode = WhetstoneSettings["mods.colourBlind"];
/** In the blob's order, `off` first. */
export const COLOUR_BLIND_MODES: readonly ColourBlindMode[] = ["off", "redGreen", "blueYellow"];

/** A colour as 0xRRGGBB, for off, red-green and blue-yellow. */
export type Colours = readonly [off: number, redGreen: number, blueYellow: number];

export const SHARPNESS: Record<string, Colours> = {
  red: [0xc50f3a, 0xb83d63, 0xab273c],
  orange: [0xe85218, 0xe35200, 0xec4500],
  yellow: [0xf3c832, 0xfee839, 0xf4c72f],
  green: [0x5ed300, 0x56cf7a, 0x60d416],
  blue: [0x3068ee, 0x3855c2, 0x3069ef],
  white: [0xf0f0f0, 0xf0f0f0, 0xf0f0f0],
  purple: [0xf000f0, 0xf951fc, 0xe23dff],
};

/** By `ItemEntry.color`; 9 is an empty slot. */
export const ITEMS: Record<string, Colours> = {
  white: [0xffffff, 0xffffff, 0xffffff],
  red: [0xff5d5d, 0xec4c23, 0xff4c4d],
  green: [0x73cb8d, 0xb3e2ae, 0x5ecf8d],
  blue: [0x96b5fd, 0x75a2ff, 0x668aeb],
  yellow: [0xffd35d, 0xffe32e, 0xffd761],
  purple: [0xb895c6, 0x9655d2, 0xb4a1cb],
  cyan: [0x9bdff0, 0x71d7ff, 0x88f4ff],
  orange: [0xff985d, 0xff972c, 0xfc9c65],
  pink: [0xed93a4, 0xcc9a9f, 0xba6c89],
  grey: [0xa0a0a0, 0x7c7885, 0x72766a],
};

/** An equipment icon's tint: white to rarity 3, then one a rarity from 4 to 10. */
export const RARITY: Record<string, Colours> = {
  white: [0xefefe9, 0xefefe9, 0xefefe9],
  green: [0x73cb8d, 0x94cbb0, 0x4beaaa],
  pink: [0xed93a4, 0xbd7a92, 0xad5d6d],
  blue: [0x96b5fd, 0x92b2ff, 0x81a9e3],
  orange: [0xff985d, 0xff9933, 0xff904f],
  red: [0xff5d5d, 0xee4b21, 0xff4a58],
  yellow: [0xffd35d, 0xffe366, 0xffc944],
  purple: [0xac5cc0, 0xa855c5, 0xb678e7],
};

/** The `~C` codes of damage numbers and rarities; white and grey (a negative critical's) stay. */
export const TEXT: Record<string, { code: number; colours: Colours }> = {
  white: { code: 0, colours: [0xffffff, 0xffffff, 0xffffff] },
  softRed: { code: 2, colours: [0xff435d, 0xf3818d, 0xff465e] },
  green: { code: 3, colours: [0x56ff56, 0xb0ff82, 0x84d803] },
  cyan: { code: 4, colours: [0x57ffff, 0x69dee8, 0x61ffff] },
  peach: { code: 6, colours: [0xffa461, 0xc87000, 0xb97b40] },
  grey: { code: 9, colours: [0xa0a0a0, 0xa0a0a0, 0xa0a0a0] },
  orange: { code: 11, colours: [0xf08200, 0xffa94a, 0xeb963d] },
  pink: { code: 15, colours: [0xff9eca, 0xcc57a2, 0xff91c4] },
  magenta: { code: 16, colours: [0xf011ee, 0xea67ff, 0xdc00f1] },
  blue: { code: 17, colours: [0x2028ff, 0x292eff, 0x222eff] },
  brightYellow: { code: 18, colours: [0xffff00, 0xffff0b, 0xfadb00] },
  red: { code: 19, colours: [0xff0000, 0xf45725, 0xff0000] },
  lavender: { code: 23, colours: [0xbe84ff, 0xc386ff, 0xb387ff] },
  amber: { code: 24, colours: [0xffc600, 0xeeaf00, 0xf5d93d] },
};
/** The codes seen together, so told apart: damage numbers', and the rarities'. */
export const TEXT_GROUPS = {
  damage: ["white", "orange", "red", "blue", "cyan", "brightYellow", "magenta", "grey"],
  rarity: ["white", "green", "pink", "cyan", "peach", "softRed", "amber", "lavender"],
} as const;

/** The dimmed equipment icons' tints are about a third as bright. */
const dim = (rgb: number): number =>
  [16, 8, 0].reduce((out, s) => out | (Math.round(((rgb >> s) & 0xff) / 3) << s), 0);

interface Table {
  /** The whole table as the discs have it. */
  bytes: string;
  /** Whether a colour's bytes are blue first; its fourth byte is always kept. */
  blueFirst: boolean;
  /** The colours that change, by their place. */
  colours: readonly (readonly [index: number, colours: Colours])[];
}

const { green, blue, white, purple } = SHARPNESS as Record<string, Colours>;
const RARITY_LIST = Object.values(RARITY);

/** The text's comes first: the blob copies it to the printer. */
export const TABLES: Record<"text" | "sharpness" | "glow" | "items" | "rarity", Table> = {
  text: {
    bytes:
      "ffffffff000000ff5d43ffff56ff56ffffff57ff50ffffff61a4ffffff84ffff6464bfffa0a0a0ff808080ff" +
      "0082f0ff5c6b84ff2e2180ffff7e74ffca9effffee11f0ffff2820ff00ffffff0000ffff00ff00ff9fbec3ff" +
      "ffbf80ffff84beff00c6ffff000000ff000000ff000000ff000000ff000000ffffffffff808080ff",
    blueFirst: true,
    colours: Object.values(TEXT).map(({ code, colours }) => [code, colours]),
  },
  sharpness: {
    bytes: "3a0fc5ff1852e8ff32c8f3ff00d35effee6830fff0f0f0fff000f0ff",
    blueFirst: true,
    colours: Object.values(SHARPNESS).map((colours, k) => [k, colours]),
  },
  glow: {
    // No glow for orange and yellow; red's, on its own blade, stays.
    bytes: "ff0000ff00000000000000005ed300ff3068eefff0f0f0fff000f0ff",
    blueFirst: false,
    colours: [
      [3, green!],
      [4, blue!],
      [5, white!],
      [6, purple!],
    ],
  },
  items: {
    bytes:
      "ffffff01ff5d5d0173cb8d0196b5fd01ffd35d01b895c6019bdff001ff985d01ed93a40100000001a0a0a001",
    blueFirst: false,
    colours: Object.values(ITEMS).map((colours, k) => [k === 9 ? 10 : k, colours]),
  },
  rarity: {
    bytes:
      "e9efef008dcb7300a493ed00fdb596005d98ff005d5dff005dd3ff00c05cac00" +
      "4444430037462f003e37540051423c00193d55001f1f52001f475500401f3a00",
    blueFirst: true,
    colours: [
      ...RARITY_LIST.map((colours, k) => [k, colours] as const),
      ...RARITY_LIST.map(
        (colours, k) => [RARITY_LIST.length + k, colours.map(dim) as unknown as Colours] as const,
      ),
    ],
  },
};

/** The printer's colour setter, whole: no addresses, the same on every disc. */
export const TEXT_COLOUR_SIGNATURE = [
  0x3c03ff00, 0x00c33024, 0x3c0300ff, 0x00e31824, 0x00031c02, 0x00c33025, 0x30e3ff00, 0x00663025,
  0x30e300ff, 0x00031c00, 0x04a10003, 0x00663025, 0x10000004, 0x24830164, 0x00051880, 0x00831821,
  0x24630168, 0x03e00008, 0xac660000,
];

/** Where `bytes` is in the segment, a word's address, or null unless it's there once. */
function findTable(elf: Buffer, segment: Segment, bytes: Buffer): number | null {
  const end = segment.offset + segment.size;
  const found: number[] = [];
  for (
    let at = elf.indexOf(bytes, segment.offset);
    at >= 0 && at + bytes.length <= end;
    at = elf.indexOf(bytes, at + 1)
  ) {
    if ((at - segment.offset) % 4 === 0) found.push(segment.vaddr + (at - segment.offset));
  }
  return found.length === 1 ? found[0]! : null;
}

/** The weapon card's sharpness bar's colours (`TABLES.sharpness`), or null. */
export const findSharpnessColours = (vanillaEboot: Buffer, segment: Segment): number | null =>
  findTable(vanillaEboot, segment, Buffer.from(TABLES.sharpness.bytes, "hex"));

export interface ColourBlindSites {
  externs: Record<string, number>;
  data: Record<string, Buffer>;
  /** Whether the quest's blade gets its letter: the game's sharpness routine was found. */
  letter: boolean;
}

/**
 * The blob's externs, and its `rf_colour_rows`: how many, then for each
 * colour its address and the word to write there for each setting.
 */
export function findColourBlind(
  vanillaEboot: Buffer,
  sites: HookSites,
  setting: ColourBlindMode,
): ColourBlindSites | string {
  const { segment } = sites;
  const rows: number[] = [];
  let text = 0;
  for (const [name, table] of Object.entries(TABLES)) {
    const bytes = Buffer.from(table.bytes, "hex");
    const at = findTable(vanillaEboot, segment, bytes);
    if (at === null) return `this EBOOT's ${name} colours don't match`;
    if (name === "text") text = at;
    for (const [index, colours] of table.colours) {
      const word = Buffer.from(bytes.subarray(index * 4, index * 4 + 4));
      rows.push(at + index * 4, word.readUInt32LE(0));
      for (const rgb of colours.slice(1)) {
        word.writeUIntBE(rgb, 0, 3);
        if (table.blueFirst) word.subarray(0, 3).reverse();
        rows.push(word.readUInt32LE(0));
      }
    }
  }
  const [setter] = findUnique(
    vanillaEboot,
    segment,
    [TEXT_COLOUR_SIGNATURE.map(maskWord)],
    maskWord,
  );
  if (setter == null) return "this EBOOT's text colours don't match";
  const draws = findTextExterns(vanillaEboot, sites);
  if (typeof draws === "string") return draws;
  const level = findSharpnessLevel(vanillaEboot, segment);
  const data = Buffer.alloc(4 + rows.length * 4);
  data.writeUInt32LE(rows.length / (1 + COLOUR_BLIND_MODES.length), 0);
  rows.forEach((word, k) => data.writeUInt32LE(word >>> 0, 4 + k * 4));
  return {
    externs: {
      rf_printer: draws.rf_printer!,
      rf_print: draws.rf_print!,
      rf_fill: draws.rf_fill!,
      rf_colour_text: text,
      rf_colour_blind_mode: COLOUR_BLIND_MODES.indexOf(setting) + 1,
    },
    data: {
      rf_colour_rows: data,
      // The sharpness letter's; without it there isn't one.
      rf_colour_level_fn: encodeOptionalFn(level),
    },
    letter: level !== null,
  };
}

export const colourBlindObjects = () => decodeObjects(COLOUR_BLIND_OBJECTS);

export function colourBlindReport(
  setting: ColourBlindMode,
  { letter, inGame }: { letter: boolean; inGame: boolean },
): Report {
  const kind = setting === "redGreen" ? "red-green" : "blue-yellow";
  return {
    title: "Colour-blind mode",
    summary: `Colour-blind mode: ${kind} colours`,
    notes: [
      `Sharpness, item and equipment icons, damage numbers, rarities and reward categories use colours that are easier to tell apart with ${kind} colour blindness.`,
      letter
        ? "In a quest, a letter beside the blade gives its sharpness: R, O, Y, G, B, W or P."
        : "The blade has no sharpness letter in a quest: this EBOOT's sharpness code doesn't match.",
      ...(inGame ? ["Switchable in game from the START menu's Whetstone entry."] : []),
    ],
    lines: [],
  };
}

export const colourBlind: LoaderFeature = {
  title: "Colour-blind mode",
  on: (settings) => settings["mods.colourBlind"] !== "off",
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const setting = settings["mods.colourBlind"];
    const found = findColourBlind(game.eboot!, sites, setting);
    if (typeof found === "string") return found;
    const { externs, data, letter } = found;
    return {
      objects: colourBlindObjects(),
      externs,
      data,
      finish: (applied, inMenu) =>
        applied
          ? colourBlindReport(setting, { letter, inGame: inMenu })
          : notApplied("Colour-blind mode", "the code loader isn't on this disc"),
    };
  },
};
