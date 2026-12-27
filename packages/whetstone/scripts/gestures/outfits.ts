/**
 * Armor to play a gesture in: what clips, or hides it, is the armor. The
 * bulkiest of the disc's models, measured on the hunter in their bind pose:
 * `worst` is the largest piece of every slot, the rest are sets as they're
 * worn. It's put on as a look (blob/wardrobe.c), and the game asked
 * to build the hunter anew.
 */
import { CHARACTER, CHARACTER_SEX, LOOK_WORN, lookAt, ownUnit } from "../hunt/party/game.js";
import { AT } from "../hunt/layout.js";
import type { Psp } from "../hunt/psp.js";

/** Armor IDs in a look's order: legs, head, chest, arms, waist. */
export const OUTFITS: Record<string, readonly [number, number, number, number, number]> = {
  // Diablo Greaves, Basarios Cap, Monoblos Mail S, Cephalos Guards S, Fatalis Scale Z
  worst: [39, 35, 166, 150, 349],
  gravios: [339, 354, 338, 332, 330],
  monoblos: [160, 167, 166, 164, 160],
  diablos: [338, 353, 337, 331, 329],
};
export const SEXES: Record<string, number> = { man: 0, woman: 1 };

/** The lobby's requests: 8 of 0x84 bytes, each 0 while free; 3 has it build the own hunter anew. */
const REQUESTS = 8;
const REQUEST = 0x84;
const REBUILD = 3;

/** Dresses the village's hunter where they stand, `outfit` and `sex` each as it is if not given. */
export async function dress(psp: Psp, outfit?: string, sex?: string): Promise<void> {
  if (outfit) {
    const look = Buffer.alloc(10);
    OUTFITS[outfit]!.forEach((id, k) => look.writeUInt16LE(id, k * 2));
    await psp.write(lookAt(0), look);
    await psp.write(LOOK_WORN, Buffer.from([1]));
  }
  if (sex) await psp.write(CHARACTER + CHARACTER_SEX, Buffer.from([SEXES[sex]!]));
  // What reload(queue) does, as after Change Clothing (src/patches/helmet.ts).
  const queue = await psp.u32(AT.queue);
  let at = queue;
  while (await psp.u32(at))
    if ((at += REQUEST) >= queue + REQUESTS * REQUEST)
      throw new Error("The lobby's queue is full.");
  await psp.write(at, Buffer.from([REBUILD, 0, 0, 0]));
  // Its files load, then it stands up from nothing.
  for (let k = 0; (await psp.u32(at)) || !(await ownUnit(psp)); k++) {
    if (k > 40) throw new Error("The hunter was never built anew.");
    await psp.run(0.25);
  }
  await psp.run(2);
}
