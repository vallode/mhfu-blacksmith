/**
 * Reads a monster's motions file (`/models/monsters/emNN.motions.bin`, named
 * by its model's `asset.extras.motions`), written by mhfu-extract's
 * `src/models/motion-pack.ts`, which documents the layout; keep the two in
 * step. Plain data here; ModelViewer makes three.js clips of it.
 */

export const MOTIONS_MAGIC = "MHM2";
/** Motion frames per second (mhfu-extract's FRAMES_PER_SECOND). */
export const MOTION_FPS = 60;

export type MotionPath = "translation" | "rotation" | "scale";
const PATHS: MotionPath[] = ["translation", "rotation", "scale"];
/** Fixed-point units of each path's values. */
const UNITS: Record<MotionPath, number> = { translation: 16, rotation: 0x7fff, scale: 256 };

export interface MotionTrack {
  /** Skeleton index; the model's node is `bone_<id>`. */
  bone: number;
  path: MotionPath;
  /** Seconds. */
  times: Float32Array;
  /** 4 (rotation, x y z w) or 3 numbers per key. */
  values: Float32Array;
}

export interface MotionClip {
  /** The game's motion number within each part. */
  slot: number;
  /** Seconds. */
  duration: number;
  /** Whether the game loops it, from `loopStart` (seconds) to the end. */
  loop: boolean;
  loopStart: number;
  /**
   * The bones it covers, when it's a head or tail motion the game plays over
   * the rest of the body's (`underneath`); absent for a whole-body motion.
   */
  bones?: number[];
  tracks: MotionTrack[];
}

/** Parses a decompressed motions file. */
export function parseMotions(bytes: Uint8Array): MotionClip[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const u8 = () => view.getUint8(at++);
  const u16 = () => {
    const v = view.getUint16(at, true);
    at += 2;
    return v;
  };
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== MOTIONS_MAGIC) throw new Error(`Not a motions file (${JSON.stringify(magic)})`);
  at = 4;

  const clips: MotionClip[] = [];
  for (let c = u16(); c > 0; c--) {
    const slot = u16();
    const frames = u16();
    const loop = u8() === 1;
    const loopStart = u16() / MOTION_FPS;
    const bones = Array.from({ length: u8() }, u8);
    const tracks: MotionTrack[] = [];
    for (let t = u16(); t > 0; t--) {
      const bone = u8();
      const path = PATHS[u8()];
      if (!path) throw new Error("Bad motion track path");
      const count = u16();
      tracks.push({
        bone,
        path,
        times: new Float32Array(count),
        values: new Float32Array(count * (path === "rotation" ? 4 : 3)),
      });
    }
    clips.push({
      slot,
      duration: frames / MOTION_FPS,
      loop,
      loopStart,
      ...(bones.length > 0 && { bones }),
      tracks,
    });
  }
  const all = clips.flatMap((clip) => clip.tracks);

  // Key frames: deltas from the track's last key, u8 or 255 + u16.
  for (const track of all) {
    let frame = 0;
    for (let k = 0; k < track.times.length; k++) {
      const delta = u8();
      frame += delta === 255 ? u16() : delta;
      track.times[k] = frame / MOTION_FPS;
    }
  }
  // Values: s16 deltas from the track's previous key, wrapping; rotations first.
  const readValues = (track: MotionTrack) => {
    const width = track.path === "rotation" ? 4 : 3;
    const previous = new Array<number>(width).fill(0);
    for (let i = 0; i < track.values.length; i++) {
      const value = (((previous[i % width]! + u16()) & 0xffff) << 16) >> 16;
      previous[i % width] = value;
      track.values[i] = value / UNITS[track.path];
    }
  };
  for (const track of all) if (track.path === "rotation") readValues(track);
  for (const track of all) if (track.path !== "rotation") readValues(track);
  if (at !== bytes.length) throw new Error("Motions file has trailing bytes");
  return clips;
}

/** Fetches and decompresses a motions file. */
export async function fetchMotions(url: string, signal?: AbortSignal): Promise<MotionClip[]> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`Motions unavailable (${res.status})`);
  const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
  return parseMotions(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/**
 * What plays under a motion that covers only some bones (`clip.bones`): the
 * tracks of `base` (a whole-body motion, such as the idle) on every other
 * bone, so a head or tail motion shows on a moving body, as in the game,
 * rather than on the bind pose. Null for a whole-body motion.
 */
export function underneath(clip: MotionClip, base: MotionClip): MotionClip | null {
  if (!clip.bones) return null;
  const covered = new Set(clip.bones);
  return { ...base, tracks: base.tracks.filter((track) => !covered.has(track.bone)) };
}

/**
 * How far a monster turns while one of its motions plays
 * (`/models/monsters/emNN.turns.json`, written by mhfu-extract's
 * `monsters/turns.ts`): the game turns it in code, so the motion alone
 * doesn't. `yaw` is degrees added to its facing at frames 0, 2, 4, …;
 * positive turns it toward its left (+X). An aimed turn follows the target
 * (shown as it turns toward one at its side); any other is the same
 * wherever the target is.
 */
export interface MotionTurn {
  slot: number;
  aimed?: boolean;
  yaw: number[];
}

/** Fetches a monster's turns by slot; empty if it has none. */
export async function fetchTurns(
  url: string,
  signal?: AbortSignal,
): Promise<Map<number, MotionTurn>> {
  const kept = turnsFiles.get(url);
  if (kept) return kept;
  const res = await fetch(url, { signal });
  if (!res.ok) return new Map();
  const file = (await res.json()) as { turns?: MotionTurn[] };
  const turns = new Map((file.turns ?? []).map((turn) => [turn.slot, turn]));
  turnsFiles.set(url, turns);
  return turns;
}

/** The turns files read this visit, by URL, so opening a viewer again doesn't wait for one. */
const turnsFiles = new Map<string, Map<number, MotionTurn>>();

/** A monster's root bone: it only translates, carrying its walks, charges and steps. */
export const ROOT_BONE = 1;

/** Where the whole model stands and faces while a motion plays, keyed at `times` (seconds). */
export interface RootPath {
  times: Float32Array;
  /** x, y (always 0), z per key. */
  positions: Float32Array;
  /** Radians about +Y, as three.js's `rotation.y`. */
  yaw: Float32Array;
}

/** Keys a second on a root path (the game's 30 Hz ticks). */
const PATH_RATE = 30;

/** Linear sample of a 3-wide track's values at `time`. */
function sample3(track: MotionTrack, time: number): [number, number, number] {
  const { times, values } = track;
  let i = 0;
  while (i < times.length - 1 && times[i + 1]! <= time) i++;
  const j = Math.min(i + 1, times.length - 1);
  const span = times[j]! - times[i]!;
  const t = span > 0 ? Math.min(Math.max((time - times[i]!) / span, 0), 1) : 0;
  return [0, 1, 2].map(
    (c) => values[i * 3 + c]! + (values[j * 3 + c]! - values[i * 3 + c]!) * t,
  ) as [number, number, number];
}

/**
 * Moves a monster's motion the way the game does: the root bone keeps its
 * bind position across the ground (its height still moves), and the whole
 * model goes where the root bone's travel takes it instead, along the way
 * it faces as `turn` turns it. So a turning walk curves, and a charge
 * after a turn goes the new way. `bind` is the root bone's bind
 * translation.
 */
export function rootPath(
  clip: MotionClip,
  bind: readonly [number, number, number],
  turn?: MotionTurn,
): { clip: MotionClip; path: RootPath } {
  const root = clip.tracks.find((t) => t.bone === ROOT_BONE && t.path === "translation");
  const keys = Math.max(1, Math.round(clip.duration * PATH_RATE)) + 1;
  const times = new Float32Array(keys);
  const positions = new Float32Array(keys * 3);
  const yaw = new Float32Array(keys);
  const yawAt = (frame: number) => {
    const values = turn?.yaw;
    if (!values?.length) return 0;
    const at = Math.min(frame / 2, values.length - 1);
    const i = Math.floor(at);
    const j = Math.min(i + 1, values.length - 1);
    return ((values[i]! + (values[j]! - values[i]!) * (at - i)) * Math.PI) / 180;
  };
  let previous = root ? sample3(root, 0) : null;
  let x = previous ? previous[0] - bind[0] : 0;
  let z = previous ? previous[2] - bind[2] : 0;
  for (let k = 0; k < keys; k++) {
    const time = Math.min(k / PATH_RATE, clip.duration);
    const angle = yawAt(time * 60);
    if (root && previous && k > 0) {
      const now = sample3(root, time);
      const dx = now[0] - previous[0];
      const dz = now[2] - previous[2];
      // The step as the model faces now (three.js's rotation about +Y).
      x += dx * Math.cos(angle) + dz * Math.sin(angle);
      z += -dx * Math.sin(angle) + dz * Math.cos(angle);
      previous = now;
    }
    times[k] = time;
    positions[k * 3] = x;
    positions[k * 3 + 2] = z;
    yaw[k] = angle;
  }
  const pinned = clip.tracks.map((track) => {
    if (track !== root) return track;
    const values = track.values.slice();
    for (let i = 0; i < values.length; i += 3) {
      values[i] = bind[0];
      values[i + 2] = bind[2];
    }
    return { ...track, values };
  });
  return { clip: { ...clip, tracks: pinned }, path: { times, positions, yaw } };
}

/**
 * Plays motions in place: the shallowest bone with a translation track (the
 * hips) keeps its horizontal bind position, so a roll doesn't carry the
 * hunter off the turntable; its height still moves. A monster's motions
 * travel and turn instead (`rootPath`). `parentOf` gives a bone's
 * parent index, -1 for a root; `bind` its bind translation.
 */
export function inPlace(
  clip: MotionClip,
  parentOf: (bone: number) => number,
  bind: (bone: number) => [number, number, number],
): MotionClip {
  const translated = new Set(
    clip.tracks.filter((t) => t.path === "translation").map((t) => t.bone),
  );
  const hasTranslatedAncestor = (bone: number) => {
    for (let b = parentOf(bone); b >= 0; b = parentOf(b)) if (translated.has(b)) return true;
    return false;
  };
  return {
    ...clip,
    tracks: clip.tracks.map((track) => {
      if (track.path !== "translation" || hasTranslatedAncestor(track.bone)) return track;
      const [x, , z] = bind(track.bone);
      const values = track.values.slice();
      for (let i = 0; i < values.length; i += 3) {
        values[i] = x;
        values[i + 2] = z;
      }
      return { ...track, values };
    }),
  };
}
