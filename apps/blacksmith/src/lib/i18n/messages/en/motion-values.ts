import { createElement, Fragment, type ReactNode } from "react";
/** Motion values: the damage calculator in each weapon page's Motion Values tab. */
export const motionValues = {
  /** The motion value column: a move's hits summed. */
  mv: "MV",
  /** The column after it, for screen readers: a combo's hits, "[15+10+6]". */
  hits: "Hits",
  move: "Move",
  /** Dual Blades: the values in Demonization (the manual's name for Demon Mode). */
  demonMode: "Demonization",
  /** Dual Blades: show the values in or out of Demon Mode. */
  mode: "Mode",
  normal: "Normal",
  /** Long Sword: the values with the spirit gauge glowing or not. */
  spiritGauge: "Spirit Gauge",
  glowing: "Glowing",
  /** Lance: the charge's rows, as it starts and once it runs at full speed: "Charge (run-up)". */
  chargeAt: (move: string, speed: string) => `${move} (${speed})`,
  runUp: "run-up",
  fullSpeed: "full speed",
  /** With Art of Unsheathing, a draw attack's second row, always critical: "Vertical Slice (draw)". */
  drawAt: (move: string) => `${move} (draw)`,
  /** The hint on a draw row's name. */
  drawHint: "Done straight from sheathed: with Art of Unsheathing, every hit is a critical.",
  /** Gunlance: Fire's row, with the weapon's shelling type and level: "Fire (Normal Lv3)". */
  shellAt: (move: string, type: string, level: string) => `${move} (${type} Lv${level})`,
  /** The hint on a shell's motion value column, which holds its power (hits summed). */
  fixedPowerHint:
    "Fixed damage (hits summed) plus fire, in the element column: attack, the raw hitzone, sharpness and affinity don't change it. In red or orange sharpness, Fire deals a quarter less.",
  /** Selector arrows. */
  previous: "Previous",
  next: "Next",
  /** "2 of 7", for screen readers. */
  of: (index: string, count: string) => `${index} of ${count}`,
  /** The calculator's settings and columns. */
  sharpness: "Sharpness",
  sharpnessColors: ["Red", "Orange", "Yellow", "Green", "Blue", "White", "Purple"],
  hitzone: "Hitzone",
  /** A gunner's hitzone: the part's shot column. */
  shotHitzone: "Shot hitzone",
  /** The hitzone for the weapon's element, when no monster part is picked: "Fire hitzone". */
  elementHitzone: (element: string) => `${element} hitzone`,
  damage: "Damage",
  /** With an element, the damage columns: raw, the element's (headed by its name, or this for two), and both. */
  raw: "Raw",
  element: "Element",
  total: "Total",
  /** The damage table's column on a critical hit (a negative one, below 0 affinity), and its hint. */
  crit: { critical: "Crit", weak: "−Crit" },
  critHint: {
    critical: "On a critical hit: the motion value × 1.25",
    weak: "On a negative critical: the motion value × 0.75",
  },
  loadError: "Couldn't load the motion values.",
  /**
   * A move's input with the default controls, before its name (under it on
   * a narrow card): its column's heading for screen readers, a held button,
   * and the buttons' names (their icons' alt text).
   */
  input: {
    label: "Input",
    hold: "Hold",
    buttons: {
      triangle: "Triangle",
      circle: "Circle",
      cross: "Cross",
      r: "R",
      select: "SELECT",
      stick: "Analog stick",
    },
  },
  /** The hitzone picker: a monster's part, from a bestiary of portraits. */
  bestiary: {
    /** The part picked, after its value in the hitzone selector: "Rathalos · Head". */
    spot: (monster: string, part: string) => `${monster} · ${part}`,
    /** The selector narrowing the portraits to a monster type. */
    type: "Type",
    allTypes: "All types",
    /** Under the portraits, before a monster is picked. */
    pickMonster: "Pick a monster for its hitzones.",
    loadError: "Couldn't load the monsters.",
  },
  /** /damage/: the calculator's page, with a weapon picker and the hunter's buffs. */
  page: {
    title: "Damage Calculator",
    weapon: "Weapon",
    pickWeapon: "Pick a weapon",
    /** Before a weapon is picked. */
    empty: "Pick a weapon to see what each of its moves deals.",
    loadError: "Couldn't load the weapons.",
    /** The weapon page's button to this page. */
    open: "Damage calculator",
    /** The buffs row and its sheet. */
    buffs: "Buffs",
    buffsLabel: "Change the buffs",
    noBuffs: "No buffs",
    clear: "Clear",
    /** The summary line's attack and affinity with buffs. */
    attack: "Attack",
    affinity: "Affinity",
    /** At the foot of the calculator card: the weapon's true attack, then with buffs. */
    trueAttack: "True attack",
    /** Beside it, for blademasters: true attack × sharpness × affinity, in the sharpness picked. */
    effectiveRaw: "Effective raw",
    effectiveRawHint: "True attack × the sharpness multiplier × (1 + 0.25 × affinity)",
    /** The target row and its sheet: a monster's part, or a hitzone set by hand. */
    target: "Target",
    targetLabel: "Change the target",
    handSet: "Set by hand",
    /** The quest row and its sheet: the quest's defense multiplier scales the damage. */
    quest: "Quest",
    questLabel: "Change the quest",
    noQuest: "No quest",
    questBoard: "Board",
    searchQuests: "Search quests",
    searchQuestsPlaceholder: "Name or monster",
    noQuests: "No quest matches.",
    stars: (n: string) => `${n}★`,
    /** Under the quest: the monster whose multiplier applies, and it. */
    defense: (monster: string, value: string) => `${monster} defense ×${value}`,
  },
  /** The buffs sheet's rows and choices. */
  buffs: {
    skills: "Skills",
    items: "Items",
    horn: "Hunting Horn",
    attackSkill: "Attack",
    attackSkills: {
      none: "None",
      "up-s": "Attack Up (Small)",
      "up-m": "Attack Up (Medium)",
      "up-l": "Attack Up (Large)",
      "down-s": "Attack Down (Small)",
      "down-m": "Attack Down (Medium)",
      "down-l": "Attack Down (Large)",
    },
    attackSkillNote: "Edgemaster counts as Attack Up (Large).",
    affinitySkill: "Expert",
    affinitySkills: {
      none: "None",
      "up-1": "Reckless Abandon +1",
      "up-2": "Reckless Abandon +2",
      "up-3": "Reckless Abandon +3",
      "down-1": "Reckless Abandon -1",
      "down-2": "Reckless Abandon -2",
      "down-3": "Reckless Abandon -3",
    },
    lowHealth: "Low health",
    lowHealths: {
      none: "None",
      adrenaline: "Adrenaline+2",
      heroics: "Felyne Heroics",
      worry: "Worry",
    },
    lowHealthNote:
      "Adrenaline+2 and Worry work at 40% health or less, Felyne Heroics at 10 health or less.",
    elementAttack: "Element Attack Up",
    elementAttackNote: "Also Flame, Water, Thunder, Freeze and Dragon S.",
    artOfUnsheathing: "Art of Unsheathing",
    artOfUnsheathingNote:
      "Draw attacks always land a critical hit, whatever the sharpness. Each gets a draw row in the table.",
    gunner: "Gunner",
    normalUp: "Normal S Up",
    normalUpNote: "Normal S and rapid arrows ×1.1.",
    pierceUp: "Pierce S Up",
    pierceUpNote: "Pierce S and pierce arrows ×1.1.",
    pelletUp: "Pellet S Up",
    pelletUpNote: "Pellet S and scatter arrows ×1.3.",
    kitchen: "Felyne Kitchen",
    felyneTemperNote: "Every shot and arrow ×1.05, and Flame to Freeze S's element.",
    felyneAimNote:
      "Normal S ×1.1, on top of Normal S Up. A Bow's Lv1 charge: ×0.5 instead of ×0.4.",
    gunnery: "Gunnery",
    gunneries: { none: "None", master: "Gunnery Master", king: "Gunnery King" },
    gunneryNote:
      "Gunlance shells: power ×1.1 or ×1.2. Crag S's explosion: power and fire ×1.5 or ×2.",
    sharpnessPlus: "Sharpness +1",
    /** The item rows; the items' own names come from the game text. */
    demondrug: "Demondrug",
    /** The Demondrug row's choices that aren't items: the Felyne Kitchen meal's Attack Up. */
    kitchenAttack: { "kitchen-s": "Kitchen Attack Up (S)", "kitchen-l": "Kitchen Attack Up (L)" },
    demondrugNote:
      "Demon S and the Kitchen meal's Attack Up share Demondrug's bonus: only the highest counts.",
    seed: "Seed",
    none: "None",
    seedNote: "Only the last one used counts.",
    hornAttack: "Attack Up",
    hornAttacks: {
      none: "None",
      s: "Attack Up (S)",
      "s-again": "Attack Up (S) again",
      l: "Attack Up (L)",
      "l-again": "Attack Up (L) again",
    },
    hornAttackNote: "Playing the song again while it lasts makes it stronger.",
    hornElement: "Elemental Attack Up",
    hornElements: {
      none: "None",
      once: "Elemental Attack Up",
      again: "Elemental Attack Up again",
    },
  },
  /** The Bow's charge shots (its arrows) and how they're loosed. */
  arrows: {
    /** The first column: the charge level held. */
    charge: "Charge",
    /** A charge level and the shot it fires (`shot`, below): "Lv2 Rapd Lv3". */
    chargeShot: (level: string, shot: ReactNode): ReactNode =>
      createElement(Fragment, null, `Lv${level} `, shot),
    /** Under a charge level the hunter reaches only with a skill, by its tree and points: "With Capacity +10". */
    needsSkill: (tree: string, points: string) => `With ${tree} +${points}`,
    /** The shot it fires, after the charge level: "Rapd Lv3". */
    shot: (type: string, level: string) => `${type} Lv${level}`,
    /** The arrows one shot fires, by motion value: "12 + 4 + 3". */
    arrows: (values: string[]) => values.join(" + "),
    /** The hint on the motion value column. */
    mvHint:
      "Each arrow's motion value; a piercing arrow's times the hits it can land. The charge level, distance and coating multiply them.",
    /** How far the arrows fly before they hit: the game's distance stages. */
    distance: "Range",
    stages: ["Point blank", "Critical", "Mid", "Far", "Farthest"],
    /** A stage and its multiplier on the arrows' power, the number first: "×1.5 Critical". */
    stageAt: (stage: string, multiplier: string) => `×${multiplier} ${stage}`,
    coating: "Coating",
    noCoating: "None",
    /** The damage column's hint: every arrow on the part struck. */
    damageHint:
      "Every arrow and hit on the same part. Under it, each arrow's damage, a piercing arrow's × its hits.",
    loadError: "Couldn't load the arrows.",
  },
  /** Bowguns: each shot the weapon loads instead of moves. */
  shots: {
    ammo: "Ammo",
    /** An ammo's level, after its name: "Lv2". */
    level: (level: string) => `Lv${level}`,
    /** A shot that hits more than once: its value and how many times, "10 × 3". */
    hits: (mv: string, hits: string) => `${mv} × ${hits}`,
    /**
     * A shot and what it bursts into, scaled by attack like a shot (Clust
     * S's bomblets): "6 + 32 × 3".
     */
    explosion: (shot: string, explosion: string) => `${shot} + ${explosion}`,
    /**
     * A shot and an explosion of fixed damage (Crag S's), which doesn't scale
     * with attack or the shot hitzone: "3 + 20 fixed".
     */
    fixedExplosion: (shot: string, damage: string) => `${shot} + ${damage} fixed`,
    /** The fixed explosion's hint, on hover. */
    fixedExplosionHint: "The explosion deals fixed damage, whatever the attack or shot hitzone.",
    /** The hitzone for the shots' elements, when no monster part is picked. */
    elementHitzone: "Element hitzone",
    /** The damage column's hint: a shot's hits all on the part struck. */
    damageHint: "Every hit on the same part. Under it, one hit's damage × how many times it hits.",
    loadError: "Couldn't load the shots.",
  },
  /**
   * Move names, by weapon type and the move's key in data/motion-values.json.
   * The disc names none of them; these follow the EU English manual's names
   * ("Using Weapons"), and the community's for the few it leaves out (draw
   * attacks, the Dual Blades' Demon Dance).
   */
  moves: {
    "great-sword": {
      "vertical-slash": "Vertical Slice",
      "side-slash": "Side-slice",
      upswing: "Slice Up",
      "charge-1": "Charge Slice Lv1",
      "charge-2": "Charge Slice Lv2",
      "charge-3": "Charge Slice Lv3",
      kick: "Kick",
    },
    "long-sword": {
      "step-slash": "Forward Slice",
      "vertical-slash": "Vertical Slice",
      thrust: "Thrust",
      "rising-slash": "Slice Up",
      "fade-slash": "Sweeping Slice",
      "spirit-slash-1": "Spirit Blade 1",
      "spirit-slash-2": "Spirit Blade 2",
      "spirit-slash-3": "Spirit Blade 3",
      "spirit-slash-empty": "Spirit Blade (empty gauge)",
    },
    "sword-and-shield": {
      "jumping-slash": "Jumping Attack",
      slash: "Slice Down",
      "horizontal-slash": "Side-slice",
      "shield-bash-combo": "Sword and Shield Combo",
      roundslash: "Spin-slice",
      "rising-slash": "Slice Up",
      "guard-slash": "Guard Attack",
      "guard-rising-slash": "Slice Up (guarding)",
    },
    "dual-blades": {
      "combo-1": "Slice Down 1",
      "combo-2": "Slice Down 2",
      "combo-3": "Slice Down 3",
      roundslash: "Right Spin-slice",
      "lunging-slash": "Thrust Attack",
      "rising-slash": "Slice Up",
      "demon-roundslash": "Right Spin-slice (Demonization)",
      "demon-dance": "Demon Dance",
    },
    hammer: {
      "draw-attack": "Draw Attack",
      "overhead-smash-1": "Smash Down 1",
      "overhead-smash-2": "Smash Down 2",
      upswing: "Smash Down 3",
      "side-smash": "Side-smash",
      "charge-1": "Charge Attack Lv1",
      "charge-2": "Charge Attack Lv2",
      superpound: "Super Pound",
      "spinning-bludgeon": "Whirlwind Attack",
      "two-level-attack": "Two-Level Attack",
      "spin-punch": "Spin Punch",
    },
    "hunting-horn": {
      swing: "Right Swing",
      jab: "Poke",
      "overhead-smash": "Overhead Smash",
      "recital-start": "Begin Recital",
      "recital-note-1": "Recital Note 1",
      "recital-note-2": "Recital Note 2",
      "recital-note-3": "Recital Note 3",
      "recital-end": "End Recital",
    },
    lance: {
      "draw-attack": "Draw Attack",
      "forward-thrust": "Medium Thrust",
      "forward-thrust-3": "Medium Thrust 3",
      "upward-thrust": "Upper Thrust",
      "upward-thrust-3": "Upper Thrust 3",
      "guard-thrust": "Guard Attack",
      charge: "Charge",
      "charge-finisher": "Finishing Move",
    },
    gunlance: {
      "draw-attack": "Draw Attack",
      "forward-thrust": "Forward Thrust",
      "forward-thrust-3": "Forward Thrust 3",
      "upward-thrust": "Upward Swing",
      "guard-thrust": "Guard Attack",
      "rushing-thrust": "Rushing Upward Thrust",
      fire: "Fire",
      "wyvern-fire": "Wyvern's Fire",
    },
    bow: {
      "melee-1": "Melee Attack 1",
      "melee-2": "Melee Attack 2",
    },
  },
};
