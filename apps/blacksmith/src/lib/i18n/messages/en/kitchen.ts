import type { MealStat } from "@/lib/kitchen";

/** /kitchen/: the Felyne Kitchen's meals, and /kitchen/skills/: its skills' odds. */
export const kitchen = {
  /** The section's tabs (KitchenNav). */
  pages: "Kitchen pages",
  meals: "Meals",
  skills: "Kitchen Skills",
  loadError: "The Felyne Kitchen didn't load.",
  loading: "Loading the kitchen…",
  /** The chef count selector under the ingredient list. */
  chefGroup: "Chefs on shift",
  chefs: (n: string) => (n === "1" ? "1 Chef" : `${n} Chefs`),
  previousChefs: "Fewer chefs",
  nextChefs: "More chefs",
  chefsOf: (n: string, total: string) => `${n} of ${total} chefs`,
  /** The meal card. */
  mealTitle: (a: string, b: string) => `${a} + ${b}`,
  allMeals: (chefs: string) => `Meals with ${chefs}`,
  price: "Price:",
  effects: "Effects:",
  noEffect: "None",
  taste: "Taste:",
  /** A meal's effect, e.g. "Attack +5". */
  effect: (stat: string, value: string) => `${stat} ${value}`,
  stats: {
    attack: "Attack",
    defense: "Defense",
    health: "Health",
    stamina: "Stamina",
    fire_res: "Fire Res",
    water_res: "Water Res",
    thunder_res: "Thunder Res",
    dragon_res: "Dragon Res",
    ice_res: "Ice Res",
  } satisfies Record<MealStat, string>,
  /** The meal table's column headers. */
  pair: "Ingredients",
  pickTwo: "Pick two ingredients.",
  pickOneMore: "Pick a second ingredient.",
  /** /kitchen/skills/. */
  skillList: "Kitchen Skills",
  oddsTitle: "Skill odds",
  oddsNote:
    "After a meal, each chef on shift may trigger one of their skills. The chance depends on how well the meal suits the chef (affinity, 0-6) and the chef's level. A chef's type gives up to 3 affinity for each category; a meal adds up its two categories (one, if both are the same).",
  pickNote:
    "When a chef's skill triggers, one of their three skills is picked, with odds that change at levels 4 and 7.",
  affinity: "Affinity",
  /** The odds table's header for the level columns' row. */
  chefLevel: (level: string) => `Lv${level}`,
  /** A percentage, e.g. "12.5%". */
  percent: (n: string) => `${n}%`,
  /** The hunter's chefs, from a loaded save: the skill page's list and the chef card. */
  yourChefs: "Your Chefs",
  level: "Level:",
  likes: "Likes:",
  /** A category the chef likes and its affinity, e.g. "Meat +3". */
  like: (category: string, affinity: string) => `${category} +${affinity}`,
  likesNothing: "Nothing",
  chefSkills: "Skills:",
  /** One of the chef's skills and the odds it's picked, e.g. "Felyne Heroics 40%". */
  skillOdds: (skill: string, chance: string) => `${skill} ${chance}`,
  chefSkillsNote: (level: string) =>
    `The odds of each skill when this chef triggers, at level ${level}.`,
  bestMeals: "Best meals:",
  bestMealsNote: (affinity: string, chance: string) =>
    `Affinity ${affinity}: a ${chance} chance to trigger a skill.`,
  /** The skill card. */
  noDescription: "The Felyne article book doesn't describe this skill.",
  withSkill: "Your chefs:",
  noChefHasIt: "None of your chefs has it.",
  /** The meal card, with a save loaded: each chef's chance on this meal. */
  chefOdds: "Skill chance:",
  chefChance: (name: string, chance: string) => `${name} ${chance}`,
};
