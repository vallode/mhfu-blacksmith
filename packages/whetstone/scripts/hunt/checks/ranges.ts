/**
 * Reads that can't be true: values outside what the game can hold. A bad
 * read mid-load or torn across a step is possible, so a problem is only
 * reported after it has shown up on five looks in a row.
 */
import type { Check } from "../types.js";
import type { Position, Unit, World } from "../world.js";

const LIMIT = 5;
const MAX_HEALTH = 300;
const MAX_ITEM = 2000;
const MAX_SLOTS = 3;
const MAX_POUCH = 99;
const FAR = 100000;
/** Large monsters have at least this much health. */
const LARGE_HEALTH = 300;
const AXES = ["x", "y", "z"] as const;

/** Whether a coordinate is something a step of the game can't mean. */
const lost = (value: number) => !Number.isFinite(value) || Math.abs(value) > FAR;

export function ranges(): Check {
  const runs = new Map<string, { looks: number; what: string }>();

  const look = (world: World): string | null => {
    const found = new Map<string, string>();
    const hunter = world.hunter;
    if ((world.place === "quest" || world.place === "town") && hunter) {
      noteHunter(found, hunter);
      if (world.place === "quest") notePouch(found, world.pouch);
      noteMonsters(found, hunter, world.monsters);
    }

    // A look without a problem resets its run.
    for (const key of [...runs.keys()]) if (!found.has(key)) runs.delete(key);
    let report: string | null = null;
    for (const [key, what] of found) {
      const looks = (runs.get(key)?.looks ?? 0) + 1;
      runs.set(key, { looks, what });
      if (looks >= LIMIT && report === null) report = what;
    }
    return report;
  };

  return { name: "ranges", look };
}

function noteHunter(found: Map<string, string>, hunter: Unit): void {
  if (hunter.health < 0 || hunter.health > hunter.maxHealth) {
    found.set("hunter.health", `hunter health ${hunter.health} is outside 0..${hunter.maxHealth}`);
  }
  if (!(hunter.maxHealth >= 1 && hunter.maxHealth <= MAX_HEALTH)) {
    found.set(
      "hunter.maxHealth",
      `hunter max health ${hunter.maxHealth} is outside 1..${MAX_HEALTH}`,
    );
  }
  notePosition(found, "hunter", hunter);
}

function notePouch(found: Map<string, string>, pouch: World["pouch"]): void {
  const slots = new Map<number, number>();
  pouch.forEach((entry, at) => {
    if (entry.count < 1 || entry.count > MAX_POUCH) {
      found.set(`pouch.count.${at}`, `pouch slot ${at} has count ${entry.count}`);
    }
    if (entry.item > MAX_ITEM) {
      found.set(`pouch.item.${at}`, `pouch item ${entry.item} is above ${MAX_ITEM}`);
    }
    slots.set(entry.item, (slots.get(entry.item) ?? 0) + 1);
  });
  for (const [item, count] of slots) {
    if (count > MAX_SLOTS) {
      found.set(`pouch.slots.${item}`, `item ${item} is in ${count} pouch slots`);
    }
  }
}

function noteMonsters(found: Map<string, string>, hunter: Unit, monsters: Unit[]): void {
  for (const monster of monsters) {
    // Monsters in other areas are away from the hunter and may hold stale values.
    if (monster.area !== hunter.area) continue;
    const at = `monster.${monster.address}`;
    // Negative health is an overkill. Small monsters are left out: the game
    // itself gives em 18 twice its most.
    if (monster.maxHealth >= LARGE_HEALTH && monster.health > monster.maxHealth) {
      found.set(
        `${at}.health`,
        `monster em ${monster.kind} health ${monster.health} is above ${monster.maxHealth}`,
      );
    }
    notePosition(found, at, monster, `monster em ${monster.kind}`);
  }
}

function notePosition(found: Map<string, string>, key: string, unit: Position, label = key): void {
  for (const axis of AXES) {
    const value = unit[axis];
    if (lost(value)) found.set(`${key}.${axis}`, `${label} ${axis} is ${value}`);
  }
}
