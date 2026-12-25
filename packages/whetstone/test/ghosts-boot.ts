// The village ghosts' object booted on the tests' CPU, as town-bank.test.ts and
// online-retry.test.ts run it.
import { decodeObjects } from "../src/blob/link.js";
import { VILLAGE_GHOSTS_OBJECTS } from "../src/blob/village-ghosts-object.js";
import type { HookCall } from "../src/patches/game-hooks.js";
import { bootBlob } from "./game.js";

/** EU's overlay region, the town bank's room in it, the overlay-ready call hook 8 takes, and the bank's reads. */
export const REGION = 0x09a5f200;
export const AT = 0x09b23b40;
export const ROOM = 0x09c19000 - AT;
export const READY = 0x0890dd9c;
export const CALL = 0x08890248;
export const IO = {
  sceIoOpen: 0x0890de90,
  sceIoRead: 0x0890de60,
  sceIoClose: 0x0890de70,
  sceKernelDcacheWritebackAll: 0x0890e070,
  rf_town_lseek: 0x0890de98,
};

/**
 * The ghosts on the town bank. Each extern the object needs that `externs`
 * doesn't name is given an address of its own, 0x40 apart from `free` on, and
 * added to `externs`; every one of them at a game address is a native
 * returning 0, for the test to replace.
 */
export function bootGhosts(
  externs: Record<string, number>,
  free: number,
  extraCalls: readonly HookCall[] = [],
) {
  const objects = decodeObjects(VILLAGE_GHOSTS_OBJECTS);
  const tables = { rf_ghost_meshes: Buffer.alloc(0x200), rf_ghost_gear: Buffer.alloc(0x400) };
  for (let k = 0; ; k++) {
    try {
      const g = bootBlob({
        objects,
        externs: { ...IO, rf_town_region: REGION, rf_overlay_ready: READY, ...externs },
        town: { at: AT, room: ROOM, tables },
        hooks: { calls: [{ call: CALL, target: READY }, ...extraCalls] },
      });
      for (const at of Object.values(externs)) if (at >= 0x08000000) g.cpu.native.set(at, () => 0);
      return g;
    } catch (e) {
      const name = /(\S+) is undefined/.exec(String(e))?.[1];
      if (!name || k > 200) throw e;
      externs[name] = free + k * 0x40;
    }
  }
}
