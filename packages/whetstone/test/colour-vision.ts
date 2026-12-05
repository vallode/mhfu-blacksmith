/** Colors as a colour-blind player sees them, for the tests that compare them. */

export type Vec = readonly [number, number, number];
/** Machado, Oliveira and Fernandes 2009, severity 1, on linear RGB. */
const SIMULATIONS: Record<string, readonly [Vec, Vec, Vec]> = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const channels = (rgb: number): Vec => [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff];

/** The colour in linear RGB, seen so. */
function simulate(rgb: Vec, vision: string): Vec {
  const linear = rgb.map((c) =>
    c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4,
  ) as unknown as Vec;
  return SIMULATIONS[vision]!.map((row) =>
    Math.min(1, Math.max(0, dot(row, linear))),
  ) as unknown as Vec;
}

/** Its contrast with black (WCAG's), seen so. */
export const contrast = (rgb: Vec, vision: string) =>
  (dot([0.2126, 0.7152, 0.0722], simulate(rgb, vision)) + 0.05) / 0.05;

/** The colour in OKLab, seen so. */
export function seen(rgb: Vec, vision: string): Vec {
  const c = simulate(rgb, vision);
  const lms = [
    Math.cbrt(dot([0.4122214708, 0.5363325363, 0.0514459929], c)),
    Math.cbrt(dot([0.2119034982, 0.6806995451, 0.1073969566], c)),
    Math.cbrt(dot([0.0883024619, 0.2817188376, 0.6299787005], c)),
  ] as const;
  return [
    dot([0.2104542553, 0.793617785, -0.0040720468], lms),
    dot([1.9779984951, -2.428592205, 0.4505937099], lms),
    dot([0.0259040371, 0.7827717662, -0.808675766], lms),
  ];
}

export const apart = (a: Vec, b: Vec) => 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The two colours most alike, over everyone in `visions`. */
export function closest(colours: Record<string, Vec>, visions: readonly string[]) {
  let least = { distance: Infinity, pair: "" };
  const names = Object.keys(colours);
  for (const vision of visions) {
    for (const [k, a] of names.entries()) {
      for (const b of names.slice(k + 1)) {
        const distance = apart(seen(colours[a]!, vision), seen(colours[b]!, vision));
        if (distance < least.distance) least = { distance, pair: `${a}/${b} (${vision})` };
      }
    }
  }
  return least;
}
