/**
 * What the builder (app.ts) is made of, as plain data so tests can check it:
 * the options it shows (`PAGE_OPTIONS`: not the camera and HUD, which are
 * switched in game), the option steps, each a group of their
 * `OptionDef.section`s, the sprites beside them, and the presets.
 */
import {
  WHETSTONE_OPTIONS,
  applyWhetstoneSettings,
  defaultWhetstoneSettings,
  type WhetstoneSettings,
} from "whetstone/src/settings.js";

/** A game sprite from images/ (copied in by build.mjs), and its tint (a site colour token). */
export interface Sprite {
  icon: string;
  tint?: string;
}

export interface Step extends Sprite {
  id: string;
  title: string;
  /** For option steps: the `OptionDef.section`s it shows, and a line above them. */
  sections?: string[];
  intro?: string;
}

/**
 * Option sections the page leaves out. Each of their options is switched in
 * game from the START menu's Whetstone entry, so a disc starts with the
 * defaults and the save keeps the player's choice.
 */
export const IN_GAME_SECTIONS: readonly string[] = ["Camera", "HUD"];

/** The options the page shows: all but those in `IN_GAME_SECTIONS`. */
export const PAGE_OPTIONS = WHETSTONE_OPTIONS.filter((o) => !IN_GAME_SECTIONS.includes(o.section));

/** `settings` with every option the page leaves out at its default. */
export function pageSettings(settings: WhetstoneSettings): WhetstoneSettings {
  const defaults = defaultWhetstoneSettings();
  const out = { ...settings } as Record<string, unknown>;
  for (const o of WHETSTONE_OPTIONS) {
    if (IN_GAME_SECTIONS.includes(o.section)) out[o.key] = defaults[o.key];
  }
  return out as unknown as WhetstoneSettings;
}

const optionSteps: Step[] = [
  {
    id: "quests",
    title: "Quests",
    icon: "ticket",
    tint: "var(--color-gem-green)",
    sections: [
      "Moving around",
      "Endless hunts",
      "Emergency quests",
      "Challenge quests",
      "Reward screen",
      "Key quests",
      "Monster List",
    ],
    intro:
      "Quicker climbing, endless hunts and a pack of Velocidromes on the Guild's boards, rewards sent home in one press, a ★ on the key quests, the Bestiary and the Item List.",
  },
  {
    id: "village",
    title: "Village & hall",
    icon: "sac",
    tint: "var(--color-gem-orange)",
    sections: [
      "Pokke Village",
      "House",
      "Guild Hall",
      "Item pouch",
      "Item Box",
      "Pokke Farm",
      "Smithy menus",
      "Hair & Clothes",
      "Online",
    ],
    intro: "Fewer trips home and fewer menus between hunts, and other hunters online.",
  },
  {
    id: "perks",
    title: "Guild perks",
    icon: "coin",
    tint: "var(--color-gem-yellow)",
    sections: ["Guild perks"],
    intro:
      "A sea chart of perks at the Guild Hall Felyne, bought for good with Guild Points and opened by what you hunt and where you quest.",
  },
  {
    id: "monsters",
    title: "Monsters",
    icon: "dragon",
    sections: ["Monster stats", "Dire monsters", "Hunter's Pact", "Weapons"],
    intro:
      "How monsters fight, the odd Dire one, pacts for bigger rewards, and element on heavy hits.",
  },
  {
    id: "boot",
    title: "Boot & buttons",
    icon: "note",
    tint: "var(--color-gem-slate)",
    sections: ["Language", "Boot", "Buttons", "Accessibility"],
    intro:
      "In-game language, a faster start, the buttons the game draws, and light sensitivity and color-blind modes.",
  },
];

// A section no step claims still gets a step, so a new option always shows up.
const claimed = new Set(optionSteps.flatMap((s) => s.sections ?? []));
const unclaimed = [...new Set(PAGE_OPTIONS.map((o) => o.section))].filter((s) => !claimed.has(s));
if (unclaimed.length > 0) {
  optionSteps.push({ id: "more", title: "More", icon: "deco", sections: unclaimed });
}

export const OPTION_STEPS: readonly Step[] = optionSteps;

/** The sprite beside each option section's heading, in steps of more than one section. */
export const SECTION_ICONS: Record<string, Sprite> = {
  "Endless hunts": { icon: "monsters/elder-dragon", tint: "var(--color-gem-pink)" },
  "Emergency quests": { icon: "monsters/elder-dragon", tint: "var(--color-gem-pink)" },
  "Challenge quests": { icon: "fire", tint: "var(--color-gem-orange)" },
  "Reward screen": { icon: "sac", tint: "var(--color-gem-orange)" },
  "Pokke Village": { icon: "sac", tint: "var(--color-gem-yellow)" },
  "Pokke Farm": { icon: "ore", tint: "var(--color-gem-blue)" },
  "Guild Hall": { icon: "coin", tint: "var(--color-gem-yellow)" },
  Online: { icon: "binoculars", tint: "var(--color-gem-blue)" },
  "Moving around": { icon: "binoculars", tint: "var(--color-gem-green)" },
  "Item pouch": { icon: "fluid", tint: "var(--color-gem-green)" },
  "Item Box": { icon: "star", tint: "var(--color-gem-yellow)" },
  House: { icon: "sac", tint: "var(--color-gem-yellow)" },
  "Hair & Clothes": { icon: "helmet", tint: "var(--color-gem-pink)" },
  "Smithy menus": { icon: "great-sword", tint: "var(--color-gem-orange)" },
  "Key quests": { icon: "star", tint: "var(--color-gem-yellow)" },
  "Monster List": { icon: "scroll", tint: "var(--color-gem-orange)" },
  "Monster stats": { icon: "ko" },
  "Dire monsters": { icon: "monsters/elder-dragon", tint: "var(--color-gem-slate)" },
  "Hunter's Pact": { icon: "scale", tint: "var(--color-gem-slate)" },
  Weapons: { icon: "fire" },
  Language: { icon: "scroll", tint: "var(--color-gem-cyan)" },
  Boot: { icon: "note", tint: "var(--color-gem-slate)" },
  Buttons: { icon: "ticket", tint: "var(--color-gem-yellow)" },
  Accessibility: { icon: "binoculars", tint: "var(--color-gem-cyan)" },
};

export interface Preset {
  name: string;
  /** Its main points, under its name. */
  points: string[];
  /** What it changes from `defaultWhetstoneSettings()`. */
  changes: Partial<WhetstoneSettings>;
}

export const PRESETS: readonly Preset[] = [
  {
    name: "Recommended",
    points: [
      "Every mod Whetstone has, from Guild perks and hall meals to the Bestiary and the Item List, and a ★ on the key quests",
      "More aggressive monsters that spend less time out of reach, with Dire ones and the Hunter's Pact",
      "Heavy hits carry more element",
      "Straight to the title screen",
    ],
    changes: {},
  },
];

/**
 * Whether the builder shows the option steps, presets and shared settings. It
 * doesn't for now: every disc gets `EVERYTHING_ON`, and the player switches
 * the camera, HUD, left-handed and accessibility options in game. Set it to
 * true to bring the toggles back.
 */
export const SHOW_OPTIONS = false;

export function presetSettings(preset: Preset): WhetstoneSettings {
  return applyWhetstoneSettings(defaultWhetstoneSettings(), preset.changes);
}

/**
 * Every mod on: the defaults already have every non-in-game mod enabled, and
 * the in-game options (camera, HUD, left-handed, accessibility) keep their
 * defaults, as the player switches those in game.
 */
export const EVERYTHING_ON: WhetstoneSettings = defaultWhetstoneSettings();
