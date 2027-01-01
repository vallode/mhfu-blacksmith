/**
 * One login from place to place (blob/net-keep.c): the village, the list of
 * halls, a hall and back are the same login to the server, whose own count
 * says so, and no socket of a place outlives it. And it ends when it should:
 * with Online off, and once it's lost.
 */
import { findBox, NET_ON, WANT } from "../online-ghosts.js";
import { type Member, Stuck } from "./member.js";
import type { Party } from "./party.js";
import type { PartyTest } from "./tests.js";

/** rf_ghost_box's net (blob/village-ghosts.c). */
const NET_AT = 0x24;
/** ... and how many of the others it draws. */
const COPIES_AT = 0xcf8;
/** Relay sockets in the village: the ghosts' own. */
const VILLAGE_SOCKETS = 1;

interface OnServer {
  logins: number;
  relays: number;
  loginsHour: number;
  group?: string;
}

async function players(party: Party) {
  const box = new Map<Member, number>();
  for (const m of party.members) box.set(m, await findBox(m.psp));
  const wrong: string[] = [];
  const say = (line: string) => {
    party.log(line);
    console.log(`  ${line}`);
  };
  /** What the server has of a hunter, or undefined once they're gone. */
  const seen = async (m: Member): Promise<OnServer | undefined> => {
    const clients = Object.values((await party.stats()).clients) as (OnServer & {
      name?: string;
    })[];
    return clients.find((c) => c.name === m.name);
  };
  const set = async (m: Member, on: boolean) => {
    const data = Buffer.alloc(4);
    data.writeUInt32LE(on ? 1 : 0);
    await m.psp.write(box.get(m)! + WANT, data);
  };
  const online = async (m: Member) => {
    const began = party.now;
    await m.until(
      "Online in the village",
      async () => (await m.psp.u32(box.get(m)! + NET_AT)) === NET_ON,
      60,
    );
    return party.now - began;
  };
  /** The other is drawn, and nothing of them still loads. */
  const meets = async (m: Member) => {
    await m.until(
      "the other in the village",
      async () => (await m.psp.u32(box.get(m)! + COPIES_AT)) > 0,
      40,
    );
    await m.wait(3);
  };
  /** Their logins so far are to be this many, and their sockets, where it's known. */
  const expect = async (m: Member, where: string, logins: number, sockets?: number) => {
    await m.wait(2);
    const now = await seen(m);
    const line = `${m.name} ${where}: ${now?.loginsHour ?? 0} logins, ${now?.relays ?? 0} sockets, in ${now?.group ?? "no group"}`;
    say(line);
    if (now?.loginsHour !== logins) wrong.push(`${line}; not ${logins} logins`);
    if (sockets !== undefined && now?.relays !== sockets)
      wrong.push(`${line}; not ${sockets} sockets`);
  };
  const done = () => {
    if (wrong.length) throw new Stuck(wrong.join("\n    "));
  };
  return { seen, set, online, meets, expect, say, done };
}

export const oneLogin: PartyTest = {
  name: "one-login",
  what: "one login to the server through the village, the list of halls and the halls, ended with Online off or a lost one",
  hunters: 2,
  async run(party, check) {
    const [anna, bobby] = party.members;
    const { seen, set, online, meets, expect, say, done } = await players(party);
    await party.each(async (m) => {
      await set(m, true);
      await online(m);
      await expect(m, "in the village", 1, VILLAGE_SOCKETS);
    });
    await party.each((m) => meets(m));
    await party.each(async (m) => {
      await m.listsHalls();
      await m.closesHalls();
      say(`${m.name} is online again ${(await online(m)).toFixed(1)} s after the list`);
      await expect(m, "back from the list", 1, VILLAGE_SOCKETS);
    });
    for (let round = 1; round <= 2; round++) {
      await party.each((m) => m.joinHall(), [anna!]);
      await party.each((m) => m.joinHall(), [bobby!]);
      await party.each((m) => m.seesAll(2));
      await check(`both in the hall, round ${round}`);
      await party.each(async (m) => {
        await expect(m, `in the hall, round ${round}`, 1);
        await m.leaveHall();
        say(`${m.name} is online again ${(await online(m)).toFixed(1)} s after the hall`);
        await expect(m, `back from the hall, round ${round}`, 1, VILLAGE_SOCKETS);
      });
    }
    await party.each(async (m) => {
      if (m === anna) {
        // Off in the village: logged out at once.
        await set(m, false);
        await m.until("the logout", async () => !(await seen(m)), 5);
        // With it off, a hall is a login that ends with the hall.
        await m.joinHall();
        await expect(m, "in a hall with Online off", 2);
        await m.leaveHall();
        await m.until("the logout after the hall", async () => !(await seen(m)), 5);
        return;
      }
      // Lost in the hall: the village's is a new one.
      await m.joinHall();
      party.breaks(m);
      await m.wait(3);
      party.clears(m);
      await m.leaveHall();
      await online(m);
      await expect(m, "back after a lost login", 2, VILLAGE_SOCKETS);
    });
    done();
  },
};

export const oneLoginQuest: PartyTest = {
  name: "one-login-quest",
  what: "one login to the server through a hall's quest, home and another",
  hunters: 2,
  async run(party, check) {
    const { set, online, expect, done } = await players(party);
    await party.each(async (m) => {
      await set(m, true);
      await online(m);
    });
    await party.gather();
    await party.hunt();
    await party.each((m) => expect(m, "in the quest", 1));
    await party.goHome();
    await check("both home from the quest");
    await party.each(async (m) => {
      await expect(m, "home from the quest", 1);
      await m.leaveHall();
      await online(m);
      await expect(m, "in the village after it", 1, VILLAGE_SOCKETS);
    });
    done();
  },
};
