/** What's wrong between the party's games, in words; empty when all is well. */
import {
  type Armory,
  expectedFile,
  expectedWeapon,
  PARTS,
  piecesOf,
  typeName,
  typeOfFile,
} from "./armory.js";
import { FILES, PIECES, type GameView, type Sight } from "./game.js";

function differ(a: readonly string[], b: readonly string[]): string {
  const at = a.flatMap((g, k) => (g === b[k] ? [] : [k]));
  return at.map((k) => `${PIECES[k]} ${a[k]}, not ${b[k]}`).join("; ");
}

/** A dye byte: the trim's, then the body's. */
const hex = (dye: number) => dye.toString(16).padStart(2, "0");

/** One hunter as `there` draws them, against what `owner`'s save says. */
function drawn(owner: GameView, sight: Sight, there: string, armory: Armory): string[] {
  const wrong: string[] = [];
  const whose = `${owner.name} in ${there}`;
  const loading = sight.files.flatMap((f, k) => (f === null ? [FILES[k]] : []));
  if (loading.length) return [`${whose}: ${loading.join(", ")} not loaded`];
  PARTS.forEach((part, p) => {
    const worn = owner.worn[p + 1]!;
    const file = sight.files[FILES.indexOf(part)]!;
    const hidden = part === "head" && sight.own && owner.hidesHelmet;
    const shown = expectedFile(armory, part, {
      worn: worn === "-" ? 0 : Number(worn.split(":")[1]),
      look: owner.look?.[p] ?? 0,
      sex: owner.sex,
    });
    const expected = hidden ? null : shown;
    const ids = piecesOf(armory, part, file, owner.sex);
    if (expected === null ? !ids.length : file === expected) {
      const [is, dye] = [sight.dyes[FILES.indexOf(part)]!, expected === null ? 0 : owner.dyes[p]!];
      if (is !== dye) wrong.push(`${whose}: ${part} dyed ${hex(is)}; expected ${hex(dye)}`);
      return;
    }
    wrong.push(
      `${whose}: ${part} drawn as ${ids.length ? `armor ${ids.join("/")}` : `file ${file}`}` +
        (expected === null
          ? "; expected none"
          : `; expected armor ${piecesOf(armory, part, expected, owner.sex).join("/")}`),
    );
  });
  const weapon = expectedWeapon(armory, owner.worn[0]!, owner.lookWeapon);
  if (weapon) {
    const file = sight.files[FILES.indexOf("weapon")]!;
    if (file !== weapon.file) {
      const type = typeOfFile(armory, file);
      wrong.push(
        `${whose}: a ${typeName(weapon.type)} drawn as ` +
          (type === undefined
            ? "no weapon"
            : `${type === weapon.type ? "another" : "a"} ${typeName(type)}`) +
          `; expected file ${weapon.file}, not ${file}`,
      );
    } else {
      const [is, dye] = [sight.dyes[FILES.indexOf("weapon")]!, owner.dyes[PARTS.length]!];
      if (is !== dye) wrong.push(`${whose}: weapon dyed ${hex(is)}; expected ${hex(dye)}`);
    }
    if (sight.weaponClass !== weapon.type)
      wrong.push(`${whose}: holds a ${typeName(weapon.type)} as a ${typeName(sight.weaponClass)}`);
  }
  return wrong;
}

/** Every game's idea of every hunter, against that hunter's own save. */
export function judge(views: readonly GameView[], armory: Armory): string[] {
  const wrong: string[] = [];
  const here = new Set(views.flatMap((v) => v.hunters.filter((h) => h.own).map((h) => h.id)));
  for (const { name, hunters } of views) {
    const gone = hunters.filter((h) => h.unit && !here.has(h.id));
    if (gone.length) wrong.push(`${name}'s game still draws ${gone.length} who left`);
  }
  for (const owner of views) {
    const own = owner.hunters.find((h) => h.own);
    if (!own) {
      wrong.push(`${owner.name}: no hunter of its own`);
      continue;
    }
    for (const view of views) {
      const there = `${view.name}'s game`;
      const sight = view.hunters.find((h) => h.id === own.id);
      if (!sight) {
        wrong.push(`${owner.name} isn't in ${there}`);
        continue;
      }
      const say = (what: string, gear: readonly string[]) => {
        if (gear.join() !== owner.worn.join())
          wrong.push(`${owner.name} in ${there}: the ${what} has ${differ(gear, owner.worn)}`);
      };
      if (sight.sex !== owner.sex) {
        const [is, not] = [sight.sex, owner.sex].map((sex) => (sex ? "a woman" : "a man"));
        wrong.push(`${owner.name} in ${there}: is ${is}, not ${not}`);
      }
      say("record", sight.record);
      if (!sight.members.length) wrong.push(`${owner.name} in ${there}: in no member list`);
      for (const member of sight.members) say("member list", member);
      if (!sight.unit) {
        wrong.push(`${owner.name} in ${there}: not drawn at all`);
        continue;
      }
      say("hunter", sight.unit);
      wrong.push(...drawn(owner, sight, there, armory));
    }
  }
  return wrong;
}

/**
 * What's wrong even for games that couldn't tell each other everything: a
 * weapon held, moved and hit with as another type than its model's, whichever
 * it is, and a hunter without their save's weapon in their own game.
 */
export function incoherent(views: readonly GameView[], armory: Armory): string[] {
  const wrong: string[] = [];
  for (const owner of views) {
    const own = owner.hunters.find((h) => h.own);
    if (!own) {
      wrong.push(`${owner.name}: no hunter of its own`);
      continue;
    }
    for (const view of views) {
      const there = `${view.name}'s game`;
      const whose = `${owner.name} in ${there}`;
      const sight = view.hunters.find((h) => h.id === own.id);
      if (!sight) {
        wrong.push(`${owner.name} isn't in ${there}`);
        continue;
      }
      if (!sight.unit) {
        wrong.push(`${whose}: not drawn at all`);
        continue;
      }
      if (view === owner && sight.unit[0] !== owner.worn[0])
        wrong.push(`${whose}: the hunter has weapon ${sight.unit[0]}, not ${owner.worn[0]}`);
      const file = sight.files[FILES.indexOf("weapon")] ?? null;
      if (file === null) {
        wrong.push(`${whose}: weapon not loaded`);
        continue;
      }
      const type = typeOfFile(armory, file);
      if (type === sight.weaponClass) continue;
      const drawn = type === undefined ? `weapon (file ${file})` : typeName(type);
      wrong.push(`${whose}: a ${drawn} used as a ${typeName(sight.weaponClass)}`);
    }
  }
  return wrong;
}

/** `judge`'s findings with those that are the same in several games told once. */
export function summary(wrong: readonly string[], games: number): string[] {
  const seen = new Map<string, { who: string; what: string; in: string[] }>();
  for (const line of wrong) {
    const [, who, game, what] = /^(\S+) in (\S+)'s game: (.*)$/.exec(line) ?? [];
    const found = seen.get(`${who} ${what}`);
    if (!who) seen.set(line, { who: line, what: "", in: [] });
    else if (found) {
      if (!found.in.includes(game!)) found.in.push(game!);
    } else seen.set(`${who} ${what}`, { who, what: what!, in: [game!] });
  }
  return [...seen.values()].map(({ who, what, in: where }) => {
    if (!where.length) return who;
    const names = where.length === games ? "every game" : `the games of ${where.join(", ")}`;
    return `${who} in ${where.length === 1 ? `${where[0]}'s game` : names}: ${what}`;
  });
}
