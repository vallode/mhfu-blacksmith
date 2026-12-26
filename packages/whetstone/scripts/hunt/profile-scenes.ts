/** The scenes a profile runs: each sets itself up, and gives what it does every tenth of a second. */
import { AT } from "./layout.js";
import type { Symbols } from "./symbols.js";
import type { Player } from "./player.js";
import { look } from "./world.js";
import { findBox } from "./online-ghosts.js";
import { depart, nearest, Tour } from "./bots/common.js";

type Act = (tick: number) => Promise<void>;
type Scene = (player: Player, symbols: Symbols) => Promise<Act>;

const at = (symbols: Symbols, name: string) => {
  const v = symbols.variables.find((v) => v.name === name);
  if (!v) throw new Error(`no ${name} in this build`);
  return v.at;
};

const run: (player: Player) => Act = (player) => async (tick) => {
  const a = tick / 12;
  await player.psp.stick(Math.sin(a), Math.cos(a));
};

/** Sixteen numbers at once over the nearest monster, or in front of the hunter, a critical in four. */
async function numbers(player: Player, pops: number, tick: number, count = 16) {
  const h =
    player.world.monsters.find((m) => m.area === player.world.hunter?.area && m.health > 0) ??
    player.world.hunter;
  if (!h) return;
  const data = Buffer.alloc(32 * count);
  for (let k = 0; k < count; k++) {
    const o = k * 32;
    data.writeFloatLE(h.x + Math.sin(k) * 80, o);
    data.writeFloatLE(h.y + 60 + k * 8, o + 4);
    data.writeFloatLE(h.z + Math.cos(k) * 80, o + 8);
    data.writeFloatLE(1, o + 12);
    data.writeUInt16LE(100 + k * 13, o + 16);
    const crit = k % 4 === 0 ? 1 : 0;
    // colour, size, age, live, weak, crit, life, bangs, sparks, motion, dx, dy, lead, tag
    [k % 8, 18, (tick * 3 + k) % 30, 1, k & 1, crit, 46, crit, crit * 4, crit, 0, 0, 0, 0].forEach(
      (v, i) => (data[o + 18 + i] = v),
    );
  }
  await player.psp.write(pops, data);
}

/** Beside a large monster on a quest: kept as a savestate, as finding it takes minutes. */
export async function toFight(player: Player): Promise<void> {
  await depart(player);
  const tour = new Tour();
  for (let k = 0; k < 40 && !big(player); k++) await tour.next(player);
  const m = big(player);
  if (!m) throw new Error("no large monster met");
  await player.teleport({ x: m.x + 250, y: m.y, z: m.z + 250 });
  await player.wait(1);
}

const fight =
  (pops16: number): Scene =>
  async (player, symbols) => {
    const pops = pops16 ? at(symbols, "damage.c pops") : 0;
    // Split, whatever the save says.
    if (pops16) await player.poke(AT.save + 0x666e0 + 13, Buffer.from([3]));
    return async (tick) => {
      player.world = await look(player.psp, 0);
      const m = big(player) ?? nearest(player.world);
      if (m && player.world.hunter) {
        if (player.distance(m) > 500) await player.teleport({ x: m.x + 250, y: m.y, z: m.z + 250 });
        const max = Buffer.alloc(2);
        max.writeInt16LE(player.world.hunter.maxHealth || 100);
        await player.psp.write(player.world.hunter.address + 0x2e4, max);
        await player.psp.hold(...(tick % 8 < 2 ? (["triangle"] as const) : []));
      }
      if (pops16) await numbers(player, pops, tick, pops16);
    };
  };
const big = (player: Player) =>
  player.world.monsters.find(
    (m) => m.maxHealth > 400 && m.health > 0 && m.area === player.world.hunter?.area,
  );

/** `count` made-up peers walking about near the hunter. */
const crowd =
  (count: number): Scene =>
  async (player) => {
    const box = await findBox(player.psp);
    const me = player.world.hunter!;
    return async (tick) => {
      const self = await player.psp.read(box + 4, 0x20);
      for (let k = 0; k < count; k++) {
        const p = Buffer.alloc(0x20);
        const r = 150 + 60 * Math.floor(k / 8),
          a = k * 0.8 + (k % 3 ? 0 : tick / 15);
        p.writeUInt32LE(tick + 1, 0);
        const stage = self[6]!;
        [1, k & 1, stage, k % 3 ? 1 : 2].forEach((v, i) => (p[4 + i] = v));
        p.writeFloatLE(me.x + r * Math.sin(a), 8);
        p.writeFloatLE(me.y, 12);
        p.writeFloatLE(me.z + r * Math.cos(a), 16);
        p.writeFloatLE(Math.cos(a), 20);
        p.writeFloatLE(-Math.sin(a), 24);
        p.writeFloatLE(k % 3 ? 0 : 3, 28);
        await player.psp.write(box + 0x2c + k * 0x20, p);
      }
      if (tick % 20 === 0)
        console.error(
          "drawn",
          await player.psp.u32(box + 0xcf8),
          "worn",
          await player.psp.u32(box + 0x1ecc),
        );
    };
  };
export const SCENES: Record<string, Scene> = {
  village: async () => async () => {},
  "village-run": async (player) => run(player),
  ghosts8: crowd(8),
  ghosts24: crowd(24),
  ghosts63: crowd(63),
  "fight-10208": fight(0),
  "numbers-10208": fight(16),
  "fight-10501": fight(0),
  "numbers-10501": fight(16),
};
