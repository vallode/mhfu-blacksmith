/**
 * Hunters on one Wi-Fi with no internet (docs/online-play.md, "LAN play"): a server with nothing
 * of Whetstone's, and PPSSPP's settings naming a local address. They meet in a hall, hunt with no
 * wait for a vote on pacts, and come home. Then PPSSPP's settings name a public server, and the
 * hall refuses it. With packet relay on Yes, the list of halls warns of it.
 */
import { findBox, WANT } from "../online-ghosts.js";
import { type Member, Stuck } from "./member.js";
import type { PartyTest } from "./tests.js";

/** village-ghosts.c's LAN_SERVER, and rf.h's RF_GROUP_ONLINE. */
const LAN_SERVER = 3;
const ONLINE = 8;
/** pact.c's SKIPPED. */
const NO_PACTS = 5;
/** From everyone in the quest to its clock running: a vote's lost only after 10. */
const SECONDS = 6;

export const lan: PartyTest = {
  name: "lan",
  what: "a hall and a hunt on a local server that isn't Whetstone's, and a public one refused",
  plain: true,
  sameDiscs: true,
  async run(party, check) {
    const [host] = party.members;
    const on = (m: Member) => m.psp.u32(m.variable("hall-marks.c lan"));
    await party.each(async (m) => {
      const want = Buffer.alloc(4);
      want.writeUInt32LE(1);
      await m.psp.write((await findBox(m.psp)) + WANT, want);
      const trouble = m.variable("village-ghosts.c trouble");
      // FUComplete's savestate is still waiting to try again, 12 s of it.
      await m.until("LAN on the row", async () => (await m.psp.u32(trouble)) === LAN_SERVER, 30);
      await m.openSetting(ONLINE, m.variable("village-ghosts.c setting"));
      await m.wait(0.5);
    });
    await party.pictures("row");
    await party.each((m) => m.closeMenus());
    await party.gather();
    for (const m of party.members)
      if (!(await on(m))) throw new Stuck(`${m.name}'s disc doesn't know it's on a LAN`);
    await check("in the hall");
    await party.departs();
    await party.each(async (m) => {
      await m.loads(party.members.length);
      const began = party.now;
      await m.arrives(party.members.length);
      const took = party.now - began;
      m.log(`its clock runs after ${took.toFixed(1)} s`);
      if (took > SECONDS) throw new Stuck(`${m.name} waited ${took.toFixed(1)} s in the quest`);
      if (await m.asksForPacts()) throw new Stuck(`${m.name} asks for a vote on pacts`);
      const pacts = await m.byte(m.variable("pact.c state"));
      if (pacts !== NO_PACTS) throw new Stuck(`${m.name}'s pacts are at ${pacts}`);
    });
    await check("in the quest");
    await party.goHome();
    await check("home from the quest");
    for (const m of party.members)
      if (party.ownSettings(m.index) !== undefined)
        throw new Stuck(`${m.name}'s disc wrote PPSSPP's settings over the local server`);
    await party.each(
      async (m) => {
        await m.leaveHall();
        party.namesServer(m.index, "127.0.0.1", 1);
        await m.openHalls();
        await m.until("relay warning", async () => (await on(m)) === 2, 20);
        await m.wait(0.5);
      },
      [host!],
    );
    await party.pictures("relay");
    await party.each(
      async (m) => {
        await m.pressUntil("circle", "way out of the list", () => m.walking(), {
          seconds: 40,
          every: 2,
        });
        party.namesServer(m.index, "socom.cc");
        await m.openHalls();
        await m.until("refusal", async () => !(await on(m)), 20);
        await m.pressUntil("cross", "way out of the refusal", () => m.walking(), {
          seconds: 40,
          every: 2,
        });
        if (await m.inHall()) throw new Stuck("a public server let a hunter into a hall");
        m.log("is refused");
      },
      [host!],
    );
  },
};
