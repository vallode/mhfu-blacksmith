/**
 * How long Online takes to come on in the village, and to show the hunter who's
 * already there: the first time, off and on again, and back from a hall. The
 * two stand on the same spot, so each is in the other's view.
 */
import { findBox, NET_ON, readBox, WANT } from "../online-ghosts.js";
import { SAVE } from "./game.js";
import { type Member, Stuck } from "./member.js";
import { netName } from "./races.js";
import type { PartyTest } from "./tests.js";

/** With the scan's 1 s in it, and again by itself: `want` written straight, not the row set. */
const FIRST_SECONDS = 2.5;
const AGAIN_SECONDS = 1.5;
/** rf_ghost_box's net, and the hunters it drew last frame (blob/village-ghosts.c). */
const NET_AT = 0x24;
const COPIES_AT = 0xcf8;
/** rf_save_data's `auto_connect`: off 0 or on 1, + 1. */
const AUTO_CONNECT = SAVE + 0x666e0 + 3772;

export const villageJoin: PartyTest = {
  name: "village-join",
  what: "how long Online takes to come on in the village, first, again and back from a hall, and to show who's there",
  hunters: 2,
  async run(party) {
    const [anna, bobby] = party.members;
    const slow: string[] = [];
    const box = new Map<Member, number>();
    for (const m of party.members) box.set(m, await findBox(m.psp));
    const want = async (m: Member, on: boolean) => {
      const data = Buffer.alloc(4);
      data.writeUInt32LE(on ? 1 : 0);
      await m.psp.write(box.get(m)! + WANT, data);
    };
    const net = (m: Member) => m.psp.u32(box.get(m)! + NET_AT);
    /** From now until it's on, and until `who` is known by name and drawn. */
    const joins = async (what: string, m: Member, most: number, who?: Member) => {
      const began = party.now;
      const states: string[] = [];
      let last = -1;
      const till = async (step: string, test: () => Promise<boolean>) => {
        await m.until(step, test, 60);
        return party.now - began;
      };
      const on = await till("Online", async () => {
        const now = await net(m);
        if (now !== last) states.push(`${netName(now)} ${(party.now - began).toFixed(1)}`);
        last = now;
        return now === NET_ON;
      });
      let line = `${m.name} ${what}: on in ${on.toFixed(1)} s (${states.join(", ")})`;
      if (who) {
        const named = await till(`word of ${who.name}`, async () => {
          const { peers } = await readBox(m.psp, box.get(m)!);
          return peers.some((p) => p.name === who.name);
        });
        const drawn = await till(
          `sight of ${who.name}`,
          async () => (await m.psp.u32(box.get(m)! + COPIES_AT)) > 0,
        );
        line += `, hears of ${who.name} in ${named.toFixed(1)}, sees them in ${drawn.toFixed(1)}`;
      }
      party.log(line);
      console.log(`  ${line}`);
      if (on > most) slow.push(line);
    };
    /**
     * The next join does without the 1 s scan only if the server has answered
     * in this session, which may be after its hunters are drawn.
     */
    const answered = (m: Member) => {
      const at = m.variable("village-ghosts.c answered_now");
      return m.until("answer from the server", async () => (await m.psp.u32(at)) === 1);
    };
    const off = async (m: Member) => {
      await want(m, false);
      await m.until("Online off", async () => (await net(m)) === 0, 60);
      await m.wait(3);
    };
    await party.each(async () => {
      await anna!.psp.write(AUTO_CONNECT, Buffer.from([2]));
      await joins("by Auto-connect, alone", anna!, FIRST_SECONDS);
      await bobby!.wait(3);
      await want(bobby!, true);
      await joins("first", bobby!, FIRST_SECONDS, anna);
      await answered(bobby!);
      await off(bobby!);
      await want(bobby!, true);
      await joins("again", bobby!, AGAIN_SECONDS, anna);
      await answered(bobby!);
      await bobby!.joinHall();
      await bobby!.wait(3);
      await bobby!.leaveHall();
      await joins("back from a hall", bobby!, AGAIN_SECONDS);
    }, [bobby!]);
    if (slow.length) throw new Stuck(`too long: ${slow.join("; ")}`);
  },
};
