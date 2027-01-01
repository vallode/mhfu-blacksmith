import { middle, snap } from "./marks.js";
import type { Body, Triangle, V3 } from "./render.js";
import { mix, paint, split, stroke, wobble } from "./scar.js";
import type { Layer } from "./skins.js";

/** Scar grown over long ago, dry and sandy as the rest of it, and the creases in it. */
const PALE = [216, 188, 160];
const SEAM = [116, 76, 60];

/**
 * Diablos: its left horn broken off halfway, long ago; a rival's horn went clean through the right
 * of its frill, and another into its right flank and up its shell. All healed.
 */
export function diablos(body: Body): Layer[] {
  const HIDE = 0;
  const HEAD = 1;
  const frill = (t: Triangle) =>
    t.mesh === 0 && middle(t, 0) < -40 && middle(t, 2) < 440 && t.p.every(([, , z]) => z < 452);

  // The frill is one draw with the head, both sides on the same texels. That draw is on the right
  // by its first vertex, so its look has the hole, on both sides, and a patch draws the left whole
  // again, with the skin round its foot, which shows some of the hole's texels too.
  const holed = split(body, HEAD, frill);
  const shared = new Set(body.triangles.filter((t) => t.texture === holed).map((t) => t.group));
  const whole = split(body, HEAD, (t) => shared.has(t.group) && middle(t, 0) > 0 && middle(t, 2) < 448); // prettier-ignore
  paint(body, holed, ([x, y], { rgba }) => {
    const [dx, dy] = [(x + 88) / 18, (y - 74) / 23];
    const round = Math.atan2(dy, dx);
    // How far past the hole's edge, in the model's units.
    const past = (Math.hypot(dx, dy) - 1 - 0.1 * wobble(round * 2 + 20, 5)) * 20;
    // The clear texels are dark too: the game blends the hole's edge with them.
    if (past < 0) rgba.set([48, 32, 26, 0]);
    else if (past < 3.5) mix(rgba, SEAM, 0.8);
    else if (past < 9 + 5 * wobble(round * 4 + 40, 6)) mix(rgba, PALE, 0.8);
    else if (past < 16) mix(rgba, PALE, 0.25);
  });

  // The horn is a draw of its own that the game leaves out once it's broken, for a stump of its own.
  const horn = snap(body, HEAD, {
    on: ([x, , z]) => x > 15 && z > 450,
    gone: ([x, , z]) => z > 680 || (x > 80 && z > 640),
    // prettier-ignore
    stump: [
      [[54, 104, 616], [52, 115, 626], [70, 125, 632]],
      [[54, 104, 616], [70, 125, 632], [105, 142, 581]],
      [[54, 104, 616], [105, 142, 581], [116, 118, 582]],
      [[54, 104, 616], [116, 118, 582], [69, 85, 646]],
    ],
    rgb: [150, 126, 94],
    into: whole,
  });

  const flank = split(body, HIDE, (t) => t.mesh === 2 && middle(t, 0) < -8 && middle(t, 2) > -60 && middle(t, 2) < 205 && middle(t, 1) > 20); // prettier-ignore
  const IN: V3 = [0, 98, 122];
  paint(body, flank, ([, y, z], { rgba }) => {
    const [dz, dy] = [z - IN[2], y - IN[1]];
    const round = Math.atan2(dy, dz), far = Math.hypot(dz, dy); // prettier-ignore
    // Where it went in, its skin drawn together in folds, and where it was dragged out.
    const pit = 14 + 3 * wobble(round * 2 + 20, 11) - far;
    const drag = stroke([z, y], [[122, 98], [92, 128], [58, 160], [24, 184]], [26, 24, 17, 4], 3, 12); // prettier-ignore
    const fold = 38 + 9 * wobble(round * 2 + 30, 13) - far;
    const crease = Math.sin(round * 6 + 1.6 * wobble(round * 2 + 50, 14)) > 0.8;
    if (pit > 0) mix(rgba, [70, 42, 36], 0.85);
    else if (drag > 8) mix(rgba, SEAM, 0.85);
    else if (drag > 0) mix(rgba, PALE, 0.9);
    else if (fold > 0) mix(rgba, crease ? SEAM : PALE, Math.min(0.75, fold / 18));
    else if (drag > -4) mix(rgba, [186, 156, 130], 0.4);
  });

  return [
    { of: HEAD, texture: holed, where: "right", entries: 40 },
    { of: HEAD, texture: whole, where: "patch", on: (t) => t.texture === whole },
    ...horn,
    { of: HIDE, texture: flank, where: "patch", on: (t) => t.texture === flank, entries: 24 },
  ];
}
