import type { MonsterFilterId } from "../../../monster-filter";

/** The bestiary: monster pages, hitzones and drop tables. */
export const monsters = {
  /** The bestiary's page bar. */
  nav: {
    /** The page's screen-reader heading: "Flying Wyvern monsters". */
    title: (category: string) => `${category} monsters`,
    /** The type tabs' accessible name. */
    types: "Monster types",
    /** The monster type bar over the list card on phones (TypeBar). */
    type: "Monster type",
    previousType: "Previous monster type",
    nextType: "Next monster type",
    /** The bar's name button, which opens the grid of every type. */
    chooseType: (type: string) => `Monster type: ${type}. Choose another`,
  },
  detail: {
    notFound: "Not found.",
    size: "Size:",
    /** "1,234–1,890" */
    sizeRange: (min: string, max: string) => `${min}–${max}`,
    baseHp: "Base HP:",
    /** Its roar, wind pressure and tremors (lib/monster-effects), each a label, its level and the skill that stops it. */
    effects: {
      roar: "Roar:",
      wind: "Wind:",
      tremor: "Tremor:",
      levels: {
        small: "Small",
        large: "Large",
        weak: "Weak",
        strong: "Strong",
        dragon: "Dragon",
        yes: "Yes",
      },
      /** The skill that stops it: "(High Grade Earplug)". */
      stoppedBy: (skill: string) => `(${skill})`,
      /** The same as a sentence: the bracket's tooltip, and what screen readers read in its place. */
      stoppedByTitle: (skill: string) => `Stopped by ${skill}`,
    },
    /** The heading over the loaded save's records of this monster. */
    guildCard: (hunter: string) => `${hunter}'s Guild Card`,
    /** The loaded hunter's Guild Card counts. */
    hunted: "Hunted:",
    captured: "Captured:",
    /** The loaded hunter's Guild Card size records. */
    largest: "Largest:",
    smallest: "Smallest:",
    /** The tab row's accessible name. */
    tabsLabel: (monster: string) => `${monster} data`,
    tabs: {
      hitzones: "Hitzones",
      quests: "Quests",
      /** A small monster's tab: the quests with the most of it. */
      spawns: "Most plentiful",
      attacks: "Attacks",
      status: "Status",
      /** The heading the rank drop tables group under. */
      drops: "Drops",
    },
  },
  /** The Attacks tab: each motion's hits, from the game's attack code. */
  attacks: {
    note: "Each attack's hits, numbered as in the 3D model's Attacks list. Damage is before the quest's attack multiplier.",
    columns: {
      attack: "Attack",
      hits: "Hits",
      damage: "Damage",
      stun: "Stun",
      guard: "Guard",
      effects: "Effects",
    },
    /** Column headers' hover text. */
    titles: {
      hits: "Hits in the motion with these numbers",
      stun: "Stun (dizziness) buildup on the hunter",
      guard: "Guard knockback",
      /** An attack whose motion the 3D model doesn't have, so its list can't show it. */
      notInModel: "Not in the 3D model's Attacks list",
    },
    /** How many of the motion's hits have these numbers: "×3". */
    hits: (n: string) => `×${n}`,
    /** A status and its buildup: "Poison 25". */
    status: (status: string, value: string) => `${status} ${value}`,
    /** Statuses `common.elements` doesn't have. */
    statuses: {
      snowman: "Snowman",
      soiled: "Soiled",
      "defense down": "Defense down",
    } as Record<string, string>,
  },
  /** The Status tab: each status's tolerance (lib/monster-status). */
  status: {
    columns: {
      status: "Status",
      initial: "Initial",
      increase: "Increase",
      duration: "Duration",
      recovery: "Recovery",
    },
    names: { poison: "Poison", paralysis: "Paralysis", sleep: "Sleep", ko: "KO" },
    /** A status that never builds up on this monster. */
    immune: "Immune",
    /** A time: "10 s". */
    seconds: (n: string) => `${n} s`,
    /** The buildup added to the threshold after each time: "+75". */
    increase: (n: string) => `+${n}`,
    /** The buildup that wears off: "−5 / 10 s". */
    recovery: (amount: string, seconds: string) => `−${amount} / ${seconds} s`,
    note: "Hits build up a status until it reaches Initial; each time after, it takes Increase more. Recovery is how fast the buildup wears off.",
    /** The hunting items table (components/MonsterStatus ItemEffects). */
    items: {
      item: "Item",
      /** Under the table, for Diablos, Monoblos and Ukanlos; the item's name in the game's words. */
      exceptBurrowed: (flashBomb: string) =>
        `A ${flashBomb} doesn't reach it while it's under ground.`,
      /** The Duration cell of an item that affects it with no set time (a Sonic Bomb). */
      affected: "Affected",
      /** The Pitfall Trap's Duration cell where it only trips the monster (Kushala Daora, Teostra, Lunastra). */
      trips: "Trips",
      /** Under the table, where a Sonic Bomb only affects it in one state; the item's name in the game's words. */
      sonicOnly: {
        burrowed: (sonicBomb: string) =>
          `A ${sonicBomb} only affects it while it's under ground, and drives it out.`,
        swimming: (sonicBomb: string) =>
          `A ${sonicBomb} only affects it while it's in the water, and drives it out.`,
        invisible: (sonicBomb: string) => `A ${sonicBomb} only affects it while it's invisible.`,
        flying: (sonicBomb: string) =>
          `A ${sonicBomb} only affects it while it's flying, and knocks it down.`,
        some_moves: (sonicBomb: string) =>
          `A ${sonicBomb} only affects it for a moment during some of its moves.`,
      },
      /**
       * Under the table, where a Pitfall Trap holds it longer if it falls in
       * before noticing a hunter, or shorter while enraged; the item's name in
       * the game's words, the times ("28 s").
       */
      pitfallTimes: (pitfall: string, unnoticed?: string, enraged?: string) =>
        unnoticed && enraged
          ? `A ${pitfall} holds it ${unnoticed} if it falls in before noticing a hunter, and ${enraged} while it's enraged.`
          : unnoticed
            ? `A ${pitfall} holds it ${unnoticed} if it falls in before noticing a hunter.`
            : `A ${pitfall} holds it ${enraged} while it's enraged.`,
      /** Under the table, where it gets straight out of a Pitfall Trap in one state. */
      pitfallEscapes: {
        enraged: (pitfall: string) =>
          `While it's enraged it gets straight out of a ${pitfall}, unless it's asleep, paralyzed or knocked out.`,
        calm: (pitfall: string) =>
          `It gets straight out of a ${pitfall} unless it's enraged, asleep, paralyzed or knocked out.`,
      },
      /** Under the table, for Kushala Daora, Teostra and Lunastra. */
      pitfallStumbles: (pitfall: string) =>
        `A ${pitfall} only trips it, and it flies straight out.`,
      /** The meat table's heading and its second column. */
      meat: "Meat",
      buildup: "Buildup",
      /** A meat's cell: "+200 Poison". */
      meatBuildup: (amount: string, status: string) => `+${amount} ${status}`,
      /** Under the meat table. */
      eatsMeat:
        "It eats meat it finds once its stamina is down to 60%, but only until it notices a hunter.",
      eatsMeatInCombat:
        "It eats meat it finds once its stamina is down to 60%, even while fighting.",
      /** Under the greyed-out meat table. */
      noMeat: "It doesn't eat meat.",
      /** A greyed-out meat's Buildup cell. */
      notEaten: "Not eaten",
    },
  },
  /** A monster type's list down the left. */
  list: {
    /** Under the Captured or Hunted filter: a monster's count, right of its name. */
    count: (count: string) => `×${count}`,
    /** The count in words, for screen readers and on hover. */
    capturesTitle: (n: number, count: string) =>
      n === 1 ? "Captured once" : `Captured ${count} times`,
    killsTitle: (n: number, count: string) => (n === 1 ? "Hunted once" : `Hunted ${count} times`),
    /** The selector under the list (lib/monster-filter). */
    filterGroup: "Monster filter",
    filterCount: (matched: number, total: number) => `${matched} of ${total} monsters`,
    filters: {
      all: "All",
      captured: "Captured",
      hunted: "Hunted",
      "gold-crown": "Gold crown",
      "mini-crown": "Mini crown",
    } satisfies Record<MonsterFilterId, string>,
  },
  /** Guild Card crowns: the size records the game marks with a crown. */
  crowns: {
    /** The crown cutoffs table's row names. */
    names: { gold: "Gold", silver: "Silver", mini: "Mini" },
    /** A crown icon's name. */
    crown: { gold: "Gold crown", silver: "Silver crown", mini: "Mini crown" },
    /** The cutoffs table's last column: the best chance any quest gives, or none. */
    best: (chance: string) => `Best ${chance}`,
    noQuest: "No quest",
    /** A crown by a quest in the Quests tab: "Best chance of a gold crown: 8.2%". */
    bestChance: (crown: string, chance: string) =>
      `Best chance of a ${crown.toLowerCase()}: ${chance}`,
    /** A chance: "8.2%", "<0.1%". */
    chance: (percent: string) => `${percent}%`,
    below: (percent: string) => `<${percent}%`,
  },
  /** A small monster's "Most plentiful" tab. */
  spawns: {
    /** How many of it a quest has: "×12". */
    count: (total: string) => `×${total}`,
    /** Under the first few quests of a star level: "+4 more with ×12". */
    more: (count: string, total: string) => `+${count} more with ×${total}`,
    /** A quest where it keeps spawning, so it has no total. */
    keepsSpawning: "keeps spawning",
  },
  hitzones: {
    part: "Part",
    /** The game's abbreviated column headers. */
    columns: {
      cut: "Cut",
      bash: "Bsh",
      shot: "Sht",
      fir: "Fir",
      wtr: "Wtr",
      thn: "Thn",
      ice: "Ice",
      drg: "Drg",
      ko: "KO",
    },
    /** The flinch threshold column ("Fln", like the game's short headers). */
    flinch: "Fln",
    /** Under the table when every part shares one flinch counter. */
    flinchShared: "Fln is one counter for the whole body: damage to any part counts toward it.",
    /** Under the table: what the green cells mean. */
    highlights:
      "Green: the best part for Cut, Bsh, Sht and KO; for the elements, a part's weakest element.",
    /** Hitzone part names, by the data's part id. Unlisted ids show as they are. */
    parts: {
      all: "All",
      head: "Head",
      neck: "Neck",
      back: "Back",
      belly: "Belly",
      tail: "Tail",
      wing: "Wing",
      wings: "Wings",
      leg: "Leg",
      torso: "Torso",
      body: "Body",
      shell: "Shell",
      claw: "Claw",
      arm: "Arm",
      pincer: "Pincer",
      "weak-point": "Weak-Point",
      "weak-spot": "Weak-Spot",
      horn: "Horn",
      "front-leg": "Front-Leg",
      "front-legs": "Front-Legs",
      "hind-leg": "Hind-Leg",
      "hind-legs": "Hind-Legs",
      "belly-chest": "Belly-Chest",
      "belly-legs": "Belly-Legs",
      shoulder: "Shoulder",
      eye: "Eye",
      mouth: "Mouth",
      feeler: "Feeler",
      tentacle: "Tentacle",
      face: "Face",
      "back-tail": "Back-Tail",
      chest: "Chest",
      "chest-broken": "Chest-Broken",
      "wing-membrane": "Wing-Membrane",
      "head-rage": "Head-Rage",
      "neck-back": "Neck-Back",
      "blade-tailtip": "Blade-Tailtip",
      fin: "Fin",
      other: "Other",
    } as Record<string, string>,
    /** The switch over the 3D model, and its legend of parts. */
    show: "Hitzones",
    /** Shows the attack hitboxes while the motion playing can hit. */
    attackBoxes: "Attack boxes",
    /** The legend of the attack hitboxes' colours, by the damage each deals. */
    attackLegend: "Attack damage types",
    /** The legend's entries: the damage an attack deals, or none (roars, wind). */
    attackKinds: {
      physical: "Physical",
      fire: "Fire",
      water: "Water",
      thunder: "Thunder",
      dragon: "Dragon",
      ice: "Ice",
      harmless: "No damage",
    },
    /** Shows a hunter beside the monster, to scale. */
    hunter: "Hunter",
    /** Over the model: the attack playing reaches that hunter, first at this frame. */
    hitsHunter: (frame: number) => `Hits the hunter at frame ${frame}`,
    /** The same for one that deals no damage (a roar, wind). */
    affectsHunter: (frame: number) => `Reaches the hunter at frame ${frame} (no damage)`,
    legend: "Hitzone parts",
  },
  breaks: {
    /** Heading over the list under the hitzone table. */
    title: "Breakable parts",
    /** The hitzone parts a break is on: "on head, wings". */
    on: (parts: string) => `on ${parts}`,
    /** The table's mark on a breakable part. */
    breakable: "Breakable",
    breakableSr: " (breakable)",
    /** The group heading in the 3D model's legend, and its screen-reader prefix. */
    legend: "Breaks",
    legendPrefix: "Break: ",
    /** What it takes: "2nd flinch (of each)", "under 50% HP", "dragon damage". */
    flinch: (n: number, each: boolean) => {
      const teen = n % 100 >= 11 && n % 100 <= 13;
      const suffix = teen
        ? "th"
        : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
      return `${n}${suffix} flinch${each ? " of each" : ""}`;
    },
    /** Parts that must also have flinched once, named by their hitzone parts if known. */
    alsoFlinched: (parts: string) => (parts ? `${parts} flinched too` : "other parts flinched too"),
    belowHp: (percent: number) => `under ${percent}% HP`,
    damage: {
      cut: "cutting damage",
      fire: "fire damage",
      dragon: "dragon damage",
      unidentified: "a not yet identified kind of damage",
    },
    /** A tail cut: the cutting damage that takes the tail off. */
    cut: (damage: number) => `cut off by ${damage} cutting damage`,
    /** Break reward names, by the data's name ("1st horn"). Others use the hitzone part names. */
    names: {
      ears: "Ears",
      beak: "Beak",
      back: "Back",
      wings: "Wings",
      head: "Head",
      shell: "Shell",
      claw: "Claw",
      "shell - gravios skull": "Shell - Gravios Skull",
      "shell - brown skull": "Shell - Brown Skull",
      "shell - white skull": "Shell - White Skull",
      horn: "Horn",
      "left shoulder": "Left Shoulder",
      tentacles: "Tentacles",
      eye: "Eye",
      "2nd horn": "2nd Horn",
      "1st horn": "1st Horn",
      wing: "Wing",
      chest: "Chest",
      "head/back": "Head/Back",
      stomach: "Stomach",
      horns: "Horns",
      tail: "Tail",
      claws: "Claws",
      fangs: "Fangs",
      "spikes - back": "Spikes - Back",
      "chest - requires fire element": "Chest - Requires Fire Element",
      "dorsal fin": "Dorsal Fin",
      fang: "Fang",
      "back fin": "Back Fin",
      face: "Face",
      fin: "Fin",
    } as Record<string, string>,
  },
  drops: {
    /**
     * Drop table ranks that aren't one of the common ranks, by the data's
     * key with spaces as hyphens.
     */
    ranks: {
      "1-2-star": "1-2 Star",
      "1-2-star-guild": "1-2 Star Guild",
      "1-2-star-rank": "1-2 Star Rank",
    } as Record<string, string>,
    /** Drop table headings, by their English heading. Unlisted ones stay English. */
    sources: {
      "Body carve": "Body carve",
      "Body carves": "Body carves",
      "Tail carve": "Tail carve",
      "Tail carves": "Tail carves",
      "Live carving": "Live carving",
      Capture: "Capture",
      "Capture rewards": "Capture rewards",
      "Shiny drop": "Shiny drop",
      "Shiny drops": "Shiny drops",
      "Break 1st horn": "Break 1st horn",
      "Break 2nd horn": "Break 2nd horn",
      "Break back": "Break back",
      "Break back fin": "Break back fin",
      "Break beak": "Break beak",
      "Break chest": "Break chest",
      "Break claw": "Break claw",
      "Break claws": "Break claws",
      "Break dorsal fin": "Break dorsal fin",
      "Break ears": "Break ears",
      "Break eye": "Break eye",
      "Break face": "Break face",
      "Break fang": "Break fang",
      "Break fangs": "Break fangs",
      "Break fin": "Break fin",
      "Break head": "Break head",
      "Break head/back": "Break head/back",
      "Break horn": "Break horn",
      "Break horns": "Break horns",
      "Break left shoulder": "Break left shoulder",
      "Break right shoulder": "Break right shoulder",
      "Break shell": "Break shell",
      "Break spikes": "Break spikes",
      "Break stomach": "Break stomach",
      "Break tail": "Break tail",
      "Break tentacles": "Break tentacles",
      "Break wing": "Break wing",
      "Break wings": "Break wings",
    } as Record<string, string>,
    /** A drop table's condition, by its English text. Unlisted ones stay English. */
    notes: {
      "sonic, doesn't work when rage": "sonic, doesn't work when rage",
      "pitfall trapped in rage mode": "pitfall trapped in rage mode",
      "when playing dead": "when playing dead",
      "put hypnoc to sleep": "put hypnoc to sleep",
      "finishes eating without noticing hunter": "finishes eating without noticing hunter",
      "gravios skull": "gravios skull",
      "brown skull": "brown skull",
      "white skull": "white skull",
      "replacing shell or finishes eating without noticing hunter":
        "replacing shell or finishes eating without noticing hunter",
      "sonic during its attacks": "sonic during its attacks",
      "force it into rage mode or reactivating fire aura":
        "force it into rage mode or reactivating fire aura",
      "jump to its back": "jump to its back",
      "when falling down w/ enough damage": "when falling down w/ enough damage",
      "throw 2/3 tranqs while it does the succ": "throw 2/3 tranqs while it does the succ",
      "awoken from sleep or got trapped": "awoken from sleep or got trapped",
      "awoken from sleep or flashed while flying": "awoken from sleep or flashed while flying",
      "drip acid from ceiling": "drip acid from ceiling",
      "awoken from rock mimic or awoken from sleep": "awoken from rock mimic or awoken from sleep",
      back: "back",
      "cut when hp < 25%": "cut when hp < 25%",
      "requires fire element": "requires fire element",
      "stagger during taunt": "stagger during taunt",
      killed: "killed",
      "stagger the tail [bone]": "stagger the tail [bone]",
      "stagger the tail [mushroom]": "stagger the tail [mushroom]",
      "stagger the tail [mineral stone]": "stagger the tail [mineral stone]",
      "fished out, using frog as bait": "fished out, using frog as bait",
      "ko-ed; hammer, hh, crag s": "ko-ed; hammer, hh, crag s",
    } as Record<string, string>,
  },
};
