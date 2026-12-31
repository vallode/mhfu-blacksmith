/**
 * Herd Breaker (`blob/perks-bulldrome.c`) in a party: it softens the hits on
 * the hunter who has it, whoever posted the quest. A Bullfango's charge is
 * hard to come by on time, so one is written as the game leaves it: the hit
 * waiting on the hunter, from the quest's monster, its species a Bullfango's
 * for that moment.
 */
import { AT } from "../layout.js";
import { isPointer } from "../world.js";
import * as game from "./game.js";
import type { Member } from "./member.js";
import type { PartyTest } from "./tests.js";

/** The byte of the save's perks with Herd Breaker's, its place 8 of them (`perks` in struct rf_save_data). */
const PERK_AT = game.SAVE + 0x666e0 + 1988 + 1;
const PERK = 1;
const BULLFANGO = 5;
/** The reaction to a charge that sends a hunter flying. */
const KNOCKED = 3;

/** The action the hunter answers a charge with on its own game. */
async function charged(m: Member, owned: boolean): Promise<number> {
  const { psp } = m;
  await psp.write(PERK_AT, Buffer.from([owned ? PERK : 0]));
  const unit = await game.ownUnit(psp);
  const monster = await psp.u32((await psp.u32(AT.monsters)) + 0x1220);
  if (!unit || !isPointer(monster)) throw new Error(`${m.name}: no hunter or no monster`);
  const action = () => m.byte(unit + 0x299);
  const before = await action();
  const species = await psp.read(monster + 0x1e8, 1);
  const by = Buffer.alloc(4);
  by.writeUInt32LE(monster);
  await psp.write(monster + 0x1e8, Buffer.from([BULLFANGO]));
  await psp.write(unit + 0x2f4, by);
  await psp.write(unit + 0x3ca, Buffer.from([KNOCKED, 0]));
  await psp.write(unit + 0x285, Buffer.from([2]));
  await m.wait(0.1);
  const after = await action();
  await psp.write(monster + 0x1e8, species);
  m.log(`${owned ? "with" : "without"} Herd Breaker: action ${before} → ${after}`);
  if (after === before) throw new Error(`${m.name} didn't react to the charge`);
  await m.wait(8); // up again
  return after;
}

export const herdBreaker: PartyTest = {
  name: "herd-breaker",
  what: "Herd Breaker making a Bullfango's charge a flinch for the host and for a guest",
  hunters: 2,
  async run(party) {
    await party.gather();
    await party.hunt();
    const seen = new Map<Member, { flown: number; flinched: number }>();
    await party.each(async (m) => {
      await m.wait(4); // a hit on one who has only just arrived does nothing
      const flown = await charged(m, false);
      seen.set(m, { flown, flinched: await charged(m, true) });
    });
    const [host, guest] = party.members.map((m) => seen.get(m)!);
    const said = party.members.map((m) => `${m.name} ${JSON.stringify(seen.get(m))}`).join(", ");
    console.log(`  ${said}`);
    if (host!.flown === host!.flinched) throw new Error(`it did nothing for the host: ${said}`);
    if (guest!.flown !== host!.flown || guest!.flinched !== host!.flinched)
      throw new Error(`it isn't the same for the guest: ${said}`);
  },
};
