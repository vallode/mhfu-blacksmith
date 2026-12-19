import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dropRank,
  earliestSources,
  isAvailable,
  isStage,
  recipeNeed,
  STAGES,
  tierLabel,
  weaponKey,
  weaponNeeds,
  type MonsterLike,
  type QuestLike,
  type Scope,
  type World,
} from "../src/lib/min-rank";

const key = (n: string) => n.toLowerCase();
let nextId = 1;
const quest = (
  hub: string,
  rank: string | null,
  stars: number,
  items: string[],
  monsters: string[] = [],
  extra: Partial<QuestLike> = {},
): QuestLike => ({
  id: nextId++,
  hub,
  rank,
  stars,
  goal: "Hunt a monster",
  large_monsters: monsters.map((monster) => ({ monster })),
  reward_tables: [{ items: items.map((item) => ({ item })) }],
  ...extra,
});
const world = (quests: QuestLike[], rest: Partial<World> = {}): World => ({
  quests,
  monsters: [],
  ...rest,
});
const tierOf = (w: World, item: string, scope?: Scope) =>
  earliestSources(w, key, scope).get(item)?.tier;

describe("dropRank", () => {
  it("normalises the rank headings in the monster data", () => {
    assert.equal(dropRank("low rank"), "low-rank");
    assert.equal(dropRank("high-rank"), "high-rank");
    assert.equal(dropRank("g rank"), "g-rank");
    assert.equal(dropRank("1-2 star guild"), "low-rank");
    assert.equal(dropRank("capture"), null);
  });
});

describe("earliestSources", () => {
  const tigrex: MonsterLike[] = [
    { name: "Tigrex", drops: { "high rank": { carve: [{ name: "Tigrex Fang x1" }] } } },
  ];
  const stripCount = (n: string) => n.toLowerCase().replace(/ x\d+$/, "");

  it("takes the earliest quest and counts village as low rank", () => {
    const w = world([quest("guild", "high-rank", 7, ["Gem"]), quest("village", null, 3, ["Gem"])]);
    assert.deepEqual(tierOf(w, "gem"), { rank: "low-rank", stars: 3 });
  });

  it("keeps each track to its own hub's quests", () => {
    const w = world([
      quest("guild", "low-rank", 2, ["Gem"]),
      quest("village", "low-rank", 4, ["Gem"]),
      quest("event", "low-rank", 1, ["Gem"]),
    ]);
    assert.deepEqual(tierOf(w, "gem", "village"), { rank: "low-rank", stars: 4 });
    assert.deepEqual(tierOf(w, "gem", "guild"), { rank: "low-rank", stars: 2 });
    assert.deepEqual(tierOf(w, "gem"), { rank: "low-rank", stars: 2 });
  });

  it("counts Event Quests only with the DLC, at their Guild rank and stars", () => {
    const w = world([
      quest("guild", "high-rank", 7, ["Gem"]),
      quest("event", "high-rank", 6, ["Gem", "Ticket"]),
    ]);
    assert.deepEqual(tierOf(w, "gem"), { rank: "high-rank", stars: 7 });
    assert.equal(tierOf(w, "ticket"), undefined);
    assert.deepEqual(tierOf(w, "gem", "dlc"), { rank: "high-rank", stars: 6 });
    assert.deepEqual(tierOf(w, "ticket", "dlc"), { rank: "high-rank", stars: 6 });
  });

  it("opens a Training School quest once its monster is hunted, and a Special one after two more", () => {
    const training = (id: number, monster: string, items: string[]) =>
      quest("training-school", null, 1, items, [monster], { id });
    const w = world([
      quest("village", null, 2, [], ["Yian Kut-Ku"]),
      quest("guild", "low-rank", 3, [], ["Congalala"]),
      quest("guild", "low-rank", 1, [], ["Cephadrome"]),
      quest("village", null, 1, [], ["Congalala"], { goal: "Deliver 10 Mushrooms" }),
      // High Rank ★9's urgent counts as G Rank's first star, but isn't a G Rank hunt.
      quest("guild", "high-rank", 9, [], ["Hypnocatrice"], { urgent: true }),
      training(21001, "Yian Kut-Ku", ["Kut-Ku Coin", "Blackbelt Ticket"]),
      training(21002, "Congalala", ["Congalala Coin", "Blackbelt Ticket"]),
      training(21011, "Cephadrome", ["Cephadrome Coin"]),
      training(21016, "Hypnocatrice", ["BlackBeltCoinG"]),
    ]);
    const low = (stars: number) => ({ rank: "low-rank", stars });
    assert.deepEqual(earliestSources(w, key).get("kut-ku coin"), {
      tier: low(2),
      via: { kind: "reward", quest: 21001 },
    });
    assert.deepEqual(tierOf(w, "blackbelt ticket"), low(2));
    // Delivering with a Congalala about isn't hunting it.
    assert.deepEqual(tierOf(w, "congalala coin"), low(3));
    assert.deepEqual(tierOf(w, "cephadrome coin"), low(3));
    assert.deepEqual(tierOf(w, "kut-ku coin", "village"), low(2));
    assert.equal(tierOf(w, "congalala coin", "village"), undefined);
    // G Rank training needs a G Rank hunt.
    assert.equal(tierOf(w, "blackbeltcoing"), undefined);
  });

  it("sources monster drops from the first quest that has the monster at that rank", () => {
    const w = world(
      [
        quest("guild", "high-rank", 8, [], ["Tigrex"]),
        quest("guild", "high-rank", 6, [], ["Tigrex"], { id: 500 }),
        quest("guild", "low-rank", 2, [], ["Tigrex"]),
      ],
      { monsters: tigrex },
    );
    assert.deepEqual(earliestSources(w, stripCount).get("tigrex fang"), {
      tier: { rank: "high-rank", stars: 6 },
      via: { kind: "monster", monster: "Tigrex", quest: 500 },
    });
  });

  it("counts small monsters as they appear in quests", () => {
    const kelbi: MonsterLike[] = [
      { name: "Kelbi", drops: { "high-rank": { carve: [{ name: "High Qualty Pelt" }] } } },
    ];
    const w = world(
      [quest("guild", "high-rank", 6, [], [], { small_monsters: [{ monster: "Kelbi" }] })],
      { monsters: kelbi },
    );
    assert.deepEqual(tierOf(w, "high qualty pelt"), { rank: "high-rank", stars: 6 });
  });

  it("counts a monster in a delivery only where no hunt at that rank has it", () => {
    // Village ★1 "Sinking Feeling" has a Tigrex, but its job is Popo Tongues.
    const w = world(
      [
        quest("village", "high-rank", 6, [], ["Tigrex"], { goal: "Deliver 3 Popo Tongues" }),
        quest("guild", "high-rank", 8, [], ["Tigrex"]),
      ],
      { monsters: tigrex },
    );
    assert.deepEqual(earliestSources(w, stripCount).get("tigrex fang")?.tier, {
      rank: "high-rank",
      stars: 8,
    });
    // On the Village alone, the delivery is the only place to meet it.
    assert.deepEqual(earliestSources(w, stripCount, "village").get("tigrex fang")?.tier, {
      rank: "high-rank",
      stars: 6,
    });
  });

  it("counts an urgent quest as the next star over", () => {
    const at = (rank: string, stars: number) =>
      tierOf(world([quest("guild", rank, stars, ["Gem"], [], { urgent: true })]), "gem");
    assert.deepEqual(at("low-rank", 4), { rank: "low-rank", stars: 5 });
    assert.deepEqual(at("low-rank", 6), { rank: "high-rank", stars: 6 });
    assert.deepEqual(at("high-rank", 9), { rank: "g-rank", stars: 9 });
    assert.deepEqual(at("g-rank", 11), { rank: "g-rank", stars: 11 });
  });

  it("gives an urgent quest's monsters at its own rank, not the next star's", () => {
    // Village ★6's urgent Rathalos counts as High Rank ★6, but it's a Low Rank Rathalos.
    const rathalos: MonsterLike[] = [
      {
        name: "Rathalos",
        drops: {
          "low rank": { carve: [{ name: "Rathalos Shell" }] },
          "high rank": { carve: [{ name: "Rathalos Carpace" }] },
          "g rank": { carve: [{ name: "Rathalos Ruby" }] },
        },
      },
    ];
    const w = world(
      [
        quest("village", "low-rank", 6, [], ["Rathalos"], { urgent: true }),
        quest("village", null, 5, [], ["Rathalos"], { urgent: true }),
        quest("guild", "high-rank", 9, [], ["Rathalos"], { urgent: true }),
        quest("guild", "high-rank", 8, [], ["Rathalos"]),
        quest("village", "high-rank", 9, [], ["Rathalos"]),
      ],
      { monsters: rathalos },
    );
    // A village quest without a rank is low rank: its urgent ★5 is the low-rank source.
    assert.deepEqual(tierOf(w, "rathalos shell"), { rank: "low-rank", stars: 6 });
    assert.deepEqual(tierOf(w, "rathalos carpace"), { rank: "high-rank", stars: 8 });
    assert.deepEqual(tierOf(w, "rathalos carpace", "village"), { rank: "high-rank", stars: 9 });
    // High Rank ★9's urgent counts as G Rank's first star, with High Rank drops.
    assert.equal(tierOf(w, "rathalos ruby"), undefined);
  });

  it("holds a quest back behind the urgent quest it requires", () => {
    const urgent = quest("village", "low-rank", 3, [], [], { urgent: true });
    const w = world([urgent, quest("guild", "low-rank", 3, ["Gem"], [], { requires: urgent.id })]);
    assert.deepEqual(tierOf(w, "gem"), { rank: "low-rank", stars: 4 });
  });

  it("counts a quest no earlier than the quest it requires", () => {
    // Guild ★2 "Attack of the Rathian" (109) appears after Village ★3 "Shadow in the Snow" (10203).
    const rathian: MonsterLike[] = [
      { name: "Rathian", drops: { "low rank": { carve: [{ name: "Rathian Scale" }] } } },
    ];
    const w = world(
      [
        quest("guild", "low-rank", 2, ["Gem"], ["Rathian"], { id: 109, requires: 10203 }),
        quest("village", "low-rank", 3, [], [], { id: 10203 }),
      ],
      { monsters: rathian },
    );
    assert.deepEqual(tierOf(w, "gem"), { rank: "low-rank", stars: 3 });
    assert.deepEqual(tierOf(w, "rathian scale"), { rank: "low-rank", stars: 3 });
    // The Guild alone never reaches it.
    assert.equal(tierOf(w, "gem", "guild"), undefined);
  });

  it("leaves out the quests the site hides", () => {
    const w = world([quest("guild", "low-rank", 3, ["Gem"], [], { id: 30001 })]);
    assert.equal(tierOf(w, "gem"), undefined);
  });

  it("sources gathering from the first quest whose layout has the item", () => {
    const w = world(
      [
        quest("guild", "g-rank", 10, [], [], { id: 3010 }),
        quest("guild", "g-rank", 9, [], [], { id: 3009 }),
      ],
      {
        gathering: [
          {
            map: "Volcano",
            quests: [3010, 3009],
            areas: [{ nodes: [{ items: [{ item: "Eltalite Ore" }] }] }],
          },
        ],
      },
    );
    assert.deepEqual(earliestSources(w, key).get("eltalite ore"), {
      tier: { rank: "g-rank", stars: 9 },
      via: { kind: "gather", map: "Volcano", quest: 3009 },
    });
  });

  it("combines once every ingredient is had, through chains of combinations", () => {
    const w = world(
      [quest("guild", "low-rank", 1, ["Herb"]), quest("guild", "low-rank", 4, ["Honey"])],
      {
        combinations: [
          // Listed before its ingredient's own combination: needs a second pass.
          { result: { name: "Mega Potion" }, ingredients: [{ name: "Potion" }, { name: "Honey" }] },
          { result: { name: "Potion" }, ingredients: [{ name: "Herb" }] },
          { result: { name: "Nothing" }, ingredients: [{ name: "Unknown" }] },
        ],
      },
    );
    const s = earliestSources(w, key);
    assert.deepEqual(s.get("potion")?.tier, { rank: "low-rank", stars: 1 });
    assert.deepEqual(s.get("mega potion"), {
      tier: { rank: "low-rank", stars: 4 },
      via: { kind: "combine", ingredients: ["Potion", "Honey"] },
    });
    assert.equal(s.has("nothing"), false);
  });

  it("trades with the Veggie Elder once his map and the item he takes are had", () => {
    const w = world(
      [
        quest("guild", "low-rank", 2, [], [], { map: "Forest" }),
        quest("guild", "low-rank", 3, ["Wyvern Egg"]),
      ],
      {
        veggieElders: [
          { maps: ["Forest"], trades: [{ give: "Wyvern Egg", common: "Potion", rare: "Gem" }] },
        ],
      },
    );
    assert.deepEqual(earliestSources(w, key).get("gem"), {
      tier: { rank: "low-rank", stars: 3 },
      via: { kind: "trade", give: "Wyvern Egg", map: "Forest" },
    });
  });

  it("stocks a shop's first stage from the start, and nothing later", () => {
    const w = world([], {
      shops: [
        {
          name: "Store",
          items: [
            { item: "Potion", stages: [1, 2, 3] },
            { item: "Mega Potion", stages: [3] },
          ],
        },
      ],
    });
    const s = earliestSources(w, key);
    assert.deepEqual(s.get("potion"), {
      tier: { rank: "low-rank", stars: 1 },
      via: { kind: "shop", shop: "Store" },
    });
    assert.equal(s.has("mega potion"), false);
  });
});

describe("recipeNeed", () => {
  const w = world([
    quest("village", "low-rank", 2, ["Village Gem"]),
    quest("guild", "low-rank", 3, ["Guild Gem", "Ore"]),
  ]);
  const everywhere = earliestSources(w, key);
  const village = earliestSources(w, key, "village");
  const mats = (...names: string[]) => names.map((name) => ({ name }));

  it("needs the last material, and names it", () => {
    assert.deepEqual(recipeNeed(mats("Village Gem", "Ore"), everywhere, key), {
      tier: { rank: "low-rank", stars: 3 },
      via: { kind: "material", name: "Ore" },
    });
  });

  it("is no route on a track missing a material the other gives", () => {
    const elsewhere = { elsewhere: everywhere };
    assert.equal(recipeNeed(mats("Village Gem", "Guild Gem"), village, key, elsewhere), null);
    assert.deepEqual(recipeNeed(mats("Village Gem"), village, key, elsewhere)?.tier, {
      rank: "low-rank",
      stars: 2,
    });
  });

  it("lists materials nothing gives without gating on them, and reports them", () => {
    const unsourced = new Set<string>();
    assert.deepEqual(recipeNeed(mats("Ticket", "Ore"), everywhere, key, { unsourced }), {
      tier: { rank: "low-rank", stars: 3 },
      via: { kind: "material", name: "Ore" },
      also: ["Ticket"],
    });
    assert.deepEqual([...unsourced], ["Ticket"]);
  });

  it("is no route when nothing gives any of its materials", () => {
    const unsourced = new Set<string>();
    assert.equal(recipeNeed(mats("Ticket", "Coin"), everywhere, key, { unsourced }), null);
    assert.deepEqual([...unsourced], ["Ticket", "Coin"]);
  });
});

describe("weaponNeeds", () => {
  const sources = earliestSources(
    world([
      quest("guild", "low-rank", 2, ["a"]),
      quest("guild", "high-rank", 7, ["b"]),
      quest("guild", "g-rank", 10, ["c"]),
    ]),
    key,
  );
  const mats = (...names: string[]) => names.map((name) => ({ name }));

  it("needs the latest material and the parent, and takes the earliest route", () => {
    const p = weaponNeeds(
      [
        { type: "t", name: "Root", create_mats: mats("a") },
        { type: "t", name: "Child", improve_from: "Root", improve_mats: mats("b") },
        { type: "t", name: "Grand", improve_from: "Child", improve_mats: mats("a") },
        {
          type: "t",
          name: "Alt",
          improve_from: "Child",
          improve_mats: mats("c"),
          alternative_create_mats: mats("a"),
        },
      ],
      sources,
      key,
    );
    assert.deepEqual(p.get(weaponKey("t", "Root")), {
      tier: { rank: "low-rank", stars: 2 },
      via: { kind: "material", name: "a" },
    });
    assert.deepEqual(p.get(weaponKey("t", "Child")), {
      tier: { rank: "high-rank", stars: 7 },
      via: { kind: "material", name: "b" },
    });
    // The parent comes last, not the material.
    assert.deepEqual(p.get(weaponKey("t", "Grand")), {
      tier: { rank: "high-rank", stars: 7 },
      via: { kind: "upgrade", type: "t", name: "Child" },
    });
    assert.deepEqual(p.get(weaponKey("t", "Alt"))?.tier, { rank: "low-rank", stars: 2 });
  });

  it("finds a parent in another weapon type", () => {
    const p = weaponNeeds(
      [
        { type: "x", name: "Sns", create_mats: mats("c") },
        { type: "y", name: "Dual", improve_from: "Sns", improve_mats: mats("a") },
      ],
      sources,
      key,
    );
    assert.deepEqual(p.get(weaponKey("y", "Dual")), {
      tier: { rank: "g-rank", stars: 10 },
      via: { kind: "upgrade", type: "x", name: "Sns" },
    });
  });

  it("prefers a route that takes nothing unsourced, even a later one", () => {
    // Buster Sword+: a download ticket's recipe, or an upgrade.
    const p = weaponNeeds(
      [
        { type: "t", name: "Root", create_mats: mats("a") },
        {
          type: "t",
          name: "Plus",
          create_mats: mats("Ticket"),
          improve_from: "Root",
          improve_mats: mats("a"),
        },
      ],
      sources,
      key,
    );
    assert.deepEqual(p.get(weaponKey("t", "Plus")), {
      tier: { rank: "low-rank", stars: 2 },
      via: { kind: "upgrade", type: "t", name: "Root" },
    });
  });

  it("carries what a parent also takes up its upgrades", () => {
    const p = weaponNeeds(
      [
        { type: "t", name: "Root", create_mats: mats("a", "Ticket") },
        { type: "t", name: "Child", improve_from: "Root", improve_mats: mats("b") },
      ],
      sources,
      key,
    );
    assert.deepEqual(p.get(weaponKey("t", "Child")), {
      tier: { rank: "high-rank", stars: 7 },
      via: { kind: "material", name: "b" },
      also: ["Ticket"],
    });
  });

  it("keeps an upgrade whose materials nothing gives: the parent gates it", () => {
    const p = weaponNeeds(
      [
        { type: "t", name: "Root", create_mats: mats("a") },
        { type: "t", name: "Child", improve_from: "Root", improve_mats: mats("Ticket") },
      ],
      sources,
      key,
    );
    assert.deepEqual(p.get(weaponKey("t", "Child")), {
      tier: p.get(weaponKey("t", "Root"))!.tier,
      via: { kind: "upgrade", type: "t", name: "Root" },
      also: ["Ticket"],
    });
  });

  it("is null when the parent is missing and starts roots with no recipe at the start", () => {
    const p = weaponNeeds(
      [
        { type: "t", name: "Orphan", improve_from: "Ghost", improve_mats: mats("a") },
        { type: "t", name: "Free" },
      ],
      sources,
      key,
    );
    assert.equal(p.get(weaponKey("t", "Orphan")), null);
    assert.deepEqual(p.get(weaponKey("t", "Free")), {
      tier: { rank: "low-rank", stars: 1 },
      via: null,
    });
  });
});

describe("stages and availability", () => {
  it("lists every stage earliest first, with the shared stars on both ranks", () => {
    assert.equal(STAGES.length, 6 + 4 + 3);
    assert.deepEqual(STAGES[0], { rank: "low-rank", stars: 1 });
    assert.deepEqual(STAGES.at(-1), { rank: "g-rank", stars: 11 });
    assert.ok(isStage({ rank: "low-rank", stars: 6 }));
    assert.ok(isStage({ rank: "high-rank", stars: 6 }));
    assert.ok(!isStage({ rank: "low-rank", stars: 7 }));
    assert.ok(!isStage(null) && !isStage("g-rank") && !isStage({}));
    assert.equal(tierLabel({ rank: "high-rank", stars: 7 }), "High Rank ★7");
    assert.equal(tierLabel({ rank: "g-rank", stars: 9 }), "G-Rank ★1");
  });

  it("hides gear that needs a later tier, and gear with no known route", () => {
    const high7 = { rank: "high-rank", stars: 7 } as const;
    assert.equal(isAvailable(high7, null), true);
    assert.equal(isAvailable(undefined, null), true);
    assert.equal(isAvailable(undefined, STAGES[0]), false);
    assert.equal(isAvailable(high7, { rank: "low-rank", stars: 6 }), false);
    assert.equal(isAvailable(high7, { rank: "high-rank", stars: 6 }), false);
    assert.equal(isAvailable(high7, high7), true);
    assert.equal(isAvailable(high7, { rank: "g-rank", stars: 9 }), true);
    // Ungated gear is available to everyone.
    assert.equal(isAvailable({ rank: "low-rank", stars: 0 }, STAGES[0]), true);
  });
});
