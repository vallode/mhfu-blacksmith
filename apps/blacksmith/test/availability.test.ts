import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  availabilityOf,
  decodeGearAvailability,
  decodeItemAvailability,
  earliest,
  encodeGearAvailability,
  encodeItemAvailability,
  trackStars,
  type Availability,
  type GearVia,
} from "../src/lib/availability";
import type { ItemSource, Scope, Tier } from "../src/lib/min-rank";

const tier = (rank: Tier["rank"], stars: number): Tier => ({ rank, stars });
const at = (answers: Partial<Record<Scope, Tier>>) => (scope: Scope) =>
  answers[scope] ? { tier: answers[scope]! } : null;

describe("availabilityOf", () => {
  it("gives each track, and both together only when that's earlier than either", () => {
    const low3 = tier("low-rank", 3);
    assert.deepEqual(
      availabilityOf(at({ any: low3, village: low3, guild: tier("low-rank", 4) }), () => null),
      {
        village: { tier: low3, via: null },
        guild: { tier: tier("low-rank", 4), via: null },
      },
    );
    // A Guild quest that needs a Village one: neither alone gets there as soon.
    assert.deepEqual(
      availabilityOf(
        at({ any: low3, village: tier("low-rank", 6), guild: tier("low-rank", 5) }),
        () => null,
      )?.both,
      { tier: low3, via: null },
    );
    // Only both together.
    assert.deepEqual(
      availabilityOf(at({ any: tier("g-rank", 10) }), () => null),
      { both: { tier: tier("g-rank", 10), via: null } },
    );
    assert.equal(
      availabilityOf(at({}), () => null),
      undefined,
    );
  });

  it("adds DLC only when the Event Quests make it earlier, and counts it only when nothing else does", () => {
    const low3 = tier("low-rank", 3);
    const high6 = tier("high-rank", 6);
    assert.equal(
      availabilityOf(at({ any: low3, village: low3, dlc: low3 }), () => null)?.dlc,
      undefined,
    );
    const earlier = availabilityOf(at({ any: high6, guild: high6, dlc: low3 }), () => null)!;
    assert.deepEqual(earlier.dlc, { tier: low3, via: null });
    assert.deepEqual(earliest(earlier), high6);
    const onlyDlc = availabilityOf(at({ dlc: tier("g-rank", 11) }), () => null)!;
    assert.deepEqual(onlyDlc, { dlc: { tier: tier("g-rank", 11), via: null } });
    assert.deepEqual(earliest(onlyDlc), tier("g-rank", 11));
  });

  it("finds the earliest point on any track", () => {
    assert.deepEqual(
      earliest({
        village: { tier: tier("high-rank", 7), via: null },
        guild: { tier: tier("high-rank", 6), via: null },
      }),
      tier("high-rank", 6),
    );
    assert.equal(earliest(undefined), undefined);
  });

  it("shows G Rank as G stars on the Guild only", () => {
    assert.deepEqual(trackStars("guild", tier("g-rank", 10)), { g: true, stars: 2 });
    assert.deepEqual(trackStars("both", tier("g-rank", 9)), { g: true, stars: 1 });
    assert.deepEqual(trackStars("village", tier("g-rank", 9)), { g: false, stars: 9 });
    assert.deepEqual(trackStars("guild", tier("high-rank", 7)), { g: false, stars: 7 });
  });
});

describe("bundles", () => {
  it("round-trips gear: materials, upgrades in and out of the tree, and what it also takes", () => {
    const materials = ["Iron Ore", "Pokke Ticket", "Rathian Scale"];
    const gear: Availability<GearVia> = {
      village: { tier: tier("low-rank", 2), via: { kind: "material", name: "Rathian Scale" } },
      guild: {
        tier: tier("low-rank", 1),
        via: { kind: "upgrade", type: "great-sword", name: "Buster Sword" },
        also: ["Pokke Ticket"],
      },
      both: {
        tier: tier("low-rank", 1),
        via: { kind: "upgrade", type: "sword-and-shield", name: "Red Saber" },
      },
    };
    const encoded = encodeGearAvailability(gear, (n) => materials.indexOf(n), "great-sword");
    // An upgrade in the weapon's own tree is named alone.
    assert.deepEqual(encoded?.g, [0, 1, "Buster Sword", [1]]);
    assert.deepEqual(encoded?.b, [0, 1, ["sword-and-shield", "Red Saber"]]);
    assert.deepEqual(
      decodeGearAvailability(encoded, (i) => materials[i]!, "great-sword"),
      gear,
    );
    // Nothing decides it: the tier alone.
    assert.deepEqual(
      encodeGearAvailability({ village: { tier: tier("low-rank", 0), via: null } }, () => 0),
      { v: [0, 0] },
    );
  });

  it("round-trips every kind of item source", () => {
    const sources: ItemSource[] = [
      { kind: "reward", quest: 101 },
      { kind: "monster", monster: "Anteka", quest: 2004 },
      { kind: "gather", map: "Desert (Day)", quest: 3013 },
      { kind: "combine", ingredients: ["Potion", "Honey"] },
      { kind: "trade", give: "Wyvern Egg", map: "Forest and Hills (Day)" },
      { kind: "shop", shop: "Village general store" },
    ];
    const items = new Map<number, Availability<ItemSource>>(
      sources.map((via, i) => [
        i + 1,
        { village: { tier: tier("low-rank", i), via }, guild: { tier: tier("high-rank", 6), via } },
      ]),
    );
    const bundle = encodeItemAvailability(items);
    // Names are kept once.
    assert.equal(bundle.names.filter((n) => n === "Potion").length, 1);
    assert.deepEqual(decodeItemAvailability(JSON.parse(JSON.stringify(bundle))), items);
  });
});
