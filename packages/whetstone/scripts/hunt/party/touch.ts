/** Whether the hunters of a party still see each other move. */
import { HUNTER_ID, ownUnit, unitOf } from "./game.js";
import type { Member } from "./member.js";
import type { Party } from "./party.js";

/** Where a unit stands: x, y and z, floats. */
const PLACE = 0x40;

/** Who has lost sight of whom: every hunter steps aside, and each other game must show it in `seconds`. */
export async function outOfTouch(party: Party, seconds = 6): Promise<string[]> {
  const place = async (psp: Member["psp"], unit: number) => {
    const raw = await psp.read(unit + PLACE, 12);
    return { x: raw.readFloatLE(0), y: raw.readFloatLE(4), z: raw.readFloatLE(8) };
  };
  const lost: string[] = [];
  for (const m of party.members) {
    const own = await ownUnit(m.psp);
    if (!own) {
      lost.push(`${m.name} is nowhere`);
      continue;
    }
    const from = await place(m.psp, own);
    // Away from any wall: where they were must not pass for where they are.
    let now = from;
    for (const [x, z] of [
      [150, 0],
      [-150, 0],
      [0, 150],
      [0, -150],
    ] as const) {
      const to = { ...from, x: from.x + x, z: from.z + z };
      await party.each((one) => one.stand(to), [m]);
      await party.wait(seconds);
      now = await place(m.psp, own);
      if (Math.hypot(now.x - from.x, now.z - from.z) > 100) break;
    }
    if (Math.hypot(now.x - from.x, now.z - from.z) <= 100)
      throw new Error(`${m.name} can't step aside where they stand.`);
    for (const other of party.members) {
      if (other === m) continue;
      const unit = await unitOf(other.psp, await m.psp.read(HUNTER_ID, 8));
      const seen = unit ? await place(other.psp, unit) : null;
      const off = seen ? Math.hypot(seen.x - now.x, seen.z - now.z) : Infinity;
      if (off > 60) lost.push(`${other.name} sees ${m.name} ${off.toFixed(0)} off`);
    }
    await party.each((one) => one.stand(from), [m]);
  }
  return lost;
}
