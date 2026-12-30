/** The ways out of the area the hunter is in, from the stage's own list. */
import { AT } from "./layout.js";
import type { Player } from "./player.js";
import { isPointer, type Position, type World } from "./world.js";

const STAGE = AT.stage;
const EXIT_SIZE = 0x34;

export interface Exit extends Position {
  /** The area it leads to. */
  to: number;
}

export async function exits(player: Pick<Player, "psp">): Promise<Exit[]> {
  const { psp } = player;
  let at = STAGE;
  for (const offset of [0, 0, 0, 0x28]) {
    at = await psp.u32(at + offset);
    if (!isPointer(at)) return [];
  }
  // The stage's own routine gives its info block: lui $v0; jr $ra; addiu $v0.
  const code = await psp.read(at, 12);
  if (code.readUInt16LE(2) !== 0x3c02) return [];
  const info = code.readUInt16LE(0) * 0x10000 + code.readInt16LE(8);
  if (!isPointer(info)) return [];
  const list = await psp.u32(info + 0x30);
  const count = (await psp.read(info + 0x3d, 1))[0]!;
  if (!isPointer(list) || !count) return [];
  const raw = await psp.read(list, count * EXIT_SIZE);
  return [...Array(count).keys()].map((k) => {
    const e = raw.subarray(k * EXIT_SIZE);
    const [x, y, z] = [e.readFloatLE(4), e.readFloatLE(8), e.readFloatLE(12)];
    // Shape 1 is a line, whose middle is the place to walk through.
    const line = e.readInt16LE(2) === 1;
    return {
      to: e.readUInt16LE(0),
      x: line ? (x + e.readFloatLE(24)) / 2 : x,
      y,
      z: line ? (z + e.readFloatLE(32)) / 2 : z,
    };
  });
}

/** Goes through an exit by standing in it; the world once the area has changed. */
export async function leave(player: Player, exit: Exit): Promise<World> {
  const from = player.world.hunter?.area;
  await player.teleport({ ...exit, y: exit.y + 1 });
  for (let k = 0; k < 40; k++) {
    await player.wait(0.25);
    const { hunter, place } = player.world;
    if (place !== "quest" || (hunter && hunter.area !== from)) break;
  }
  return player.wait(1);
}
