/**
 * Weapon and armor pages that moved when their gear was renamed: every old
 * name in `data/mhfu/strings/en.json`'s equipment aliases, as the page key it had
 * ("weapon/<type>/<slug>", "armor/<slot>/<rank>/<slug>") and the slug it has
 * now. `generate-data` writes them to `src/lib/renamed-gear.json`, which the
 * site reads saved picks by, and to `public/_redirects`.
 */
import { readData, readRawData, readStringsDoc } from "game-data";
import { ARMOR_SLOTS, WEAPON_TYPES } from "../../src/lib/constants";
import { GAME } from "../../src/lib/paths";
import { armorSlugs, slugify } from "../../src/lib/slug";

interface Gear {
  id: number;
  name: string;
  rank?: string;
  sex?: string;
}

/** `readData`'s named view leaves IDs out, so the raw records give them. */
function gear(dataDir: string, file: string, key: "weapons" | "armor"): Gear[] {
  const raw = readRawData<Record<string, { id: number }[]>>(dataDir, GAME, file);
  const named = readData<Record<string, Gear[]>>(dataDir, GAME, file);
  return named[key]!.map((g, i) => ({ ...g, id: raw[key]![i]!.id }));
}

export function renamedGear(dataDir: string): Record<string, string> {
  const aliases = readStringsDoc(dataDir, GAME).aliases ?? {};
  const live = new Set<string>();
  const moved: [string, string][] = [];

  /** One page list: its key prefix, its pieces, their string table and slugs. */
  const add = (
    prefix: string,
    pieces: Gear[],
    table: keyof typeof aliases,
    slugs: (list: Gear[]) => string[],
  ) => {
    const now = slugs(pieces);
    for (const slug of now) live.add(`${prefix}/${slug}`);
    // The page list as it was: every renamed piece under its old name at
    // once, as one piece's old name can be another's new one.
    const olds = pieces.map((p) => aliases[table]?.[p.id] ?? []);
    for (let k = 0; k < Math.max(0, ...olds.map((o) => o.length)); k++) {
      const before = slugs(pieces.map((p, i) => ({ ...p, name: olds[i]![k] ?? p.name })));
      before.forEach((slug, i) => {
        if (olds[i]![k] !== undefined && slug !== now[i])
          moved.push([`${prefix}/${slug}`, now[i]!]);
      });
    }
  };

  for (const type of WEAPON_TYPES) {
    const ranged = type === "bow" || type.endsWith("bowgun");
    add(
      `weapon/${type}`,
      gear(dataDir, `weapons/${type}.json`, "weapons"),
      ranged ? "ranged" : "melee",
      (list) => list.map((w) => slugify(w.name)),
    );
  }
  for (const slot of ARMOR_SLOTS) {
    const all = gear(dataDir, `armor/${slot}.json`, "armor");
    for (const rank of new Set(all.map((p) => p.rank!))) {
      add(
        `armor/${slot}/${rank}`,
        all.filter((p) => p.rank === rank),
        slot,
        armorSlugs,
      );
    }
  }
  // An old address another piece has now stays that piece's.
  return Object.fromEntries(
    moved.filter(([key]) => !live.has(key)).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** Cloudflare's `_redirects` for the moved pages, with and without the trailing slash. */
export function redirects(moved: Record<string, string>): string {
  return Object.entries(moved)
    .flatMap(([key, slug]) => {
      const [kind, ...rest] = key.split("/");
      const old = rest.pop()!;
      const base = `${kind === "weapon" ? "/blacksmith" : "/armorsmith"}/${rest.join("/")}`;
      return [`${base}/${old}`, `${base}/${old}/`].map((from) => `${from} ${base}/${slug}/ 301\n`);
    })
    .join("");
}
