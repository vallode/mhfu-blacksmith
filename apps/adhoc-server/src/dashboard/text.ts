/** How the page writes things: numbers, times, places, and what goes into its HTML. */

export function esc(s: unknown): string {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

export function int(n: number): string {
  return Math.round(n).toLocaleString();
}

export function bytes(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) {
    n /= 1000;
    i++;
  }
  return (i && n < 10 ? n.toFixed(1) : Math.round(n)) + " " + u[i];
}

export function rate(n: number): string {
  return bytes(n) + "/s";
}

export function ms(n?: number): string {
  n = n || 0;
  return (n < 10 ? n.toFixed(1) : Math.round(n)) + " ms";
}

export function pct(n: number): string {
  const p = n * 100;
  return (p < 10 ? p.toFixed(1) : Math.round(p)) + "%";
}

export function compact(n: number): string {
  if (n >= 1e6) return +(n / 1e6).toFixed(1) + "M";
  if (n >= 1e4) return +(n / 1e3).toFixed(1) + "K";
  return n.toLocaleString();
}

export function clock(t: number, seconds?: boolean): string {
  const d = new Date(t);
  const p = (n: number) => (n < 10 ? "0" : "") + n;
  return p(d.getHours()) + ":" + p(d.getMinutes()) + (seconds ? ":" + p(d.getSeconds()) : "");
}

export function duration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor(s / 60) % 60;
  return d ? d + "d " + h + "h" : h ? h + "h " + m + "m" : m + "m " + (s % 60) + "s";
}

/** The Training School's Group Training rooms, as hall.ts's isTraining. */
export function inTraining(text: string): boolean {
  const room = /^MHP2A0(\d\d)$/.exec(text);
  return !!room && +room[1]! < 24;
}

export function place(text: string): string {
  if (text === "POKKE") return "Pokke Village";
  const hall = /^MHP2Q0(\d\d)$/.exec(text);
  if (hall && +hall[1]! < 24) return "Gathering Hall " + (+hall[1]! + 1);
  if (inTraining(text)) return "Training School " + (+text.slice(6) + 1);
  return text;
}

export function macText(mac: string): string {
  return /^[0-9a-f]{12}$/i.test(mac) ? mac.match(/../g)!.join(":") : mac;
}

export function day(t: number): string {
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function skelBar(w: string, extra?: string): string {
  return (
    '<span class="skel" style="width:' +
    w +
    (extra ? ";" + extra : "") +
    '" aria-hidden="true"></span>'
  );
}

/** A bar in place of a text about as long as this one. */
export function skelText(text: string): string {
  return '<span class="skel" aria-hidden="true">' + esc(text) + "</span>";
}

export function or(n: number | undefined, fmt: (n: number) => string): string {
  return n === undefined ? "\u2013" : fmt(n);
}
