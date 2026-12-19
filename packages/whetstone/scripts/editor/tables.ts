import { readFileSync } from "node:fs";

/**
 * Reads the Guild perks chart (`blob/perks-chart.h`) and the Hunter's Pact's
 * tables (`blob/pact.c`) into plain models for the editor, and writes a model
 * back by replacing only the values that changed, in place: the rest of the
 * file (its layout, comments, every other table) stays byte for byte.
 *
 * Penalties are never added, removed or reordered: a penalty's index is its
 * place in the enum the code names. Perks can be: a perk's save bit is its
 * own (`perk_bit`), so when the list changes the writer writes the perks'
 * tables anew and moves every index into them (`from`, regions, the area
 * surveys, PACT_FIRST, UNCHARTED_FIRST, RETIRED_FIRST). A new perk takes
 * PERK_BITS, the next bit never used, and a removed perk's bit is never used
 * again. Land, marks and regions (the islands) can come and go too: their
 * tables are written anew when their counts change, the pact's land and marks
 * last (PACT_BLOBS_FIRST, PACT_MARKS_FIRST), the regions' enum with them.
 */

/** A value in a C initializer: a list `{...}` or one leaf (its source span). */
export type Node = List | Leaf;
export interface List {
  kind: "list";
  items: Node[];
}
export interface Leaf {
  kind: "leaf";
  start: number;
  end: number;
  /** A string literal's text, a decimal or hex integer, or `null` for any other expression. */
  value: string | number | null;
  text: string;
}

const unescapeC = (s: string) =>
  s.replace(/\\(["\\'nt0])/g, (_, c: string) => ({ n: "\n", t: "\t", "0": "\0" })[c] ?? c);
export const cString = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

/** Parses the initializer list that opens at `open` (a `{`). */
export function parseInitializer(src: string, open: number): { root: List; end: number } {
  if (src[open] !== "{") throw new Error(`no { at ${open}`);
  const stack: List[] = [];
  let root: List | null = null;
  let leafStart = -1;
  let leafEnd = -1;
  let depth = 0; // parentheses inside a leaf
  const finish = () => {
    if (leafStart < 0) return;
    const text = src.slice(leafStart, leafEnd);
    let value: Leaf["value"] = null;
    if (/^"(?:[^"\\]|\\.)*"$/.test(text)) value = unescapeC(text.slice(1, -1));
    else if (/^-?\d+$/.test(text)) value = Number(text);
    else if (/^0x[0-9a-f]+$/i.test(text)) value = Number(text);
    stack.at(-1)!.items.push({ kind: "leaf", start: leafStart, end: leafEnd, value, text });
    leafStart = -1;
  };
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (c === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i + 2) + 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      i = src.indexOf("\n", i);
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      if (leafStart < 0) leafStart = i;
      leafEnd = j + 1;
      i = j;
      continue;
    }
    if (depth === 0 && c === "{") {
      const list: List = { kind: "list", items: [] };
      if (stack.length) stack.at(-1)!.items.push(list);
      else root = list;
      stack.push(list);
      continue;
    }
    if (depth === 0 && c === "}") {
      finish();
      stack.pop();
      if (!stack.length) return { root: root!, end: i + 1 };
      continue;
    }
    if (depth === 0 && c === ",") {
      finish();
      continue;
    }
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (/\s/.test(c)) continue;
    if (leafStart < 0) leafStart = i;
    leafEnd = i + 1;
  }
  throw new Error("unclosed initializer");
}

/** The initializer of the array `name` (`name[...] = {`). */
export function table(src: string, name: string): List {
  const m = new RegExp(`\\b${name}\\s*(?:\\[[^\\]]*\\]\\s*)+=\\s*\\{`).exec(src);
  if (!m) throw new Error(`no table ${name}`);
  return parseInitializer(src, m.index + m[0].length - 1).root;
}

/** The names of the enum whose last member is `last`, or that contains `member`. */
export function enumMembers(src: string, member: string): string[] {
  for (const m of src.matchAll(/enum\s*\{([^}]*)\}/g)) {
    const names = m[1]!
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .split(",")
      .map((s) => s.trim().split(/\s*=/)[0]!)
      .filter(Boolean);
    if (names.includes(member)) return names;
  }
  throw new Error(`no enum with ${member}`);
}

export interface Define {
  name: string;
  value: number;
  comment: string;
}
const DEFINE =
  /^#define ([A-Z_][A-Z0-9_]*) (-?(?:0x[0-9a-fA-F]+|\d+))\b[ \t]*(?:\/\*\s*(.*?)\s*\*\/)?/gm;
export function defines(src: string): Map<string, Define> {
  const out = new Map<string, Define>();
  for (const m of src.matchAll(DEFINE)) {
    out.set(m[1]!, { name: m[1]!, value: Number(m[2]), comment: m[3] ?? "" });
  }
  return out;
}

const leaf = (n: Node | undefined): Leaf => {
  if (n?.kind !== "leaf") throw new Error("expected a value");
  return n;
};
const list = (n: Node | undefined): List => {
  if (n?.kind !== "list") throw new Error("expected a list");
  return n;
};
const num = (n: Node | undefined): number => {
  const v = leaf(n).value;
  if (typeof v !== "number") throw new Error(`expected a number, got ${leaf(n).text}`);
  return v;
};
const str = (n: Node | undefined): string => {
  const v = leaf(n).value;
  if (typeof v !== "string") throw new Error(`expected a string, got ${leaf(n).text}`);
  return v;
};
/** A number or a symbol (`CT_NAKED`, `JACKPOT_WEIGHT`). */
const numOrSym = (n: Node | undefined): number | string => {
  const l = leaf(n);
  return typeof l.value === "number" ? l.value : l.text;
};
/** `A | B` (or `0`) as its parts. */
const flags = (n: Node | undefined): string[] =>
  leaf(n).text === "0"
    ? []
    : leaf(n)
        .text.split("|")
        .map((s) => s.trim());
const bits = (n: Node | undefined): string[] =>
  flags(n).map((s) => s.replace(/^P?BIT\((\w+)\)$/, "$1"));
const numbers = (n: Node): unknown => (n.kind === "list" ? n.items.map(numbers) : num(n));

// ---------------------------------------------------------------------------
// The models.

export interface Gate {
  kind: string; // G_NONE, G_HR, G_VILLAGE, G_DEPOSIT, G_MILESTONE
  n: number;
  what: number | string; // a deposit's item, or a CT_ counter
  label: string | null;
}
export interface Perk {
  name: string;
  effect: string;
  icon: number;
  x: number;
  y: number;
  from: number;
  kind: string; // SMALL, NOTABLE, KEYSTONE
  soon: number;
  cost: number;
  gates: Gate[];
  secret: number;
  /** Its bit in the save (`perk_bit`): its identity, kept when perks come and go. */
  bit: number;
}
export interface Blob {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its land style, an S_ name. */
  style: string;
  /** Drawn only with the Hunter's Pact on: from PACT_BLOBS_FIRST on. */
  pact: boolean;
}
export interface Region {
  /** Its name in the regions' enum (R_HOME): the code may use it. */
  id: string;
  name: string;
  /** The perk the island list goes to. */
  entry: number;
  /** The region is under fog until this gate is met (G_NONE: none)... */
  reveal: Gate;
  /** ...and this perk is owned (-1: none). */
  perk: number;
}
export interface Mark {
  x: number;
  y: number;
  sprite: string;
  /** Drawn only with the Hunter's Pact on: from PACT_MARKS_FIRST on. */
  pact: boolean;
}
export interface Chart {
  perks: Perk[];
  blobs: Blob[];
  marks: Mark[];
  /** Each perk's region, an index into regions. */
  perkRegion: number[];
  regions: Region[];
  /** The land styles' names and [coast, land, inland] colours. */
  styles: { name: string; colours: number[][] }[];
  /** Read only: what the page needs to draw the marks and seals. */
  sprites: { name: string; first: number; count: number; r: number }[];
  pieces: { x: number; y: number; w: number; h: number; c: number }[];
  markColours: number[][];
  designs: { name: string; size: number }[];
  counters: string[];
  boardCounters: number[];
  pactFirst: number;
  pactPerks: number;
  /** The uncharted perks: out at sea, unseen until the cursor finds one (perks.c). */
  unchartedFirst: number;
  unchartedPerks: number;
  /** Retired places: old saves' bits, never drawn, owned or sold (perks.c). */
  retiredFirst: number;
  retiredPerks: number;
  pactBlobsFirst: number;
  pactMarksFirst: number;
  /** The next save bit never used (PERK_BITS), and the last one there's room for. */
  perkBits: number;
  perkBitsMax: number;
  /** The Survey perks the area Charts count (`area_surveys`), as perk indices. */
  areaSurveys: number[];
  /** Read only: the most regions there's room for (REGIONS_MAX). */
  regionsMax: number;
}

export function readChart(src: string): Chart {
  const d = defines(src);
  const def = (name: string) => d.get(name)?.value ?? NaN;
  const spriteNames = enumMembers(src, "M_HILL");
  const has = (name: string) => new RegExp(`static const \\w+ ${name}\\[`).test(src);
  const bits = has("perk_bit") ? table(src, "perk_bit").items.map(num) : null;
  const rfh = rfHeader();
  const pactBlobsFirst = def("PACT_BLOBS_FIRST");
  const pactMarksFirst = def("PACT_MARKS_FIRST");
  const regionIds = has("regions")
    ? enumMembers(src, "REGIONS").filter((r) => r !== "REGIONS")
    : [];
  return {
    perks: table(src, "perks").items.map((n, i) => {
      const e = list(n).items;
      return {
        name: str(e[0]),
        effect: str(e[1]),
        icon: num(e[2]),
        x: num(e[3]),
        y: num(e[4]),
        from: num(e[5]),
        kind: leaf(e[6]).text,
        soon: num(e[7]),
        cost: num(e[8]),
        gates: list(e[9]).items.map((g) => {
          const [kind, n, what, label] = list(g).items;
          const k = leaf(kind);
          return {
            kind: k.value === 0 ? "G_NONE" : k.text,
            n: num(n),
            what: numOrSym(what),
            label: typeof leaf(label).value === "string" ? str(label) : null,
          };
        }),
        secret: num(e[10]),
        bit: bits ? bits[i]! : i,
      };
    }),
    blobs: table(src, "blobs").items.map((n, i) => {
      const e = list(n).items;
      return {
        x: num(e[0]),
        y: num(e[1]),
        w: num(e[2]),
        h: num(e[3]),
        style: e[4] ? leaf(e[4]).text : "S_HOME",
        pact: i >= pactBlobsFirst,
      };
    }),
    // Older charts, before regions and styles: none.
    perkRegion: has("perk_region") ? table(src, "perk_region").items.map(num) : [],
    regions: has("regions")
      ? table(src, "regions").items.map((n, i) => {
          const e = list(n).items;
          const [kind, gn, what, label] = e[2] ? list(e[2]).items : [];
          return {
            id: regionIds[i] ?? `R_${i}`,
            name: str(e[0]),
            entry: num(e[1]),
            reveal: kind
              ? {
                  kind: leaf(kind).value === 0 ? "G_NONE" : leaf(kind).text,
                  n: num(gn!),
                  what: numOrSym(what!),
                  label: typeof leaf(label!).value === "string" ? str(label!) : null,
                }
              : { kind: "G_NONE", n: 0, what: 0, label: null },
            perk: e[3] ? num(e[3]) : -1,
          };
        })
      : [],
    styles: (() => {
      if (!has("land_styles")) return [];
      const names = enumMembers(src, "STYLES").filter((s) => s !== "STYLES");
      return table(src, "land_styles").items.map((n, i) => ({
        name: names[i] ?? `#${i}`,
        colours: list(n).items.map((c) => list(c).items.map(num)),
      }));
    })(),
    marks: table(src, "marks").items.map((n, i) => {
      const e = list(n).items;
      return { x: num(e[0]), y: num(e[1]), sprite: leaf(e[2]).text, pact: i >= pactMarksFirst };
    }),
    sprites: table(src, "sprites").items.map((n, i) => {
      const [first, count, r] = list(n).items.map(num) as [number, number, number];
      return { name: spriteNames[i] ?? `#${i}`, first, count, r };
    }),
    pieces: table(src, "pieces").items.map((n) => {
      const [x, y, w, h, c] = list(n).items.map(num) as [number, number, number, number, number];
      return { x, y, w, h, c };
    }),
    markColours: table(src, "mark_colours").items.map((n) => list(n).items.map(num)),
    designs: table(src, "designs").items.map((n) => {
      const e = list(n).items;
      return { name: str(e[0]), size: num(e[3]) };
    }),
    counters: enumMembers(src, "COUNTERS").filter((c) => c !== "COUNTERS"),
    boardCounters: table(src, "board_counters").items.map(num),
    pactFirst: def("PACT_FIRST"),
    pactPerks: def("PACT_PERKS"),
    unchartedFirst: def("UNCHARTED_FIRST"),
    unchartedPerks: def("UNCHARTED_PERKS"),
    retiredFirst: def("RETIRED_FIRST"),
    retiredPerks: def("RETIRED_PERKS"),
    pactBlobsFirst,
    pactMarksFirst,
    perkBits: d.has("PERK_BITS") ? def("PERK_BITS") : def("PERKS"),
    perkBitsMax: 256 + 32 * rfh,
    areaSurveys: has("area_surveys") ? table(src, "area_surveys").items.map(num) : [],
    regionsMax: REGIONS_MAX,
  };
}

/** RF_PERKS_MORE from `blob/rf.h`: how many words of save bits follow the first 256. */
let rfPerksMore: number | null = null;
function rfHeader(): number {
  if (rfPerksMore === null) {
    const src = readFileSync(new URL("../../blob/rf.h", import.meta.url), "utf8");
    rfPerksMore = Number(/#define RF_PERKS_MORE (\d+)/.exec(src)?.[1] ?? 0);
  }
  return rfPerksMore;
}

// ---------------------------------------------------------------------------
// The perks' tables, written anew when perks come or go, in the file's own layout.

const gateText = (g: Gate) =>
  `{${g.kind === "G_NONE" ? "0" : g.kind}, ${g.n}, ${g.what}, ${g.label === null ? "0" : cString(g.label)}}`;
/** One row of `perks`, as the file lays it out. */
export function perkRow(p: Perk): string {
  for (const s of [p.kind, ...p.gates.map((g) => g.kind)])
    if (!/^[A-Z_][A-Z0-9_]*$/.test(s)) throw new Error(`not a symbol: ${s}`);
  for (const v of [p.icon, p.x, p.y, p.from, p.soon, p.cost, p.secret])
    if (!Number.isInteger(v)) throw new Error(`not a whole number: ${v}`);
  return (
    `    {${cString(p.name)}, ${cString(p.effect)}, ${p.icon}, ${p.x}, ${p.y}, ${p.from}, ${p.kind}, ${p.soon}, ${p.cost},\n` +
    `     {${p.gates.map(gateText).join(", ")}}, ${p.secret}},`
  );
}
/** Numbers in rows of `per` (or, with `width`, as many as fit that many columns). */
export function numberRows(values: number[], opts: { per?: number; width?: number }): string {
  const rows: string[] = [];
  let line = "   ";
  let n = 0;
  for (const v of values) {
    const piece = ` ${v},`;
    if (n && (opts.per ? n >= opts.per : line.length + piece.length > opts.width!)) {
      rows.push(line);
      line = "   ";
      n = 0;
    }
    line += piece;
    n++;
  }
  if (n) rows.push(line);
  return rows.join("\n");
}
/** Where a table's initializer is: from its `{` to past its `}`. */
function tableSpan(src: string, name: string): { start: number; end: number } {
  const m = new RegExp(`\\b${name}\\s*(?:\\[[^\\]]*\\]\\s*)+=\\s*\\{`).exec(src);
  if (!m) throw new Error(`no table ${name}`);
  const start = m.index + m[0].length - 1;
  return { start, end: parseInitializer(src, start).end };
}

export interface Penalty {
  id: string;
  name: string;
  weight: number | string; // 1 to 3, or JACKPOT_WEIGHT
  group: number;
  needs: string[];
}
export interface Jackpot {
  id: string;
  percent: number;
  amount: number;
  /** Percent of the time it pays a piece above the quest's stars instead of its item. */
  piece: number;
  leavesOut: string[];
}
export interface Pact {
  penalties: Penalty[];
  jackpots: Jackpot[];
  /** The NEEDS_ flags, with what each means. */
  needs: Define[];
  /** Tuning numbers: name -> nested arrays of numbers. */
  tables: Record<string, unknown>;
  /** Tuning #defines. */
  tuning: Define[];
  cardColumns: number;
  jackpotWeight: number;
}
/** The pact.c tables of plain numbers the editor offers. */
export const PACT_NUMBER_TABLES = ["bonus_percent", "rank_pay", "piece_percent"] as const;
/** The pact.c #defines the editor offers. */
export const PACT_TUNING = [
  "JACKPOT_ODDS",
  "LUCKY_ODDS",
  "CLOVER_ODDS",
  "JACKPOT_MARKS",
  "BLEED_FRAMES",
  "DULL_SHARE",
  "BREAK_HP_SHARE",
  "BREAK_LESS",
] as const;

export function readPact(src: string): Pact {
  const ids = enumMembers(src, "PENALTIES").filter((p) => p !== "PENALTIES");
  const d = defines(src);
  const first = ids.indexOf("GLASS");
  const define = (name: string) => {
    const value = d.get(name)?.value;
    if (value === undefined) throw new Error(`pact.c has no #define ${name}`);
    return value;
  };
  const cardW = define("CARD_W");
  const column = define("COLUMN");
  return {
    penalties: table(src, "penalty").items.map((n, i) => {
      const e = list(n).items;
      return {
        id: ids[i] ?? `#${i}`,
        name: str(e[0]),
        weight: numOrSym(e[1]),
        group: num(e[2]),
        needs: flags(e[3]),
      };
    }),
    jackpots: table(src, "jackpots").items.map((n, i) => {
      const e = list(n).items;
      return {
        id: ids[first + i] ?? `#${i}`,
        percent: num(e[0]),
        amount: num(e[1]),
        piece: num(e[2]),
        leavesOut: bits(e[3]),
      };
    }),
    needs: [...d.values()].filter((x) => x.name.startsWith("NEEDS_")),
    tables: Object.fromEntries(PACT_NUMBER_TABLES.map((t) => [t, numbers(table(src, t))])),
    tuning: PACT_TUNING.flatMap((t) => (d.has(t) ? [d.get(t)!] : [])),
    cardColumns: Math.floor((cardW - 10) / column),
    jackpotWeight: d.get("JACKPOT_WEIGHT")?.value ?? 4,
  };
}

/** Cursed's skills (`curses` in pact.c): the name after "Cursed: " on a card, and its pact's weight. */
export function readCurses(src: string): { name: string; weight: number }[] {
  return table(src, "curses").items.map((n) => {
    const e = list(n).items;
    return { name: str(e[4]), weight: num(e[1]) };
  });
}

// ---------------------------------------------------------------------------
// Writing: collect replacements, then apply them from the end.

interface Replacement {
  start: number;
  end: number;
  text: string;
}
class Writer {
  readonly edits: Replacement[] = [];
  constructor(readonly src: string) {}
  /** Sets a leaf to `text` if it reads differently now. */
  put(n: Node | undefined, text: string, same: boolean) {
    const l = leaf(n);
    if (!same) this.edits.push({ start: l.start, end: l.end, text });
  }
  str(n: Node | undefined, v: string) {
    this.put(n, cString(v), leaf(n).value === v);
  }
  num(n: Node | undefined, v: number) {
    if (!Number.isInteger(v)) throw new Error(`not a whole number: ${v}`);
    this.put(n, String(v), leaf(n).value === v);
  }
  sym(n: Node | undefined, v: string) {
    if (!/^[A-Za-z_][\w ()|]*$/.test(v)) throw new Error(`not a symbol: ${v}`);
    this.put(n, v, leaf(n).text === v);
  }
  numOrSym(n: Node | undefined, v: number | string) {
    if (typeof v === "number") this.num(n, v);
    else this.sym(n, v);
  }
  flags(n: Node | undefined, v: readonly string[], wrap = (s: string) => s) {
    for (const f of v) if (!/^[A-Z_][A-Z0-9_]*$/.test(f)) throw new Error(`not a flag: ${f}`);
    const text = v.length ? v.map(wrap).join(" | ") : "0";
    this.put(n, text, leaf(n).text.replace(/\s+/g, " ") === text);
  }
  numbers(n: Node, v: unknown) {
    if (n.kind === "list") {
      if (!Array.isArray(v) || v.length !== n.items.length)
        throw new Error("a table's shape changed");
      n.items.forEach((m, i) => this.numbers(m, v[i]));
    } else this.num(n, v as number);
  }
  define(name: string, v: number) {
    if (!Number.isInteger(v)) throw new Error(`not a whole number: ${v}`);
    const m = new RegExp(`^#define ${name} (-?(?:0x[0-9a-fA-F]+|\\d+))\\b`, "m").exec(this.src);
    if (!m) throw new Error(`no #define ${name}`);
    if (Number(m[1]) === v) return;
    const start = m.index + m[0].length - m[1]!.length;
    this.edits.push({ start, end: start + m[1]!.length, text: String(v) });
  }
  result(): string {
    let out = this.src;
    for (const e of [...this.edits].sort((a, b) => b.start - a.start)) {
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
    }
    return out;
  }
}

const sameLength = (what: string, a: unknown[], b: unknown[]) => {
  if (a.length !== b.length)
    throw new Error(`${what}: ${b.length} entries, the file has ${a.length}`);
};

/**
 * Checks a new list of perks against the file's: the Guild Hall first; the
 * Hunter's Pact's and the uncharted perks all kept, together and in order
 * (their code knows them by their place among their own); bits unique and,
 * for a new perk, never used before. Returns where each group now starts.
 */
function checkPerkList(
  old: Chart,
  perks: Perk[],
): { pactFirst: number; unchartedFirst: number; retiredFirst: number; perkBits: number } {
  if (perks[0]?.bit !== old.perks[0]!.bit) throw new Error("the Guild Hall must stay first");
  const seen = new Set<number>();
  const oldBits = new Set(old.perks.map((p) => p.bit));
  let next = old.perkBits;
  for (const p of perks) {
    if (!Number.isInteger(p.bit) || p.bit < 0) throw new Error(`${p.name}: no save bit`);
    if (seen.has(p.bit)) throw new Error(`${p.name}: save bit ${p.bit} is another perk's too`);
    seen.add(p.bit);
    if (!oldBits.has(p.bit)) {
      if (p.bit < old.perkBits)
        throw new Error(
          `${p.name}: save bit ${p.bit} was used before (new ones from ${old.perkBits})`,
        );
      next = Math.max(next, p.bit + 1);
    }
  }
  if (next > old.perkBitsMax)
    throw new Error(
      `no save bits left: ${next} needed, room for ${old.perkBitsMax} (RF_PERKS_MORE)`,
    );
  const group = (what: string, first: number, count: number) => {
    const bits = old.perks.slice(first, first + count).map((p) => p.bit);
    const at = perks.findIndex((p) => p.bit === bits[0]);
    if (at < 0 || bits.some((b, k) => perks[at + k]?.bit !== b))
      throw new Error(`${what}' perks must all stay, together and in order`);
    return at;
  };
  return {
    pactFirst: group("the Hunter's Pact", old.pactFirst, old.pactPerks),
    unchartedFirst: group("the uncharted", old.unchartedFirst, old.unchartedPerks),
    retiredFirst: group("the retired", old.retiredFirst, old.retiredPerks),
    perkBits: next,
  };
}

/**
 * The most regions: the save keeps a bit for each one's fog (`regions_seen` and `regions_more`,
 * blob/rf.h), by its place, so a region keeps its place; the island list scrolls past 10.
 */
export const REGIONS_MAX = 48;

type ChartEdit = Pick<Chart, "perks" | "blobs" | "marks"> &
  Partial<Pick<Chart, "perkRegion" | "regions" | "areaSurveys">>;

/** Land and marks with the pact's last, as the game draws them (PACT_BLOBS_FIRST, PACT_MARKS_FIRST). */
const pactLast = <T extends { pact?: boolean }>(xs: T[]): T[] => [
  ...xs.filter((x) => !x.pact),
  ...xs.filter((x) => x.pact),
];

/** The chart's source with `chart`'s perks, land, marks and regions. */
export function writeChart(src: string, edit: ChartEdit): string {
  const old = readChart(src);
  const ids = edit.regions && old.regions.length ? regionIds(old, edit.regions) : null;
  const chart = {
    ...edit,
    blobs: pactLast(edit.blobs),
    marks: pactLast(edit.marks),
    regions: ids ? edit.regions!.map((r, i) => ({ ...r, id: ids[i]! })) : edit.regions,
  };
  const next = restructure(src, old, chart);
  if (next !== src) return writeChart(next, chart);
  const w = new Writer(src);
  const perks = table(src, "perks").items;
  perks.forEach((n, i) => {
    const p = chart.perks[i]!;
    const e = list(n).items;
    w.str(e[0], p.name);
    w.str(e[1], p.effect);
    w.num(e[2], p.icon);
    w.num(e[3], p.x);
    w.num(e[4], p.y);
    w.num(e[5], p.from);
    w.sym(e[6], p.kind);
    w.num(e[7], p.soon);
    w.num(e[8], p.cost);
    const gates = list(e[9]).items;
    sameLength("gates", gates, p.gates);
    gates.forEach((g, k) => {
      const [kind, gn, what, label] = list(g).items;
      const v = p.gates[k]!;
      if (v.kind === "G_NONE")
        w.put(kind, "0", leaf(kind).value === 0 || leaf(kind).text === "G_NONE");
      else w.sym(kind, v.kind);
      w.num(gn, v.n);
      w.numOrSym(what, v.what);
      if (v.label === null) w.put(label, "0", leaf(label).value === 0);
      else w.str(label, v.label);
    });
    w.num(e[10], p.secret);
  });
  const blobs = table(src, "blobs").items;
  sameLength("blobs", blobs, chart.blobs);
  blobs.forEach((n, i) => {
    const b = chart.blobs[i]!;
    const e = list(n).items;
    w.num(e[0], b.x);
    w.num(e[1], b.y);
    w.num(e[2], b.w);
    w.num(e[3], b.h);
    if (e[4]) w.sym(e[4], b.style);
  });
  if (chart.perkRegion) {
    const regions = table(src, "perk_region").items;
    sameLength("perk_region", regions, chart.perkRegion);
    regions.forEach((n, i) => w.num(n, chart.perkRegion![i]!));
  }
  if (chart.regions && /static const region_t regions\[/.test(src)) {
    const rows = table(src, "regions").items;
    sameLength("regions", rows, chart.regions);
    rows.forEach((n, i) => {
      const r = chart.regions![i]!;
      const e = list(n).items;
      w.str(e[0], r.name);
      w.num(e[1], r.entry);
      if (!e[2] || !e[3]) return; // older chart: no reveal
      const [kind, gn, what, label] = list(e[2]).items;
      if (r.reveal.kind === "G_NONE")
        w.put(kind!, "0", leaf(kind!).value === 0 || leaf(kind!).text === "G_NONE");
      else w.sym(kind!, r.reveal.kind);
      w.num(gn!, r.reveal.n);
      w.numOrSym(what!, r.reveal.what);
      if (r.reveal.label === null) w.put(label!, "0", leaf(label!).value === 0);
      else w.str(label!, r.reveal.label);
      w.num(e[3], r.perk);
    });
  }
  if (chart.areaSurveys && /area_surveys\[/.test(src)) {
    const rows = table(src, "area_surveys").items;
    sameLength("area_surveys", rows, chart.areaSurveys);
    rows.forEach((n, i) => w.num(n, chart.areaSurveys![i]!));
  }
  const marks = table(src, "marks").items;
  sameLength("marks", marks, chart.marks);
  marks.forEach((n, i) => {
    const m = chart.marks[i]!;
    const e = list(n).items;
    w.num(e[0], m.x);
    w.num(e[1], m.y);
    w.sym(e[2], m.sprite);
  });
  return w.result();
}

/**
 * The chart with the tables whose entries came or went written anew, with
 * their counts: the perks' (`perks`, `perk_region`, `perk_bit`), the land's,
 * the marks' and the regions' (with their enum). writeChart then sets the rest
 * in place as ever.
 */
function restructure(src: string, old: Chart, chart: ChartEdit): string {
  const w = new Writer(src);
  const put = (name: string, body: string) => {
    const { start, end } = tableSpan(src, name);
    w.edits.push({ start, end, text: `{\n${body}\n}` });
  };
  const sameList =
    old.perks.length === chart.perks.length &&
    old.perks.every((p, i) => p.bit === (chart.perks[i]!.bit ?? i));
  if (!sameList) {
    if (!/static const u16 perk_bit\[/.test(src))
      throw new Error("perks can be added or removed only in a chart with perk_bit");
    const { pactFirst, unchartedFirst, retiredFirst, perkBits } = checkPerkList(old, chart.perks);
    const region = chart.perkRegion ?? [];
    if (region.length !== chart.perks.length)
      throw new Error(`perk_region: ${region.length} entries for ${chart.perks.length} perks`);
    put("perks", chart.perks.map(perkRow).join("\n"));
    put("perk_region", numberRows(region, { per: 32 }));
    put(
      "perk_bit",
      numberRows(
        chart.perks.map((p) => p.bit),
        { width: 100 },
      ),
    );
    w.define("PERKS", chart.perks.length);
    w.define("PACT_FIRST", pactFirst);
    w.define("UNCHARTED_FIRST", unchartedFirst);
    w.define("RETIRED_FIRST", retiredFirst);
    w.define("PERK_BITS", perkBits);
  }
  const moved = <T extends { pact?: boolean }>(a: T[], b: { pact: boolean }[]) =>
    a.length !== b.length || a.some((x, i) => !!x.pact !== b[i]!.pact);
  if (moved(chart.blobs, old.blobs)) {
    const styles = new Set(enumMembers(src, "STYLES"));
    put("blobs", chart.blobs.map((b) => blobRow(b, styles)).join("\n"));
    w.define("PACT_BLOBS_FIRST", chart.blobs.filter((b) => !b.pact).length);
  }
  if (moved(chart.marks, old.marks)) {
    const sprites = new Set(enumMembers(src, "M_HILL"));
    const rows: string[] = [];
    chart.marks.forEach((m, i) => {
      if (i % 4 === 0) rows.push("   ");
      rows[rows.length - 1] += ` ${markItem(m, sprites)},`;
    });
    put("marks", rows.join("\n"));
    w.define("PACT_MARKS_FIRST", chart.marks.filter((m) => !m.pact).length);
  }
  const regions = chart.regions;
  if (
    regions &&
    /static const region_t regions\[/.test(src) &&
    (regions.length !== old.regions.length || regions.some((r, i) => r.id !== old.regions[i]!.id))
  ) {
    const ids = regions.map((r) => r.id);
    put(
      "regions",
      regions
        .map(
          (r, i) =>
            `    /* ${ids[i]} */ {${cString(r.name)}, ${r.entry}, ${gateText(r.reveal)}, ${r.perk}},`,
        )
        .join("\n"),
    );
    const e = /enum \{[^}]*\bREGIONS \};/.exec(src);
    if (!e) throw new Error("no regions' enum");
    w.edits.push({
      start: e.index,
      end: e.index + e[0].length,
      text: `enum { ${[...ids, "REGIONS"].join(", ")} };`,
    });
  }
  if (regions) {
    const n = regions.length;
    for (const [i, r] of (chart.perkRegion ?? []).entries())
      if (!Number.isInteger(r) || r < 0 || r >= n)
        throw new Error(`${chart.perks[i]?.name ?? `perk ${i}`}: region ${r} of ${n}`);
    for (const r of regions) {
      if (!Number.isInteger(r.entry) || r.entry < 0 || r.entry >= chart.perks.length)
        throw new Error(`${r.name}: its list entry ${r.entry} isn't a perk`);
      if (!Number.isInteger(r.perk) || r.perk < -1 || r.perk >= chart.perks.length)
        throw new Error(`${r.name}: its fog's perk ${r.perk} isn't a perk`);
    }
  }
  return w.result();
}

const S16 = (v: number) => Number.isInteger(v) && v >= -32768 && v <= 32767;
/** One row of `blobs`. */
function blobRow(b: Blob, styles: Set<string>): string {
  if (!S16(b.x) || !S16(b.y)) throw new Error(`land at (${b.x}, ${b.y}): off the chart`);
  for (const v of [b.w, b.h])
    if (!Number.isInteger(v) || v < 1 || v > 255)
      throw new Error(`land at (${b.x}, ${b.y}): ${b.w} by ${b.h}, past 1 to 255`);
  if (!styles.has(b.style) || b.style === "STYLES") throw new Error(`not a land style: ${b.style}`);
  return `    {${b.x}, ${b.y}, ${b.w}, ${b.h}, ${b.style}},`;
}
/** One entry of `marks`. */
function markItem(m: Mark, sprites: Set<string>): string {
  if (!S16(m.x) || !S16(m.y)) throw new Error(`mark at (${m.x}, ${m.y}): off the chart`);
  if (!sprites.has(m.sprite)) throw new Error(`not a mark: ${m.sprite}`);
  return `{${m.x}, ${m.y}, ${m.sprite}}`;
}
/**
 * The regions' enum names: each its own, a new one's (no id) made from its name. The first must
 * stay (the code names R_HOME), and there's room for REGIONS_MAX.
 */
function regionIds(old: Chart, regions: Region[]): string[] {
  if (!regions.length || regions[0]!.id !== old.regions[0]?.id)
    throw new Error(`the Guild Hall's region (${old.regions[0]?.id}) must stay first`);
  if (regions.length > REGIONS_MAX)
    throw new Error(`${regions.length} regions: the save has room for ${REGIONS_MAX}`);
  const taken = new Set<string>();
  return regions.map((r) => {
    let id = r.id;
    if (!id) {
      const base = `R_${r.name
        .toUpperCase()
        .replace(/'/g, "")
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_|_$/g, "")}`;
      id = base;
      for (let n = 2; taken.has(id) || regions.some((q) => q.id === id); n++) id = `${base}_${n}`;
    }
    if (!/^R_[A-Z0-9_]+$/.test(id)) throw new Error(`not a region's name: ${id}`);
    if (taken.has(id)) throw new Error(`two regions are ${id}`);
    taken.add(id);
    return id;
  });
}

/** pact.c with `pact`'s penalties, jackpots and tuning. */
export function writePact(
  src: string,
  pact: Pick<Pact, "penalties" | "jackpots" | "tables" | "tuning">,
): string {
  const w = new Writer(src);
  const penalties = table(src, "penalty").items;
  sameLength("penalties", penalties, pact.penalties);
  penalties.forEach((n, i) => {
    const p = pact.penalties[i]!;
    const e = list(n).items;
    w.str(e[0], p.name);
    w.numOrSym(e[1], p.weight);
    w.num(e[2], p.group);
    w.flags(e[3], p.needs);
  });
  const jackpots = table(src, "jackpots").items;
  sameLength("jackpots", jackpots, pact.jackpots);
  jackpots.forEach((n, i) => {
    const j = pact.jackpots[i]!;
    const e = list(n).items;
    w.num(e[0], j.percent);
    w.num(e[1], j.amount);
    w.num(e[2], j.piece);
    w.flags(e[3], j.leavesOut, (s) => `PBIT(${s})`);
  });
  for (const t of PACT_NUMBER_TABLES) {
    if (t in pact.tables) w.numbers(table(src, t), pact.tables[t]);
  }
  for (const d of pact.tuning) {
    if (!(PACT_TUNING as readonly string[]).includes(d.name))
      throw new Error(`not tuning: ${d.name}`);
    w.define(d.name, d.value);
  }
  return w.result();
}
