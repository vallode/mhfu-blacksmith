import { useCallback, useEffect, useRef } from "react";
import { clampView, type MapView, pinch, TAP_SCALE, UNZOOMED, zoomAt } from "@/lib/map-zoom";

/** How far, in CSS pixels, a press moves before it pans instead of tapping. */
const DRAG_THRESHOLD = 6;

interface Centre {
  x: number;
  y: number;
  distance: number;
}

/** A client point in fractions of an element's box. */
function local(el: Element, clientX: number, clientY: number): [number, number] {
  const r = el.getBoundingClientRect();
  return [(clientX - r.left) / r.width, (clientY - r.top) / r.height];
}

/** Safari's trackpad pinch, which isn't in TypeScript's DOM types. */
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

/**
 * Pinch, drag, wheel and double-tap zoom for a map's box. The view is written
 * to the box as CSS variables, without re-rendering: `--zoom` (the scale) and
 * `--zoom-x` and `--zoom-y` (the map's top-left corner, in percent of the box).
 * Unzoomed, one finger still scrolls the page; zoomed, it pans the map.
 */
export function useMapZoom() {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<MapView>(UNZOOMED);
  /** The pointers down, in fractions of the box. */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  /** The gesture so far: the view and the pointers' centre when it began. */
  const gesture = useRef<{ view: MapView; from: Centre } | null>(null);
  /** The press became a pan or pinch, so its click isn't a tap. */
  const dragged = useRef(false);

  const apply = useCallback((next: MapView) => {
    view.current = next;
    const el = box.current;
    if (!el) return;
    el.style.setProperty("--zoom", String(next.scale));
    el.style.setProperty("--zoom-x", `${next.x * 100}%`);
    el.style.setProperty("--zoom-y", `${next.y * 100}%`);
    const zoomed = next.scale > 1;
    el.style.touchAction = zoomed ? "none" : "pan-y";
    // Unzoomed, markers on the edge hang over it; zoomed, the map is cut to the box.
    el.style.clipPath = zoomed ? "inset(0)" : "";
  }, []);

  const centre = (): Centre => {
    const points = [...pointers.current.values()];
    const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
    const y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
    const [a, b] = points;
    const distance = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 1;
    return { x, y, distance };
  };

  /** Starts the gesture again from the pointers now down. */
  const begin = () => {
    gesture.current = pointers.current.size > 0 ? { view: view.current, from: centre() } : null;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (pointers.current.size === 0) dragged.current = false;
    const [x, y] = local(event.currentTarget, event.clientX, event.clientY);
    pointers.current.set(event.pointerId, { x, y });
    begin();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(event.pointerId)) return;
    const [x, y] = local(event.currentTarget, event.clientX, event.clientY);
    pointers.current.set(event.pointerId, { x, y });
    const to = centre();
    const many = pointers.current.size > 1;
    // One finger on the unzoomed map scrolls the page.
    if (!many && g.view.scale === 1) return;
    if (!dragged.current) {
      const width = box.current!.getBoundingClientRect().width;
      const moved = Math.hypot(to.x - g.from.x, to.y - g.from.y) * width;
      const spread = Math.abs(to.distance - g.from.distance) * width;
      if (Math.max(moved, spread) < DRAG_THRESHOLD) return;
      dragged.current = true;
    }
    // Keep the pan going when the finger leaves the box; a pointer already
    // gone can't be captured, which needn't stop the pan.
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
    }
    apply(pinch(g.view, g.from, to));
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    begin();
  };

  /** A pan or pinch isn't a tap on the marker it ended on. */
  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!dragged.current) return;
    dragged.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  /** Double-tapping the map zooms in there, or back out. */
  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest("button")) return;
    const [fx, fy] = local(event.currentTarget, event.clientX, event.clientY);
    apply(view.current.scale > 1 ? UNZOOMED : zoomAt(view.current, TAP_SCALE, fx, fy));
  };

  // Wheel and Safari gesture listeners must be non-passive to stop the page zooming.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const v = view.current;
      const [fx, fy] = local(el, event.clientX, event.clientY);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
      // A trackpad pinch, or Ctrl and the wheel.
      if (event.ctrlKey) {
        event.preventDefault();
        apply(zoomAt(v, v.scale * Math.exp((-event.deltaY * unit) / 100), fx, fy));
        return;
      }
      if (v.scale === 1) return;
      const next = clampView({
        ...v,
        x: v.x - (event.deltaX * unit) / el.clientWidth,
        y: v.y - (event.deltaY * unit) / el.clientHeight,
      });
      // At the map's edge, the wheel scrolls the page again.
      if (next.x === v.x && next.y === v.y) return;
      event.preventDefault();
      apply(next);
    };
    let start: { view: MapView; x: number; y: number } | null = null;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      const e = event as GestureEvent;
      const [x, y] = local(el, e.clientX, e.clientY);
      start = { view: view.current, x, y };
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      // iOS sends these for a touch pinch too, which the pointers already handle.
      if (!start || pointers.current.size > 0) return;
      const e = event as GestureEvent;
      apply(zoomAt(start.view, start.view.scale * e.scale, start.x, start.y));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    apply(view.current);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [apply]);

  return {
    view,
    boxProps: {
      ref: box,
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onClickCapture,
      onDoubleClick,
    },
  };
}
