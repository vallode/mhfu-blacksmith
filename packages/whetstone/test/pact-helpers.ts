/** Helpers the pact's test files share (pact.test.ts and the files split from it). */
import { type PactPool } from "../src/patches/pact-pool.js";
import { SLAY_FLAGS, TYPE_SLAY } from "../src/game/goals.js";
import {
  EXTERNS,
  HEADER,
  HUNTER,
  LARGE,
  POOL,
  quest,
  type Quest,
  type Kind,
  next,
  offers,
} from "./pact-harness.js";

/** The hunter's health, red health and bar's length. */
export const HP = HUNTER + 0x2e4;
export const RED = HUNTER + 0x41c;
export const TOP = HUNTER + 0x41e;
export const OTHER_HUNTER = 0x09a14000;
/** A small monster's species. */
export const SMALL = 7;

export const float = (v: number) => {
  const f = Buffer.alloc(4);
  f.writeFloatLE(v);
  return f.readUInt32LE();
};

/** `quest`'s arguments with the hit hook found (rf_pact_thirst 2): Bloodthirst and Clean cuts need it. */
export const hitHooked = (): Parameters<typeof quest> => [
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  { ...EXTERNS, rf_pact_thirst: 2 },
];

/** A `struct rf_hit` (blob/rf.h) for hook 7: a hit by `hunter` on `m` of `damage`. */
const HIT = 0x09a12100;
export function hookHit(q: Quest, m: number, damage: number, hunter = HUNTER) {
  [m, 0, hunter, 0, 0, damage, 0, 0, 0].forEach((v, k) => q.cpu.setU32(HIT + k * 4, v));
  q.cpu.call(q.symbol("rf_hook7"), [HIT]);
}

/**
 * The same online on a monster another console runs, for hook 16 (`struct rf_hit_elsewhere`):
 * `power` is the attack's, which the runtime works the damage out from, here all of it.
 */
export function hookHitElsewhere(q: Quest, m: number, power: number, hunter = HUNTER) {
  const attack = HIT + 0x40;
  for (let k = 0; k < 0x80; k += 4) q.cpu.setU32(attack + k, 0);
  q.cpu.setU8(attack + 0x1e, power);
  q.cpu.setU8(attack + 0x77, 100);
  [m, attack, hunter, 0, 0, 0, 0, 0, 0, float(1), float(1), 0].forEach((v, k) =>
    q.cpu.setU32(HIT + k * 4, v),
  );
  q.cpu.call(q.symbol("rf_hook16"), [HIT]);
}

/** As `questOffering`, in a quest already set up (its own pool, say). */
export function questOfferingIn(
  q: Quest,
  wanted: (o: { penalty: string; reward: string }) => boolean,
) {
  for (let n = 1; n < 3000; n++) {
    if (next(q, n).some(wanted)) return { q, time: 90000 + n };
  }
  throw new Error("no offer matched");
}

/** A quest whose offers include one matching `wanted` (the draw is random); its clock. */
export function questOffering(
  wanted: (o: { penalty: string; reward: string }) => boolean,
  rank = 1,
  kind: Kind = "hunt",
  q = quest(),
) {
  for (let n = 1; n < 2000; n++) {
    if (next(q, n, rank, kind).some(wanted)) return { q, time: 90000 + n };
  }
  throw new Error("no offer matched");
}

export const penalty = (re: RegExp) => (o: { penalty: string }) => re.test(o.penalty);
export const reward = (re: RegExp) => (o: { reward: string }) => re.test(o.reward);

/** How often `windows` windows offer each of `names`' rewards; `change` edits each quest once it's set up. */
export function tally<K extends string>(
  q: Quest,
  windows: number,
  names: Record<K, string>,
  change?: () => void,
) {
  const keys = Object.keys(names) as K[];
  const seen = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (let n = 1; n <= windows; n++) {
    q.setUpQuest(90000 + n);
    change?.();
    q.settle();
    const list = offers(q.frame());
    for (const k of keys) seen[k] += list.filter((o) => o.reward === names[k]).length;
  }
  return seen;
}

/** Makes the quest set up a slaying of 15 of `em`. */
export function slay(q: Quest, em: number) {
  q.cpu.setU8(HEADER + 0x4c, TYPE_SLAY);
  q.cpu.load(HEADER + 0x6c, [SLAY_FLAGS, em | (15 << 16)]);
}

/** What a zenny or draws offer shows: the amount it adds. */
export const amount = (o: { reward: string }) => Number(o.reward.match(/\d+/)![0]);
/** The penalty's weight, from the names in pact.c (`baseMinutes`: the quest's time limit). */
export const weightOf = (o: { penalty: string }, baseMinutes = 50) => {
  if (JACKPOT.test(o.penalty)) return 4;
  const time = /^Time limit: (\d+) minutes?$/.exec(o.penalty);
  if (time) return Number(time[1]) === Math.floor(baseMinutes / 5) ? 3 : 2;
  return /\+30%|No supply|^Winded|Brittle|^Solo|^Empty stomach|^Cursed: (Attack|Defense|Hunger|Recovery|Sharpening|Reloading|Taunt)/.test(
    o.penalty,
  )
    ? 1
    : /\+100%|One cart|twice|at once|^Dry|^Instinct/.test(o.penalty)
      ? 3
      : 2;
};

/**
 * Quest text: an English block (Japanese, English and Korean point at it,
 * as on the EU disc) and a German one for the rest, with only their fail
 * conditions and details set. Returns each language's details, as the
 * game reads them: the file's start plus the block's offset.
 */
export function questText(q: Quest) {
  const strings = { en: 0x800, de: 0x830 };
  const blocks = { en: 0x860, de: 0x880 };
  const table = 0x8a0;
  q.cpu.write(HEADER + strings.en, Buffer.from("Reward Zero\nTime Over\0It seems that\0"));
  q.cpu.write(HEADER + strings.de, Buffer.from("Belohnung null\0Es scheint\0"));
  q.cpu.fill(HEADER + blocks.en, 0x40, 0);
  q.cpu.setU32(HEADER + blocks.en + 8, strings.en);
  q.cpu.setU32(HEADER + blocks.en + 12, strings.en + 22);
  q.cpu.setU32(HEADER + blocks.de + 8, strings.de);
  q.cpu.setU32(HEADER + blocks.de + 12, strings.de + 15);
  const slots = [blocks.en, blocks.en, blocks.de, blocks.de, blocks.de, blocks.de, blocks.en];
  slots.forEach((b, k) => q.cpu.setU32(table + HEADER + k * 4, b));
  q.cpu.setU32(HEADER + 0x60, table);
  const read = (address: number) => {
    const bytes = q.cpu.bytes(address, 400);
    return bytes.subarray(0, bytes.indexOf(0)).toString("utf8");
  };
  return {
    details: () =>
      slots.map((_, k) => {
        const block = q.cpu.u32(HEADER + table + k * 4);
        return read((HEADER + q.cpu.u32(HEADER + block + 12)) >>> 0);
      }),
    /** Everything but the details' offsets. */
    rest: () => [
      q.cpu.bytes(HEADER + strings.en, 0x60),
      q.cpu.bytes(HEADER + table, 28),
      [0, 4, 8, 16, 20].map((at) => q.cpu.u32(HEADER + blocks.en + at)),
      [0, 4, 8, 16, 20].map((at) => q.cpu.u32(HEADER + blocks.de + at)),
    ],
  };
}

export const glass = penalty(/^Glass: 1 health, a faint fails$/);
export const JACKPOT =
  /^(Glass: 1 health, a faint fails|Exhausted: seen, -80% stamina regen|Bleeding: health drains to 1|Lost pouch: items to the box|Lost pouch: all but your shots|Clean cuts: a bounce loses it|Brawl: stay close or bleed)$/;
export const jackpot = penalty(JACKPOT);
/** Each jackpot's reward on the Low Rank test quest (900z): its share of the rank pay (1000z at 0 stars: Glass 8×, Lost pouch 6.5×, Bleeding and Brawl 5.5×, Exhausted 4×), its amount of Dragonite Ore (2 a hard pact). */
export const JACKPOT_REWARDS: Record<string, string> = {
  Glass: "Dragonite Ore x10 +8000z",
  Exhausted: "Dragonite Ore x6 +4000z",
  Bleeding: "Dragonite Ore x8 +5500z",
  Lost: "Dragonite Ore x8 +6500z",
  Brawl: "Dragonite Ore x8 +5500z",
};

/** The game's coin (Tigrex Coin's icon, gold) for zenny, and its "?" (Khezu Whelp Ice Cream's, white) for more rewards. */
export const COIN_ITEM = 890;

/** Each grade has an Ore and a Tigrex part; the Tigrex parts are what the hunt's monster drops. */
export const TIED_POOL: PactPool = [
  [
    [
      { id: 202, type: 0xff, amount: 10, name: "Iron Ore" },
      { id: 205, type: 0xff, amount: 5, name: "Tigrex Scale" },
    ],
    [
      { id: 203, type: 0xff, amount: 5, name: "Machalite Ore" },
      { id: 206, type: 0xff, amount: 3, name: "Tigrex Shell" },
    ],
    [
      { id: 204, type: 0xff, amount: 2, name: "Dragonite Ore" },
      { id: 207, type: 0xff, amount: 1, name: "Tigrex Claw" },
    ],
    [],
  ],
  [[], [], [], []],
  [[], [], [], []],
];
export const TIGREX_DROPS = [205, 206, 207].map((itemId) => ({
  band: "low" as const,
  emId: LARGE,
  itemId,
}));

/** The pact's Guild perks (whetstone's rf.h, RF_PACT_*): bit k of rf_pact_perks(). */
export const PERK = {
  head: 1 << 0,
  lucky: 1 << 1,
  clover: 1 << 2,
  wind: 1 << 3,
  fate: 1 << 4,
  haul: 1 << 5,
  pockets: 1 << 6,
  armory: 1 << 7,
  due: 1 << 8,
  look: 1 << 9,
  gambler: 1 << 10,
  terms: 1 << 11,
} as const;

/** A quest whose hunter owns the perks in `mask`, from its next quest. */
export function perked(mask: number, pool: PactPool = POOL) {
  const q = quest(pool);
  q.perks(mask);
  return q;
}
