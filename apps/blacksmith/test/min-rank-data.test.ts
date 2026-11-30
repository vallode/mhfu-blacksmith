import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { compareTiers, SCOPES, STAGES, type Need } from "../src/lib/min-rank";
import { loadMinRanks, type Recipes } from "../scripts/lib/min-rank-data";
import { DATA_DIR, GAME, GAME_DATA_DIR } from "../src/lib/paths";
import { readData } from "game-data";

const dataDir = DATA_DIR;
const ranks = loadMinRanks(dataDir);

const readList = (dir: string, file: string, field: string) =>
  (readData(dataDir, GAME, dir, file) as Record<string, unknown[]>)[field] as ({
    name: string;
  } & Recipes)[];

/**
 * Gear made of nothing but materials nothing in the data gives (Training
 * School coins and tickets), which has no known route.
 */
const unsourcedOnly = (r: Recipes) =>
  [r.create_mats, r.improve_mats, r.alternative_create_mats].every(
    (mats) => !mats?.length || mats.every((m) => ranks.unsourced.has(m.name)),
  );

/** A weapon whose every route is so: its own recipes, and any weapon it's upgraded from. */
const weaponFromNowhere = (type: string, w: Recipes & { improve_from?: unknown }) => {
  const parents = [w.improve_from].flat().filter((p): p is string => typeof p === "string");
  const own = unsourcedOnly({
    create_mats: w.create_mats,
    alternative_create_mats: w.alternative_create_mats,
  });
  return parents.length === 0
    ? unsourcedOnly(w)
    : own && parents.every((p) => !ranks.weapon(type, p));
};

describe("min rank over the real data", () => {
  it("finds a route for every weapon and armor piece", () => {
    for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "weapons")))
      for (const w of readList("weapons", file, "weapons"))
        assert.ok(
          ranks.weapon(file.replace(/\.json$/, ""), w.name) ||
            weaponFromNowhere(file.replace(/\.json$/, ""), w),
          `${file}: ${w.name}`,
        );
    for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "armor")))
      for (const p of readList("armor", file, "armor"))
        assert.ok(ranks.armor(p) || unsourcedOnly(p), `${file}: ${p.name}`);
  });

  it("never needs more than the last stage the selector offers", () => {
    const last = STAGES.at(-1)!;
    for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "weapons")))
      for (const w of readList("weapons", file, "weapons")) {
        const needs = ranks.weapon(file.replace(/\.json$/, ""), w.name);
        if (needs) assert.ok(compareTiers(needs.tier, last) <= 0, `${file}: ${w.name}`);
      }
    for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "armor")))
      for (const p of readList("armor", file, "armor")) {
        const needs = ranks.armor(p);
        if (needs) assert.ok(compareTiers(needs.tier, last) <= 0, `${file}: ${p.name}`);
      }
  });

  it("finds a route for every decoration, within the last stage", () => {
    const last = STAGES.at(-1)!;
    const { decorations } = readData(dataDir, GAME, "decorations.json") as {
      decorations: ({ name: string } & Recipes)[];
    };
    for (const d of decorations) {
      const needs = ranks.decoration(d);
      assert.ok(needs, d.name);
      assert.ok(compareTiers(needs.tier, last) <= 0, d.name);
    }
  });

  it("sources materials only decorations use (Power Seed)", () => {
    const deco = (name: string) =>
      (
        readData(dataDir, GAME, "decorations.json") as {
          decorations: ({ name: string } & Recipes)[];
        }
      ).decorations.find((d) => d.name === name)!;
    // Suiko Jewel + Power Seed + Kut-Ku Scale; Power Seed is a quest reward
    // only from High Rank, but it's gathered from the first Desert quest.
    assert.equal(ranks.decoration(deco("Attack Jewel"))?.tier.rank, "low-rank");
    assert.equal(ranks.decoration(deco("Strongest Jewel"))?.tier.rank, "g-rank");
    // It takes Leather Pelagus Plates, which no Village quest gives.
    assert.equal(ranks.decoration(deco("Strongest Jewel"), "village"), null);
  });

  it("places starter, high-rank and G-rank gear", () => {
    assert.equal(ranks.weapon("great-sword", "Buster Sword")?.tier.rank, "low-rank");
    assert.equal(ranks.weapon("great-sword", "Blushing Dame G")?.tier.rank, "g-rank");
    // Upgrades from a weapon in another type's tree.
    assert.ok(ranks.weapon("dual-blades", "Rouge Flames"));
  });

  it("places materials where they're first had", () => {
    const at = (name: string, scope?: "village" | "guild") => {
      const s = ranks.item(name, scope);
      return s && `${s.tier.rank} ${s.tier.stars} ${s.via.kind}`;
    };
    // A High Rank carve from small monsters: Anteka on the Guild, Kelbi in the Village.
    assert.equal(at("High Qualty Pelt"), "high-rank 6 monster");
    assert.equal(at("High Qualty Pelt", "village"), "high-rank 7 monster");
    // Mined from G★1, not High Rank.
    assert.equal(at("Eltalite Ore"), "g-rank 9 gather");
    assert.equal(at("Eltalite Ore", "village"), undefined);
    // Not from the Tigrex in Village ★1 "Sinking Feeling", a delivery.
    assert.equal(at("Tigrex Fang"), "low-rank 5 reward");
  });

  it("never has a track alone earlier than both together", () => {
    const check = (what: string, need: (scope: (typeof SCOPES)[number]) => Need | null) => {
      const any = need("any");
      for (const scope of ["village", "guild"] as const) {
        const one = need(scope);
        if (one) assert.ok(any && compareTiers(any.tier, one.tier) <= 0, `${what} (${scope})`);
      }
    };
    for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "weapons"))) {
      const type = file.replace(/\.json$/, "");
      for (const w of readList("weapons", file, "weapons"))
        check(w.name, (s) => ranks.weapon(type, w.name, s));
    }
    for (const file of fs.readdirSync(path.join(GAME_DATA_DIR, "armor")))
      for (const p of readList("armor", file, "armor")) check(p.name, (s) => ranks.armor(p, s));
  });
});
