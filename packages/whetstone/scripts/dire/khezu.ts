import { hole, tear } from "./marks.js";
import type { Body, V3 } from "./render.js";
import type { Layer } from "./skins.js";

/** Khezu: its wings in shreds, raw at the edges. */
export function khezu(body: Body): Layer[] {
  const WINGS = 1;
  const look = {
    rim: [104, 30, 34] as V3,
    thin: 3.5,
    membrane: ([, , z]: V3, x: number, y: number) => x > 14 && x < 120 && y > 42 && y < 116 && z < 110, // prettier-ignore
  };
  return [
    tear(body, WINGS, "left", [
      { line: [[330, -90], [345, 20], [350, 70]], wide: [60, 26, 2] }, // prettier-ignore
      { line: [[440, -200], [430, -50], [425, 20]], wide: [50, 24, 2] }, // prettier-ignore
      { line: [[220, -20], [235, 70]], wide: [34, 2] }, // prettier-ignore
      hole(290, 60, 26, 20, -26),
      hole(455, 40, 10, 20, 40),
    ], { ...look, seed: 1 }), // prettier-ignore
    tear(body, WINGS, "right", [
      { line: [[265, -60], [275, 40]], wide: [44, 3] }, // prettier-ignore
      { line: [[490, -230], [470, -90], [450, -30]], wide: [40, 22, 2] }, // prettier-ignore
      hole(400, 0, 30, 34, 60),
      hole(335, 60, 20, 16, 20),
    ], { ...look, seed: 9 }), // prettier-ignore
  ];
}
