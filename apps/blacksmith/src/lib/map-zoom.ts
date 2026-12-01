/**
 * A zoomed map's view, in fractions of the map's box: the map drawn `scale`
 * times its width, its top-left corner at (`x`, `y`). A point `u` across the
 * map (0 to 1) is drawn at `x + u * scale` across the box.
 */
export interface MapView {
  scale: number;
  x: number;
  y: number;
}

export const MAX_SCALE = 4;

/** The double-tap zoom. */
export const TAP_SCALE = 2.5;

export const UNZOOMED: MapView = { scale: 1, x: 0, y: 0 };

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(1, scale));

/** Keeps the scale in range and the map covering the box. */
export function clampView({ scale, x, y }: MapView): MapView {
  const s = clampScale(scale);
  const keep = (offset: number) => Math.min(0, Math.max(1 - s, offset));
  return { scale: s, x: keep(x), y: keep(y) };
}

/** Where in the map (0 to 1) a point of the box (0 to 1) falls. */
export function mapPoint(view: MapView, fx: number, fy: number): [number, number] {
  return [(fx - view.x) / view.scale, (fy - view.y) / view.scale];
}

/**
 * Zooms to `scale`, keeping the map point that was under (`fx`, `fy`) of the
 * box under it.
 */
export function zoomAt(view: MapView, to: number, fx: number, fy: number): MapView {
  const scale = clampScale(to);
  const [u, v] = mapPoint(view, fx, fy);
  return clampView({ scale, x: fx - u * scale, y: fy - v * scale });
}

/** A pinch: the map point under the fingers' first midpoint follows their midpoint. */
export function pinch(
  start: MapView,
  from: { x: number; y: number; distance: number },
  to: { x: number; y: number; distance: number },
): MapView {
  const scale = clampScale(start.scale * (to.distance / from.distance));
  const [u, v] = mapPoint(start, from.x, from.y);
  return clampView({ scale, x: to.x - u * scale, y: to.y - v * scale });
}
