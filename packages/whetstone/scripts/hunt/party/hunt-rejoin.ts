/**
 * A party split in the middle of its quest, and put back together
 * (blob/hunt-rejoin.c, on a disc built with the testing option).
 */
import { AT, GAME } from "../layout.js";
import { questId } from "../quest.js";
import { isMonster, isPointer, readUnit } from "../world.js";
import { EVENT_QUEST_ID } from "./event-quest.js";
import type { Member } from "./member.js";
import type { Party } from "./party.js";
import type { PartyTest } from "./tests.js";
import { outOfTouch } from "./touch.js";

/** The session: how long one may be silent, f32, which member this game is, and each one's state. */
const PATIENCE = 0x130;
const OWN = 0x23;
const STATES = 0x68;
const [HERE, GONE] = [3, 6];
/** hunt-rejoin.c's stages. */
const STAGES = ["whole", "apart", "linking", "loading", "ready", "back"];

/** The monsters' slots, and a monster's own: its flags and who runs it. */
const [SLOTS, SLOT_COUNT] = [0x1220, 20];
const [FLAGS, MINE, OWNER] = [0x638, 0x6db, 0x6dc];
const SHARED = 2;
const UNIT_AREA = 0x29a;
/** The quest object's tracks, of monsters that come one after another: how many, and which is out. */
const [TRACKS, TRACK_BYTES, TRACK_COUNT] = [0x768, 0x2c, 0x1e];

const states = async (m: Member, count: number) => [
  ...(await m.psp.read(AT.party + STATES, count)),
];
/** How many of a party of `count` a game has lost. */
export const gone = async (m: Member, count: number) =>
  (await states(m, count)).filter((s) => s === GONE).length;
/** Its number in the party, which goes by who the game seated first, not by the test's order. */
const number = async (m: Member) => (await m.psp.read(AT.party + OWN, 1))[0]!;
const stage = async (m: Member) => STAGES[await m.psp.u32(m.variable("hunt-rejoin.c stage"))];

/** How far it is with the quest's tracks, which are to be the same in all before it's whole. */
async function waiting(m: Member) {
  const quest = await m.psp.u32(AT.quest);
  const tracks = await m.psp.read(quest + TRACKS, TRACK_BYTES * 2);
  const at = [0, 1].map((k) => {
    const [count, now] = tracks.subarray(k * TRACK_BYTES + TRACK_COUNT);
    return `${now} of ${count}`;
  });
  return `tracks at ${at.join(" and ")}`;
}

/** The monsters one game runs for all, as this one has them. */
async function monsters(m: Member) {
  const found: Record<string, { hp: number; area: number; mine: boolean; owner: number }> = {};
  const list = await m.psp.u32(AT.monsters);
  const slots = await m.psp.read(list + SLOTS, SLOT_COUNT * 4);
  for (let k = 0; k < SLOT_COUNT; k++) {
    const at = slots.readUInt32LE(k * 4);
    if (!isPointer(at)) continue;
    const raw = await m.psp.read(at, 0x700);
    if (!(raw.readUInt32LE(FLAGS) & SHARED)) continue;
    const unit = readUnit(raw, at);
    if (!isMonster(unit)) continue;
    found[k] = {
      hp: unit.health,
      area: unit.area,
      mine: raw[MINE] !== 0,
      owner: raw[OWNER]!,
    };
  }
  return found;
}

/** What the games don't agree on about the monsters. */
async function quarrels(party: Party): Promise<string[]> {
  const all = await Promise.all(party.members.map(monsters));
  all.forEach((one, k) =>
    party.log(`${party.members[k]!.name}'s monsters: ${JSON.stringify(one)}`),
  );
  const wrong: string[] = [];
  for (const slot of new Set(all.flatMap((one) => Object.keys(one)))) {
    const seen = all.map((one) => one[slot]);
    if (seen.some((s) => !s)) {
      wrong.push(`monster ${slot} isn't in every game`);
      continue;
    }
    const runs = seen.filter((s) => s!.mine).length;
    if (runs !== 1) wrong.push(`${runs} games run monster ${slot}`);
    for (const of of ["area", "hp"] as const)
      if (new Set(seen.map((s) => s![of])).size > 1)
        wrong.push(`monster ${slot}'s ${of} is ${seen.map((s) => s![of]).join(", ")}`);
  }
  return wrong;
}

/** pact.c's `state`: another after a merge is a quest it took for a new one, as the clock went up. */
const pacts = (party: Party) =>
  Promise.all(party.members.map((m) => m.byte(m.variable("pact.c state"))));

const clocks = (party: Party) => Promise.all(party.members.map((m) => m.psp.u32(AT.questTime)));

/** Loses `lost` as `how` does until the party has split; what's to be put back with `mend`. */
async function split(
  party: Party,
  lost: Member,
  how: "stalls" | "breaks" | "breaksRelay",
  seconds = 8,
  silent?: () => Promise<void>,
  members = party.members,
): Promise<void> {
  // The game's silence is a minute with net-patience.ts: a few seconds do as well here.
  const patience = Buffer.alloc(4);
  patience.writeFloatLE(seconds);
  const was = await Promise.all(members.map((m) => m.psp.read(AT.party + PATIENCE, 4)));
  const before = await Promise.all(members.map((m) => gone(m, party.members.length)));
  for (const m of members) await m.psp.write(AT.party + PATIENCE, patience);
  party[how](lost);
  await silent?.();
  await party.each(
    (m) =>
      m.until(
        "party to split",
        async () =>
          (await gone(m, party.members.length)) - before[members.indexOf(m)]! ===
          (m === lost ? members.length - 1 : 1),
        30,
      ),
    members,
  );
  for (const [k, m] of members.entries()) await m.psp.write(AT.party + PATIENCE, was[k]!);
}

/** The network back, until every game is whole again. */
async function mend(
  party: Party,
  lost: Member,
  within = 90,
  members = party.members,
): Promise<void> {
  party.clears(lost);
  const from = party.now;
  const seen = new Map<Member, string | undefined>();
  await party.each(
    (m) =>
      m.until(
        "party to be whole",
        async () => {
          const now = await stage(m);
          if (seen.get(m) !== now)
            party.log(
              `${m.name}: ${now} (${(party.now - from).toFixed(1)} s), ${await waiting(m)}`,
            );
          seen.set(m, now);
          if (now !== "whole") return false;
          const own = await number(m);
          const all = await states(m, party.members.length);
          return all.filter((s, n) => n !== own && s === HERE).length === members.length - 1;
        },
        within,
      ),
    members,
  );
  const took = `whole again ${(party.now - from).toFixed(1)} s after the network was back`;
  party.log(took);
  console.log(`  ${took}`);
}

/** What's wrong with a party just mended: `asked` is the pacts' state before. */
async function flaws(party: Party, asked: number[]): Promise<string[]> {
  const apart = await outOfTouch(party, 3);
  const wrong = apart.map((what) => `out of touch: ${what}`);
  wrong.push(...(await quarrels(party)));
  const ticks = await clocks(party);
  party.log(`clocks ${ticks.join(", ")}`);
  if (Math.max(...ticks) - Math.min(...ticks) > 60) wrong.push(`clocks ${ticks.join(", ")}`);
  const asks = await pacts(party);
  if (asks.join() !== asked.join()) wrong.push(`pacts are at ${asks.join()}, not ${asked.join()}`);
  return wrong;
}

export const huntRejoin: PartyTest = {
  name: "hunt-rejoin",
  what: "a hunter whose network was gone too long for the game, back in the party in the middle of the quest",
  hunters: 3,
  testing: "huntRejoin",
  /** Even seeds lose the host. Seeds 1 and 2 have their network go quiet; with 3 and 4 it breaks, and their login is lost; with 5 and 6 the relay alone does. */
  async run(party, _check, seed) {
    const lost = party.members[seed % 2 ? party.members.length - 1 : 0]!;
    const how = (["stalls", "breaks", "breaksRelay"] as const)[Math.floor((seed + 5) / 2) % 3]!;
    const quiet = how === "stalls";
    await party.gather();
    await party.hunt();
    const before = await outOfTouch(party, 3);
    if (before.length) throw new Error(`Out of touch from the start: ${before.join("; ")}.`);
    for (const round of [1, 2]) {
      const asked = await pacts(party);
      await split(party, lost, how);
      // Broken, longer than a try or two at signing in again, and than PPSSPP looks for its relay.
      await party.wait(quiet ? 5 : 20);
      party.log(`round ${round}, apart: clocks ${(await clocks(party)).join(", ")}`);
      await quarrels(party);
      await party.pictures(`split-${round}`);
      await mend(party, lost);
      const wrong = await flaws(party, asked);
      if (wrong.length) throw new Error(`After round ${round}: ${wrong.join("; ")}.`);
      await party.pictures(`back-${round}`);
    }
    await party.goHome();
  },
};

/**
 * A quest that goes on with one of its monsters gone: the Rathalos' on EU, with a Rathian;
 * else 15 small ones' to slay, with a Yian Kut-Ku.
 */
const [APART_QUEST, POSTED, EXTRA] =
  GAME === "eu" ? [1212, { stars: 5, left: 8 }, 1] : [6, { stars: 1, left: 5 }, 27];

/** The quest object: what a faint takes off its reward, its load list, file and goals. */
const [REWARD, PENALTY, LOAD_LIST, FILE, GOALS] = [0x14, 0x18, 0x71c, 0x50, 0x728];
/** The players table: a bit a stack taken from the supply box. */
const SUPPLIES = 0x410;
/** A spawn record: its monster, how many are left, and its state's bit once captured. */
const [RECORD_BYTES, LEFT, STATE, CAPTURED] = [0x3c, 4, 0x2e, 8];
/** A monster's health, and what the game captures it by: tranquilized, in shock. */
const [HEALTH, AILING, IN_SHOCK] = [0x2e4, 0x522, 0x5f2];
const FIRST_GOAL_LEFT = GOALS + 6;

const u16 = (n: number) => Buffer.from([n & 0xff, (n >> 8) & 0xff]);
const u32 = (n: number) => Buffer.from([n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24]);

/** What a game's copy of the quest came to. */
async function progress(m: Member) {
  const quest = await m.psp.u32(AT.quest);
  const file = await m.psp.u32(quest + FILE);
  let left = -1;
  let captured = false;
  for (let entry = await m.psp.u32(quest + LOAD_LIST); await m.psp.u32(entry + 8); entry += 16) {
    const at = await m.psp.u32(entry + 12);
    for (
      let record = file + at;
      at && (await m.psp.read(record, 2)).readInt16LE() !== -1;
      record += RECORD_BYTES
    ) {
      const raw = await m.psp.read(record, RECORD_BYTES);
      if (raw.readInt16LE() !== EXTRA) continue;
      left = raw.readInt8(LEFT);
      captured = (raw[STATE]! & CAPTURED) !== 0;
    }
  }
  return {
    left,
    captured,
    reward: await m.psp.u32(quest + REWARD),
    supplies: await m.psp.u32(AT.save + SUPPLIES),
    goal: (await m.psp.read(quest + FIRST_GOAL_LEFT, 2)).readInt16LE(),
  };
}

/** The monster that isn't the quest's, in this game. */
async function extra(m: Member): Promise<{ at: number; mine: boolean } | undefined> {
  const list = await m.psp.u32(AT.monsters);
  const slots = await m.psp.read(list + SLOTS, SLOT_COUNT * 4);
  for (let k = 0; k < SLOT_COUNT; k++) {
    const at = slots.readUInt32LE(k * 4);
    if (!isPointer(at)) continue;
    const raw = await m.psp.read(at, 0x700);
    if (raw[0x1e8] === EXTRA) return { at, mine: raw[MINE] !== 0 };
  }
  return undefined;
}

export const huntRejoinApart: PartyTest = {
  name: "hunt-rejoin-apart",
  what: "a party put back together after each half went its own way: a monster gone in one, a faint in the other",
  hunters: 3,
  testing: "huntRejoin",
  /**
   * Odd seeds slay the monster and even ones capture it: the lost hunter's half with 1, 2, 5 and 6,
   * the others' with 3 and 4. With 5 and 6 they're apart until its carcass is gone.
   */
  async run(party, _check, seed) {
    const lost = party.members[2]!;
    const rest = party.members.slice(0, 2);
    const slays = seed % 2 === 1;
    const [ahead, others] = seed === 3 || seed === 4 ? [rest, [lost]] : [[lost], rest];
    await party.gather();
    await party.departs(POSTED);
    await party.arrive();
    const id = await questId(party.members[0]!);
    if (id !== APART_QUEST) throw new Error(`they're on quest ${id}, not ${APART_QUEST}`);
    const asked = await pacts(party);
    const before = await progress(lost);
    party.log(`at first: ${JSON.stringify(before)}`);
    await split(party, lost, "stalls");
    await party.wait(2);

    let hunted: { m: Member; at: number } | undefined;
    for (const m of ahead) {
      const unit = await extra(m);
      if (unit?.mine) hunted = { m, at: unit.at };
    }
    if (!hunted) throw new Error("nobody in that half runs the monster");
    const { m: killer, at } = hunted;
    if (!slays) {
      await killer.psp.write(at + AILING, Buffer.from([1]));
      await killer.psp.write(at + IN_SHOCK, Buffer.from([3]));
    }
    await killer.psp.write(at + HEALTH, u16(slays ? 0 : 1));
    await party.each(
      (m) => m.until("monster gone", async () => (await progress(m)).left < before.left, 30),
      ahead,
    );
    // A faint in the other half, some supplies taken in each, and small ones slain in one.
    for (const m of others) {
      const quest = await m.psp.u32(AT.quest);
      const fee = await m.psp.u32(quest + PENALTY);
      await m.psp.write(quest + REWARD, u32(before.reward - fee));
    }
    const take = async (m: Member, bits: number) => {
      const save = AT.save + SUPPLIES;
      await m.psp.write(save, u32((await m.psp.u32(save)) | bits));
    };
    for (const m of ahead) await take(m, 0b1010);
    for (const m of others) await take(m, 0b0100);
    if (before.goal > 5)
      for (const m of ahead)
        await m.psp.write((await m.psp.u32(AT.quest)) + FIRST_GOAL_LEFT, u16(before.goal - 5));
    const fee = await lost.psp.u32((await lost.psp.u32(AT.quest)) + PENALTY);
    await party.wait(seed >= 5 ? 80 : 5);
    for (const m of party.members)
      party.log(`${m.name}, apart: ${JSON.stringify(await progress(m))}`);
    await quarrels(party);
    await party.pictures("split");

    await mend(party, lost);
    const wrong = await flaws(party, asked);
    const want = {
      left: before.left - 1,
      reward: before.reward - fee,
      supplies: before.supplies | 0b1110,
      goal: before.goal > 5 ? before.goal - 5 : before.goal,
    };
    for (const m of party.members) {
      const { captured, ...is } = await progress(m);
      party.log(`${m.name}, together: ${JSON.stringify({ ...is, captured })}`);
      if (JSON.stringify(is) !== JSON.stringify(want))
        wrong.push(`${m.name}'s quest is at ${JSON.stringify(is)}, not ${JSON.stringify(want)}`);
      if (seed < 5 && captured === slays)
        wrong.push(`${m.name} has it ${captured ? "captured" : "slain"}`);
    }
    if (wrong.length) throw new Error(`Together again: ${wrong.join("; ")}.`);
    await party.pictures("back");
    await party.goHome();
  },
};

/** The HUD's: whether the START menu is open, and its cursor. */
const [MENU_OPEN, MENU_CURSOR, ABANDON] = [0x52d, 0x57d, 10];

/** Leaves the quest by the START menu. */
async function abandon(m: Member): Promise<void> {
  const hud = await m.psp.u32(AT.hud);
  await m.pressUntil("start", "menu", async () => (await m.byte(hud + MENU_OPEN)) !== 0);
  await m.psp.write(hud + MENU_CURSOR, Buffer.from([ABANDON]));
  await m.wait(0.5);
  await m.press("cross", 1);
  await m.press("left", 0.5);
  await m.press("cross", 1);
}

const shown = (hunters: number): PartyTest => ({
  name: hunters === 2 ? "hunt-rejoin-shown-two" : "hunt-rejoin-shown",
  what: "what a party and the hunter it lost are shown, silent, gone and back, and nothing of one who abandons the quest",
  hunters,
  testing: "huntRejoin",
  /** Seed 1 has a guest's network go quiet, 2 the host's, 3 and 4 break the same two's; the last hunter there abandons. */
  async run(party, _check, seed) {
    const lost = party.members[seed % 2 ? 1 : 0]!;
    const quiet = (seed - 1) % 4 < 2;
    const others = party.members.filter((m) => m !== lost);
    const wrong: string[] = [];
    const flag = (m: Member, name: string) => m.psp.u32(m.variable(`hunt-rejoin.c ${name}`));
    const note = async (m: Member) => {
      const raw = await m.psp.read(m.variable("hunt-rejoin.c note"), 40);
      return (await flag(m, "note_for")) ? raw.toString("utf8", 0, raw.indexOf(0)) : "";
    };
    const look = async (when: string, cut: boolean, line: string | RegExp) => {
      for (const m of party.members) {
        const [own, says] = [(await flag(m, "cut")) !== 0, await note(m)];
        party.log(`${when}: ${m.name} ${own ? "is told it's theirs" : `reads "${says}"`}`);
        if (own !== (cut && m === lost)) wrong.push(`${when}, ${m.name}'s window is ${own}`);
        if (m !== lost && !(line instanceof RegExp ? line.test(says) : says === line))
          wrong.push(`${when}, ${m.name} reads "${says}"`);
      }
      await party.pictures(when);
    };
    await party.gather();
    await party.hunt();
    await party.wait(2);
    await look("whole", false, "");
    await split(party, lost, quiet ? "stalls" : "breaks", 16, async () => {
      const since = party.now;
      await party.wait(5);
      await party.each(async (m) => {
        await m.until("line", async () => (await note(m)) !== "", 7);
        party.log(`${m.name} is told ${(party.now - since).toFixed(1)} s on`);
      }, others);
      await look("silent", true, /lost connection$/);
    });
    await party.wait(8);
    await look("gone", true, "");
    party.clears(lost);
    await party.each((m) => m.until("way back", async () => (await stage(m)) === "back", 60));
    await party.wait(1);
    await look("back", false, /is back$/);
    await mend(party, lost);
    await party.wait(1);
    await look("mended", false, "");
    const leaver = others.at(-1)!;
    const bit = 1 << (await number(leaver));
    await party.each((m) => abandon(m), [leaver]);
    await party.wait(12);
    for (const m of party.members) {
      if (m === leaver) continue;
      const left = await flag(m, "left");
      party.log(`${m.name}: ${await stage(m)}, left ${left}, "${await note(m)}"`);
      if (left !== bit) wrong.push(`${m.name} doesn't know ${leaver.name} left`);
      if ((await stage(m)) !== "whole") wrong.push(`${m.name} waits for ${leaver.name}`);
    }
    await party.pictures("left");
    if (wrong.length) throw new Error(`${wrong.join("; ")}.`);
  },
});

/** The Guild's of a Daimyo Hermitaur, then a Shogun Ceanataur, and of three: 7★ and 8★, which the save hasn't, so they're Event Quests. */
const [NEXT_QUEST, THREE_QUEST] = [2127, 2236];
/** The server's quest is the last on the board: on EU after the five the save has downloaded. On JP it isn't posted yet: the script stops there. */
const NEXT_POSTED = { event: true, ...(GAME === "eu" ? { right: 5 } : { left: 1 }) } as const;
/** pact.c's `state` once the quest's pacts are settled. */
const SEALED = 4;

/** Which monster of the first track a game is at, and who's in its slot, if they live. */
async function next(m: Member) {
  const quest = await m.psp.u32(AT.quest);
  const at = await m.byte(quest + TRACKS + TRACK_COUNT + 1);
  const unit = await m.psp.u32((await m.psp.u32(AT.monsters)) + SLOTS);
  const out = isPointer(unit) && readUnit(await m.psp.read(unit, 0x700), unit).health > 0;
  return { at, unit: out ? unit : 0 };
}

/** One half's at the quest's monster `further` past the other's. */
const past = (name: string, quest: number, further: number): PartyTest => ({
  name,
  what: `a party put back together with one half ${further === 1 ? "a monster" : `${further} monsters`} further on in a quest of several`,
  hunters: 3,
  testing: "huntRejoin",
  eventQuest: quest,
  /** Odd seeds have the lost hunter ahead, even ones the others. With 3 and 4 the next isn't out
   *  yet as they're back. With 5 and 6 the body left behind lies where one of the others stands. */
  async run(party, _check, seed) {
    const lost = party.members[2]!;
    const rest = party.members.slice(0, 2);
    const ahead = seed % 2 ? [lost] : rest;
    await party.gather();
    const board = party.members[0]!;
    const has = async () =>
      (await board.psp.read(board.variable("event-quests.c shown"), 2)).readUInt16LE();
    await party.each(
      (m) => m.until("server's quest", async () => (await has()) !== 0, 40),
      [board],
    );
    await party.departs(NEXT_POSTED);
    await party.arrive();
    const id = await questId(party.members[0]!);
    if (id !== EVENT_QUEST_ID) throw new Error(`they're on quest ${id}`);
    const asked = await pacts(party);
    await split(party, lost, "stalls");
    await party.wait(2);
    const isAt = async (m: Member, at: number) => {
      const is = await next(m);
      return is.at === at && !!is.unit;
    };
    for (let at = 1; at <= further; at++) {
      for (const m of ahead) {
        const { unit } = await next(m);
        if (!unit) throw new Error("no monster is out");
        if (await m.byte(unit + MINE)) await m.psp.write(unit + HEALTH, u16(0));
      }
      if (at < further || seed % 4 === 1 || seed % 4 === 2) {
        await party.each((m) => m.until("next monster", () => isAt(m, at), 120), ahead);
        await party.wait(3);
      } else await party.wait(10);
    }
    for (const m of party.members) party.log(`${m.name}, apart: ${JSON.stringify(await next(m))}`);
    await quarrels(party);
    await party.pictures("split");
    if (seed >= 5) {
      const late = party.members.filter((m) => !ahead.includes(m));
      party.clears(lost);
      const body = async (m: Member) => {
        const unit = await m.psp.u32((await m.psp.u32(AT.monsters)) + SLOTS);
        return (await stage(m)) === "back" &&
          (await m.psp.read(unit + HEALTH, 2)).readInt16LE() <= 0
          ? unit
          : 0;
      };
      await party.each((m) => m.until("body", async () => !!(await body(m)), 60), late);
      const [there, here] = [await ahead[0]!.area(), await late[0]!.area()];
      if (there === here) throw new Error("both halves are in the same area");
      for (const m of late) await m.psp.write((await body(m)) + UNIT_AREA, u16(there));
      party.log(`the body is in area ${there}, not ${here}`);
    }
    await mend(party, lost, 30 + 120 * further);
    await party.each((m) => m.until("next monster, together", () => isAt(m, further), 120));
    await party.wait(3);
    const wrong = await flaws(party, asked);
    if (wrong.length) throw new Error(`At the next monster: ${wrong.join("; ")}.`);
    await party.pictures("next");
    await party.goHome();
  },
});

export const huntRejoinNext = past("hunt-rejoin-next", NEXT_QUEST, 1);
export const huntRejoinThird = past("hunt-rejoin-third", THREE_QUEST, 2);

export const huntRejoinVote: PartyTest = {
  name: "hunt-rejoin-vote",
  what: "a hunter cut off as the party votes on its pacts: back in it, they hunt under the same ones",
  hunters: 3,
  testing: "huntRejoin",
  /** The seed picks the guest who's lost. The host's vote is what decides, so it's never lost. */
  async run(party, _check, seed) {
    const [host, ...guests] = party.members;
    const lost = guests[seed % 2]!;
    await party.each((m) => m.dealFrom(seed * 10 + m.index));
    await party.gather();
    await party.departs();
    await party.each((m) => m.seesPacts());
    await party.wait(2);
    await split(party, lost, "stalls", 8, async () => {
      await party.wait(1);
      await party.each((m) => m.sealFirstPact(), [host!]);
    });
    const state = (m: Member) => m.byte(m.variable("pact.c state"));
    const voteLost = (m: Member) => m.byte(m.variable("pact.c vote_lost"));
    await party.each((m) =>
      m.until(
        "vote to be over",
        async () => (m === lost ? (await voteLost(m)) !== 0 : (await state(m)) === SEALED),
        40,
      ),
    );
    const cards = (m: Member) => m.pacts().then((all) => JSON.stringify(all));
    party.log(`apart: the host's ${await cards(host!)}, ${lost.name}'s ${await cards(lost)}`);
    await party.wait(3);
    await mend(party, lost);
    await party.pictures("handed");
    const [want, got] = [await cards(host!), await cards(lost)];
    party.log(`together: ${lost.name}'s ${got}`);
    if (want !== got) throw new Error(`${lost.name}'s pacts are ${got}, not ${want}.`);
    await party.each((m) => m.until("window to go", async () => (await state(m)) === SEALED, 20));
    await party.wait(2);
    const wrong = await flaws(party, [SEALED, SEALED, SEALED]);
    if (wrong.length) throw new Error(`Together again: ${wrong.join("; ")}.`);
    await party.pictures("back");
    await party.goHome();
  },
};

export const huntRejoinFull: PartyTest = {
  name: "hunt-rejoin-full",
  what: "a hall with the place of a hunter lost on a quest kept: full to another, and theirs as they're back",
  hunters: 3,
  testing: "huntRejoin",
  async run(party) {
    const [host, lost, other] = party.members as [Member, Member, Member];
    const two = [host, lost];
    await party.each((m) => m.joinHall(), [host]);
    await party.each((m) => m.joinHall(), [lost]);
    await party.each((m) => m.seesAll(2), two);
    await party.each((m) => m.postQuest(), [host]);
    await party.each((m) => m.joinQuest(), [lost]);
    await party.each((m) => (m === host ? m.depart() : m.ready()), two);
    await party.each((m) => m.arrives(2), two);
    await party.wait(6); // both have said they can come back
    party.breaks(lost);
    await party.each(
      (m) => m.until("party to split", async () => (await gone(m, 2)) === 1, 90),
      two,
    );
    // Two with no game take the places left in their hall.
    party.fillHalls([2]);
    await party.wait(3);
    await party.each(
      async (m) => {
        await m.listsHalls();
        await m.until("a full hall", async () => (await m.hallHunters(0)).length === 4, 10);
        party.log(`the hall has ${(await m.hallHunters(0)).join(", ")}`);
        for (let k = 0; k < 4; k++) await m.press("cross", 3);
        if (await m.inHall()) throw new Error("another took the place");
      },
      [other],
    );
    await party.pictures("full");
    await mend(party, lost, 90, two);
    await party.pictures("back");
  },
};

/** One of whose discs is without it (`plain`): `party.members[2]`'s. */
export const huntRejoinMixed: PartyTest = {
  name: "hunt-rejoin-mixed",
  what: "a party with a disc that can't take a hunter back: nobody is told to wait, and two that can are put together once it has gone",
  hunters: 3,
  testing: "huntRejoin",
  plain: true,
  /** Seed 1 loses a hunter whose disc has it, 2 the one whose hasn't, who leaves the quest with 3 before another is lost. */
  async run(party, _check, seed) {
    const [host, guest, plain] = party.members as [Member, Member, Member];
    const wrong: string[] = [];
    const u32of = (m: Member, name: string) => m.psp.u32(m.variable(`hunt-rejoin.c ${name}`));
    await party.gather();
    await party.hunt();
    await party.wait(6);
    if (seed % 3 === 0) {
      await party.each((m) => abandon(m), [plain]);
      await party.each(
        (m) => m.pressUntil("cross", "way home", () => m.inHall(), { seconds: 90, every: 1 }),
        [plain],
      );
      await party.wait(5);
      await split(party, guest, "stalls", 8, undefined, [host, guest]);
      await party.wait(5);
      await party.pictures("split");
      await mend(party, guest, 90, [host, guest]);
      await party.pictures("back");
      return;
    }
    const lost = seed % 3 === 1 ? guest : plain;
    const able = [host, guest];
    await split(party, lost, "stalls");
    await party.wait(12);
    await party.pictures("split");
    for (const m of able) {
      party.log(`${m.name}: ${await stage(m)}, able ${await u32of(m, "able")}`);
      if (m !== lost && (await u32of(m, "cut"))) wrong.push(`${m.name} is told it's theirs`);
    }
    party.clears(lost);
    await party.wait(20);
    for (const m of able)
      // One who can't be taken back isn't waited for.
      if ((await stage(m)) !== (lost === plain ? "whole" : "apart"))
        wrong.push(`${m.name} is ${await stage(m)}`);
    await party.pictures("mended");
    await party.each((m) => m.runOutOfTime());
    await party.each((m) => m.seesAll(3));
    if (wrong.length) throw new Error(`${wrong.join("; ")}.`);
  },
};

export const huntRejoinShown = shown(3);
export const huntRejoinShownTwo = shown(2);
