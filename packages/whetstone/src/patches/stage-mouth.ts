/**
 * Cuts a cave mouth into a stage's model (`stage/stNNN.pac` entry 0): takes
 * the wall's own triangles out of an arch, and adds a lip of rock round the
 * hole and a tunnel behind it, in the wall's own texture. Used by the
 * shortcuts (`shortcuts.ts`).
 *
 * Everything is worked out in the wall's own axes, from the middle of the
 * mouth: `s` along the wall, `y` up, `d` into the rock.
 */
import { decodeVertexType } from "mhfu-extract/src/models/ge.js";
import {
  modelPosition,
  type PmoFile,
  type PmoGroupRecord,
  type PmoVertex,
} from "mhfu-extract/src/models/pmo-write.js";

type Triple = [number, number, number];

export interface Mouth {
  /** The middle of the opening on the wall, on the ground. */
  x: number;
  y: number;
  z: number;
  /** The way into the rock, seen from above; made a unit vector. */
  into: [x: number, z: number];
  /** Half the opening's width, and its height. */
  half: number;
  height: number;
  /** The rock's shade at the lip and at each ring into the tunnel, as steps of 15 from the wall's own. */
  shades: readonly number[];
  /** Pointed at the top, as a crack in the rock is, rather than round. */
  pointed?: boolean;
  /** How far the lip stands out past the opening, against the usual 1. */
  lip?: number;
  /** How uneven the rock round it is, against the usual 1. */
  ragged?: number;
  /** Blends the lip's outer edge into the wall. */
  fade?: boolean;
  /**
   * How high the area's tall grass comes. The game lays it round the hunter as
   * a flat mat, through any rock, so it would fill the tunnel.
   */
  grass?: number;
  /** Rocks beside it. */
  boulders?: readonly Boulder[];
}

/** A rock, by its middle in the wall's axes. */
export interface Boulder {
  s: number;
  y: number;
  d: number;
  radius: number;
}

/** 16-bit positions and UVs, 4444 colours, 16-bit indices: what the stages' own walls use. */
const VERTEX_TYPE = 0x111a;
const UV_ONE = 0x8000;
/** The most a UV can be, of its mesh's scale. */
const UV_REACH = 1.99;
/** How far a pointed mouth's sides bulge. */
const POINT = 1.8;
/** Points along the arch, foot to foot. */
const ARCH = 11;
/** How far in front of the wall, and behind it, triangles are cut. */
const CUT_FROM = -90;
const CUT_TO = 520;
/** The cut's size against the opening's: its edge is hidden under the lip. */
const CUT_SCALE = 1.06;
/** Steeper than this is wall, flatter is ground, which stays. */
const GROUND_NORMAL = 0.75;
/** Where each ring lies: its size against the opening's, and its depth from the wall (or, once `deep`, from the mouth's middle). */
const RINGS = [
  { scale: 1.24, d: 25, deep: false },
  { scale: 1.13, d: -50, deep: false },
  { scale: 1, d: -15, deep: false },
  { scale: 0.96, d: 170, deep: true },
  { scale: 0.88, d: 330, deep: true },
  { scale: 0.78, d: 500, deep: true },
] as const;

/** The ring at the mouth's corner: the lip up to it, the tunnel from it. */
const MOUTH_RING = 2;

/**
 * Where the cover over the grass in the tunnel starts: the exit takes a hunter
 * away just before, so none is seen behind it. The game draws nothing of the
 * stage with an alpha below 8 of 15.
 */
const GRASS_FROM = 60;
const COVER = 8;

/** The arch's feet go this far under the ground. */
const FOOT = -30;
/** Corners across the tunnel's floor. */
const FLOOR = [-1, 0.1, 1] as const;
/** The wall at the tunnel's end: its corners across and up, and how much larger than the last ring it is. */
const END = 3;
const END_SCALE = 1.15;

/** A rock's corners, before they're made uneven: 1 from the middle, about 1.05 apart. */
const ICOSAHEDRON: readonly Triple[] = [-1, 1].flatMap((a) =>
  [-1.618, 1.618].flatMap((b) =>
    [
      [0, a, b],
      [a, b, 0],
      [b, 0, a],
    ].map((p) => p.map((q) => q / 1.902) as Triple),
  ),
);

const cross = (a: Triple, b: Triple): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const minus = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** The wall's axes round a mouth. */
export function mouthAxes(mouth: Pick<Mouth, "x" | "y" | "z" | "into">) {
  const length = Math.hypot(...mouth.into);
  const [nx, nz] = [mouth.into[0] / length, mouth.into[1] / length];
  return {
    local: ([x, y, z]: Triple): Triple => {
      const [dx, dz] = [x - mouth.x, z - mouth.z];
      return [-dx * nz + dz * nx, y - mouth.y, dx * nx + dz * nz];
    },
    world: ([s, y, d]: Triple): Triple => [
      mouth.x - s * nz + d * nx,
      mouth.y + y,
      mouth.z + s * nx + d * nz,
    ],
  };
}

/** The arch's outline from foot to foot, in (s, y). */
function arch(mouth: Mouth, scale: number): [number, number][] {
  return Array.from({ length: ARCH }, (_, k) => {
    if (mouth.pointed) {
      const along = 1 - (2 * k) / (ARCH - 1);
      const up = 1 - Math.abs(along);
      return [Math.sign(along) * (1 - up ** POINT) * mouth.half * scale, up * mouth.height * scale];
    }
    const angle = (Math.PI * k) / (ARCH - 1);
    const [c, s] = [Math.cos(angle), Math.max(0, Math.sin(angle))];
    return [
      Math.sign(c) * Math.abs(c) ** 0.75 * mouth.half * scale,
      s ** 0.8 * mouth.height * scale,
    ];
  });
}

/** The same roughness every time, between -1 and 1. */
function rough(k: number, ring: number): number {
  const x = Math.sin(k * 127.1 + ring * 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

interface Corner {
  at: Triple;
  vertex: PmoVertex;
}

function between(a: Corner, b: Corner, t: number): Corner {
  const mix = (p: number, q: number) => p + (q - p) * t;
  const mixAll = <T extends number[]>(p: T, q: T) => p.map((v, k) => mix(v, q[k]!)) as T;
  const vertex: PmoVertex = {
    position: mixAll(a.vertex.position, b.vertex.position).map(Math.round) as Triple,
    uv: mixAll(a.vertex.uv!, b.vertex.uv!).map(Math.round) as [number, number],
  };
  if (a.vertex.color !== undefined) {
    vertex.color = [0, 4, 8, 12].reduce(
      (c, bit) =>
        c | (Math.round(mix((a.vertex.color! >> bit) & 15, (b.vertex.color! >> bit) & 15)) << bit),
      0,
    );
  }
  return { at: mixAll(a.at, b.at), vertex };
}

/** What of a triangle lies outside a convex outline (counter-clockwise in s, y), as polygons. */
function outside(triangle: Corner[], outline: readonly [number, number][]): Corner[][] {
  const pieces: Corner[][] = [];
  let rest = triangle;
  for (let e = 0; e < outline.length && rest.length > 2; e++) {
    const [a, b] = [outline[e]!, outline[(e + 1) % outline.length]!];
    const side = ({ at }: Corner) =>
      (b[0] - a[0]) * (at[1] - a[1]) - (b[1] - a[1]) * (at[0] - a[0]);
    const inner: Corner[] = [];
    const outer: Corner[] = [];
    rest.forEach((from, k) => {
      const to = rest[(k + 1) % rest.length]!;
      const [p, q] = [side(from), side(to)];
      (p >= 0 ? inner : outer).push(from);
      if (p >= 0 !== q >= 0) {
        const cut = between(from, to, p / (p - q));
        inner.push(cut);
        outer.push(cut);
      }
    });
    if (outer.length > 2) pieces.push(outer);
    rest = inner;
  }
  // Nothing of it was inside: the caller keeps the triangle as it is.
  return rest.length > 2 ? pieces : [triangle];
}

/** A primitive's triangles as places in its indices, wound as the game draws them. */
function trianglesOf(type: number, count: number): Triple[] {
  if (type === 3) {
    return Array.from({ length: Math.floor(count / 3) }, (_, k) => [k * 3, k * 3 + 1, k * 3 + 2]);
  }
  if (type === 4) {
    return Array.from({ length: Math.max(0, count - 2) }, (_, k) =>
      k % 2 ? [k + 1, k, k + 2] : [k, k + 1, k + 2],
    );
  }
  throw new Error(`a wall drawn with primitive ${type}`);
}

/** Cuts the arch out of one vertex group; how many triangles it touched. */
function cutGroup(
  file: PmoFile,
  group: PmoGroupRecord,
  local: (p: Triple) => Triple,
  outline: readonly [number, number][],
): number {
  const at = group.vertices.map((v) => local(modelPosition(file, group, v)));
  const [left, right] = [
    Math.min(...outline.map((p) => p[0])),
    Math.max(...outline.map((p) => p[0])),
  ];
  const top = Math.max(...outline.map((p) => p[1]));
  let touched = 0;
  let next = 0;
  const indices: number[] = [];
  const limit = decodeVertexType(group.vertexType).indexSize === 1 ? 0x100 : 0x10000;
  for (const face of group.faces) {
    const prims: typeof face.prims = [];
    const pieces: number[] = [];
    for (const { type, count } of face.prims) {
      const own = group.indices.slice(next, next + count);
      next += count;
      const kept = trianglesOf(type, count).map((places) => {
        const ids = places.map((p) => own[p]!) as Triple;
        if (new Set(ids).size < 3) return true;
        const p = ids.map((i) => at[i]!) as [Triple, Triple, Triple];
        if (
          Math.max(...p.map((q) => q[0])) <= left ||
          Math.min(...p.map((q) => q[0])) >= right ||
          Math.min(...p.map((q) => q[1])) >= top ||
          Math.max(...p.map((q) => q[2])) < CUT_FROM ||
          Math.min(...p.map((q) => q[2])) > CUT_TO
        ) {
          return true;
        }
        const n = cross(minus(p[1], p[0]), minus(p[2], p[0]));
        if (Math.abs(n[1]) > GROUND_NORMAL * Math.hypot(...n)) return true;
        const corners = ids.map((i) => ({ at: at[i]!, vertex: group.vertices[i]! }));
        const left_ = outside(corners, outline);
        if (left_[0] === corners) return true;
        touched++;
        for (const piece of left_) {
          const first = group.vertices.length;
          group.vertices.push(...piece.map((c) => c.vertex));
          for (let k = 1; k + 1 < piece.length; k++) pieces.push(first, first + k, first + k + 1);
        }
        return false;
      });
      if (kept.every(Boolean)) {
        indices.push(...own);
        prims.push({ type, count });
        continue;
      }
      // What's left of a strip, run by run; one that starts on an odd triangle repeats its first index.
      for (let k = 0; k < kept.length; k++) {
        if (!kept[k]) continue;
        let end = k;
        while (kept[end + 1]) end++;
        const run =
          type === 4
            ? [...(k % 2 ? [own[k]!] : []), ...own.slice(k, end + 3)]
            : own.slice(k * 3, end * 3 + 3);
        indices.push(...run);
        prims.push({ type, count: run.length });
        k = end;
      }
    }
    if (pieces.length) {
      indices.push(...pieces);
      prims.push({ type: 3, count: pieces.length });
    }
    face.prims = prims;
  }
  group.indices = indices;
  if (touched) dropUnused(group);
  if (group.vertices.length > limit) throw new Error("the cut wall has too many vertices");
  return touched;
}

/** Leaves out vertices no index names, and shares equal ones. */
function dropUnused(group: PmoGroupRecord): void {
  const places = new Map<string, number>();
  const vertices: PmoVertex[] = [];
  group.indices = group.indices.map((i) => {
    const key = JSON.stringify(group.vertices[i]);
    let place = places.get(key);
    if (place === undefined) {
      place = vertices.push(group.vertices[i]!) - 1;
      places.set(key, place);
    }
    return place;
  });
  group.vertices = vertices;
}

/** How deep the wall is at (s, y): the nearest triangle there, or null. */
function wallDepth(
  walls: readonly [Triple, Triple, Triple][],
  s: number,
  y: number,
): number | null {
  let best: number | null = null;
  for (const [a, b, c] of walls) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1) continue;
    const u = ((s - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area;
    const v = ((b[0] - a[0]) * (y - a[1]) - (s - a[0]) * (b[1] - a[1])) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const d = a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v;
    if (d > CUT_FROM && d < CUT_TO && (best === null || d < best)) best = d;
  }
  return best;
}

/** The highest near-level ground a little into the wall, in front of the mouth's middle. */
function groundAt(walls: readonly [Triple, Triple, Triple][], d: number): number {
  let best = -Infinity;
  for (const [a, b, c] of walls) {
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    // A cliff's foot can be over it.
    if (Math.abs(area) < GROUND_NORMAL * Math.hypot(...cross(minus(b, a), minus(c, a)))) continue;
    if (Math.abs(area) < 1) continue;
    const u = (-a[0] * (c[2] - a[2]) - (c[0] - a[0]) * (d - a[2])) / area;
    const v = ((b[0] - a[0]) * (d - a[2]) + a[0] * (b[2] - a[2])) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const y = a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v;
    if (Math.abs(y) < 60 && y > best) best = y;
  }
  return Number.isFinite(best) ? best : 0;
}

/** A triangle of the model, with what it's drawn in. */
interface Face {
  mesh: number;
  group: number;
  at: [Triple, Triple, Triple];
  vertices: [PmoVertex, PmoVertex, PmoVertex];
}

/** The wall's look where the mouth goes: what most of it is drawn in, how its texture lies, and its shade. */
function wallLook(file: PmoFile, faces: readonly Face[], mouth: Mouth) {
  const reach = mouth.half * 1.3;
  const found = new Map<string, { area: number; faces: { face: Face; area: number }[] }>();
  for (const face of faces) {
    const [a, b, c] = face.at;
    const n = cross(minus(b, a), minus(c, a));
    const size = Math.hypot(...n);
    const middle = [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3) as Triple;
    if (size < 1 || Math.abs(n[1]) > GROUND_NORMAL * size) continue;
    if (Math.max(a[0], b[0], c[0]) < -reach || Math.min(a[0], b[0], c[0]) > reach) continue;
    if (Math.min(a[1], b[1], c[1]) > mouth.height * 1.2) continue;
    if (middle[2] < CUT_FROM || middle[2] > CUT_TO || !face.vertices[0].uv) continue;
    const key = `${face.mesh} ${face.group}`;
    const own = found.get(key) ?? { area: 0, faces: [] };
    own.area += size / 2;
    own.faces.push({ face, area: size / 2 });
    found.set(key, own);
  }
  const most = [...found.values()].sort((p, q) => q.area - p.area)[0];
  if (!most) throw new Error("no wall was where its mouth goes");
  const { mesh, group } = most.faces[0]!.face;
  const { uvScale } = file.meshes[mesh]!;
  const uvOf = (v: PmoVertex) => v.uv!.map((q, k) => (q / UV_ONE) * uvScale[k]!);

  // How the texture lies, as the plane that fits the wall's UVs best over (s, y).
  // Its slopes are the triangles' middle ones, as a seam between two of them throws a fit off.
  const slopes = most.faces.flatMap(({ face, area }) => {
    const [a, b, c] = face.at;
    const [p, q, t] = face.vertices.map(uvOf) as [number[], number[], number[]];
    const flat = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(flat) < area * 0.6) return [];
    const slope = [0, 1].map((k) => {
      const [f, g] = [q[k]! - p[k]!, t[k]! - p[k]!];
      return [
        (f * (c[1] - a[1]) - g * (b[1] - a[1])) / flat,
        (g * (b[0] - a[0]) - f * (c[0] - a[0])) / flat,
      ];
    });
    return [{ slope, area, a, p }];
  });
  if (!slopes.length) throw new Error("the wall there faces another way");
  const middleOf = (values: { value: number; area: number }[]) => {
    const sorted = values.sort((p, q) => p.value - q.value);
    let left = sorted.reduce((n, v) => n + v.area, 0) / 2;
    return sorted.find((v) => (left -= v.area) <= 0)?.value ?? 0;
  };
  const plane = [0, 1].map((k) => {
    const [bys, byy] = [0, 1].map((e) =>
      middleOf(slopes.map(({ slope, area }) => ({ value: slope[k]![e]!, area }))),
    ) as [number, number];
    // Whole turns of the texture are the same place in it.
    const first = slopes[0]!;
    const base = first.p[k]! - bys * first.a[0] - byy * first.a[1];
    const start = middleOf(
      slopes.map(({ a, p, area }) => {
        const own = p[k]! - bys * a[0] - byy * a[1];
        return { value: own - Math.round(own - base), area };
      }),
    );
    return [bys, byy, start] as const;
  }) as [readonly [number, number, number], readonly [number, number, number]];

  const colors = most.faces.flatMap(({ face, area }) =>
    face.vertices.map((v) => ({ color: v.color ?? 0xffff, area })),
  );
  const total = colors.reduce((n, c) => n + c.area, 0);
  return {
    mesh,
    slot: file.meshes[mesh]!.groups[group]!.slot,
    uv: (at: number, y: number): [number, number] =>
      plane.map(([bys, byy, start]) => start + bys * at + byy * y) as [number, number],
    shade: [0, 4, 8].map(
      (bit) => colors.reduce((n, c) => n + ((c.color >> bit) & 15) * c.area, 0) / total,
    ) as Triple,
  };
}

/** Cuts the mouth into the model, in place, and returns how many triangles it cut and added. */
export function cutMouth(file: PmoFile, mouth: Mouth): { cut: number; added: number } {
  const { local, world } = mouthAxes(mouth);
  const outline = arch(mouth, CUT_SCALE);
  outline.push([outline.at(-1)![0], -80], [outline[0]![0], -80]);

  // The wall as it was, for the lip to lie on.
  const all: Face[] = [];
  for (const [m, { groups }] of file.meshes.entries()) {
    for (const [g, group] of groups.entries()) {
      const at = group.vertices.map((v) => local(modelPosition(file, group, v)));
      let next = 0;
      for (const { prims } of group.faces) {
        for (const { type, count } of prims) {
          if (type === 3 || type === 4) {
            for (const t of trianglesOf(type, count)) {
              const ids = t.map((p) => group.indices[next + p]!);
              all.push({
                mesh: m,
                group: g,
                at: ids.map((i) => at[i]!) as Face["at"],
                vertices: ids.map((i) => group.vertices[i]!) as Face["vertices"],
              });
            }
          }
          next += count;
        }
      }
    }
  }
  const walls = all.map((face) => face.at);
  const look = wallLook(file, all, mouth);
  const near = walls.filter(
    (t) =>
      Math.min(...t.map((p) => p[0])) < mouth.half * 4 &&
      Math.max(...t.map((p) => p[0])) > -mouth.half * 4 &&
      Math.min(...t.map((p) => p[2])) < CUT_TO * 2 &&
      Math.max(...t.map((p) => p[2])) > -CUT_TO * 2,
  );

  let cut = 0;
  for (const mesh of file.meshes) {
    for (const group of mesh.groups) cut += cutGroup(file, group, local, outline);
  }

  const mesh = file.meshes[look.mesh]!;
  const { slot } = look;
  const vertices: PmoVertex[] = [];
  const indices: number[] = [];
  /** Triangles over rows of corners. Which way the rows go is which side the game shows. */
  const grid = (ids: readonly number[], across: number) => {
    for (let k = 0; k + across < ids.length; k++) {
      if (k % across === across - 1) continue;
      const [a, b, c, e] = [ids[k]!, ids[k + 1]!, ids[k + across]!, ids[k + across + 1]!];
      indices.push(a, b, c, c, b, e);
    }
  };

  /**
   * A surface in the wall's own texture, each corner where the wall has it at
   * `over`, in (s, y). Each surface has the whole turns of it that fit in a UV;
   * more than that is drawn closer.
   */
  const surface = (
    points: { at: Triple; over: [number, number]; shade: number; alpha?: number }[],
  ) => {
    const uvs = points.map(({ over }) => look.uv(...over));
    const fits = [0, 1].map((k) => {
      const own = uvs.map((uv) => uv[k]!);
      const low = Math.floor(Math.min(...own));
      const room = UV_REACH * mesh.uvScale[k]!;
      return { low, by: Math.min(1, room / (Math.max(...own) - low)) };
    });
    return points.map(({ at, shade, alpha = 15 }, i) => {
      const color = look.shade.reduce(
        (c, own, k) => c | (Math.max(0, Math.min(15, Math.round(own + shade))) << (k * 4)),
        alpha << 12,
      );
      vertices.push({
        position: world(at).map((q, k) => Math.round((q / file.scale[k]!) * 0x7fff)) as Triple,
        uv: fits.map(({ low, by }, k) =>
          Math.round((((uvs[i]![k]! - low) * by) / mesh.uvScale[k]!) * UV_ONE),
        ) as [number, number],
        color,
      });
      return vertices.length - 1;
    });
  };

  const { lip = 1, ragged = 1, fade = false } = mouth;
  const scaleOf = (r: number) => (r < 2 ? 1 + (RINGS[r]!.scale - 1) * lip : RINGS[r]!.scale);
  const rings = RINGS.map((ring, r) =>
    arch(mouth, scaleOf(r)).map(([across, y], k) => {
      const inner = k > 0 && k < ARCH - 1;
      let bump = inner && r > 0 ? rough(k, r) * 14 * ragged : 0;
      // The hole's edge has to stay under the part of the lip that's solid.
      if (fade && r === 1) bump = Math.abs(bump) * 0.6;
      // The ground is drawn after the lip and wouldn't show through one that
      // fades, so its see-through part narrows to nothing at its feet.
      const s = fade && r === 0 && !inner ? (across * scaleOf(1)) / scaleOf(0) : across;
      const [ps, py] = [s * (1 + bump / mouth.half), y + (inner ? bump * 0.6 : FOOT)];
      const depth = ring.deep ? 0 : (wallDepth(near, ps, Math.max(12, py)) ?? 0);
      // A lip that fades starts just over the wall; one that doesn't, inside it.
      const from = fade && r === 0 && inner ? -6 : ring.d;
      const at: Triple = [ps, py, depth + from + bump];
      return {
        at,
        shade: mouth.shades[r]! + rough(k, r + 9) * 0.5,
        alpha: fade && r === 0 && inner ? 0 : 15,
      };
    }),
  );
  /** How far each corner of `along` is from the first, over the rock. */
  const lengths = (along: readonly Triple[]) => {
    let gone = 0;
    return along.map((at, k) => (gone += k ? Math.hypot(...minus(at, along[k - 1]!)) : 0));
  };
  // The texture goes on from the wall over the lip, towards the mouth's middle.
  // The tunnel's own lies along it: its seam is at the mouth's corner, where rock turns anyway.
  const middle = mouth.height * 0.35;
  const face = rings.slice(0, MOUTH_RING + 1);
  const columns = rings[0]!.map((_, k) => ({
    out: lengths(face.map((ring) => ring[k]!.at)),
    into: lengths(rings.slice(MOUTH_RING).map((ring) => ring[k]!.at)),
  }));
  const round = lengths(rings[MOUTH_RING]!.map(({ at }) => at));
  const [lipIds, tunnelIds] = [
    surface(
      face.flatMap((ring, r) =>
        ring.map((corner, k) => {
          const [across, up] = [rings[0]![k]!.at[0], rings[0]![k]!.at[1] - middle];
          const part = 1 - columns[k]!.out[r]! / Math.hypot(across, up);
          return { ...corner, over: [across * part, middle + up * part] as [number, number] };
        }),
      ),
    ),
    surface(
      rings
        .slice(MOUTH_RING)
        .flatMap((ring, r) =>
          ring.map((corner, k) => ({ ...corner, over: [round[k]!, columns[k]!.into[r]!] })),
        ),
    ),
  ];
  // Both are wound one way, from the lip's foot to the tunnel's end.
  grid(lipIds.slice(ARCH), ARCH);
  grid(tunnelIds, ARCH);

  // The floor comes up through the ground just inside the mouth, unevenly.
  const ground = groundAt(walls, 60);
  const floor = surface(
    rings.slice(MOUTH_RING).flatMap((ring, r) =>
      FLOOR.map((across, k) => {
        const [a, b] = [ring.at(-1)!.at, ring[0]!.at];
        const part = (across + 1) / 2;
        const [s, d] = [a[0] + (b[0] - a[0]) * part, a[2] + (b[2] - a[2]) * part];
        const y = ground + (r ? 5 + rough(k, r + 30) * 3 : -5);
        return { at: [s, y, d] as Triple, over: [s, d], shade: mouth.shades[MOUTH_RING + r]! };
      }),
    ),
  );
  grid(floor, FLOOR.length);

  // The end is a rough wall behind the last ring, so its edges are out of sight.
  const last = RINGS.at(-1)!;
  grid(
    surface(
      Array.from({ length: END * END }, (_, i) => {
        const [k, up] = [i % END, Math.floor(i / END)];
        const s = ((k / (END - 1)) * 2 - 1) * mouth.half * last.scale * END_SCALE;
        const y = ground - 10 + (up / (END - 1)) * mouth.height * last.scale * END_SCALE;
        const inside = k === 1 && up === 1;
        const d = last.d - 15 + (inside ? 60 : 0);
        return { at: [s, y, d] as Triple, over: [s, y], shade: mouth.shades.at(-1)! };
      }),
    ),
    END,
  );

  mouth.boulders?.forEach(({ s, y, d, radius }, b) => {
    const points = ICOSAHEDRON.map((p, k): Triple => {
      const reach = radius * (1 + rough(k, b + 40) * 0.22);
      return [s + p[0] * reach, y + p[1] * reach * 0.85, d + p[2] * reach];
    });
    /** Where the wall's texture lies on it: spread from the side a hunter sees, so it's drawn out only at the back. */
    const spread = (p: Triple): [number, number] => {
      const n = minus(p, [s, y, d]);
      const [across, up] = [n[0], n[1] * 0.85 + n[2] * 0.53];
      const away = Math.hypot(across, up) || 1;
      const angle = Math.atan2(away, n[1] * 0.53 - n[2] * 0.85);
      return [s + (across / away) * angle * radius, y + (up / away) * angle * radius];
    };
    const faces: Triple[] = [];
    ICOSAHEDRON.forEach((_, a) => {
      for (let e = a + 1; e < points.length; e++) {
        for (let c = e + 1; c < points.length; c++) {
          const sides = [
            [a, e],
            [e, c],
            [a, c],
          ].every(([p, q]) => Math.hypot(...minus(ICOSAHEDRON[p!]!, ICOSAHEDRON[q!]!)) < 1.1);
          // What's under the ground is left out.
          if (!sides || Math.max(...[a, e, c].map((i) => points[i]![1])) < ground - 5) continue;
          const n = cross(minus(points[e]!, points[a]!), minus(points[c]!, points[a]!));
          const out = minus(points[a]!, [s, y, d]);
          // The wall's axes are left-handed, so what's seen from outside points in here.
          const inward = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
          faces.push(inward ? [a, e, c] : [a, c, e]);
        }
      }
    });
    const used = [...new Set(faces.flat())];
    const ids = surface(
      used.map((k) => ({
        at: points[k]!,
        over: spread(points[k]!),
        shade: mouth.shades[0]! + ICOSAHEDRON[k]![1] * 1.2,
      })),
    );
    indices.push(...faces.flat().map((k) => ids[used.indexOf(k)]!));
  });

  // The grass is drawn after the rock: a cover over it, which looks like shade but is
  // nearer, keeps it out of what's behind.
  if (mouth.grass) {
    const [front, back] = [GRASS_FROM, RINGS.at(-1)!.d];
    const top = mouth.grass;
    grid(
      surface(
        [
          [FOOT, front],
          [top, front],
          [top, back],
        ].flatMap(([y, d]) =>
          [-1, 1].map((side) => ({
            at: [side * mouth.half * 1.04, y!, d!] as Triple,
            over: [0, 0] as [number, number],
            shade: mouth.shades[MOUTH_RING + 1]!,
            alpha: COVER,
          })),
        ),
      ),
      2,
    );
  }

  // Last, over all it lets through.
  grid(lipIds.slice(0, ARCH * 2), ARCH);

  mesh.groups.push({
    slot,
    bones: [],
    vertexType: VERTEX_TYPE,
    faces: [{ clockwise: false, prims: [{ type: 3, count: indices.length }] }],
    vertices,
    indices,
  });
  return { cut, added: indices.length / 3 };
}
