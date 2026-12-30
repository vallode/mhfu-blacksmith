import { createElement, Fragment, type ReactNode } from "react";

/** Quest boards, quest pages and their rewards. */
export const quests = {
  /** The quest boards, by QuestHubSlug. */
  hubs: {
    village: "Village",
    "low-rank": "Guild Low Rank",
    "high-rank": "Guild High Rank",
    "g-rank": "Guild G Rank",
    "training-school": "Training School",
    "treasure-hunting": "Treasure Hunting",
    event: "Event",
    challenge: "Challenge",
  },
  /** A quest the loaded hunter has cleared, like the game's quest sheet. */
  cleared: "CLEAR!!",
  /** A board or quest that had to be downloaded: it isn't on the disc. */
  downloadable: "Downloadable",
  /** A downloadable quest only Japan got. */
  japanOnly: "Japan only",
  loadError: "Couldn't load quests.",
  notFound: "Not found.",
  board: {
    /** Read after an urgent quest's title, which only its red colour marks on screen. */
    urgent: " (urgent quest)",
    /** Read after a key quest's title, which only its star marks on screen. */
    key: " (key quest)",
    /** Marks a Japan-only quest in the list, short to leave its title room. */
    japanOnlyTag: "JP",
    /** The board's screen-reader heading: "Guild High Rank quests". */
    title: (hub: string) => `${hub} quests`,
    /** A board's page before a quest is picked, and /quests/ before a board is. */
    selectQuest: "Select a quest.",
    selectBoard: "Select a quest board.",
    /** The list of boards' accessible name, on /quests/. */
    boards: "Quest boards",
    /** The star level tabs' accessible name. */
    starLevels: "Star levels",
    /** A star level tab, read out: "3 stars", "G 1 star". */
    starLevel: (stars: number, g: boolean) =>
      `${g ? "G " : ""}${stars} ${stars === 1 ? "star" : "stars"}`,
    /** The tab that lists every star level's quests: on screen, then read out. */
    allStarsTab: "All",
    allStars: "All stars",
    /** The star level bar over the quest list on phones (TypeBar). */
    starLevelGroup: "Star level",
    previousStarLevel: "Previous star level",
    nextStarLevel: "Next star level",
    /** The bar's name button, which opens the grid of every level. */
    chooseStarLevel: (level: string) => `Star level: ${level}. Choose another`,
    /** No quest at this star level passes the filters. */
    noMatches: "No quests match the filters.",
  },
  /** The bar under a board's list (TreeSortBar) and its menu of boards and filters (lib/quest-filter). */
  filters: {
    menu: "Board and filters",
    barLabel: (summary: string) => `Board and filters: ${summary}`,
    barLabelCount: (summary: string, matched: number, total: number) =>
      `Board and filters: ${summary}, ${matched} of ${total} quests`,
    /** The bar's text: the board, then the filters set: "Village · Gathering · Jungle". */
    summary: (parts: string[]) => parts.join(" · "),
    board: "Board",
    rank: "Rank",
    allRanks: "All ranks",
    type: "Type",
    allTypes: "All types",
    urgent: "Urgent",
    key: "Key quests",
    hunter: "Hunter",
    hunterFilters: {
      all: "All quests",
      uncleared: "Not cleared",
      cleared: "Cleared",
    },
    location: "Location",
    allLocations: "All locations",
  },
  /** Quest types (lib/quests QUEST_TYPES), as the boards' type filter shows them. */
  types: {
    hunting: "Hunting",
    slaying: "Slaying",
    gathering: "Gathering",
    treasure: "Treasure",
  },
  /** Quest types as the quest card heads them, like the game's quest card. */
  typeHeadings: {
    hunting: "Hunting Quest",
    slaying: "Slaying Quest",
    gathering: "Gathering Quest",
    treasure: "Treasure Quest",
  },
  detail: {
    /** The tab row's accessible name. */
    tabsLabel: (quest: string) => `${quest} data`,
    tabs: {
      details: "Details",
      monsters: "Monsters",
      rewards: "Rewards",
      supplies: "Supplies",
      map: "Map",
    },
    goal: "Goal:",
    failure: "Failure:",
    location: "Location:",
    timeLimit: "Time limit:",
    /** "50 min" */
    minutes: (n: string) => `${n} min`,
    reward: "Reward:",
    fee: "Contract fee:",
    guildPoints: "Guild Points:",
    requires: "Requires:",
    monsters: "Monsters:",
    /** The crowns the quest's monsters can be, and a note when they can't at first. */
    crowns: "Crowns:",
    crownsAfterFirstClear: "(likely after the first clear)",
    smallMonsters: "Small monsters:",
    client: "Client:",
    /** "Downloadable", or "Downloadable, Japan only". */
    availability: "Availability:",
    /** Under a Japan-only quest's description. */
    translated: "This quest never came out in English. The text is our own translation.",
  },
  /** The Monsters tab: each large monster's HP and multipliers in the quest. */
  monsterStats: {
    hp: "HP:",
    attack: "Attack:",
    defense: "Defense:",
    stagger: "Stagger:",
    /** Defense over stagger, as a percentage: how fast hits build toward a flinch. */
    flinchRate: "Flinch rate:",
    /** A multiplier: "×1.2". */
    times: (n: string) => `×${n}`,
    /** A percentage: "33%". */
    percent: (n: string) => `${n}%`,
    note: "Attack and defense multiply the damage the monster deals and takes, so a lower defense means it takes less. Stagger multiplies how much damage a part takes before it flinches. Flinch rate is how far each hit goes toward a flinch, against the same hit at ×1 defense and stagger: defense divided by stagger.",
    /** Added to the note for Furious Rajang. */
    changesDuringHunt: (monster: string) =>
      `${monster}'s attack and defense change again during the hunt.`,
    /** The size a crowned monster rolls, in percent of its normal size: "90–127%". */
    size: "Size:",
    sizePercent: (n: string) => `${n}%`,
    sizeRange: (min: string, max: string) => `${min}–${max}%`,
    /** A monster's crown chances, when it can't be any crown in the quest. */
    noCrowns: "None",
    /** Added to the note when a monster has crowns. */
    sizeNote:
      "Size is a percent of the monster's normal size, rolled for each monster; crown chances are per monster.",
    /** Added after `sizeNote` when sizes are held until a story flag. */
    fixedFirstNote:
      "Until a story flag is set (likely the quest's first clear), every monster here is its normal size.",
  },
  /** The Map tab: the quest's gathering points on the game's area map. */
  areaMap: {
    loading: "Loading map…",
    loadError: "Couldn't load the map.",
    /** An item's Map tab: its selectors of rank (or board) and map. */
    rank: "Rank",
    previousRank: "Previous rank",
    nextRank: "Next rank",
    map: "Map",
    previousMap: "Previous map",
    nextMap: "Next map",
    /** The Maps page: a map's layouts, which differ in items by rank and board. */
    layout: "Layout",
    previousLayout: "Previous layout",
    nextLayout: "Next layout",
    /** The Maps page: which quest's points and monster spawns to show. */
    quest: "Quest",
    previousQuest: "Previous quest",
    nextQuest: "Next quest",
    /** Read for a selector's "2/3" count. */
    position: (n: number, total: number) => `${n} of ${total}`,
    /** A map entry for quests with their own points: "Pokke Farm Tour +2". */
    andMore: (first: string, more: number) => `${first} +${more}`,
    /** Under the selectors, for such an entry: "Snowy Mountains (Day) · only in <quests>". */
    onlyIn: (map: string, quests: ReactNode): ReactNode =>
      createElement(Fragment, null, `${map} · only in `, quests),
    /** The best chance of the item at one of the map's points: "up to 35% a gather". */
    upTo: (percent: string) => `up to ${percent}% a gather`,
    /** Before `hint` on an item's map. */
    litHint: "Lit points give this item.",
    /** Gathering point kinds (lib/item-places GatherKind). */
    kinds: {
      gather: "Gathering",
      mine: "Mining",
      bug: "Bug catching",
      fish: "Fishing",
    },
    /** Monster spawns on the map, aggregated by area. */
    monsters: "Monsters",
    /** 0 is the Base Camp, then the map's numbered areas; below 0, its secret area (lib/area-numbers SECRET_AREA). */
    area: (area: number) => (area === 0 ? "Base Camp" : area < 0 ? "Secret Area" : `Area ${area}`),
    /** A point's marker, read out: "Area 3, Mining". */
    pointLabel: (area: string, kind: string) => `${area}, ${kind}`,
    /** A monster area's marker, read out: "Area 3, 2 species". */
    monsterAreaLabel: (area: string, species: string) => `${area}, ${species}`,
    /** The selected point's first row: "Area 3:". */
    areaHeading: (area: string) => `${area}:`,
    /** How many kinds of monster an area has: "2 species". */
    species: (n: string) => (n === "1" ? "1 species" : `${n} species`),
    keepsSpawning: "Keeps spawning",
    gathers: "Gathers:",
    /** How many gathers a point gives: "2–4". */
    gatherRange: (fewest: string, most: string) => `${fewest}–${most}`,
    neverRunsOut: "Never runs out",
    /** An item's chance at a point: "35%". */
    chance: (percent: string) => `${percent}%`,
    hint: "Select a point or an area's monsters to see its details.",
    /** A map with no gathering points and no monster spawns. */
    empty: "This map has no gathering points or monsters.",
    /** Above the secret area's points, from the button under a map that leaves it out. */
    secretOffMap: "The game's map doesn't show the secret area.",
    /** After `hint`: the map zooms with a pinch (Ctrl and the wheel on a computer) or a double-tap. */
    zoomHint: "Pinch or double-tap the map to zoom.",
  },
  rewards: {
    /** Reward table headings, by kind (lib/quests REWARD_KINDS). */
    kinds: {
      main: "Main reward",
      extra: "Extra reward",
      conditional: "Conditional reward",
    },
    /** Beside a main reward's heading: the first item drawn is always the same one. */
    always: (item: string) => `always includes ${item}`,
    /** The same, on that item's page, with the chance each later draw gives another. */
    alwaysOne: (percent: string) => `always given once, then ${percent}% a draw`,
    /** A conditional reward for slaying the quest's monster, `n` times or more; captures and repels don't count. */
    slain: (n: number) => (n === 1 ? "if slain" : `${n} or more slain`),
    /** A conditional reward for a fast clear. */
    time: (minutes: number) => `cleared in under ${minutes} minutes`,
    /** A conditional reward for Treasure Hunting points: "10,000 points or more". */
    points: (n: string) => `${n} points or more`,
    /** An item ID the item list doesn't have. */
    unknownItem: (id: number) => `Item #${id}`,
    /** A supply row the disc lists more than once. */
    stacks: (n: number) => `${n} stacks`,
  },
};
