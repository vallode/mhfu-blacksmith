/**
 * Makes `assets/pokke-night.at3`, Pokke Village's night music
 * (`village.night`, docs/village.md), from the track as 44.1 kHz 16-bit
 * stereo WAV. The game's music is ATRAC3 at 132 kbps (LP2) in a RIFF WAVE,
 * as `atracdenc` (github.com/dcherednik/atracdenc) writes it:
 *
 *   ffmpeg -i "Pokke Night.mp3" -ar 44100 -ac 2 -sample_fmt s16 night.wav
 *   atracdenc -e atrac3 --container riff -i night.wav -o night.at3
 *   pnpm --filter whetstone exec tsx scripts/night-track.ts night.wav night.at3
 *
 * The game loops a track by its `smpl` chunk, as its own tracks have one, so
 * this adds one that loops the whole track, laid out as theirs is, and
 * rewrites the `fact` chunk as Sony's encoder writes it: the samples of
 * sound, and the delay before the first. `atracdenc` writes every frame's
 * samples there, and libatrac3plus refuses a track whose samples fill its
 * frames (PPSSPP, `InitContextFromTrackInfo`). The decoder's output lags the
 * input by DECODER_LAG samples (measured by correlation, ffmpeg's decoder,
 * which PPSSPP uses), of which the PSP skips the delay and 0x45 more, so the
 * delay makes its first sample the input's first. A loop point counts
 * samples from there, plus the delay. PPSSPP plays to the end of the frame
 * that holds the loop's end, so the loop is cut to end on a frame's last
 * sample, at most 1023 samples (23 ms) before the sound does: the loop's
 * length is then the same on a PSP and in PPSSPP.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("../assets/pokke-night.at3", import.meta.url));
const FRAME = 1024;
/** Samples from the encoder's input to ffmpeg's output of the same sample. */
const DECODER_LAG = 1910;
/** What the PSP skips after the `fact` chunk's delay. */
const EXTRA_SKIP = 0x45;
/** How much quieter than full scale counts as silence at the track's end. */
const SILENCE = 8;

interface Chunk {
  id: string;
  data: Buffer;
}

function chunks(riff: Buffer): Chunk[] {
  if (riff.toString("latin1", 0, 4) !== "RIFF" || riff.toString("latin1", 8, 12) !== "WAVE") {
    throw new Error("not a RIFF WAVE");
  }
  const out: Chunk[] = [];
  for (let at = 12; at + 8 <= riff.length;) {
    const size = riff.readUInt32LE(at + 4);
    out.push({
      id: riff.toString("latin1", at, at + 4),
      data: riff.subarray(at + 8, at + 8 + size),
    });
    at += 8 + size + (size & 1);
  }
  return out;
}

/** The input's samples (stereo frames), and how many up to the last louder than silence. */
function soundLength(wav: Buffer): { samples: number; sound: number } {
  const data = chunks(wav).find((c) => c.id === "data");
  if (!data) throw new Error("the WAV has no data");
  const samples = data.data.length / 4;
  for (let i = data.data.length / 2 - 1; i >= 0; i--) {
    if (Math.abs(data.data.readInt16LE(i * 2)) > SILENCE) return { samples, sound: (i >> 1) + 1 };
  }
  throw new Error("the WAV is silent");
}

/** A `smpl` chunk with one forward loop, as the game's tracks have. */
function smpl(start: number, end: number): Buffer {
  const b = Buffer.alloc(60);
  b.writeUInt32LE(22676, 8); // sample period (ns): 44.1 kHz
  b.writeUInt32LE(60, 12); // MIDI unity note
  b.writeUInt32LE(1, 28); // one loop
  b.writeUInt32LE(24, 32); // sampler data: the loop's bytes
  b.writeUInt32LE(start, 44);
  b.writeUInt32LE(end, 48);
  return b;
}

export function loopTrack(wav: Buffer, at3: Buffer): { file: Buffer; seconds: number } {
  const parts = chunks(at3);
  const fact = parts.find((c) => c.id === "fact");
  if (!fact || fact.data.length < 8) throw new Error("the ATRAC3 file has no fact chunk");
  if (parts.some((c) => c.id === "smpl")) throw new Error("the ATRAC3 file already loops");
  const delay = DECODER_LAG - EXTRA_SKIP;
  const { samples, sound } = soundLength(wav);
  fact.data = Buffer.alloc(8);
  fact.data.writeUInt32LE(samples, 0);
  fact.data.writeUInt32LE(delay, 4);
  // The loop's last sample ends a decoder frame: (last + DECODER_LAG) % FRAME === FRAME - 1.
  let last = sound - 1;
  last -= (last + DECODER_LAG + 1) % FRAME;
  const out = [];
  for (const c of parts) {
    const head = Buffer.alloc(8);
    head.write(c.id, 0, "latin1");
    head.writeUInt32LE(c.data.length, 4);
    out.push(head, c.data);
    if (c.data.length & 1) out.push(Buffer.alloc(1));
    if (c === fact) {
      const loop = smpl(delay, last + delay);
      const loopHead = Buffer.alloc(8);
      loopHead.write("smpl", 0, "latin1");
      loopHead.writeUInt32LE(loop.length, 4);
      out.push(loopHead, loop);
    }
  }
  const body = Buffer.concat(out);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(body.length + 4, 4);
  header.write("WAVE", 8, "latin1");
  return { file: Buffer.concat([header, body]), seconds: (last + 1) / 44100 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [wavPath, at3Path] = process.argv.slice(2);
  if (!wavPath || !at3Path) throw new Error("usage: night-track.ts <track.wav> <atracdenc.at3>");
  const { file, seconds } = loopTrack(readFileSync(wavPath), readFileSync(at3Path));
  writeFileSync(OUT, file);
  console.log(`${OUT}: ${file.length} bytes, loops every ${seconds.toFixed(3)} s`);
}
