import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { decodeWeapon, type Dictionaries, type WeaponBundle } from "../src/lib/schema";
import type { Weapon } from "../src/lib/types";
import {
  findWeapons,
  suggestWeapons,
  weaponMisfit,
  weaponTypesFor,
} from "../src/lib/weapon-suggest";
import { GUILD_STAGES, VILLAGE_STAGES } from "../src/lib/quest-progress";
import { loadShippedSetData } from "./helpers/set-data";

/** Up to the end of High Rank on both boards. */
const HIGH_RANK = { village: VILLAGE_STAGES[7], guild: GUILD_STAGES[9] };

const weapon = (name: string, attack: number, extra: Partial<Weapon> = {}): Weapon => ({
  name,
  slug: name.toLowerCase().replace(/ /g, "-"),
  type: "great-sword",
  attack,
  slots: 0,
  min_rank: { rank: "low-rank", stars: 1 },
  ...extra,
});

describe("weaponTypesFor", () => {
  it("splits the classes by hunter type", () => {
    assert.deepEqual(weaponTypesFor("Gunner"), ["light-bowgun", "heavy-bowgun", "bow"]);
    const blade = weaponTypesFor("Blademaster");
    assert.equal(blade.length, 8);
    assert.ok(blade.includes("great-sword") && !blade.includes("bow"));
  });
});

describe("findWeapons", () => {
  const weapons = [
    weapon("Bone Blade", 300),
    weapon("Bone Slasher", 400, { slots: 2 }),
    weapon("Bone Blade G", 1300, { slots: 2, min_rank: { rank: "g-rank", stars: 1 } }),
    weapon("Iron Sword", 500, { slots: 2 }),
    weapon("dummy (Bone)", 9999, { slots: 3 }),
  ];
  const bone = (w: Weapon) => w.name.toLowerCase().includes("bone");

  it("finds the matches whether they fit or not, fitting ones first, with why the others don't", () => {
    const found = findWeapons(weapons, { slots: 1, progress: HIGH_RANK }, bone);
    assert.deepEqual(
      found.map((f) => [f.weapon.name, f.misfit]),
      [
        ["Bone Slasher", null],
        ["Bone Blade G", { kind: "later", track: "both", needs: { rank: "g-rank", stars: 1 } }],
        ["Bone Blade", { kind: "slots", slots: 0 }],
      ],
    );
  });
});

describe("suggestWeapons", () => {
  const weapons = [
    weapon("No Slots", 1000),
    weapon("One Slot", 900, { slots: 1 }),
    weapon("Two Slots", 800, { slots: 2 }),
    weapon("Three Slots", 700, { slots: 3 }),
    weapon("High Rank", 1200, { slots: 2, min_rank: { rank: "high-rank", stars: 7 } }),
    weapon("G Rank", 1500, { slots: 3, min_rank: { rank: "g-rank", stars: 1 } }),
    weapon("dummy (Test)", 9999, { slots: 3 }),
  ];
  const names = (ws: Weapon[]) => ws.map((w) => w.name);

  it("keeps weapons with room for the search's weapon slots, strongest first", () => {
    assert.deepEqual(names(suggestWeapons(weapons, { slots: 2 })), [
      "G Rank",
      "High Rank",
      "Two Slots",
      "Three Slots",
    ]);
  });

  it("keeps to the search's quest progress", () => {
    assert.deepEqual(names(suggestWeapons(weapons, { slots: 2, progress: HIGH_RANK })), [
      "High Rank",
      "Two Slots",
      "Three Slots",
    ]);
    assert.deepEqual(
      names(
        suggestWeapons(weapons, {
          slots: 2,
          progress: { village: null, guild: { rank: "high-rank", stars: 6 } },
        }),
      ),
      ["Two Slots", "Three Slots"],
    );
  });

  it("leaves out weapons with no known route once a quest progress is set", () => {
    const ws = [weapon("Black Belt", 2000, { min_rank: undefined }), weapon("Plain", 500)];
    const query = { slots: 0 } as const;
    assert.deepEqual(names(suggestWeapons(ws, query)), ["Black Belt", "Plain"]);
    const progress = { village: null, guild: { rank: "low-rank", stars: 1 } } as const;
    assert.deepEqual(names(suggestWeapons(ws, { ...query, progress })), ["Plain"]);
    assert.deepEqual(weaponMisfit(ws[0], { ...query, progress }), { kind: "noRoute" });
  });

  it("counts sharpness: white 1248 beats green 1296", () => {
    const ws = [
      weapon("Green", 1296, { sharpness: [5, 5, 5, 10] }),
      weapon("White", 1248, { sharpness: [5, 5, 5, 5, 5, 5] }),
    ];
    assert.deepEqual(names(suggestWeapons(ws, { slots: 0 })), ["White", "Green"]);
  });

  it("breaks attack ties on affinity, then more slots", () => {
    const tied = [
      weapon("Plain", 500, { slots: 1 }),
      weapon("Sharp", 500, { slots: 1, affinity: "10%" }),
      weapon("Roomy", 500, { slots: 3 }),
    ];
    assert.deepEqual(names(suggestWeapons(tied, { slots: 1 })), ["Sharp", "Roomy", "Plain"]);
  });

  it("finds 3-slot G-rank weapons for every class in the shipped data", () => {
    loadShippedSetData(); // generates the bundles if they're missing
    const dir = path.join(process.cwd(), "public", "data");
    const dict = JSON.parse(
      fs.readFileSync(path.join(dir, "dictionaries.json"), "utf-8"),
    ) as Dictionaries;
    for (const type of [...weaponTypesFor("Blademaster"), ...weaponTypesFor("Gunner")]) {
      const b = JSON.parse(
        fs.readFileSync(path.join(dir, `weapon-${type}.json`), "utf-8"),
      ) as WeaponBundle;
      const all = b.items.map((w) => decodeWeapon(dict, w, b.type));
      const found = suggestWeapons(all, { slots: 3 });
      assert.ok(found.length > 0, type);
      assert.ok(
        found.every((w) => w.slots === 3 && !w.name.startsWith("dummy")),
        type,
      );
    }
  });
});
