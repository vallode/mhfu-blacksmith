/** The page's elements and colours. */

/** One of the page's own elements (dashboard.ts). */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** What of an event's target, or around it, matches; null for none. */
export function around(e: Event, selector: string): HTMLElement | null {
  return (e.target as Element).closest<HTMLElement>(selector);
}

export function set(id: string, text: string): void {
  byId(id).textContent = text;
}

/** The resolved tokens don't change as charts redraw: read each one once, and again only if the scheme does. */
let colors: Record<string, string> = Object.create(null);
export function color(name: string): string {
  if (!(name in colors))
    colors[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return colors[name]!;
}

export function refreshColors(): void {
  colors = Object.create(null);
}
