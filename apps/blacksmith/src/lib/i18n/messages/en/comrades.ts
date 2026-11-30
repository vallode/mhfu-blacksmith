/** /kitchen/comrades/: the Felyne Comrades guide. */
export const comrades = {
  /** KitchenNav's tab and the page's title. */
  tab: "Comrades",
  loadError: "The Felyne Comrades didn't load.",
  loading: "Loading the Comrades…",
  /** The list's two sections. */
  guide: "Guide",
  skillList: "Comrade Skills",
  pages: {
    overview: "Felyne Comrades",
    levels: "Levels",
    training: "Training",
    temperaments: "Temperaments",
  },
  /** A skill's cost on its list row, e.g. "60 pts". */
  points: (n: string) => `${n} pts`,

  /** The overview. */
  overview: [
    "Felyne Comrades fight beside the hunter on quests. A hunter keeps up to 13 of them; the first three, the Active Roster, train after every quest.",
    "A Comrade's skills are learned with its Comrade Points, once the skill is unlocked. Some are unlocked from the start, some at a level or a Fondness, and some when one of certain monsters is slain or captured on a quest the Comrade goes on. Unlearning a skill gives back half its cost.",
    "Fondness grows with training and tops out at 7,000. At full Fondness a Comrade gets +20 attack and +20 defense, and every Active Comrade at full Fondness raises the training of all three.",
  ],
  statsTitle: "Attack and defense",
  statsNote:
    "The status screen adds these to the attack and defense of the Comrade's level and training:",
  bonusFondness: "Full Fondness",
  /** A skill or armor skill that adds to a stat, and what it adds. */
  bonus: (n: string) => `+${n}`,
  bonusHunter: (skill: string) => `Hunter's ${skill}`,
  attack: "Attack",
  defense: "Defense",
  /** The caps at the end of the overview. */
  limitsTitle: "Limits",
  limits: [
    "Experience stops at 10,000, Comrade Points at 9,999 and Fondness at 7,000.",
    "Training adds up to 200 attack and defense between them. Past that, a point of one is taken from the other.",
  ],

  /** The skill card. */
  cost: "Cost:",
  costValue: (n: string) => `${n} Comrade Points`,
  unlocks: "Unlocks:",
  unlockStart: "From the start",
  unlockLevel: (level: string) => `At level ${level}`,
  unlockFondness: (fondness: string) => `At ${fondness} Fondness`,
  unlockGift: "With a downloadable gift",
  unlockMonster: "Slay or capture one on a quest the Comrade goes on:",
  /** A skill that adds to the Comrade's stats. */
  adds: "Adds:",
  addsValue: (stat: string, n: string) => `${stat} +${n}`,

  /** The levels table. */
  levelsNote:
    "Each level's attack, defense and health, before training and bonuses, and the total experience that reaches the next.",
  level: "Lv",
  nextXp: "Next",
  health: "HP",
  /** A level in the table, e.g. "Lv5". */
  levelValue: (level: string) => `Lv${level}`,

  /** The training card. */
  trainingNote:
    "Each Active Comrade follows the regimen picked on the Comrade Board. After every quest it rolls one of its regimen's outcomes.",
  multiplierNote:
    "Experience, Fondness and points from training are doubled with one Active Comrade at full Fondness, multiplied by 2.5 with two and tripled with three.",
  /** An outcome's chance, e.g. "85%". */
  percent: (n: string) => `${n}%`,
  /** One gain of an outcome, e.g. "Experience +10". */
  gain: (stat: string, n: string) => `${stat} +${n}`,
  gains: {
    attack: "Attack",
    defense: "Defense",
    xp: "Experience",
    fondness: "Fondness",
    points: "Points",
  },
  cappedTitle: "Past 200 trained attack and defense:",
  /** The temperaments table. */
  temperamentsNote:
    "A Comrade's temperament decides how it likes to attack, as its status screen shows: with bombs, with its weapon, both or not at all.",
  temperament: "Temperament",
  attackPref: "Attacks",
};
