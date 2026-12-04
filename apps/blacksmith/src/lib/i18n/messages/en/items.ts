import { createElement, Fragment, type ReactNode } from "react";

/** The Items section: item list, detail pages and where items come from. */
export const items = {
  /** The item list down the left (ItemShell). */
  list: {
    filterLabel: "Filter every item by name",
    filterPlaceholder: "Filter all items, e.g. Rathalos",
    loadError: "Couldn't load items.",
    noMatch: "No items match.",
    /** The selector bar's label while the filter searches every category. */
    allCategories: "All categories",
    /** The section's tabs: the item list and the Veggie Elder (ItemNav). */
    pages: "Item pages",
    categoryGroup: "Item category",
    previousCategory: "Previous category",
    nextCategory: "Next category",
    /** The selector bar's count, read out. */
    matchCount: (n: number, count: string) =>
      `${count} ${n === 1 ? "item matches" : "items match"}`,
    categoryOf: (n: number, total: number) => `Category ${n} of ${total}`,
    /** /items/ before an item is picked. */
    pickItem: "Pick an item to see the monsters and quests it comes from.",
  },
  /**
   * The item categories, by lib/item-categories slug. Short: the category
   * selector bar has room for about 17 characters on a phone.
   */
  categories: {
    books: "Books",
    consumables: "Consumables",
    tools: "Tools",
    ammo: "Ammo & Coatings",
    plants: "Plants",
    ores: "Ores & Minerals",
    "armor-spheres": "Armor Spheres",
    fish: "Fish",
    insects: "Insects",
    "common-materials": "Common Materials",
    "monster-materials": "Monster Materials",
    relics: "Relics",
    "quest-items": "Quest Items",
    "coins-tickets": "Coins & Tickets",
    jewels: "Jewels",
    treasures: "Treasures",
    other: "Other",
  },
  detail: {
    notFound: "Not found.",
    category: "Category:",
    rarity: "Rarity:",
    carry: "Carry:",
    price: "Price:",
    /** How many the loaded hunter has. */
    owned: "Owned:",
    /** The tab row's accessible name. */
    tabsLabel: "Where to get it and what it makes",
    tabs: {
      monsters: "Monsters",
      quests: "Quests",
      gathering: "Gathering",
      map: "Map",
      shops: "Shops",
      gifts: "Gifts",
      trades: "Trades",
      combining: "Combining",
      uses: "Used in",
    },
    noSources:
      "No monster drop, quest reward, gathering point, shop, gift, trade or combination gives this item.",
    /** Some of the sources failed to load; `partial` when others are shown. */
    loadError: (partial: boolean): string =>
      partial
        ? "Couldn't load all of where to get this item."
        : "Couldn't load where to get this item.",
    /** A quest ID the quest list doesn't have. */
    unknownQuest: (id: number) => `Quest ${id}`,
  },
  gathering: {
    /** Gathering point kinds, by lib/item-places GatherKind. */
    kinds: { gather: "Gathering", mine: "Mining", bug: "Bugs", fish: "Fishing" },
    baseCamp: "Base Camp",
    /** The map's one area its art doesn't number (lib/area-numbers SECRET_AREA). */
    secretArea: "Secret Area",
    /** A map's numbered areas: "area 3", "areas 2, 5". */
    areas: (areas: number[]) =>
      areas.length === 1 ? `area ${areas[0]}` : `areas ${areas.join(", ")}`,
    /** One kind of point and where it is: "Mining: Base Camp, areas 2, 5". */
    points: (kind: string, places: string) => `${kind}: ${places}`,
    /** Points that never run out. */
    unlimited: "unlimited",
    /** How often points can be gathered: "2–6 gathers", "3 points, 2–8 gathers each". */
    gathers: (points: number, count: string, most: number) => {
      const times = `${count} ${most === 1 ? "gather" : "gathers"}`;
      return points === 1 ? times : `${points} points, ${times} each`;
    },
  },
  /** Pokke Farm's gathering points (lib/item-places FarmPlace). */
  farm: {
    title: "Pokke Farm",
    spots: {
      mining: "Mining",
      insects: "Bugs",
      mushrooms: "Mushrooms",
      honey: "Honey",
      fishing: "Fishing",
    },
    /** "Mining · 3-4 per quest" */
    perQuest: (spot: string, count: string) => `${spot} · ${count} per quest`,
    // The farm's upgrades, by their English name without the "+N" level.
    points: {
      "Mining Point": "Mining Point",
      "Insect Thicket": "Insect Thicket",
      "Mushroom Tree": "Mushroom Tree",
      "Prototype Bee Hive": "Prototype Bee Hive",
      "Production Bee Hive": "Production Bee Hive",
      "Modified Bee Hive": "Modified Bee Hive",
      "Fishing Pier": "Fishing Pier",
      "Casting Machine": "Casting Machine",
    } as Record<string, string>,
    restocks: "The farm restocks after every quest.",
    upgradesStack:
      "Each Mining Point and Insect Thicket upgrade adds a point of its own, so the earlier ones stay.",
  },
  shops: {
    title: "Shops",
    /** Shop names, by data/shops.json's name. Unlisted ones stay as they are. */
    names: {
      "Village general store": "Village general store",
      Peddler: "Peddler",
      "Guild Hall store": "Guild Hall store",
      "Point Exchange": "Point Exchange",
    } as Record<string, string>,
    /** The currency of shops that don't take zenny. */
    pokkePoints: "Pokke Points",
    /** Which stages of the shop's stock have the item. */
    fromStart: "From the start",
    fromStage: (stage: number, total: number) => `From stage ${stage} of ${total}`,
    /** "Stage 2 of 5", "Stages 1, 3 and 5 of 5" */
    stagesOf: (stages: number[], total: number) =>
      stages.length === 1
        ? `Stage ${stages[0]} of ${total}`
        : `Stages ${stages.slice(0, -1).join(", ")} and ${stages[stages.length - 1]} of ${total}`,
  },
  /** The Gifts tab (lib/gifts). */
  gifts: {
    /** Who gives it, by lib/gifts GiftGiver. */
    givers: {
      "village-chief": "Village Chief",
      smithy: "Smithy",
      peddler: "Peddler",
      "guild-manager": "Guild Manager",
      nekoht: "Nekoht",
    },
    /** Under a list of quests and amounts. */
    questNote:
      "Talk to them after clearing the quest. Each gift is given once, when you have room for it.",
    /** Between two quests when clearing either is enough. */
    or: "or",
    /** Under a monster's name. */
    huntedDetail: "Slay or capture one",
    /** Every combination that needs Alchemy, and under it. */
    alchemy: (n: number) => `All ${n} Alchemy combinations`,
    alchemyDetail: "Each tried at least once",
    /** Under a gift that isn't for a quest. */
    otherNote: "Talk to them afterwards. The gift is given once, when you have room for it.",
    comrade: "Your Felyne Comrade",
    comradeQuests: (n: number) => `${n} quests`,
    comradeDetail: "With the other hunter",
    comradeNote:
      "Give another hunter a copy of your Comrade, then get their Guild Card once the copy has gone on this many quests with them. Talk to your own Comrade for the tickets. Each amount is given once per Comrade.",
    mhf2Only:
      "Only comes from a Monster Hunter Freedom 2 save: a hunter started from one keeps what is in its pouch and Item Box. Nothing in this game gives it.",
  },
  combining: {
    madeFrom: "Made by combining",
    usedIn: "Used to make",
    /** The other ingredient, as a link. */
    with: (item: ReactNode): ReactNode => createElement(Fragment, null, "with ", item),
    /** Its number in the in-game Combination List. */
    listNumber: (n: number) => `List No. ${n}`,
    alchemy: "Needs Alchemy or the Alchemy Guide",
    bomber: "100% with Bomber",
    trapMaster: "100% with Trap Master",
    /** A quantity that varies: "Makes 1 (70%), 2 (30%)". */
    makes: (odds: string) => `Makes ${odds}`,
    /** `bonuses` is "+5%, +10%, …". */
    booksNote: (last: number, bonuses: string) =>
      `Rates are before Books of Combos 1–${last} (${bonuses} for owning them in order from 1) and the Combination skill.`,
  },
  /** The Used in tab: the weapons, armor and decorations whose recipes take the item. */
  uses: {
    filterLabel: "Show gear of one kind",
    create: "Forge",
    improve: (from: string) => `Upgrade from ${from}`,
    upgrade: "Upgrade",
    alt: "Second recipe",
    armorRank: (rank: string) => `${rank} armor`,
    decorations: "Decorations",
    weapons: "Weapons",
    armor: "Armor",
    all: "All",
    /** `recipes` and `total` are formatted numbers. */
    summary: (n: number, recipes: string, total: string) =>
      `In ${recipes} ${n === 1 ? "recipe" : "recipes"} · ${total} for all of them`,
    showAll: (count: string) => `Show all ${count}`,
    showFewer: "Show fewer",
    /** A filter button: "Weapons 105". */
    kindCount: (kind: string, count: string) => `${kind} ${count}`,
    /** A list's title: "Great Sword (14)". */
    groupCount: (group: string, count: string) => `${group} (${count})`,
  },
  /** The Veggie Elder's trades: the item pages' Trades tab and /veggie-elder/. */
  veggieElder: {
    /** The Trades tab's lists. */
    gives: "Veggie Elder gives it for",
    takes: "Trade it to the Veggie Elder for",
    rareTrade: "Rare trade",
    /** A trade's hunting ground and its place in his list there: "Desert No. 3". */
    listPlace: (ground: string, row: number) => `${ground} No. ${row}`,
    itemNote:
      "He takes the first item on his list that you carry, and each ground has its own list (the No. is the place on it). The Felyne Negotiations kitchen skill makes every trade a rare one.",
    /** The Veggie Elder page. */
    loadError: "The Veggie Elder's trades didn't load.",
    loading: "Loading trades…",
    groundGroup: "Hunting ground",
    previousGround: "Previous hunting ground",
    nextGround: "Next hunting ground",
    groundOf: (n: number, total: number) => `Hunting ground ${n} of ${total}`,
    /** The page's list headers: items on every ground's list, and ones only this ground takes. */
    everyGround: "On every ground",
    onlyHere: "Only on this ground",
    listNumber: "List No.:",
    heGives: "He gives:",
    pageNote:
      "He takes the first item on his list that you carry, so a higher one wins. The Felyne Negotiations kitchen skill makes every trade a rare one.",
    pickItem:
      "Pick an item to see what the Veggie Elder gives for it. Each hunting ground has its own list.",
  },
  /** /wishlist/: the gear, decorations and items the player starred and the materials they need. */
  wishlist: {
    /** Card titles. */
    title: "Wishlist",
    materials: "Materials",
    whereToGo: "Where to go",
    empty:
      "Nothing on your wishlist yet. Press the star beside a weapon, armor piece, decoration or item to add it, or add a whole set from the Set builder, and its materials add up here with where to get them. The wishlist is kept in this browser.",
    loadError: "Couldn't load the wishlist's gear.",
    retry: "Try again",
    whereToGoNote: "The monsters and maps that give the most of the materials you still need.",
    /** The badge on gear the loaded hunter has. */
    owned: "OWNED",
    remove: "Remove",
    removeLabel: (name: string) => `Remove ${name} from the wishlist`,
    missingGear: "Not in this version's data any more.",
    ownedNote: "Your hunter has this already, so its materials are left out.",
    /** A decoration the loaded hunter has enough of, free in their item box and pouch. */
    enoughNote: (have: string) =>
      `Your hunter has ${have} in their item box already, so its materials are left out.`,
    /** A decoration's or item's count: how many to have or get. */
    countLabel: (name: string) => `How many ${name} to have`,
    /** An explicit item also appears in the material totals, including any gear needs. */
    itemNote: "Added to Materials with anything your gear needs.",
    /** The count between − and +: "×3". */
    countValue: (count: string) => `×${count}`,
    oneFewer: "One fewer",
    oneMore: "One more",
    /** Jewels set in equipment don't count: taking one out breaks it. */
    inBox: (have: string, toMake: string) => `${have} in your item box · ${toMake} to make`,
    noRecipe: "No recipe makes this.",
    recipe: "Recipe",
    /** By lib/wishlist Recipe. */
    recipes: { create: "Create", alt: "Alt. recipe", improve: "Upgrade" },
    /** After a weapon in an upgrade path that's made another way: "(create)". */
    stepRecipes: { create: "(create)", alt: "(alt. recipe)", improve: "(upgrade)" },
    /** The weapon an upgrade path starts from. */
    from: "From",
    ownedOption: (name: string) => `${name} (owned)`,
    wholePath: "Nothing (whole path)",
    /** The tick box beside each weapon of an upgrade path, and its tooltips. */
    madeLabel: (name: string) => `Made ${name}`,
    markMade: "Tick off as made",
    unmarkMade: "Not made yet",
    /** A step ticked because the loaded hunter owns it, or a weapon further along. */
    ownedStepLabel: (name: string) => `Made ${name} (from your save)`,
    ownedStep: "Your save shows this made",
    /** Under an upgrade path when the save ticked some of it. */
    fromSaveNote: "Gray ticks come from your loaded save.",
    cost: "Cost:",
    /** The loaded hunter's zenny, after the cost. */
    youHave: (amount: string) => `(you have ${amount})`,
    materialsCount: "Materials:",
    stillToGet: (_n: number, missing: string, total: string) =>
      `${missing} of ${total} still to get`,
    nothingLeft: "Nothing left to make or get.",
    loadSave: "Load a save on the Hunter page to count what you already have.",
    /** A material's tooltip: the gear it's for. */
    forGear: (names: string) => `For ${names}`,
    /** The ways to get a material that aren't shown, linking to its page. */
    more: (_n: number, count: string) => `${count} more…`,
    noSource: "No known source.",
    /** The ways to get a material. */
    ways: {
      /** What to do. Short: the column fits eight characters. */
      kinds: {
        shop: "Buy",
        monster: "Hunt",
        gather: "Gather",
        farm: "Farm",
        quest: "Quest",
        combine: "Combine",
      },
      shop: "Shop",
      stageStock: (stage: number) => `Stage ${stage} stock`,
      /** By lib/item-places GatherKind. */
      gatherKinds: { gather: "Gathering", mine: "Mining", bug: "Bug catching", fish: "Fishing" },
      unlimitedPoints: "unlimited points",
      onlyOnQuests: (n: number, count: string) =>
        `only on ${count} ${n === 1 ? "quest" : "quests"}`,
      /** `stars` is "G3★". */
      questReward: (stars: string) => `${stars} reward`,
    },
    /** Where to go: a gathering map's rank or board. */
    gatheringIn: (group: string) => `Gathering · ${group}`,
    materialCount: (n: number, count: string) => `${count} ${n === 1 ? "material" : "materials"}`,
  },
};
