/**
 * The set builder (/set-builder/): the skills and options, the search bar,
 * results and weapon suggestions, the set editor and its pickers, "My sets",
 * and share links. Game names (armor, decorations, skills, weapons) come from
 * useGameText(), not from here.
 */
import { createElement, Fragment, type ReactNode } from "react";

const s = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const setBuilder = {
  hunterTypes: {
    Blademaster: "Blademaster",
    Gunner: "Gunner",
  },
  sexes: {
    Male: "Male",
    Female: "Female",
  },

  /** The skills card, and the options sheet (SearchOptions). */
  form: {
    title: "Skills",
    /** Takes every wanted skill off. */
    clear: "Clear",
    /** The chip that opens the skills sheet: with no skills yet, and with some. */
    addFirst: "+ Add the skills you want",
    addMore: "+ Skill",
    /** The skills sheet's title; `n` is how many are chosen. */
    skillsTitle: (n: number) => (n > 0 ? `Skills (${n})` : "Skills"),
    /** The options line's button ("Options ›") and the options sheet's title. */
    options: "Options",
    optionsLabel: "Options: hunter, weapon slots, sort, quests",
    hunter: "Hunter",
    /** The hunter row's value: `hunterType` and `sex` are translated. */
    hunterSummary: (hunterType: string, sex: string) => `${hunterType}, ${sex.toLowerCase()}`,
    weaponClass: "Weapon class",
    sex: "Sex",
    weaponSlots: "Weapon slots",
    slotCount: (n: number) => (n === 0 ? "No slots" : n === 1 ? "1 slot" : `${n} slots`),
    sortBy: "Best first by",
    sortNote: "Ties go to the higher defense.",
    /** The sorts (lib/set-search.ts SortKey). */
    sorts: {
      defence: "Defense",
      fire: "Fire",
      water: "Water",
      thunder: "Thunder",
      ice: "Ice",
      dragon: "Dragon",
      slots: "Free slots",
    },
    /** The options in one line, under the skills. */
    summary: {
      /** Beside the weapon's slot circles. */
      weapon: "Wpn",
      badSkills: "bad skills allowed",
      /** `progress`: "Village ★7, Guild High Rank ★8". */
      upTo: (progress: string) => `up to ${progress}`,
      /** A search link's rank: "High Rank". */
      armorUpTo: (rank: string) => `armor up to ${rank}`,
      ownedArmorPreferred: "owned armor preferred",
      ownedArmorOnly: "owned armor only",
    },
    allowBadSkills: "Allow bad skills",
    allowBadSkillsNote: "Keep sets that also activate a negative skill, such as Defense -20.",
    /** A search link's rank: "High Rank". */
    armorUpTo: (rank: string) => `Armor up to ${rank}`,
    armorUpToNote:
      "From the search link you opened: only armor of this rank or lower. Turn off to use armor of every rank.",
    villageProgress: "Village quests",
    guildProgress: "Guild quests",
    /** The choice for no limit on a board's quests. */
    allQuests: "All",
    progressNote:
      "The latest quests you can take on each board. Armor and decorations you can't make yet from either board's quests are left out.",
    ownedArmor: "Owned armor",
    ownedArmorNote:
      "Search all armor, put sets that use armor in your hunter's equipment box first, or only use that armor.",
    ownedModes: {
      off: "Any armor",
      prefer: "Prefer owned",
      only: "Owned only",
    },
    /**
     * The locked pieces, under the skills; `remove` labels each one's ×.
     * `add` opens the lock sheet, a row per slot under `slotsNote`; `pick`
     * labels a row or a piece (`slot` is translated, `name` null with none).
     */
    locked: {
      title: "Always used",
      note: "Every set uses these, whatever the quest progress, if the hunter can wear them.",
      remove: (name: string) => `Take ${name} off the always used pieces`,
      clear: "Clear",
      clearLabel: "Clear the always used pieces",
      /** Under the list when a crossed-out piece doesn't fit the hunter. */
      cantWear: "Crossed-out pieces don't fit this hunter, so the search leaves them out.",
      any: "Any",
      add: "+ Always use a piece",
      slotsNote: "Choose a slot to pick the piece every set uses, if the hunter can wear it.",
      pick: (slot: string, name: string | null) =>
        `${slot}: ${name ?? "any piece"}. Choose the piece every set uses`,
    },
    excluded: {
      title: "Never used",
      note: "The search never uses these.",
      remove: (name: string) => `Take ${name} off the never used pieces`,
      clear: "Clear",
      clearLabel: "Clear the never used pieces",
    },
    search: "Search",
    cancel: "Cancel",
  },

  /** The search button's bar (SearchBar). */
  searchBar: {
    /** `found` is the number of sets found so far, formatted, or null before any. */
    searching: (found: ReactNode) => createElement(Fragment, null, "Searching… ", found),
    update: "Update results",
    search: (n: number) => `Search ${n} ${s(n, "skill", "skills")}`,
  },

  tabs: {
    results: "Results",
    editor: "Editor",
    sets: "My sets",
  },

  /** The Results tab and the search's status messages. */
  results: {
    loadError: "Couldn't load the armor data.",
    loading: "Loading armor…",
    /** `found` is the number of sets found so far, formatted; "" before any. */
    searching: (found: string) => (found ? `Searching… ${found}` : "Searching…"),
    intro:
      "Add the skills you want, then search: every armor set with decorations that activates them. The best sets come first: by defense, or by what you sort by.",
    addSkills: "Add skills",
    /**
     * `progress`: the search was limited by quest progress; `locked` and
     * `excluded`: it had always used or never used pieces; `armorRank`: a
     * search link kept it to a rank's armor.
     */
    noSets: (
      progress: boolean,
      locked: boolean,
      excluded: boolean,
      ownedOnly: boolean,
      armorRank: boolean,
    ): string => {
      const tips = [
        "fewer skills",
        "more weapon slots",
        "allowing bad skills",
        ...(locked ? ["unlocking pieces"] : []),
        ...(excluded ? ["removing excluded pieces"] : []),
        ...(ownedOnly ? ["using armor you don't own"] : []),
        ...(progress ? ["searching later quests"] : []),
        ...(armorRank ? ["using armor of every rank"] : []),
      ];
      const last = tips.pop();
      return `No set activates all of these skills. Try ${tips.join(", ")}, or ${last}.`;
    },
    timedOut: "The search stopped early: better sets may exist.",
    /** The edit icon's label, beside the set number. */
    editThis: "Edit this set",
    status: "Status",
    errors: {
      notLoaded: "The armor data hasn't loaded yet.",
      crashed: "The search stopped unexpectedly.",
      failed: (detail: string) => `The search failed: ${detail}`,
    },
  },

  /** The Editor tab's title bar, saving and sharing. */
  editor: {
    origins: {
      new: "New set",
      result: "Search result",
      link: "Shared set",
    },
    save: "Save",
    saveAsNew: "Save as new",
    share: "Share",
    new: "New",
    rename: "Rename",
    renameLabel: (name: string) => `Rename ${name}`,
    /** The rename field's aria-label. */
    nameLabel: "Set name",
    /** The default name of a newly saved set. */
    setName: (n: number) => `Set ${n}`,
    copyName: (name: string) => `${name} (copy)`,
    saved: (name: string) => `Saved ${name}.`,
    savedAs: (name: string) => `Saved as ${name}.`,
    saveFailedTitle: "Couldn't save",
    saveFailed:
      "Your browser's storage is full or blocked. Sets are kept until you leave the page.",
    linkCopied: "Link copied",
    linkCopiedNote: "Paste it anywhere to share this set.",
    copyLink: "Copy this link",
    deleted: (name: string) => `Deleted ${name}.`,
    undo: "Undo",
  },

  /** Problems opening a share link or a saved set. */
  open: {
    newerVersion: (format: number) =>
      `This link is from a newer or unknown version of the set builder (format ${format}).`,
    malformed: "This link's set code is damaged or incomplete.",
    unknownIds: "None of the armor or decorations in this link exist in this version of the site.",
    /** `list` is the droppedPiece/droppedDecoration entries, joined. */
    dropped: (list: string, count: number) =>
      `Left out ${list}: ${s(count, "it's", "they're")} not in this version of the site.`,
    /** `slot` is the translated slot name ("Head"). */
    droppedPiece: (slot: string, id: number) => `an unknown ${slot.toLowerCase()} piece (ID ${id})`,
    droppedWeapon: (id: number) => `an unknown weapon (ID ${id})`,
    droppedDecoration: (item: number, unknownSlot: boolean) =>
      `an unknown decoration (item ${item})${unknownSlot ? " in an unknown slot" : ""}`,
    idsUnavailable: "Couldn't load the equipment IDs to open this link. Try again online.",
  },

  /** The equipment set screen (results and editor). */
  setView: {
    weapon: "Weapon",
    addJewel: "+ Jewel",
    chooseWeapon: "Weapon: none. Choose a weapon",
    /** `bin` is the translated slot name ("Head", "Weapon"). */
    addJewelLabel: (bin: string) => `Add a decoration to the ${bin.toLowerCase()} slots`,
    remove: (name: string) => `Remove ${name}`,
    weaponSlots: "Weapon slots",
    fewerWeaponSlots: "Fewer weapon slots",
    moreWeaponSlots: "More weapon slots",
    sets: "Sets",
    previousSet: "Previous set",
    nextSet: "Next set",
    setNumber: (n: number) => `Set ${n}`,
    /** A set listed under a better one it differs from in one piece (see lib/set-variants.ts). */
    variantNumber: (set: number, variant: number) => `Set ${set}, variant ${variant}`,
    /** `slot` is the translated slot name. */
    pieceLabel: (slot: string, name: string) => `${slot}: ${name}. Change`,
    emptyLabel: (slot: string) => `${slot}: empty. Choose a piece`,
    choose: "- Choose -",
    owned: "Owned",
    torsoUp: "Torso Up",
    activeSkills: "[Activate Skill]",
    noSkills: "None",
    allPoints: "All skill points",
    alternatives: (n: number) =>
      `${n} other ${s(n, "piece gives", "pieces give")} the same points in your skills`,
    alternativesNote: "Their other skills differ, so a swap can add or remove a skill.",
  },

  /** A search result (ResultView) and its piece sheet. */
  result: {
    /** Defense, over its value in the status strip and beside an alternative's. */
    def: "DEF",
    defValue: (defence: string) => `DEF ${defence}`,
    resistances: "Resistances",
    /** Free slots, over their number in the status strip. */
    free: "Free",
    /** The weapon row, for screen readers (it shows "Weapon"). */
    weaponRow: "Weapon: suggest weapons for this set.",
    /** `slot` is the translated slot name. */
    pieceLabel: (slot: string, name: string, locked: boolean) =>
      `${slot}: ${name}${locked ? ", always used" : ""}. Options`,
    /** The "+2" beside a piece with swaps. */
    swaps: "Swaps",
    alwaysUsed: "Always used",
    /** The piece sheet. */
    defense: "Defense",
    slots: "Slots",
    skills: "Skills",
    jewels: "Jewels",
    swapsTitle: "Swaps that keep your skills",
    openPage: (name: string) => `Open ${name}'s page`,
    /** Puts every piece and jewel of the set on the wishlist. */
    addToWishlist: "Add set to wishlist",
    /** The same button once they're all there: a link to the wishlist. */
    onWishlist: "On your wishlist",
    /** The same, on a result's big wishlist button, over what the set needs made. */
    addToWishlistShort: "Add to wishlist",
    setCounts: (pieces: number, jewels: number) =>
      [
        pieces === 1 ? "1 piece" : `${pieces} pieces`,
        jewels > 0 && (jewels === 1 ? "1 jewel" : `${jewels} jewels`),
      ]
        .filter(Boolean)
        .join(", "),
    setAdded: "Set added to your wishlist.",
    setAddedWithJewels: "Set added to your wishlist, with its jewels.",
    alwaysUse: "Always use",
    alwaysUseLabel: (name: string) => `Always use ${name}: lock it in every set`,
    unlock: "Unlock",
    unlockLabel: (name: string) => `Unlock ${name}`,
    neverUse: "Never use",
    neverUseLabel: (name: string) => `Never use ${name}: exclude it from the search`,
    /** The slots at a row's right, for screen readers. */
    slotsUsed: (used: number, total: number) =>
      total === 0 ? "No slots" : `${used} of ${total} slots used`,
    /** The piece sheet's list of the slot's other pieces. */
    otherPiece: (slot: string) => `Other ${slot.toLowerCase()} pieces`,
    otherPieceNote: "Pick one to use it in every set: the search runs again with it.",
    /** Sets that differ from the one shown in one piece, folded under it. */
    variants: (n: number) => `${n} ${s(n, "variant", "variants")}`,
    variantsNote: "The same set with one piece changed. Pick one to see it.",
    /** A variant's row: the piece it changes. `slot` is the translated slot name. */
    variantRow: (slot: string, name: string) => `${slot}: ${name}`,
    /** The skills the set's free slots could add, one at a time (lib/skill-reach.ts). */
    bonusTitle: "Could also add",
    bonusNote: "One at a time, with jewels in its free slots. Tap one to search with it too.",
    bonusChecking: "Checking its free slots…",
    bonusNone: "Its slots can't add another skill.",
    bonusFailed: "Couldn't check its free slots.",
    bonusAdd: (skill: string) => `Add ${skill} to your skills and search again`,
    /** Shows the rest of a long list of them. */
    bonusMore: (n: number) => `+${n} more`,
    bonusFewer: "Show fewer",
  },

  /** Weapons for a result's slots (WeaponSuggestions). */
  weapons: {
    /** `progress` is translated ("Village ★7, Guild G-Rank ★2"). */
    note: (slots: number, progress: string | null) =>
      `Strongest first${slots > 0 ? `, with ${slots === 1 ? "a slot" : `${slots} slots`} or more for the jewels` : ""}${progress ? `, up to your quest progress (${progress})` : ""}.`,
    loading: "Loading weapons…",
    none: "None of these fit. Try another class, or fewer weapon slots.",
    /** `attack` is formatted, or "-". */
    attack: (attack: string) => `ATK ${attack}`,
    search: "Search every weapon of this class",
    searchPlaceholder: "Search weapons",
    remove: "Remove weapon",
    matches: (n: number) => (n === 1 ? "1 weapon matches." : `${n} weapons match.`),
    noMatch: "No weapon of this class matches.",
    /** Why a weapon found by name isn't suggested. */
    fewerSlots: (n: number) => (n === 1 ? "Only 1 slot" : `Only ${n} slots`),
    /** `tier` is translated ("G Rank ★2"). */
    needs: (tier: string) => `Needs ${tier}`,
    noRoute: "No known way to make it",
  },

  /** The Status panel. */
  status: {
    defense: "Defense",
    /** How much of a hit's damage the defense takes off ("DMG Mit: 78.9%"). */
    mitigation: "DMG Mit",
    percent: (n: string) => `${n}%`,
    fireRes: "Fire Res",
    waterRes: "Water Res",
    thunderRes: "Thundr Res",
    iceRes: "Ice Res",
    dragonRes: "Dragon Res",
    freeSlots: "Free Slots",
  },

  /** What's wrong with a set in the editor (lib/set-build.ts validateBuild). */
  warnings: {
    weaponSlots: (max: number, n: number) => `A weapon has at most ${max} slots, not ${n}.`,
    /** `is` and `slot` are translated slot names. */
    wrongSlot: (piece: string, is: string, slot: string) =>
      `${piece} is ${is.toLowerCase()} armor, not ${slot.toLowerCase()}.`,
    /** `hunterType` is translated. */
    hunterType: (piece: string, hunterType: string) => `${piece} is ${hunterType} armor.`,
    sex: (piece: string, sex: "Male" | "Female") =>
      `${piece} is only for ${sex === "Male" ? "male" : "female"} hunters.`,
    /** `hunterType` is translated. */
    weaponType: (weapon: string, hunterType: string) => `${weapon} is a ${hunterType} weapon.`,
    torsoUp: (piece: string) =>
      `${piece} has Torso Up, which copies the chest piece's skills: there is none.`,
    /** `bin` is the translated slot name. */
    emptySlot: (bin: string) =>
      `There are decorations in the ${bin.toLowerCase()} slot, which is empty. They don't count.`,
    /** `piece` is null for the weapon. */
    tooManyDecorations: (piece: string | null, used: number, has: number) =>
      `The decorations in ${piece ?? "the weapon"} need ${used} ${s(used, "slot", "slots")}; it has ${has}.`,
  },

  /** The editor's piece and decoration pickers. */
  pickers: {
    /** `slot` is the translated slot name. */
    pieceTitle: (slot: string) => `${slot} armor`,
    decorationTitle: (bin: string, free: number) =>
      `${bin} jewel (${free} ${s(free, "slot", "slots")} free)`,
    searchArmor: "Search armor by name or skill",
    searchDecorations: "Search decorations by name or skill",
    searchPlaceholder: "Search by name or skill",
    rank: "Rank",
    allRanks: "All ranks",
    sortBy: "Sort by",
    sorts: {
      skills: "Your skills",
      defence: "Defense",
      name: "Name",
    },
    /** `hunter` and `sex` are translated; `max` is set when only the first `max` are shown. */
    pieceCount: (hunter: string, sex: string, limited: boolean, n: number, max: number | null) =>
      `${hunter}, ${sex.toLowerCase()}${limited ? ", up to your quest progress" : ""}: ${n} ${s(n, "piece", "pieces")}${max ? ` (first ${max} shown; search to narrow)` : ""}.`,
    decorationCount: (n: number, limited: boolean) =>
      `${n} ${s(n, "decoration fits", "decorations fit")}${limited ? ", up to your quest progress" : ""}.`,
  },

  /** The My sets tab. */
  mySets: {
    empty:
      "No saved sets yet. Open a set in the editor (from a search result, or from nothing) and press Save. Sets are kept in this browser.",
    nameLabel: "Set name",
    ok: "OK",
    inEditor: "In editor",
    open: "Open",
    rename: "Rename",
    duplicate: "Duplicate",
    delete: "Delete",
    renameLabel: (name: string) => `Rename ${name}`,
    duplicateLabel: (name: string) => `Duplicate ${name}`,
    deleteLabel: (name: string) => `Delete ${name}`,
    cantOpen: "Can't be opened in this version.",
    /** `hunterType` is translated; `defense` is formatted. */
    summary: (hunterType: string, defense: string) => `${hunterType}, Defense ${defense}`,
  },

  /** The save-file sets, shown read-only in the My sets tab. */
  saveSets: {
    /** The badge on a save-file set in the My sets list. */
    badge: "Save file",
    readOnly: "Read-only",
    /** The read-only detail's button in My sets. */
    view: "View",
    stale: "This save was read before the set builder kept equipment sets.",
    reload: "Load the save again",
    loadingWeapon: "Loading the weapon…",
    /** `list` is unknownWeapon/unknownPiece/unknownDecoration, joined. */
    unknown: (list: string) =>
      `Some equipment isn't in this version of the site, so it isn't counted: ${list}.`,
    unknownWeapon: (id: number) => `weapon (ID ${id})`,
    /** `slot` is the translated slot name. */
    unknownPiece: (slot: string, id: number) => `${slot} (ID ${id})`,
    unknownDecoration: (itemId: number) => `decoration (item ${itemId})`,
  },

  /** The wanted skills' chips and the skills sheet (SkillPicker). */
  /**
   * The "Skills within reach" sheet (SkillReach): skills that can be added to
   * the wanted ones, or wanted ones that can be raised, with a set for them all.
   */
  reach: {
    /** The button under the chosen skills, and the sheet's title. */
    open: "Skills within reach",
    note: (chosen: boolean): string =>
      chosen
        ? "Skills you can add to yours, or raise yours to: at least one set still activates them all, with your options. Pick one and the list checks again."
        : "Every skill at least one set can activate, with your options. Pick one and the list checks what still fits with it.",
    /** `checked` of `total` skill trees; `total` is 0 before the first. */
    checking: (checked: number, total: number) =>
      total ? `Checking skills… ${checked}/${total}` : "Checking skills…",
    noBase: "No set activates the skills you chose, so nothing can be added to them.",
    unsureBase: "Checking your skills took too long. Try fewer skills.",
    nothingMore: "Nothing more fits: no set activates another skill along with yours.",
    unsure: "Some checks took too long: a stronger level of a skill may fit too.",
    failed: "Couldn't check the skills.",
  },

  skillPicker: {
    remove: (name: string) => `Remove ${name}`,
    filter: "Filter skills",
    filterPlaceholder: "Filter, e.g. attack, evade",
    nothingChosen: "Nothing chosen yet.",
    /** `list` is the chosen skills, joined. */
    chosen: (list: ReactNode) => createElement(Fragment, null, "Chosen: ", list),
    noMatch: (query: string) => `No skill matches “${query}”.`,
    points: (n: number) => `${n} pts`,
  },
};
