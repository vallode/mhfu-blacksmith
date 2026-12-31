/**
 * Share Hunt Stats from the quest to the server's file (`blob/hunt-share.c`):
 * two linked hunters go on a hunt, the monster is hurt on the game that runs
 * it, the second hunter faints to it, and time runs out. Each then goes online
 * in the village, and the server must have both hunts, with the same health
 * left on the monster and what the faint was to.
 */
import { randomBytes } from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exits } from "../exits.js";
import { findBox, NET_ON, readBox, WANT } from "../online-ghosts.js";
import { AT, GAME } from "../layout.js";
import { isPointer, readUnit } from "../world.js";
import { CHARACTER, CHARACTER_GEAR, ownUnit, SAVE, SLOT } from "./game.js";
import type { Member } from "./member.js";
import type { PartyTest } from "./tests.js";

/**
 * On EU 5★'s last, the endless hunt, as endless.ts posts it. On the others
 * 3★'s last: FUComplete's save, which JP borrows, has no 5★ yet.
 */
const QUEST = GAME === "eu" ? { stars: 5, left: 1 } : { stars: 3, left: 1 };
/** `rf_save_data`'s fields (blob/rf.h). */
const SAVE_DATA = SAVE + 0x666e0;
const DISCORD_ID = SAVE_DATA + 3029;
const OWNED_PERKS = SAVE_DATA + 1988;
const SHARE_HUNTS = SAVE_DATA + 3741;
const HUNTS_SHARED = SAVE_DATA + 3744;
/** `struct totals`' count of hunts (blob/hunt-log.c), 2 + 1 + 2 cards before. */
const CARD = 4216;
const HUNTS_KEPT = SAVE_DATA - 5 * CARD + 12;
const HEALTH = 0x2e4;
/** The hunter's poison: its time left, and its bit in the flags (blob/two-comrades.c). */
const POISON_TIME = 0x388;
const PERSON_FLAGS = 0x111c;
const POISONED = 0x8000;
/** The monster manager's slots. */
const MONSTERS = 0x1220;
const SLOTS = 20;
/** The Shinobi Sun set, from the legs to the waist. The skills it gives, as tree and points. */
const ARMOR = [50, 57, 54, 52, 50];
const SKILLS = [
  [62, 10], // Evade
  [31, 10], // Elemental attack
  [49, -10], // Cold Res
  [19, 10], // Throwing
] as const;
/**
 * The EBOOT's activation table (mhfu-extract's tables/skills.ts): 7 bytes a tree, its
 * number and the activation at each of these points. Its first two rows find it.
 */
const POINTS = [-20, -15, -10, 10, 15, 20];
const TABLE_START = Buffer.from([2, 3, 3, 3, 1, 2, 2, 3, 6, 6, 6, 4, 5, 5]);
/** Three Guild perks owned, by their bits (perk_bit, blob/perks-chart.h): 0 is the root, 1 a retired one. */
const PERKS = 0b11100;
const PERCENT = 40;
/** That as the record has it: 2 to 30 are 1% to 100%. */
const LEFT = 1 + Math.ceil((PERCENT * 29) / 100);
/** Seconds the monster has to hit the hunter. */
const HIT_WITHIN = 90;

const short = (n: number) => {
  const raw = Buffer.alloc(2);
  raw.writeInt16LE(n);
  return raw;
};
const word = (n: number) => {
  const raw = Buffer.alloc(4);
  raw.writeUInt32LE(n);
  return raw;
};

/** The activation IDs `SKILLS` are to the game. */
async function activations(m: Member): Promise<number[]> {
  const PIECE = 0x80000;
  for (let from = 0x08800000; from < 0x08b00000; from += PIECE) {
    // A piece and a bit: the table may lie across two.
    const memory = await m.psp.read(from, PIECE + 0x400);
    const at = memory.indexOf(TABLE_START);
    if (at < 0) continue;
    return SKILLS.map(([tree, points]) => {
      let row = at;
      while (memory[row]! < tree) row += 1 + POINTS.length;
      return memory[row + 1 + POINTS.indexOf(points)]!;
    });
  }
  throw new Error("The skills' activation table isn't in memory.");
}

/** Has the save's hunter wear `ARMOR`, with no decorations, and own `PERKS`. */
async function dresses(m: Member): Promise<void> {
  for (const [part, id] of ARMOR.entries()) {
    const piece = Buffer.alloc(SLOT);
    piece.set([1, part]);
    piece.writeUInt16LE(id, 2);
    await m.psp.write(CHARACTER + CHARACTER_GEAR + (part + 1) * SLOT, piece);
  }
  await m.psp.write(OWNED_PERKS, word(PERKS));
}

/** Small monsters are each game's own: gone from this one, only the large one can hit. */
async function clearsSmall(m: Member, large: number): Promise<void> {
  const manager = await m.psp.u32(AT.monsters);
  const slots = await m.psp.read(manager + MONSTERS, SLOTS * 4);
  for (let k = 0; k < SLOTS; k++) {
    const at = slots.readUInt32LE(k * 4);
    if (isPointer(at) && (await m.byte(at + 0x1e8)) !== large)
      await m.psp.write(at + HEALTH, short(0));
  }
}

/** The first large monster in this game, and whether it's this game that runs it. */
async function monster(m: Member) {
  const at = await m.psp.u32((await m.psp.u32(AT.monsters)) + MONSTERS);
  if (!isPointer(at)) throw new Error(`${m.name}: no monster in the quest`);
  const raw = await m.psp.read(at, 0x700);
  return { ...readUnit(raw, at), runs: raw[0x6db] === 1 };
}

async function health(m: Member): Promise<number> {
  const unit = await ownUnit(m.psp);
  return unit ? (await m.psp.read(unit + HEALTH, 2)).readInt16LE(0) : -1;
}

/** Goes from area to area until the hunter is in the monster's, by the exits least taken. */
async function follows(m: Member): Promise<void> {
  const taken = new Map<number, number>();
  for (let hops = 0; hops < 20; hops++) {
    const from = await m.area();
    const { area } = await monster(m);
    if (from === area) return;
    const ways = await exits(m);
    const times = (to: number) => (to === area ? -1 : (taken.get(to) ?? 0));
    const way = ways.sort((a, b) => times(a.to) - times(b.to))[0];
    if (!way) throw new Error(`${m.name}: no way out of area ${from}`);
    taken.set(way.to, (taken.get(way.to) ?? 0) + 1);
    await m.stand({ x: way.x, y: way.y + 1, z: way.z });
    await m.until(`way from area ${from} to ${way.to}`, async () => (await m.area()) !== from, 15);
    await m.wait(1.5);
  }
  throw new Error(`${m.name} never got to the monster`);
}

/** Stands by the monster at 1 health until it knocks the hunter out: not its poison, nor a small one. */
async function faints(m: Member): Promise<void> {
  const end = m.now + HIT_WITHIN;
  while ((await health(m)) > 0) {
    if (m.now > end) throw new Error(`${m.name} wasn't hit in ${HIT_WITHIN} s`);
    await follows(m);
    const { x, y, z, kind } = await monster(m);
    await m.stand({ x: x + 150, y: y + 20, z });
    for (let k = 0; k < 10 && (await health(m)) > 0; k++) {
      await clearsSmall(m, kind);
      const own = await ownUnit(m.psp);
      const flags = await m.psp.u32(own + PERSON_FLAGS);
      await m.psp.write(own + PERSON_FLAGS, word((flags & ~POISONED) >>> 0));
      await m.psp.write(own + POISON_TIME, short(0));
      await m.psp.write(own + HEALTH, short(1));
      await m.wait(0.2);
    }
  }
  m.log("faints");
  await m.until("getting up again", async () => (await health(m)) > 1, 40);
}

interface Row {
  hunter: string;
  monsters: string;
  extra: string | null;
}

/** What's looked at of the server's `HuntExtra` (apps/adhoc-server/src/hunts.ts). */
interface Extra {
  rank: number;
  defense: number;
  perks: number;
  skills: number[];
  armor: Record<"legs" | "head" | "chest" | "arms" | "waist", number>;
  foes: { left: number }[];
  faints: { cause: number; row: number }[];
}

export const huntShare: PartyTest = {
  name: "hunt-share",
  what: "two linked hunters' hunt reaches the server, with the monster's health left and what a faint was to",
  hunters: 2,
  linkFile: true,
  async run(party) {
    const db = new DatabaseSync(path.join(party.options.dir, "links.db"), {
      timeout: 5000, // the server writes to it too
    });
    try {
      const ids = new Map<string, Member>();
      for (const m of party.members) {
        const [id, key] = [randomBytes(16), randomBytes(16)];
        db.prepare(
          `INSERT INTO hunters (id, key, discord_id, save_name, discord_name, linked_at, last_seen)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
        ).run(id.toString("hex"), key, `${m.index + 1}`, m.name, m.name, Date.now());
        ids.set(id.toString("hex"), m);
        await dresses(m);
        await m.psp.write(DISCORD_ID, Buffer.concat([id, key]));
        await m.psp.write(HUNTS_SHARED, word(await m.psp.u32(HUNTS_KEPT)));
        await m.psp.write(SHARE_HUNTS, Buffer.from([1]));
      }
      const skills = JSON.stringify((await activations(party.members[0]!)).sort((a, b) => a - b));
      await party.gather();
      await party.departs(QUEST);
      await party.arrive();
      const other = party.members[1]!;
      await party.each((m) => follows(m), [other]);
      // Whose game runs it can change as hunters come and go, and none does with nobody near.
      let runner: Member | undefined;
      await party.each(
        (m) =>
          m.until("game that runs the monster", async () => {
            for (const each of party.members) if ((await monster(each)).runs) runner = each;
            return !!runner;
          }),
        [other],
      );
      const { address, kind, maxHealth } = await monster(runner!);
      await runner!.psp.write(address + HEALTH, short(Math.round((maxHealth * PERCENT) / 100)));
      runner!.log(`runs em${kind}, now at ${PERCENT}% of ${maxHealth}`);
      await party.wait(1.5);
      // Then nobody is near it, and what was last said of it stands.
      await party.each((m) => faints(m), [other]);
      await party.wait(3);
      await party.goHome();
      // One at a time: the village's hall door takes one hunter.
      await party.each(async (m) => {
        await m.leaveHall();
        const box = await findBox(m.psp);
        await m.psp.write(box + WANT, word(1));
        await m.until("Online", async () => (await readBox(m.psp, box)).net === NET_ON, 60);
      });
      const rows = () => db.prepare("SELECT * FROM hunts").all() as unknown as Row[];
      await party.each(
        (m) => m.until("the hunts on the server", async () => rows().length >= 2, 60),
        [other],
      );
      const wrong: string[] = [];
      const lefts: number[] = [];
      for (const row of rows()) {
        const m = ids.get(row.hunter);
        party.log(`${m?.name}: ${JSON.stringify(row)}`);
        console.log(`  ${m?.name}: ${row.monsters} ${row.extra}`);
        const extra = JSON.parse(row.extra ?? "null") as Extra | null;
        if (!extra) {
          wrong.push(`${m?.name}'s hunt has no extra`);
          continue;
        }
        lefts.push(extra.foes[0]?.left ?? 0);
        if (!extra.rank || !extra.defense) wrong.push(`${m?.name}'s rank or defense is unknown`);
        const { legs, head, chest, arms, waist } = extra.armor;
        const armor = [legs, head, chest, arms, waist].join();
        if (armor !== ARMOR.join()) wrong.push(`${m?.name} wears ${ARMOR.join()}, not ${armor}`);
        const has = JSON.stringify(extra.skills.sort((a, b) => a - b));
        if (has !== skills) wrong.push(`${m?.name}'s skills are ${skills}, not ${has}`);
        if (extra.perks !== 3) wrong.push(`${m?.name} has 3 perks, not ${extra.perks}`);
        const faints = JSON.stringify(extra.faints);
        if (m && m !== other && extra.faints.length)
          wrong.push(`${m.name} didn't faint: ${faints}`);
        if (m === other && (extra.faints[0]?.cause !== kind || !extra.faints[0].row))
          wrong.push(`${m.name} fainted to em${kind}, not ${faints}`);
      }
      // Within a step or two: monsters heal and take hits of each other's.
      if (lefts.some((left) => Math.abs(left - LEFT) > 1))
        wrong.push(
          `the monster was left at ${LEFT} (a share of 2 to 30), not ${lefts.join(" and ")}`,
        );
      if (wrong.length) throw new Error(wrong.join("; "));
    } finally {
      db.close();
    }
  },
};
