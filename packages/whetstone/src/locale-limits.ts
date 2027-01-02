/**
 * Exact in-game string width, line-count, byte-size and wrapping constraints
 * for every translatable string in Whetstone.
 *
 * Every limit here comes directly from the PSP HUD window rectangles, buffer
 * sizes and layout constants in `blob/*.c` and `src/patches/*.ts`. Both the
 * CI validator (`scripts/l10n.ts check`, `test/l10n.test.ts`) and Crowdin
 * metadata generation read from this single source of truth.
 */
import { displayColumns, type LocalizedQuestText } from "./locale.js";
import { PART_NAME_COLUMNS } from "./patches/bestiary.js";

export interface StringLimit {
  /** Maximum display columns per individual line (`displayColumns`). */
  maxCols: number;
  /** Maximum number of lines (`text.split("\n").length`). */
  maxLines: number;
  /** Optional exact display column count (for fixed-width table headers). */
  exactCols?: number;
  /** Optional UTF-8 byte ceiling (for fixed `char buf[N]` copies in C). */
  maxBytes?: number;
  /**
   * True when C prints the string verbatim inside a multi-line box (no runtime
   * auto-wrap), so translators must wrap lines with `\n` and `l10n wrap` can
   * reflow prose automatically.
   */
  wrap?: boolean;
  /**
   * True when C auto-wraps the string at runtime to `runtimeWrapCols` across
   * `runtimeWrapLines` lines (e.g. Hunter's Pact cards at 22 cols × 2 lines).
   */
  runtimeWrap?: { cols: number; lines: number };
  /** Short context note shown to translators in Crowdin and validation errors. */
  note: string;
}

/**
 * Blob objects whose settings register in Whetstone's START menu (`menu.c`):
 * - Setting name: `NAME_BYTES = 23` (UTF-8) and fits left of arrows (19 cols; `SWITCH_NAMES` 20)
 * - Setting help: `help_rect` is 216×112 -> 28 cols × 6 lines
 * - Setting value: between `◀ ▶` (`ARROWS_W = 0x46`) -> 9 cols
 */
const MENU_SETTING_OBJECTS = new Set([
  "area-exits.o",
  "auto-climb.o",
  "buff-timers.o",
  "button-icons.o",
  "camera.o",
  "colour-blind.o",
  "damage.o",
  "frames60.o",
  "helmet.o",
  "hitboxes.o",
  "horn-songs.o",
  "hud-show.o",
  "hunt-share.o",
  "languages.o",
  "light-sensitivity.o",
  "lost-stamina.o",
  "monster-hp.o",
  "monster-shadows.o",
  "ratio.o",
  "see-through.o",
  "sharpness-edge.o",
  "signal-bars.o",
  "silhouette.o",
  "sound-levels.o",
  "swap-confirm.o",
  "target-camera.o",
  "true-values.o",
  "village-ghosts.o",
  "village-night.o",
]);

/** Names whose rows are switches (`RF_ROW_SWITCH`), with no arrow after them: they can be 20 columns. */
export const SWITCH_NAMES = new Set(["True raw and element", "Comrade numbers"]);

/** The gathering icon's setting (`perks-gathering.c`): its name, help and values. */
const GATHER_ICON_ROW = /^(Gathering icon|The icon over your head\n[^]*|OFF|ON)$/;

/** Uppercase option value labels drawn between `◀ ▶` in `menu.c` (max 9 cols). */
const UPPERCASE_CHOICE = /^[A-Z0-9][A-Z0-9 :/-]{0,11}$/;

/** Bestiary hitzone table column headers that must stay exact width. */
const BESTIARY_EXACT_4 = new Set([" Fir", " Wtr", " Ice", " Thn", " Drg", "  KO"]);
const BESTIARY_ELEMENTS = new Set(["Fire", "Water", "Thunder", "Ice", "Dragon"]);
const BESTIARY_TABS = new Set(["Overview", "Hitzones", "Status"]);

/** Photo mode's gestures (`gestures`, `photo-gesture.c`), drawn between arrows as its other values are. */
const PHOTO_GESTURES = new Set([
  "Wave",
  "Bow",
  "Greet",
  "Call",
  "Dance",
  "Cheer",
  "Nod Head",
  "Praise",
  "Taunt",
  "Frustrtd",
  "Shake Hd",
  "Despair",
  "Shrug",
]);

/** Photo panel row labels (`NAME_ROOM = 16` -> 15 UTF-8 bytes, 15 cols). */
const PHOTO_ROW_NAMES = new Set([
  "Focal length",
  "Roll",
  "Camera speed",
  "Anchor",
  "Hunter",
  "Gesture",
  "Gear card",
  "Card border",
  "Reset camera",
  "Time",
  "Next frame",
  "Filter",
  "Exposure",
  "Contrast",
  "Highlights",
  "Vignette",
  "Grain",
  "Frame",
]);

/**
 * Computes the strict `StringLimit` for one C blob string literal. Every
 * string gets an explicit limit (never unbounded).
 */
export function limitForBlobString(objectName: string, english: string): StringLimit {
  const lines = english.split("\n");
  const enLines = lines.length;
  const maxEnLineCols = Math.max(...lines.map(displayColumns));
  // Only mark self-contained multi-line prose blocks as auto-wrappable; leave
  // concatenated fragments with leading/trailing spaces or newlines untouched.
  const canAutoWrap =
    enLines > 1 &&
    !english.startsWith("\n") &&
    !english.endsWith("\n") &&
    !english.startsWith(" ") &&
    !english.endsWith(" ");

  // The prizes' text starts five columns on, wherever this ends (`draw_card`, `emergency-window.c`).
  if (objectName === "emergency.o" && english === "Win:") {
    return { maxCols: 4, maxLines: 1, note: "Before the prizes (max 4 cols, 1 line)." };
  }
  if (objectName === "emergency.o" && english === "Quest rewards x 2, and") {
    return {
      maxCols: 23,
      maxLines: 1,
      note: 'After "Win:", to the card\'s edge (max 23 cols, 1 line).',
    };
  }

  // START menu shell (`menu.c`)
  if (objectName === "menu.o") {
    if (english === "Change Whetstone's settings:" || english === "the HUD, the camera and more.") {
      return {
        maxCols: 34,
        maxLines: 1,
        note: "START menu help bar line (max 34 cols, 1 line).",
      };
    }
    return {
      maxCols: 18,
      maxLines: 1,
      note: "Whetstone settings tab title, centered between L and R (max 18 cols, 1 line).",
    };
  }

  // The maps in the Online Gathering Hall's list, beside the monster's icon (`hall-entry.c`)
  if (objectName === "hall-entry.o") {
    return { maxCols: 24, maxLines: 1, note: "A map's name (max 24 cols, 1 line)." };
  }
  // The Wishlist's tabs, then how many materials are short, up to the page's arrows (`draw_right_list`).
  const wishlistTabs: Record<string, number> = { Items: 5, Mats: 4, " short": 7 };
  if (objectName === "wishlist.o" && wishlistTabs[english]) {
    const maxCols = wishlistTabs[english];
    return {
      maxCols,
      maxLines: 1,
      note: `Wishlist tab, or how many materials are short, side by side (max ${maxCols} cols, 1 line).`,
    };
  }
  // A question's answers (`rf_answers`), on the Request Board's strip, 112 wide.
  if (objectName === "runtime.o" && english.includes("[")) {
    return { maxCols: 16, maxLines: 1, note: "A question's answers (max 16 cols, 1 line)." };
  }
  // Gathering Hall markers & server error box (`hall-marks.c`)
  if (objectName === "hall-marks.o") {
    if (enLines > 1) {
      return {
        maxCols: 42,
        maxLines: 4,
        wrap: canAutoWrap,
        note: "Gathering Hall server error box (max 42 cols × 4 lines).",
      };
    }
    // On the line of "Out on a quest", 31 columns with "50/50" and a space between, or of the quest's name.
    if (english === " min") {
      return {
        maxCols: 6,
        maxLines: 1,
        note: "Minutes, after a number (max 6 cols with the space, 1 line).",
      };
    }
    if (english === "Out on a quest") {
      return {
        maxCols: 19,
        maxLines: 1,
        note: "Online Gathering Hall heading, before the minutes (max 19 cols, 1 line).",
      };
    }
    // Its title, centered on a bar 176 wide.
    if (english === "Online Gathering Hall") {
      return {
        maxCols: 23,
        maxLines: 1,
        note: "Online Gathering Hall's title bar (max 23 cols, 1 line).",
      };
    }
    // "Hall 24", its dots 8 columns from its start.
    if (english === "Hall ") {
      return {
        maxCols: 5,
        maxLines: 1,
        note: "A hall in the Online Gathering Hall's list, before its number (max 5 cols with the space, 1 line).",
      };
    }
    if (english === "Hunters: ") {
      return {
        maxCols: 18,
        maxLines: 1,
        note: "How many hunters a hall in the Online Gathering Hall's list has, before the number (max 18 cols with the space, 1 line).",
      };
    }
    // Wrapped by the blob, in its 264 bytes of text.
    if (english.startsWith("For LAN play, everyone")) {
      return {
        maxCols: 130,
        maxLines: 1,
        note: 'Warning beside the Online Gathering Hall\'s list, under "Packet relay is on": wraps by itself (max 130 cols in all, no line breaks).',
      };
    }
    return {
      maxCols: 20,
      maxLines: 1,
      note: "Online Gathering Hall text (max 20 cols, 1 line).",
    };
  }

  // Combine by result's list, card and hint (`combine-list.c`: LIST_W, CARD_W, FIELD, HINT_W)
  if (objectName === "combine-list.o") {
    if (english === "Combine" || english.startsWith("~C09")) {
      return {
        maxCols: english === "Combine" ? 12 : 9,
        maxLines: 1,
        note:
          english === "Combine"
            ? "Title of Combine's list, before its page number (max 12 cols, 1 line)."
            : "A chance or amount not known yet, in Combine's card (max 9 cols, 1 line).",
      };
    }
    if (english === "Nothing to combine") {
      return { maxCols: 22, maxLines: 1, note: "Combine's empty list (max 22 cols, 1 line)." };
    }
    if (english.startsWith("By ")) {
      return {
        maxCols: 14,
        maxLines: 1,
        note: "What △ changes Combine to, after its icon (max 14 cols, 1 line).",
      };
    }
    return {
      maxCols: english === "Materials:" ? 20 : 10,
      maxLines: 1,
      note: "Label in Combine's card, as the game's Combo List has it (max 10 cols, Materials 20, 1 line).",
    };
  }

  // Item filters' list and label (`item-filters.c`: LIST_COLUMNS, TEXT_BYTES)
  if (objectName === "item-filters.o") {
    return {
      maxCols: 15,
      maxLines: 1,
      note: "Row of the Item Box's Show list (max 15 cols, 1 line).",
    };
  }

  // The Peddling Granny's list and label (`peddler-stock.c`: LIST_COLUMNS, TEXT_BYTES)
  if (objectName === "peddler-stock.o") {
    return {
      maxCols: 15,
      maxLines: 1,
      note: "Row of the Peddling Granny's Show list (max 15 cols, 1 line).",
    };
  }

  // Welcome & update notice (`intro.c`: WIDTH = 440 -> 60 cols inside)
  if (objectName === "intro.o") {
    return {
      maxCols: 60,
      maxLines: 1,
      note: "Welcome / update window line (max 60 cols, 1 line).",
    };
  }

  // Photo mode (`photo.c`, `photo-panel.c`)
  if (objectName === "photo.o") {
    if (english.includes("~B09")) {
      return {
        maxCols: 34,
        maxLines: 3,
        note: "Photo mode control legend (max 34 cols × 3 lines).",
      };
    }
    if (english === "Photo mode") {
      return {
        maxCols: 19,
        maxLines: 1,
        maxBytes: 23,
        note: "Whetstone setting name (max 19 cols, 23 UTF-8 bytes).",
      };
    }
    if (enLines > 1) {
      return {
        maxCols: Math.max(28, maxEnLineCols + 2),
        maxLines: Math.max(enLines, 6),
        wrap: canAutoWrap,
        note: `Photo mode help box (max ${Math.max(28, maxEnLineCols + 2)} cols × ${Math.max(enLines, 6)} lines).`,
      };
    }
    if (PHOTO_ROW_NAMES.has(english)) {
      return {
        maxCols: 15,
        maxLines: 1,
        maxBytes: 15,
        note: "Photo panel row label (NAME_ROOM=16: max 15 cols, 15 UTF-8 bytes).",
      };
    }
    if (PHOTO_GESTURES.has(english)) {
      return {
        maxCols: 9,
        maxLines: 1,
        note: "A gesture, as the game's own Gestures page names it (max 9 cols, 1 line).",
      };
    }
    if (english === "TARGET") {
      return {
        maxCols: 7,
        maxLines: 1,
        maxBytes: 20,
        note: "Anchor's value, before a monster's number: TARGET 1 (max 7 cols, 20 UTF-8 bytes).",
      };
    }
    if (UPPERCASE_CHOICE.test(english)) {
      return {
        maxCols: 9,
        maxLines: 1,
        note: "Option value between arrows (max 9 cols, 1 line).",
      };
    }
    return {
      maxCols: 12,
      maxLines: 1,
      note: "Photo panel value or tab title (max 12 cols, 1 line).",
    };
  }

  // Its row there, in the same window; the rest of `link.o` is its own window's (below).
  const linkValue = objectName === "link.o" && (english === "Link" || english === "Linked");
  const linkRow = linkValue || (objectName === "link.o" && english === "Link to Discord");
  // The gathering icon's row there; the rest of `perks.o` is Guild perks' own (below).
  const gatherRow = objectName === "perks.o" && GATHER_ICON_ROW.test(english);
  // Languages' own window (`languages.c`: 336 wide with 14 at each side, `keys[64]`), and its row's value (`VALUE_BYTES`).
  const languagesWindow =
    objectName === "languages.o" && (english === "Languages you speak" || english.startsWith("~B"));
  if (languagesWindow) {
    return {
      maxCols: 44,
      maxLines: 1,
      maxBytes: 63,
      note: "Languages window's title or buttons (max 44 cols, 1 line, 63 UTF-8 bytes).",
    };
  }
  const languagesValue = objectName === "languages.o" && english === "Choose";
  // START menu settings (`menu.c` window: names 19 cols / 23 bytes, values 9 cols, help 28 cols × 6 lines)
  if (MENU_SETTING_OBJECTS.has(objectName) || linkRow || gatherRow) {
    // `ratio.c` HUD width preview panel (`WINDOW_W = 256` -> 34 cols inside, `width_text[160]`).
    if (
      objectName === "ratio.o" &&
      (english === "Only on screens wider than 16:9." ||
        english.startsWith("~B09 ") ||
        english.startsWith("~C05"))
    ) {
      return {
        maxCols: 34,
        maxLines: enLines,
        maxBytes: 44,
        note: `HUD width preview panel line (max 34 cols × ${enLines} lines, 44 UTF-8 bytes).`,
      };
    }
    if (enLines > 1) {
      // `help_rect` is 216×112 -> 28 cols × 6 lines (allow 1 extra line only if English already has 7+).
      const maxLines = Math.max(6, enLines);
      const maxCols = Math.max(28, maxEnLineCols);
      return {
        maxCols,
        maxLines,
        wrap: canAutoWrap,
        note: `START → Whetstone help box (max ${maxCols} cols × ${maxLines} lines).`,
      };
    }
    if (
      objectName === "horn-songs.o" &&
      english !== "Horn songs" && // the row's name
      !(english.startsWith("~C") && maxEnLineCols < 10) &&
      !UPPERCASE_CHOICE.test(english)
    ) {
      return {
        maxCols: 24,
        maxLines: 1,
        note: "Hunting Horn song name in HUD overlay (max 24 cols, 1 line).",
      };
    }
    if (linkValue || languagesValue || (UPPERCASE_CHOICE.test(english) && english !== "60 FPS")) {
      return {
        maxCols: 9,
        maxLines: 1,
        note: "Whetstone setting value, between ◀ ▶ arrows or before a tick box or button (max 9 cols, 1 line).",
      };
    }
    if (english.startsWith("~C")) {
      const maxCols = Math.max(20, maxEnLineCols + 4);
      return {
        maxCols,
        maxLines: 1,
        note: `HUD / menu coloured heading (max ${maxCols} cols, 1 line).`,
      };
    }
    const maxCols = SWITCH_NAMES.has(english) ? 20 : 19;
    return {
      maxCols,
      maxLines: 1,
      maxBytes: 23,
      note: `START → Whetstone setting label (NAME_BYTES=23: max ${maxCols} cols, 23 UTF-8 bytes).`,
    };
  }

  // Guild perks (`perks.c`, `perks-chart.h`)
  if (objectName === "perks.o") {
    if (enLines > 1) {
      return {
        maxCols: Math.max(36, maxEnLineCols + 2),
        maxLines: enLines,
        wrap: canAutoWrap,
        note: `Guild perks notice / dialog (max ${Math.max(36, maxEnLineCols + 2)} cols × ${enLines} lines).`,
      };
    }
    // On the deposit slip's last line, 40 columns, before the answers.
    if (english === "~C00Deposit and buy?") {
      return { maxCols: 23, maxLines: 1, note: "Deposit question (max 23 cols, 1 line)." };
    }
    // `scripts/editor/page.js`: EFFECT_COLUMNS = 64 for single-line perk descriptions.
    if (english.endsWith(".") || maxEnLineCols > 26) {
      return {
        maxCols: 64,
        maxLines: 1,
        note: "Guild perk effect description (single line, max 64 cols).",
      };
    }
    return {
      maxCols: 30,
      maxLines: 1,
      note: "Guild perk name, region or milestone label (max 30 cols, 1 line).",
    };
  }

  // Hunter's Pact (`pact.c`, `pact-window.c`, `pact-vote.c`)
  if (objectName === "pact.o" || objectName === "pact-vote.o") {
    // `legend` (`pact-window.c`) writes the hunter's number over the eighth byte.
    if (english === "Hunter 1") {
      return {
        maxCols: 8,
        exactCols: 8,
        maxLines: 1,
        maxBytes: 8,
        note: "A hunter with no name yet: exactly 8 plain letters, the last one the number 1.",
      };
    }
    if (enLines > 1) {
      return {
        maxCols: Math.max(32, maxEnLineCols + 2),
        maxLines: enLines,
        wrap: canAutoWrap,
        note: `Hunter's Pact dialog (max ${Math.max(32, maxEnLineCols + 2)} cols × ${enLines} lines).`,
      };
    }
    if (english.startsWith("~C")) {
      return {
        maxCols: 58,
        maxLines: 1,
        note: "Hunter's Pact HUD banner / notice (max 58 cols, 1 line).",
      };
    }
    // Pact penalty cards auto-wrap at 22 cols across 2 lines in `pact-window.c`.
    return {
      maxCols: 44,
      maxLines: 1,
      runtimeWrap: { cols: 22, lines: 2 },
      note: "Hunter's Pact card text (auto-wraps to 2 lines of 22 cols; max 44 cols).",
    };
  }

  // Bestiary (`bestiary.c`)
  if (objectName === "bestiary.o") {
    if (BESTIARY_EXACT_4.has(english)) {
      return {
        maxCols: 4,
        exactCols: 4,
        maxLines: 1,
        note: "Bestiary hitzone column header (exact 4 cols including leading spaces).",
      };
    }
    if (english === "Part       ") {
      return {
        maxCols: PART_NAME_COLUMNS,
        exactCols: PART_NAME_COLUMNS,
        maxLines: 1,
        note: `Bestiary part column header (exact ${PART_NAME_COLUMNS} cols, space-padded on right).`,
      };
    }
    if (english === "            First   More  Lasts") {
      return {
        maxCols: 34,
        maxLines: 1,
        note: "Bestiary status table header (keep columns aligned over numbers, max 34 cols).",
      };
    }
    if (BESTIARY_ELEMENTS.has(english)) {
      return {
        maxCols: 8,
        maxLines: 1,
        note: "Bestiary element name before 3 weakness stars (max 8 cols, 1 line).",
      };
    }
    if (BESTIARY_TABS.has(english)) {
      return {
        maxCols: 14,
        maxLines: 1,
        note: "Bestiary page tab title (max 14 cols, 1 line).",
      };
    }
    if (enLines > 1) {
      return {
        maxCols: 46,
        maxLines: enLines,
        wrap: canAutoWrap,
        note: `Bestiary status page note (max 46 cols × ${enLines} lines).`,
      };
    }
    return {
      maxCols: Math.max(24, maxEnLineCols + 8),
      maxLines: 1,
      note: `Bestiary label (max ${Math.max(24, maxEnLineCols + 8)} cols, 1 line).`,
    };
  }

  // Chef cook-off rules modal (`chef-duel.c`: RULES_W = 460, x + 12 -> 62 cols per line)
  if (objectName === "chef-duel.o" && enLines === 1 && maxEnLineCols > 48) {
    return {
      maxCols: 62,
      maxLines: 1,
      note: "Chef cook-off rules page line (RULES_W=460: max 62 cols, 1 line).",
    };
  }

  // Help bars and confirmation boxes (3-line help bar in quest/village/kitchen/house menus)
  if (
    (objectName === "send-all.o" ||
      objectName === "quest-end.o" ||
      objectName === "chef-duel.o" ||
      objectName === "face-gender.o" ||
      objectName === "endless.o") &&
    enLines > 1
  ) {
    const maxCols = Math.max(32, maxEnLineCols + 2);
    return {
      maxCols,
      maxLines: Math.max(3, enLines),
      // The cook-off's lines are copied (`LINE_BYTES`, `chef-duel.c`).
      ...(objectName === "chef-duel.o" && { maxBytes: 255 }),
      wrap: canAutoWrap,
      note: `In-game help bar / confirmation prompt (max ${maxCols} cols × ${Math.max(3, enLines)} lines).`,
    };
  }

  // The Item Box's list screens (`item-sets.c`, `wardrobe.c`): help 160 px wide -> 20 cols inside
  if (
    (objectName === "item-sets.o" || objectName === "wardrobe.o") &&
    enLines > 1 &&
    !english.startsWith("\n")
  ) {
    // A result ("Set 1", "Registered.") goes under the buttons, so they leave it two lines.
    const maxLines = (objectName === "wardrobe.o" ? 5 : 4) - (english.startsWith("~B") ? 2 : 0);
    return {
      maxCols: 20,
      maxLines,
      note: `Buttons or a question under the list (max 20 cols × ${maxLines} lines).`,
    };
  }
  // The header over Change Equipment (`wardrobe.c`: HEADER_W = 240 -> 32 cols inside)
  if (objectName === "wardrobe.o" && /^~B\d\d.*~B\d\d/.test(english)) {
    return { maxCols: 32, maxLines: 1, note: "Buttons over the equipment (max 32 cols, 1 line)." };
  }

  // PPSSPP's setup (`ppsspp-text.c`): the window (as link.c's), its button, and the Online row's help
  if (objectName === "ppsspp-text.o" && enLines > 1) {
    const help = maxEnLineCols <= 28;
    const [maxCols, maxLines] = help ? [28, 6] : [49, 8];
    return {
      maxCols,
      maxLines,
      wrap: true,
      note: `PPSSPP setup ${help ? "help" : "window"} (max ${maxCols} cols × ${maxLines} lines).`,
    };
  }

  // Discord link modal (`link.c`: WIDTH = 360 -> 49 cols inside)
  if (objectName === "link.o" && enLines > 1) {
    const maxCols = maxEnLineCols <= 28 ? 28 : 49;
    return {
      maxCols,
      maxLines: Math.max(enLines, 6),
      wrap: canAutoWrap,
      note: `Discord link window / help (max ${maxCols} cols × ${Math.max(enLines, 6)} lines).`,
    };
  }

  // Vallode bird NPC message box (`village-bird.c`)
  if (objectName === "village-bird.o") {
    return {
      maxCols: Math.max(44, maxEnLineCols),
      maxLines: Math.max(4, enLines),
      wrap: canAutoWrap,
      note: `Vallode NPC dialogue box (max ${Math.max(44, maxEnLineCols)} cols × ${Math.max(4, enLines)} lines).`,
    };
  }

  // Default strict rule for every other string: preserve line count & bound width tightly.
  if (enLines > 1) {
    const maxCols = Math.min(60, Math.max(maxEnLineCols + 4, Math.ceil(maxEnLineCols * 1.15)));
    return {
      maxCols,
      maxLines: enLines,
      wrap: canAutoWrap,
      note: `Multi-line UI text in ${objectName} (max ${maxCols} cols × ${enLines} lines).`,
    };
  }

  const maxCols = Math.min(60, Math.max(maxEnLineCols + 6, Math.ceil(maxEnLineCols * 1.35)));
  return {
    maxCols,
    maxLines: 1,
    note: `Single-line UI text in ${objectName} (max ${maxCols} cols, 1 line).`,
  };
}

/** Strict limits for TypeScript-built Bestiary labels. */
export function limitForBestiaryFamily(): StringLimit {
  return {
    maxCols: 20,
    maxLines: 1,
    note: "Bestiary monster family header (max 20 cols, 1 line).",
  };
}

export function limitForBestiaryPart(): StringLimit {
  return {
    maxCols: PART_NAME_COLUMNS,
    maxLines: 1,
    note: `Bestiary hitzone part name (max ${PART_NAME_COLUMNS} cols, 1 line).`,
  };
}

/** Strict limits for TypeScript-built custom quest card fields (`endless.ts`, `overrun.ts`). */
export function limitForQuestField(field: keyof LocalizedQuestText): StringLimit {
  switch (field) {
    case "label":
      return {
        maxCols: 20,
        maxLines: 1,
        note: "Quest card top banner (LABEL_MAX=20: max 20 cols, 1 line).",
      };
    case "title":
      return {
        maxCols: 28,
        maxLines: 1,
        note: "Quest title on board & card (max 28 cols, 1 line).",
      };
    case "goal":
      return {
        maxCols: 28,
        maxLines: 2,
        wrap: true,
        note: "Quest goal line (max 28 cols × 2 lines).",
      };
    case "fail":
      return {
        maxCols: 28,
        maxLines: 2,
        wrap: true,
        note: "Quest failure condition (max 28 cols × 2 lines).",
      };
    case "details":
      return {
        maxCols: 28,
        maxLines: 8,
        wrap: true,
        note: "Quest description on board (max 28 cols × 8 lines).",
      };
    case "monsters":
      return { maxCols: 28, maxLines: 1, note: "Quest card monsters field (max 28 cols, 1 line)." };
    case "client":
      return { maxCols: 28, maxLines: 1, note: "Quest card client name (max 28 cols, 1 line)." };
  }
}

/** Japanese text, which can break between any two characters. */
const CJK = "[\\u3000-\\u30ff\\u4e00-\\u9fff\\uff01-\\uffe5]";
const CJK_BREAK = new RegExp(`(${CJK})\\n(?=${CJK})`, "g");
/** What can't start a line, and what can't end one. */
const NOT_FIRST =
  "、。，．・：；？！゛゜ヽヾゝゞ々ー）〕］｝〉》」』】ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ％";
const NOT_LAST = "（〔［｛〈《「『【";
/** A Japanese character with the marks that stay on its line, or a run of anything else. */
const CJK_UNITS = new RegExp(
  `[${NOT_LAST}]*(?:~C\\w\\w)*(?:${CJK}|(?:(?!${CJK}|~C).)+)(?:[${NOT_FIRST}]|~C00)*`,
  "gu",
);

/**
 * `wrapToColumns` for Japanese, which has no spaces to wrap at: `text`'s lines
 * are broken between characters, a mark that can't start or end a line kept
 * with its neighbour. For text wrapped before it's on the disc (`l10n wrap`):
 * the game breaks a line only at `\n`, and the pact's cards only at a space.
 */
export function wrapJapanese(text: string, maxCols: number, maxLines: number): string | null {
  const out: string[] = [];
  for (const [p, paragraph] of text.split(/\n\n+/).entries()) {
    if (p > 0) out.push("");
    let line = "";
    const words = paragraph
      .trim()
      .replace(CJK_BREAK, "$1")
      .split(/[ \n]+/)
      .filter(Boolean);
    for (const word of words) {
      let gap = line ? " " : "";
      for (const unit of word.match(CJK_UNITS) ?? [word]) {
        if (displayColumns(unit) > maxCols) return null;
        if (displayColumns(line + gap + unit) > maxCols) {
          out.push(line);
          line = unit;
        } else line += gap + unit;
        gap = "";
      }
    }
    if (line) out.push(line);
  }
  return out.length > maxLines ? null : out.join("\n");
}

/**
 * Wraps `text` cleanly on whitespace to at most `maxCols` display columns per
 * line, preserving blank-line paragraph breaks (`\n\n`). Returns `null` if a
 * single unbroken token exceeds `maxCols` or the result exceeds `maxLines`.
 */
export function wrapToColumns(text: string, maxCols: number, maxLines: number): string | null {
  const paragraphs = text.split(/\n\n+/);
  const outLines: string[] = [];

  for (let p = 0; p < paragraphs.length; p++) {
    if (p > 0) outLines.push("");
    const words = paragraphs[p]!.trim().split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words) {
      if (displayColumns(word) > maxCols) return null;
      const candidate = current ? `${current} ${word}` : word;
      if (displayColumns(candidate) <= maxCols) {
        current = candidate;
      } else {
        if (current) outLines.push(current);
        current = word;
      }
    }
    if (current) outLines.push(current);
  }

  if (outLines.length > maxLines) return null;
  return outLines.join("\n");
}

/**
 * Validates `translated` strictly against `limit`: per-line column width,
 * exact column width (when set), line count, UTF-8 byte length, and runtime
 * word-wrap fit (e.g. Hunter's Pact cards).
 */
export function validateLimits(translated: string, limit: StringLimit): string[] {
  const errors: string[] = [];
  const lines = translated.split("\n");

  if (lines.length > limit.maxLines) {
    errors.push(`has ${lines.length} lines, max ${limit.maxLines}`);
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const cols = displayColumns(line);
    if (limit.exactCols !== undefined) {
      if (cols !== limit.exactCols) {
        errors.push(
          `must be exact ${limit.exactCols} columns (got ${cols}): ${JSON.stringify(line)}`,
        );
      }
    } else if (cols > limit.maxCols) {
      const label = limit.maxLines === 1 ? "is" : `line ${i + 1} is`;
      errors.push(`${label} ${cols} columns, max ${limit.maxCols}: ${JSON.stringify(line)}`);
    }
  }

  if (limit.maxBytes !== undefined) {
    const bytes = Buffer.byteLength(translated, "utf8");
    if (bytes > limit.maxBytes) {
      errors.push(`is ${bytes} UTF-8 bytes, max ${limit.maxBytes}`);
    }
  }

  if (limit.runtimeWrap) {
    const wrapped = wrapToColumns(translated, limit.runtimeWrap.cols, limit.runtimeWrap.lines);
    if (wrapped === null) {
      errors.push(
        `does not wrap within ${limit.runtimeWrap.lines} lines of ${limit.runtimeWrap.cols} columns (it breaks only at spaces)`,
      );
    }
  }

  return errors;
}

/**
 * Conservative total character limit for Crowdin's `maxLength` UI counter
 * (accounting for newlines between lines).
 */
export function crowdinMaxLength(limit: StringLimit): number {
  const byLines = limit.maxCols * limit.maxLines + Math.max(0, limit.maxLines - 1);
  return limit.maxBytes !== undefined ? Math.min(byLines, limit.maxBytes) : byLines;
}
