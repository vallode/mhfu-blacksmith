import { healed, hole, middle, snap, tear, type P2 } from "./marks.js";
import type { Body, Triangle, V3 } from "./render.js";
import { mix, paint, split, stroke } from "./scar.js";
import type { Layer } from "./skins.js";

/**
 * Tigrex: an old cut from its brow to its lip, through its left eye, blind since; its wings torn;
 * three claws' marks down its left flank, cuts on its neck, thigh, tail and right arm, and that
 * hand's middle claw broken off, as the spine on its left shoulder is.
 */
export function tigrex(body: Body): Layer[] {
  const HEAD = 0;
  const BODY = 1;
  const LEGS = 2;
  const WINGS = 3;
  const onFace = (t: Triangle) =>
    t.texture === HEAD && middle(t, 0) > 4 && t.p.every(([, y, z]) => z > 590 && y > -12);
  const face = split(body, HEAD, onFace);
  const cuts: { line: P2[]; wide: number[]; seed: number }[] = [
    { line: [[626, 92], [645, 68], [658, 50], [666, 36], [676, 20], [682, 4]], wide: [2, 6, 9, 9, 8, 2], seed: 3 }, // prettier-ignore
    {
      line: [
        [650, 36],
        [661, 20],
        [667, 6],
      ],
      wide: [1, 4, 1],
      seed: 8,
    },
  ];
  paint(body, face, ([, y, z], { x, y: v, rgba }) => {
    // Its eyeball's texels, the calm one and the enraged one: clouded over.
    if (x >= 95 && v >= 44 && v <= 58) {
      const light = (rgba[0]! + rgba[1]! + rgba[2]!) / 3;
      mix(rgba, [178 + light * 0.2, 184 + light * 0.2, 180 + light * 0.2], 0.82);
      return;
    }
    for (const { line, wide, seed } of cuts) {
      const d = stroke([z, y], line, wide, 0.8, seed);
      if (d > 2.6) mix(rgba, [112, 44, 40], 0.85);
      else if (d > 0) mix(rgba, [226, 176, 160], 0.9);
      else if (d > -2.4) mix(rgba, [196, 156, 142], 0.45);
    }
  });
  const look = {
    rim: [84, 44, 38] as V3,
    thin: 6,
    membrane: (_: V3, x: number, y: number) => x > 44 && y < 100,
  };
  const claw = snap(body, WINGS, {
    on: ([x, , z]) => x < -763 && z > 208 && z < 246,
    gone: ([x]) => x < -815,
    stump: [[[-802, 6, 213], [-799, 37, 227], [-802, 8, 241]]], // prettier-ignore
    rgb: [214, 190, 150],
  });
  const flanks = split(body, BODY, (t) =>
    middle(t, 2) < 180 ? middle(t, 0) > 8 : middle(t, 0) < -4 && middle(t, 2) > 300,
  );
  const spine = snap(body, BODY, {
    on: ([x, y, z]) => x > 80 && y > 90 && z > 165 && z < 255,
    gone: ([x, y, z]) => x > 130 && y > 140 && z < 195,
    // prettier-ignore
    stump: [
      [[104, 134, 235], [113, 93, 196], [104, 95, 249]],
      [[104, 134, 235], [115, 105, 180], [113, 93, 196]],
      [[104, 134, 235], [86, 119, 196], [115, 105, 180]],
    ],
    rgb: [206, 178, 132],
    into: flanks,
  });
  healed(body, flanks, ([x, y, z]) => (x > 0 && z < 180 ? [z, y] : null), [
    { line: [[125, 112], [60, 92], [0, 50], [-22, 22]], wide: [3, 13, 14, 3], seed: 21 }, // prettier-ignore
    { line: [[70, 122], [10, 104], [-48, 62], [-72, 30]], wide: [3, 15, 15, 3], seed: 22 }, // prettier-ignore
    { line: [[10, 128], [-45, 110], [-98, 72], [-118, 44]], wide: [3, 12, 13, 3], seed: 23 }, // prettier-ignore
  ]);
  healed(body, flanks, ([x, y, z]) => (x < 0 && z > 300 ? [z, y] : null), [
    { line: [[510, 58], [450, 50], [390, 28], [335, 8]], wide: [3, 13, 15, 3], seed: 31 }, // prettier-ignore
  ]);
  const legs = split(body, LEGS, (t) =>
    middle(t, 2) > -120 ? middle(t, 0) < -60 : middle(t, 0) > 0,
  );
  healed(body, legs, ([x, y, z]) => (x < -60 && z > -120 ? [z, y] : null), [
    { line: [[52, -20], [15, -58], [-30, -88]], wide: [3, 15, 3], seed: 41 }, // prettier-ignore
    { line: [[20, -12], [-12, -46], [-48, -70]], wide: [3, 10, 2], seed: 42 }, // prettier-ignore
  ]);
  healed(body, legs, ([x, y, z]) => (z < -240 && x > -20 ? [z, y] : null), [
    { line: [[-330, 118], [-352, 60], [-392, 8]], wide: [10, 16, 3], seed: 51 }, // prettier-ignore
  ]);
  const wings = [
    { of: HEAD, texture: face, where: "patch", on: (t) => t.texture === face },
    tear(body, WINGS, "left", [
      { line: [[500, -330], [470, -90], [430, 40]], wide: [95, 45, 3] }, // prettier-ignore
      { line: [[610, -330], [590, -120]], wide: [50, 3] }, // prettier-ignore
      { line: [[330, -200], [330, 20]], wide: [60, 3] }, // prettier-ignore
      hole(540, 30, 50, 34, 60),
    ], { ...look, seed: 1 }), // prettier-ignore
    tear(body, WINGS, "right", [
      { line: [[410, -300], [440, -60]], wide: [80, 4] }, // prettier-ignore
      hole(560, -60, 40, 42, 90),
      hole(330, 60, 40, 24, -30),
      hole(610, 80, 14, 22, 40),
    ], { ...look, seed: 9 }), // prettier-ignore
  ] satisfies Layer[];
  // Round the arm's front, from under it to its top.
  healed(
    body,
    wings[2]!.texture,
    ([x, y, z]) => (x < -330 && x > -640 && z > 150 ? [x, Math.atan2(y, z - 225) * 45] : null),
    [
      { line: [[-420, -30], [-470, 25], [-530, 90]], wide: [3, 17, 17, 3], seed: 61 }, // prettier-ignore
      { line: [[-470, -25], [-515, 30], [-560, 70]], wide: [2, 11, 2], seed: 62 }, // prettier-ignore
    ],
  );
  return [
    ...wings,
    ...claw,
    ...spine,
    { of: BODY, texture: flanks, where: "patch", on: (t) => t.texture === flanks, entries: 20 },
    { of: LEGS, texture: legs, where: "patch", on: (t) => t.texture === legs, entries: 16 },
  ];
}
