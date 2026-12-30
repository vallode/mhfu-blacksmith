/**
 * Opens a stage's collision walls for a shortcut's mouth (`stage-mouth.ts`).
 *
 * A stage's collision is entry 5 of its pack, a package of two `HITS` files:
 * the walls and the floor. A `HITS` file is a grid of square cells, each with
 * a list of triangles ended by -1, then the triangles, 0x38 bytes each
 * (`village-chest.ts`, `area-exits.ts`). An empty cell has an end mark of its
 * own; giving every one the same mark makes the room for the new walls.
 *
 * Every wall is upright: two triangles over one line on the ground. A set of
 * walls is one flags word; a stage may have two of them, one behind the other,
 * and both are opened.
 */
import { mouthAxes, type Mouth } from "./stage-mouth.js";

const MAGIC = 0x53544948;
const TRIANGLE = 0x38;
const END = 0xffffffff;
/** The header's offsets count from here. */
const FROM = 8;
/** Walls this near the line of the tunnel are opened. */
const BEFORE = -200;
/**
 * Where the tunnel's own walls end: past where the exit takes a hunter, beside
 * the walls too (102), but before the floor under 8's cliff goes up to its top
 * (from about 150), where a monster, which no exit takes, would be put.
 */
export const TUNNEL_END = 140;
/** A new wall is listed in cells this far round it too. */
const MARGIN = 10;

type Point = [number, number];

interface Wall {
  flags: number;
  /** Its ends on the ground, in the order its first triangle has them. */
  ends: [Point, Point];
  low: number;
  high: number;
  triangles: number[];
}

export interface Hits {
  cell: [number, number];
  across: number;
  deep: number;
  /** Each cell's triangles. */
  cells: number[][];
  triangles: Buffer[];
}

export function readHits(buf: Buffer): Hits {
  if (buf.length < 0x30 || buf.readUInt32LE(0) !== MAGIC) throw new Error("not a HITS file");
  const word = (at: number) => buf.readUInt32LE(at);
  const [across, deep] = [word(0x10), word(0x14)];
  const [grid, start] = [word(0x20) + FROM, word(0x24) + FROM];
  if (start > buf.length || (buf.length - start) % TRIANGLE) throw new Error("bad HITS header");
  const count = (buf.length - start) / TRIANGLE;
  const cells = Array.from({ length: across * deep }, (_, slot) => {
    const list: number[] = [];
    for (let at = word(grid + slot * 4) + FROM; word(at) !== END; at += 4) {
      const k = word(at) / TRIANGLE;
      if (!Number.isInteger(k) || k >= count) throw new Error("a HITS cell names no triangle");
      list.push(k);
    }
    return list;
  });
  return {
    cell: [word(0x08), word(0x0c)],
    across,
    deep,
    cells,
    triangles: Array.from({ length: count }, (_, k) =>
      Buffer.from(buf.subarray(start + k * TRIANGLE, start + (k + 1) * TRIANGLE)),
    ),
  };
}

export function writeHits(hits: Hits, header: Buffer): Buffer {
  const grid = header.readUInt32LE(0x20) + FROM;
  const lists = grid + hits.cells.length * 4;
  const listed = hits.cells.reduce((n, c) => n + (c.length ? c.length + 1 : 0), 1);
  const start = lists + listed * 4;
  const out = Buffer.alloc(start + hits.triangles.length * TRIANGLE);
  header.copy(out, 0, 0, grid);
  out.writeUInt32LE(out.length, 4);
  out.writeUInt32LE(start - FROM, 0x24);
  out.writeUInt32LE(END, lists);
  let at = lists + 4;
  hits.cells.forEach((list, slot) => {
    out.writeUInt32LE((list.length ? at : lists) - FROM, grid + slot * 4);
    if (!list.length) return;
    for (const k of [...list.map((t) => t * TRIANGLE), END]) at = out.writeUInt32LE(k, at);
  });
  hits.triangles.forEach((t, k) => t.copy(out, start + k * TRIANGLE));
  return out;
}

const corner = (t: Buffer, k: number) =>
  [0, 4, 8].map((o) => t.readFloatLE(4 + k * 12 + o)) as [number, number, number];

/** The upright walls, each with its triangles. */
function wallsOf(triangles: readonly Buffer[]): Wall[] {
  const walls = new Map<string, Wall>();
  triangles.forEach((t, k) => {
    const points = [0, 1, 2].map((c) => corner(t, c));
    const ends: Point[] = [];
    for (const [x, , z] of points) {
      if (!ends.some((e) => Math.hypot(e[0] - x, e[1] - z) < 0.5)) ends.push([x, z]);
    }
    if (ends.length !== 2) return;
    const flags = t.readUInt32LE(0);
    const key = `${flags} ${ends
      .map((e) => e.map(Math.round).join())
      .sort()
      .join(" ")}`;
    const [low, high] = [
      Math.min(...points.map((p) => p[1])),
      Math.max(...points.map((p) => p[1])),
    ];
    const wall = walls.get(key);
    if (!wall) {
      walls.set(key, { flags, ends: [ends[0]!, ends[1]!], low, high, triangles: [k] });
    } else {
      wall.triangles.push(k);
      wall.low = Math.min(wall.low, low);
      wall.high = Math.max(wall.high, high);
    }
  });
  return [...walls.values()];
}

/** Two triangles over a line on the ground, facing `towards`. */
function upright(flags: number, a: Point, b: Point, low: number, high: number, towards: Point) {
  let [nx, nz] = [-(b[1] - a[1]), b[0] - a[0]];
  const length = Math.hypot(nx, nz);
  [nx, nz] = [nx / length, nz / length];
  const facing = (towards[0] - a[0]) * nx + (towards[1] - a[1]) * nz > 0;
  if (!facing) [nx, nz, a, b] = [-nx, -nz, b, a];
  const d = -(nx * a[0] + nz * a[1]);
  // Wound so that (second - first) × (third - first) is the normal, as the game's own.
  const corners = [
    [a, low, b, low, b, high],
    [a, low, b, high, a, high],
  ] as [Point, number, Point, number, Point, number][];
  return corners.map((c) => {
    const t = Buffer.alloc(TRIANGLE);
    t.writeUInt32LE(flags, 0);
    const floats = [0, 2, 4].flatMap((k) => {
      const [x, z] = c[k] as Point;
      return [x, c[k + 1] as number, z];
    });
    [...floats, nx, 0, nz, d].forEach((f, k) => t.writeFloatLE(f, 4 + k * 4));
    return t;
  });
}

/** The cells a line on the ground passes through. */
function cellsOn(hits: Hits, a: Point, b: Point): number[] {
  const found: number[] = [];
  for (let x = 0; x < hits.across; x++) {
    for (let z = 0; z < hits.deep; z++) {
      let [from, to] = [0, 1];
      for (const [axis, k] of [
        [0, x],
        [1, z],
      ] as const) {
        const size = hits.cell[axis]!;
        const [low, high] = [k * size - MARGIN, (k + 1) * size + MARGIN];
        const step = b[axis] - a[axis];
        if (Math.abs(step) < 1e-3) {
          if (a[axis] < low || a[axis] > high) to = -1;
          continue;
        }
        const [p, q] = [(low - a[axis]) / step, (high - a[axis]) / step];
        from = Math.max(from, Math.min(p, q));
        to = Math.min(to, Math.max(p, q));
      }
      if (from <= to) found.push(x * hits.deep + z);
    }
  }
  return found;
}

/**
 * Opens the walls across the mouth, `half` to either side of its middle, and
 * walls the tunnel behind them. Throws if no wall crosses it.
 */
export function openWalls(hits: Hits, mouth: Mouth, half: number): number {
  const { local, world } = mouthAxes(mouth);
  const inWall = ([x, z]: Point): Point => {
    const [s, , d] = local([x, 0, z]);
    return [s, d];
  };
  const onGround = ([s, d]: Point): Point => {
    const [x, , z] = world([s, 0, d]);
    return [x, z];
  };
  const add = (wall: Pick<Wall, "flags" | "low" | "high">, a: Point, b: Point, towards: Point) => {
    const first = hits.triangles.length;
    const made = upright(wall.flags, a, b, wall.low, wall.high, towards);
    hits.triangles.push(...made);
    for (const slot of cellsOn(hits, a, b))
      hits.cells[slot]!.push(...made.map((_, k) => first + k));
  };

  const gone = new Set<number>();
  /** By flags: how near the opened walls' cut ends are, on either side. */
  const sets = new Map<number, { wall: Wall; left: number; right: number }>();
  for (const wall of wallsOf(hits.triangles)) {
    const [a, b] = wall.ends.map(inWall) as [Point, Point];
    // The part of a → b inside the tunnel, as shares of its length.
    let [from, to] = [0, 1];
    for (const [axis, low, high] of [
      [0, -half, half],
      [1, BEFORE, TUNNEL_END],
    ] as const) {
      const step = b[axis] - a[axis];
      if (Math.abs(step) < 1e-3) {
        if (a[axis] < low || a[axis] > high) to = -1;
        continue;
      }
      const [p, q] = [(low - a[axis]) / step, (high - a[axis]) / step];
      from = Math.max(from, Math.min(p, q));
      to = Math.min(to, Math.max(p, q));
    }
    if (from >= to) continue;
    const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    // The side it faces, from its own normal.
    const t = hits.triangles[wall.triangles[0]!]!;
    const middle = onGround(at(0.5));
    const towards: Point = [
      middle[0] + t.readFloatLE(0x28) * 100,
      middle[1] + t.readFloatLE(0x30) * 100,
    ];
    wall.triangles.forEach((k) => gone.add(k));
    if (from > 0) add(wall, wall.ends[0], onGround(at(from)), towards);
    if (to < 1) add(wall, onGround(at(to)), wall.ends[1], towards);
    const set = sets.get(wall.flags) ?? { wall, left: Infinity, right: Infinity };
    for (const [s, d] of [at(from), at(to)]) {
      if (Math.abs(s + half) < 1) set.left = Math.min(set.left, d);
      if (Math.abs(s - half) < 1) set.right = Math.min(set.right, d);
    }
    sets.set(wall.flags, set);
  }
  for (const { wall, left, right } of sets.values()) {
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      throw new Error("the walls don't meet both sides of the mouth");
    }
    const inside = onGround([0, 100]);
    add(wall, onGround([-half, left]), onGround([-half, TUNNEL_END]), inside);
    add(wall, onGround([half, right]), onGround([half, TUNNEL_END]), inside);
    add(wall, onGround([-half, TUNNEL_END]), onGround([half, TUNNEL_END]), inside);
    // A rock on the ground is walled in front and at its sides. Those reach the front
    // set of cliff walls, which stops a hunter, if not always the one behind it.
    for (const { s, y, d, radius } of mouth.boulders ?? []) {
      if (y - radius > 100) continue;
      const [side, front] = [radius * 0.8, d - radius * 0.75];
      const [p, q] = [s - side, s + side];
      add(wall, onGround([p, front]), onGround([q, front]), onGround([s, front - 500]));
      add(wall, onGround([p, front]), onGround([p, d]), onGround([p - 500, d]));
      add(wall, onGround([q, front]), onGround([q, d]), onGround([q + 500, d]));
    }
  }
  if (!sets.size) throw new Error("no wall crosses the mouth");

  // The opened walls' own triangles go, and the lists with them.
  const places = new Map<number, number>();
  hits.triangles = hits.triangles.filter((_, k) => {
    if (gone.has(k)) return false;
    places.set(k, places.size);
    return true;
  });
  hits.cells = hits.cells.map((list) => list.flatMap((k) => places.get(k) ?? []));
  return sets.size;
}
