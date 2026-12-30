import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { loadFileList } from "mhfu-extract/src/container/filelist.js";
import { isPac, readPac } from "mhfu-extract/src/models/pac.js";
import { readPmo } from "mhfu-extract/src/models/pmo.js";
import { modelPosition, parsePmo } from "mhfu-extract/src/models/pmo-write.js";
import { openDiscImage } from "mhfu-extract/src/container/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import { readExitZones } from "../src/patches/area-exits.js";
import { drawPath, type MapPath } from "../src/patches/map-path.js";
import { hiLo } from "../src/patches/mips.js";
import { carve, ZONE_DEPTH, ZONE_RADIUS } from "../src/patches/shortcut-ends.js";
import { addZone, patchShortcuts, SHORTCUTS } from "../src/patches/shortcuts.js";
import {
  openWalls,
  readHits,
  TUNNEL_END,
  writeHits,
  type Hits,
} from "../src/patches/stage-hits.js";
import { mouthAxes, type Mouth } from "../src/patches/stage-mouth.js";
import { buildFixtureDisc, patchInMemory } from "./fixtures.js";
import { readOptions, shortcutOf } from "../scripts/shortcuts/options.js";
import { realDisc } from "./real-discs.js";

const BASE = 0x09d63000;
const LIST = 0x280;
const ZONE = 0x34;

/**
 * A stage's overlay with two exits, its info after them and its static
 * constructor at 0x500, the code before the list ending at `code`.
 */
function overlay({ code = 0x26c, lastFacing = 0, slack = true, last = 0x27bd0010 } = {}): Buffer {
  const b = Buffer.alloc(0x800);
  b.writeUInt32LE(0x336f574d, 0);
  b.writeUInt32LE(BASE, 8);
  b.writeUInt32LE(0x230, 0xc);
  b.writeUInt32LE(0x310, 0x10);
  b.writeUInt32LE(BASE + 0x540, 0x18);
  b.writeUInt32LE(BASE + 0x500, 0x540);
  [0x3c0209d6, 0x03e00008, 0x244232e8].forEach((w, k) => b.writeUInt32LE(w, 0x190 + k * 4));
  b.fill(0x11, 0x1a0, code);
  b.writeUInt32LE(last, code);
  [154, 159].forEach((dest, k) => {
    b.writeUInt16LE(dest, LIST + k * ZONE);
    b.writeFloatLE(1000 * (k + 1), LIST + k * ZONE + 4);
    b.writeFloatLE(400, LIST + k * ZONE + 0x10);
  });
  b.writeUInt32LE(lastFacing, LIST + ZONE + 0x30);
  b.writeUInt32LE(BASE + LIST, 0x2e8 + 0x30);
  b[0x2e8 + 0x3d] = 2;
  if (!slack) b.fill(1, 0x480, 0x500);
  return b;
}

const newZone = () => {
  const z = Buffer.alloc(ZONE);
  z.writeUInt16LE(156, 0);
  z.writeUInt32LE(0x4000, 0x30);
  return z;
};
const exitsOf = (b: Buffer | string) => {
  assert.ok(typeof b !== "string", String(b));
  return readExitZones(parseOvl(b)).map((z) => z.dest);
};

test("another exit goes back over the zeros before the list", () => {
  const made = addZone(overlay({ code: 0x24c }), newZone());
  assert.deepEqual(exitsOf(made), [156, 154, 159]);
});

test("or takes the info's place, which moves", () => {
  // Too few zeros, a delay slot (of jr, j, beq) among them, or a last facing that the info can't share.
  for (const from of [
    overlay(),
    ...[0x03e00008, 0x0a200000, 0x10400004].map((last) => overlay({ code: 0x24c, last })),
    overlay({ code: 0x24c, lastFacing: 0xc000 }),
  ]) {
    assert.deepEqual(exitsOf(addZone(from, newZone())), [154, 159, 156]);
  }
});

test("the info moves whole, with the count at its end", () => {
  const from = overlay();
  from[0x2e8 + 0x40] = 2;
  const made = addZone(from, newZone());
  assert.ok(typeof made !== "string", String(made));
  const moved = hiLo(made.readUInt32LE(0x190), made.readUInt32LE(0x198)) - BASE;
  assert.notEqual(moved, 0x2e8);
  assert.equal(made[moved + 0x3d], 3);
  assert.equal(made[moved + 0x40], 2);
});

test("an overlay with no room, or with no exits to read, is left alone", () => {
  assert.match(String(addZone(overlay({ slack: false }), newZone())), /no room/);
  assert.match(
    String(addZone(Buffer.concat([overlay().subarray(0, 0x190), Buffer.alloc(0x670)]), newZone())),
    /can't be read/,
  );
});

const mouth: Mouth = {
  x: 1000,
  y: 0,
  z: 1000,
  into: [1, 0],
  half: 200,
  height: 300,
  shades: [],
};

/** One wall along x = 1000, seen from the west, in a grid of 4 × 4. */
function wall(from = 100, to = 1900, x = 1000): { hits: Hits; header: Buffer } {
  const tri = (points: number[]) => {
    const t = Buffer.alloc(0x38);
    [...points, -1, 0, 0, x].forEach((f, k) => t.writeFloatLE(f, 4 + k * 4));
    return t;
  };
  const cells = Array.from({ length: 16 }, () => [] as number[]);
  for (let z = 0; z < 4; z++) cells[2 * 4 + z] = [0, 1];
  const header = Buffer.alloc(0x28);
  header.writeUInt32LE(0x53544948, 0);
  [500, 500, 4, 4].forEach((v, k) => header.writeUInt32LE(v, 8 + k * 4));
  header.writeUInt32LE(0x20, 0x20);
  return {
    hits: {
      cell: [500, 500],
      across: 4,
      deep: 4,
      cells,
      triangles: [
        tri([x, 0, from, x, 0, to, x, 900, to]),
        tri([x, 0, from, x, 900, to, x, 900, from]),
      ],
    },
    header,
  };
}

const lines = (hits: Hits) =>
  new Set(
    hits.triangles.map((t) =>
      [
        ...new Set(
          [0, 1, 2].map(
            (k) =>
              `${Math.round(t.readFloatLE(4 + k * 12))},${Math.round(t.readFloatLE(12 + k * 12))}`,
          ),
        ),
      ]
        .sort()
        .join(" "),
    ),
  );

test("a wall opens at the mouth, and the tunnel behind it is walled", () => {
  const { hits, header } = wall();
  assert.equal(openWalls(hits, mouth, 200), 1);
  const deep = 1000 + TUNNEL_END;
  assert.deepEqual(
    lines(hits),
    new Set([
      "1000,100 1000,800",
      "1000,1200 1000,1900",
      `1000,800 ${deep},800`,
      `1000,1200 ${deep},1200`,
      `${deep},1200 ${deep},800`,
    ]),
  );
  // Every normal is the triangle's own, and points at where hunters are.
  for (const t of hits.triangles) {
    const f = Array.from({ length: 13 }, (_, k) => t.readFloatLE(4 + k * 4));
    const [u, v] = [3, 6].map((o) => [0, 1, 2].map((k) => f[o + k]! - f[k]!)) as [
      number[],
      number[],
    ];
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, 0, u[0]! * v[1]! - u[1]! * v[0]!];
    assert.ok(n[0]! * f[9]! + n[2]! * f[11]! > 0, "wound as its normal says");
    const at = (x: number, z: number) => f[9]! * x + f[11]! * z + f[12]!;
    assert.ok(at(f[0]! > 1001 || f[3]! > 1001 || f[6]! > 1001 ? 1100 : 500, 1000) > 0);
  }
  const again = readHits(writeHits(hits, header));
  assert.deepEqual(again.cells, hits.cells);
  assert.deepEqual(again.triangles, hits.triangles);
});

test("a rock on the ground beside the mouth is walled, one up the cliff isn't", () => {
  const plain = wall().hits;
  openWalls(plain, mouth, 200);
  const rock = { s: 400, y: 40, d: 0, radius: 100 };
  const { hits } = wall();
  openWalls(hits, { ...mouth, boulders: [rock, { ...rock, s: -400, y: 500 }] }, 200);
  const added = [...lines(hits)].filter((l) => !lines(plain).has(l));
  assert.deepEqual(added.length, 3);
  assert.ok(added.every((l) => l.split(" ").every((p) => Number(p.split(",")[1]) > 1300)));
});

test("a mouth no wall crosses, or one that ends inside it, is refused", () => {
  assert.throws(() => openWalls(wall(100, 700).hits, mouth, 200), /no wall crosses/);
  assert.throws(() => openWalls(wall(100, 1900, 1900).hits, mouth, 200), /no wall crosses/);
  assert.throws(() => openWalls(wall(100, 1000).hits, mouth, 200), /both sides/);
});

test("a mouth wider than its exit is refused", () => {
  assert.match(String(carve(Buffer.alloc(0), { ...mouth, half: 280 })), /its exit doesn't reach/);
});

test("a file that isn't a collision grid is refused", () => {
  assert.throws(() => readHits(Buffer.alloc(0x40)), /not a HITS/);
});

/** A 32 × 16 map: empty, but for one pixel of each colour and a path down x = 14 to 17. */
function map(): { file: Buffer; at: (x: number, y: number) => number } {
  const [w, h] = [32, 16];
  const file = Buffer.alloc(16 + 32 + w * h + 16 + 1024);
  file.write(".TMH0.14", 0, "latin1");
  file.writeUInt32LE(1, 8);
  file.writeUInt32LE(file.length - 16, 16);
  file.writeUInt32LE(1, 28);
  [16 + w * h, 0, 5].forEach((v, k) => file.writeUInt32LE(v, 32 + k * 4));
  file.writeUInt16LE(w, 44);
  file.writeUInt16LE(h, 46);
  const palette = 48 + w * h;
  [1040, 0, 3, 256].forEach((v, k) => file.writeUInt32LE(v, palette + k * 4));
  [1, 2, 3, 4, 5].forEach((c, k) => (file[48 + 31 + (k + 1) * w] = c));
  for (let y = 0; y < h; y++) for (let x = 14; x < 18; x++) file[48 + y * w + x] = 9;
  return { file, at: (x, y) => file[48 + y * w + x]! };
}
const path: MapPath = {
  texture: "map",
  edge: [31, 1],
  from: { dark: [31, 2], light: [31, 3] },
  to: { dark: [31, 4], light: [31, 5] },
  corners: [
    [4, 4],
    [4, 8],
    [24, 8],
  ],
  turns: 14,
  under: [14, 17],
};

test("a path is drawn on the map, under the one it crosses", () => {
  const { file, at } = map();
  assert.equal(drawPath(file, path), null);
  assert.ok([2, 3].includes(at(4, 5)) && [2, 3].includes(at(10, 8)));
  assert.ok([4, 5].includes(at(20, 8)));
  assert.equal(at(3, 5), 1);
  assert.equal(at(10, 10), 1);
  for (let y = 0; y < 16; y++) for (let x = 14; x < 18; x++) assert.equal(at(x, y), 9);
  assert.match(String(drawPath(Buffer.alloc(100), path)), /isn't an indexed/);
});

test("a disc without the files is left as it was, and the log says why", async () => {
  const image = patchInMemory(buildFixtureDisc());
  const game = await loadGame(image.source, image.iso);
  const report = patchShortcuts(game, new Edits(game));
  for (const { text } of report.lines) assert.match(text, /^not applied \(/);
  // As `pnpm check:discs` looks for it.
  assert.match(report.summary!, /: not applied \(/);
});

type Point = [number, number, number];
const point = (t: Buffer, c: number) =>
  [0, 4, 8].map((o) => t.readFloatLE(4 + c * 12 + o)) as Point;
/** How high a triangle is at a place, if it's over it. */
function heightAt([a, b, c]: [Point, Point, Point], x: number, z: number): number | null {
  const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
  if (Math.abs(area) < 1) return null;
  const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / area;
  const v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / area;
  if (u < 0 || v < 0 || u + v > 1) return null;
  return a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v;
}

/** The ground at 8's mouth and 9's, from the mouth's own height. */
const GROUND = [20, 0];

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: every shortcut goes in, both ways, day and night`,
    { skip: disc.skip },
    async () => {
      const { source, iso } = openDiscImage(disc.path);
      const game = await loadGame(source, iso);
      const edits = new Edits(game);
      const report = patchShortcuts(game, edits);
      assert.deepEqual(
        report.lines.map((l) => l.text),
        SHORTCUTS.map(() => "joined"),
        report.summary,
      );
      // The viewer's other looks fit too.
      for (const option of readOptions()) {
        const { lines } = patchShortcuts(game, new Edits(game), [shortcutOf(option)]);
        assert.deepEqual(
          lines.map((l) => l.text),
          ["joined"],
          option.name,
        );
      }
      const files = new Map([...loadFileList(game.region)].map(([index, name]) => [name, index]));
      // The tunnel's floor lies on the ground, and the wall at its end is as finely drawn as the cliff.
      for (const { stages, ends } of SHORTCUTS) {
        for (const [end, stage] of stages.flatMap((pair) => [...pair.entries()])) {
          const { mouth } = ends[end]!;
          const pack = edits.dataFileNow(
            files.get(`stage/st${String(stage).padStart(3, "0")}.pac`)!,
          );
          const file = parsePmo(readPac(pack)[0]!.data);
          const { local } = mouthAxes(mouth);
          const added = file.meshes
            .flatMap((mesh) => mesh.groups.slice(-1).map((group) => ({ mesh, group })))
            .map(({ mesh, group }) =>
              group.vertices.map((v) => ({
                at: local(modelPosition(file, group, v)),
                alpha: (v.color ?? 0) >> 12,
                uv: (v.uv ?? [0, 0]).map((q, k) => (q / 0x8000) * mesh.uvScale[k]!),
              })),
            )
            .find((vertices) =>
              vertices.some(({ at: [s, , d] }) => Math.abs(s) < 30 && Math.round(d) === 545),
            )!;
          const middle = added.filter(
            ({ at: [s, y, d] }) => Math.abs(s) < 40 && y < 100 && d < 505 && Math.round(d) !== 485,
          );
          const ground = GROUND[end]!;
          assert.equal(middle.length, 4, `${stage}`);
          for (const { at } of middle) assert.ok(Math.abs(at[1] - ground) < 10, `${stage}: ${at}`);
          // 8 has tall grass: its cover starts past where the exit takes a hunter.
          const cover = added.filter(({ alpha }) => alpha === 8);
          assert.equal(cover.length, mouth.grass ? 6 : 0);
          for (const { at } of cover) assert.ok(at[2] > ZONE_DEPTH - ZONE_RADIUS + 25);
          // A monster that goes in stays on that ground: the floor goes up further in.
          const floor = readHits(readPac(readPac(pack)[5]!.data)[1]!.data).triangles.map(
            (t) => [0, 1, 2].map((c) => local(point(t, c))) as [Point, Point, Point],
          );
          for (const s of [-190, -100, 0, 100, 190]) {
            for (let d = 0; d <= TUNNEL_END; d += 10) {
              const heights = floor.flatMap((t) => heightAt(t, s, d) ?? []);
              const near = heights.filter((y) => y < 1000);
              assert.ok(near.length && near.every((y) => Math.abs(y - ground) < 60), `${s} ${d}`);
            }
          }
          const back = added.filter(({ at: [s, , d] }) => Math.abs(s) > 190 && d > 480 && d < 490);
          assert.equal(back.length, 6);
          for (const k of [0, 1]) {
            const own = back.map(({ uv }) => uv[k]!);
            assert.ok(Math.max(...own) - Math.min(...own) > 0.3, `${stage}: ${own}`);
          }
        }
      }
      for (const { stages } of SHORTCUTS) {
        for (const pair of stages) {
          for (const [from, to] of [pair, [pair[1], pair[0]] as const]) {
            const name = String(from).padStart(3, "0");
            const ovl = files.get(`overlay/stage${name}.ovl`)!;
            const before = readExitZones(parseOvl(game.dataBin.read(ovl)));
            const after = readExitZones(parseOvl(edits.dataFileNow(ovl)));
            assert.equal(after.length, before.length + 1);
            assert.equal(after.filter((z) => z.dest === to).length, 1);
            for (const z of before)
              assert.ok(after.some((a) => JSON.stringify(a) === JSON.stringify(z)));

            const pack = files.get(`stage/st${name}.pac`)!;
            const [was, is] = [game.dataBin.read(pack), edits.dataFileNow(pack)];
            assert.equal(is.length, was.length);
            const [old, now] = [readPac(was), readPac(is)];
            assert.ok(readPmo(now[0]!.data).meshes.length === readPmo(old[0]!.data).meshes.length);
            // The textures, the props and the floor are as they were.
            for (const k of [1, 2, 3, 4]) assert.deepEqual(now[k]!.data, old[k]!.data);
            assert.ok(isPac(now[5]!.data));
            assert.deepEqual(readPac(now[5]!.data)[1]!.data, readPac(old[5]!.data)[1]!.data);
          }
        }
      }
    },
  );
}
