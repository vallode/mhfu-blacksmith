/**
 * Writes a motion back into the game's format (motion.ts has the layout). A
 * motion read from the disc comes out byte for byte the same.
 */
import {
  BONE_FLAG,
  KEY_FORMAT,
  KEY_SIZE,
  MOTION_MAGIC,
  PROPERTIES,
  unit,
  type Motion,
  type MotionChannel,
} from "./motion.js";

const MOTION_HEAD = 0x14;
const RECORD_HEAD = 12;

const bitOf = ({ property, axis }: MotionChannel) => PROPERTIES.indexOf(property) * 3 + axis;

function s16(value: number, what: string): number {
  const raw = Math.round(value);
  if (!(raw >= -0x8000 && raw <= 0x7fff)) throw new Error(`${what} is out of range: ${value}`);
  return raw;
}

function writeChannel(channel: MotionChannel): Buffer {
  const { keys } = channel;
  const bit = bitOf(channel);
  const what = `${channel.property} ${"xyz"[channel.axis]}`;
  if (keys.length === 0) throw new Error(`${what} has no keys`);
  const out = Buffer.alloc(RECORD_HEAD + keys.length * KEY_SIZE);
  out.writeUInt16LE(1 << bit, 0);
  out.writeUInt16LE(KEY_FORMAT, 2);
  out.writeUInt32LE(keys.length, 4);
  out.writeUInt32LE(out.length, 8);
  keys.forEach((key, k) => {
    const at = RECORD_HEAD + k * KEY_SIZE;
    if (k > 0 && key.frame < keys[k - 1]!.frame)
      throw new Error(`${what}: key at frame ${key.frame} is before the last one`);
    out.writeInt16LE(s16(key.value / unit(bit), what), at);
    out.writeUInt16LE(key.frame, at + 2);
    out.writeInt16LE(s16(key.tangentIn / unit(bit), `${what}'s slope`), at + 4);
    out.writeInt16LE(s16(key.tangentOut / unit(bit), `${what}'s slope`), at + 6);
  });
  return out;
}

function writeBone(channels: readonly MotionChannel[]): Buffer {
  const sorted = [...channels].sort((a, b) => bitOf(a) - bitOf(b));
  const mask = sorted.reduce((m, c) => m | (1 << bitOf(c)), 0);
  if (new Set(sorted.map(bitOf)).size !== sorted.length)
    throw new Error("A bone has the same channel twice");
  const head = Buffer.alloc(RECORD_HEAD);
  const out = Buffer.concat([head, ...sorted.map(writeChannel)]);
  out.writeUInt32LE((BONE_FLAG | mask) >>> 0, 0);
  out.writeUInt32LE(sorted.length, 4);
  out.writeUInt32LE(out.length, 8);
  return out;
}

export function writeMotion({ loop, loopStart, bones }: Motion): Buffer {
  const out = Buffer.concat([Buffer.alloc(MOTION_HEAD), ...bones.map(writeBone)]);
  out.writeUInt32LE(MOTION_MAGIC, 0);
  out.writeUInt32LE(bones.length, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(loop ? 1 : 0, 0x0c);
  out.writeFloatLE(loopStart, 0x10);
  return out;
}
