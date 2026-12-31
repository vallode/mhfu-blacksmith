import assert from "node:assert/strict";
import { test } from "node:test";
import { MONSTER_OVERLAY } from "mhfu-extract/src/overlay/monsters.js";
import { BESTIARY_ART, BESTIARY_ART_SIZE, BESTIARY_FAMILIES } from "../src/bestiary-art.js";
import {
  BESTIARY_BOOKS,
  DESCRIPTION_COLUMNS,
  ICON_AT,
  LIST_DRAW_CALL,
  LIST_RUN_CALL,
  MAX_PARTS,
  MONSTER_SIZE,
  PARTS_AT,
  PART_SIZE,
  ZONES_AT,
  PART_NAME_COLUMNS,
  bestiaryObjects,
  partName,
  prepareBestiary,
  type Bestiary,
  wrap,
} from "../src/patches/bestiary.js";
import { DISC_PAGE_OBJECTS } from "../src/blob/disc-page-object.js";
import { decodeObjects } from "../src/blob/link.js";
import { DISC_PAGE_BYTES, pageCheck } from "../src/patches/disc-page.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import {
  BESTIARY_LIST,
  FIXTURE_TOLERANCES,
  bestiaryGame,
  fixtureHitzone,
  fixtureHp,
} from "./fixtures.js";

/** Monster `k`'s row of `rf_bestiary` and its page of `rf_bestiary_pages`, as `blob/bestiary.c` reads them. */
function pageOf({ data, pages }: Bestiary, k: number) {
  const row = data.subarray(4 + 4 * BESTIARY_FAMILIES.length + k * MONSTER_SIZE);
  const page = pages.subarray(row.readUInt32LE(4), row.readUInt32LE(4) + row.readUInt16LE(12));
  return { row, page };
}
/** Changes every page with `edit`, and its checksum with it. */
function editPages(b: Bestiary, edit: (page: Buffer) => void) {
  for (let k = 0; k < b.monsters; k++) {
    const { row, page } = pageOf(b, k);
    edit(page);
    row.writeUInt32LE(pageCheck(page), 8);
  }
}
const cstr = (data: Buffer, at: number) => data.toString("utf8", at, data.indexOf(0, at));

function bestiaryEntry(b: Bestiary, k: number) {
  const { row, page: e } = pageOf(b, k);
  assert.equal(row.readUInt32LE(8), pageCheck(e));
  return {
    page: e,
    name: cstr(b.data, row.readUInt32LE(0)),
    family: row[14]!,
    desc: e.readUInt32LE(0),
    art: e.readUInt32LE(4),
    em: e[8]!,
    parts: Array.from({ length: e[9]! }, (_, j) => {
      const p = PARTS_AT + j * PART_SIZE;
      return {
        name: cstr(e, e.readUInt32LE(p)),
        row: e[p + 4]!,
        table: e[p + 5]!,
        values: [...e.subarray(p + 6, p + 15)],
      };
    }),
    rows: e[10]!,
    hp: e.readUInt16LE(12),
    status: Array.from({ length: 12 }, (_, j) => e.readUInt16LE(14 + 2 * j)),
    zone: (r: number) => [...e.subarray(ZONES_AT + r * 9, ZONES_AT + r * 9 + 9)],
  };
}

test("part names fit the table and read as words", () => {
  assert.equal(partName("front-legs"), "Front legs");
  assert.equal(partName("chest-broken"), "Chest (brk)");
  assert.equal(partName("head"), "Head");
  for (const m of MONSTER_OVERLAY) {
    for (const part of Object.keys(m.hitzones ?? {})) {
      assert.ok(partName(part).length <= PART_NAME_COLUMNS, `${m.name} ${part}`);
    }
  }
});

test("descriptions wrap to the page, cut with an ellipsis", () => {
  const words = Array.from({ length: 200 }, (_, k) => `word${k}`).join(" ");
  const lines = wrap(words, 20, 3);
  assert.equal(lines.length, 3);
  for (const line of lines) assert.ok(line.length <= 20, line);
  assert.ok(lines[2]!.endsWith("..."));
  assert.deepEqual(wrap("a short one"), ["a short one"]);
  assert.ok(wrap(words).every((l) => l.length <= DESCRIPTION_COLUMNS));
});

test("every cutaway is the grid's lines of runs inside it, on rows the monster has", () => {
  const { width, height, body, edge } = BESTIARY_ART_SIZE;
  for (const { id, family, art } of BESTIARY_ART) {
    assert.ok(family < BESTIARY_FAMILIES.length);
    const bytes = Buffer.from(art, "base64");
    let at = 0;
    let cells = 0;
    for (let y = 0; y < height; y++) {
      const runs = bytes[at++]!;
      let x = 0;
      for (let k = 0; k < runs; k++, at += 3) {
        assert.ok(bytes[at]! >= x, `em${id} line ${y}: runs in order`);
        x = bytes[at]! + bytes[at + 1]!;
        assert.ok(x <= width, `em${id} line ${y}: inside the grid`);
        const row = bytes[at + 2]! & ~edge;
        assert.ok(row < 8 || row === body, `em${id}: cell ${row}`);
        cells += bytes[at + 1]!;
      }
    }
    assert.equal(at, bytes.length, `em${id}: no bytes left over`);
    assert.ok(cells > width * 2, `em${id}: a monster, not a speck`);
  }
});

test("the table holds each monster's hitzones, parts, tolerances and HP from the disc", () => {
  const b = prepareBestiary(bestiaryGame()) as Bestiary;
  assert.equal(typeof b, "object", String(b));
  assert.equal(b.monsters, BESTIARY_ART.length);
  assert.equal(
    b.described,
    BESTIARY_ART.length,
    "a JP disc gets the built-in English descriptions",
  );
  assert.equal(b.data.readUInt16LE(0), BESTIARY_ART.length);
  const families = Array.from({ length: BESTIARY_FAMILIES.length }, (_, k) => {
    const at = b.data.readUInt32LE(4 + 4 * k);
    return b.data.toString("utf8", at, b.data.indexOf(0, at));
  });
  assert.deepEqual(families, BESTIARY_FAMILIES);

  const k = BESTIARY_ART.findIndex((a) => a.id === 1);
  const rathian = bestiaryEntry(b, k);
  assert.equal(rathian.em, 1);
  assert.equal(rathian.name, "Rathian");
  assert.equal(rathian.family, BESTIARY_FAMILIES.indexOf("Flying Wyverns"));
  assert.ok(rathian.desc > 0, "the built-in description");
  const text = cstr(rathian.page, rathian.desc);
  assert.match(text, /^Female version of the Rathalos/);
  assert.equal(rathian.hp, fixtureHp(1));
  assert.equal(rathian.rows, 7);
  for (let r = 0; r < 7; r++) assert.deepEqual(rathian.zone(r), fixtureHitzone(1, 0, r));
  // Poison: initial, increase; paralysis next.
  assert.deepEqual(rathian.status.slice(0, 2), [...FIXTURE_TOLERANCES.poison]);
  assert.deepEqual(rathian.status.slice(3, 5), [...FIXTURE_TOLERANCES.paralysis]);
  // Parts named by the overlay, their values from the table and row it names.
  const slots = Object.entries(MONSTER_OVERLAY.find((m) => m.id === 1)!.hitzones!);
  assert.equal(rathian.parts.length, Math.min(slots.length, MAX_PARTS));
  rathian.parts.forEach((p, j) => {
    const [part, [table, row]] = slots[j]!;
    assert.equal(p.name, partName(part));
    assert.deepEqual([p.table, p.row], [table, row]);
    assert.deepEqual(p.values, fixtureHitzone(1, table, row));
  });
  // The art is the generated cutaway.
  const art = Buffer.from(BESTIARY_ART[k]!.art, "base64");
  assert.ok(rathian.page.subarray(rathian.art, rathian.art + art.length).equals(art));
});

test("hook 8 takes the Monster List's run and draw", () => {
  const b = prepareBestiary(bestiaryGame()) as Bestiary;
  assert.deepEqual(
    b.calls.map(({ call, target }) => [call, target]),
    [
      [BESTIARY_LIST.reference + LIST_RUN_CALL, BESTIARY_LIST.run],
      [BESTIARY_LIST.referenceDraw + LIST_DRAW_CALL, BESTIARY_LIST.draw],
    ],
  );
});

test("a disc whose Monster List code doesn't match gets no Bestiary, and says why", () => {
  /** The fixture game with one EBOOT word at `vaddr` changed. */
  const broken = (vaddr: number, word: number) => {
    const game = bestiaryGame();
    game.eboot.writeUInt32LE(word, 0x100 + vaddr - 0x08804000);
    return prepareBestiary(game);
  };
  // Reference's run doesn't match: `sw $v1, 0x5E8($s1)` became a nop.
  assert.equal(typeof broken(BESTIARY_LIST.reference + 0xc, 0), "string");
  // Its draw's Monster List call isn't a `jal`.
  assert.equal(typeof broken(BESTIARY_LIST.referenceDraw + LIST_DRAW_CALL, 0), "string");
  // Nor the Combo List's before it.
  assert.equal(typeof broken(BESTIARY_LIST.referenceDraw + 0xa0, 0), "string");
});

const MENU_OBJECT = HUD;
const PRINTER = 0x08b10000;
const EXTERNS = {
  rf_bestiary_site: FIRST_CALL_SITE,
  rf_fill: 0x0882d8dc,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
};
const B = BUTTON;

/** The Info items, Lynian Info to Fatalis Info: the save's item flags say which are bought. */
const ALL_INFO = Array.from({ length: 29 }, (_, i) => 831 + i);
const ITEM_FLAGS = 0x6ac54;

/** The blob with the Bestiary, its hooks, and the menu's calls to them, in a CPU. */
function book(
  externs: Record<string, number> = {},
  infoBooks: readonly number[] = ALL_INFO,
  iconUv?: readonly [number, number],
  edit?: (page: Buffer) => void,
) {
  const bestiary = prepareBestiary(bestiaryGame()) as Bestiary;
  if (edit) editPages(bestiary, edit);
  // The icon on every page, so the Overview draws the stylized monster sprite.
  if (iconUv) editPages(bestiary, (page) => page.set([...iconUv, 1], ICON_AT));
  const g = bootBlob({
    objects: [...bestiaryObjects(), ...decodeObjects(DISC_PAGE_OBJECTS)],
    externs: { ...EXTERNS, ...externs },
    data: { rf_bestiary: bestiary.data },
    disc: { rf_bestiary_pages: bestiary.pages },
    hooks: { calls: bestiary.calls },
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU8(MENU_OBJECT + 0x534, 10);
  cpu.setU8(PRINTER + 0x12f, 3);
  const prints: string[] = [];
  const layers: number[] = [];
  const windows: number[][] = [];
  const sprites: number[][] = [];
  let fills = 0;
  cpu.native.set(EXTERNS.rf_print, () => {
    const format = cpu.string(arg(3));
    prints.push(format === "%s" ? cpu.string(cpu.reg[8]! >>> 0) : format);
    layers.push(cpu.u8(PRINTER + 0x12f));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    assert.equal(arg(0), MENU_OBJECT);
    assert.equal(cpu.u8(MENU_OBJECT + 0x534), 14, "over the menu's windows");
    fills++;
    return 0;
  });
  if (externs.rf_window) {
    cpu.native.set(externs.rf_window, () => {
      const r = arg(1);
      windows.push([cpu.u16(r), cpu.u16(r + 2), cpu.u16(r + 4), cpu.u16(r + 6)]);
      return 0;
    });
  }
  if (externs.rf_hud_sprite && externs.rf_hud_sprites) {
    cpu.native.set(externs.rf_hud_sprite, () => {
      const rec = (externs.rf_hud_sprites! + Math.imul(arg(5), 12)) >>> 0;
      const s16 = (a: number) => (cpu.u16(a) << 16) >> 16;
      sprites.push([
        arg(1) | 0,
        arg(2) | 0,
        arg(3) | 0,
        arg(4) | 0,
        s16(rec),
        s16(rec + 2),
        cpu.u16(rec + 8),
        arg(5),
      ]);
      return 0;
    });
  }
  for (const { target } of bestiary.calls) {
    cpu.native.set(target, () => assert.fail("the game's Monster List ran"));
  }
  for (const item of infoBooks) {
    const at = SAVE + ITEM_FLAGS + (item >> 5) * 4;
    cpu.setU32(at, (cpu.u32(at) | (1 << (item & 31))) >>> 0);
  }
  g.init(0, SAVE);
  return {
    cpu,
    disc: g.disc!,
    /** A frame of the list open: its run with `buttons`, then its draw. */
    frame(buttons = 0) {
      prints.length = 0;
      layers.length = 0;
      windows.length = 0;
      sprites.length = 0;
      fills = 0;
      cpu.call(hooks.calls[0]!, [MENU_OBJECT, buttons]);
      cpu.call(hooks.calls[1]!, [MENU_OBJECT]);
      assert.equal(cpu.u8(MENU_OBJECT + 0x534), 10, "the HUD's layer is put back");
      assert.equal(cpu.u8(PRINTER + 0x12f), 3, "the printer's too");
      assert.ok(
        layers.every((l) => l === 5),
        "text in the top layer",
      );
      return { prints: [...prints], fills, windows: [...windows], sprites: [...sprites] };
    },
  };
}

test("the Monster List is the book: its pages, kinds of damage and families", () => {
  const g = book();
  let f = g.frame();
  assert.ok(f.prints.includes("- Flying Wyverns"), "the first family, open");
  assert.ok(f.prints.includes("Rathian"), "its first monster, chosen");
  assert.ok(f.prints.includes("Overview"));
  assert.ok(f.fills > 100 && f.fills < 2500, `${f.fills} fills`);
  const overview = f.fills;

  // R turns to the hitzones: the cutaway's runs and the table's rows.
  f = g.frame(B.r);
  assert.ok(f.fills > overview, "the cutaway is drawn");
  assert.ok(f.fills < 2500, `${f.fills} fills`);
  assert.ok(
    f.prints.some((p) => p.startsWith("Head ")),
    "Rathian's head's row",
  );
  assert.ok(
    f.prints.some((p) => p.endsWith("Cut")),
    "cut first",
  );
  f = g.frame(B.triangle);
  assert.ok(
    f.prints.some((p) => p.endsWith("Impact")),
    "△: the next kind",
  );

  // Down: the next monster; right: the next family, open, the others closed.
  f = g.frame(B.down);
  assert.ok(f.prints.includes("Pink Rathian"));
  f = g.frame(B.right);
  assert.ok(f.prints.includes("+ Flying Wyverns"));
  assert.ok(f.prints.includes("- Bird Wyverns"));
  assert.ok(!f.prints.includes("Pink Rathian"));
  // L back past the overview to the status page.
  f = g.frame(B.l);
  f = g.frame(B.l);
  assert.ok(f.prints.some((p) => p.includes("Poison")));
});

test("monsters stay ??? until their Info book is bought, and the cursor skips them", () => {
  // Tigrex Info only: Rathian, the family's first, is locked; the cursor is on Tigrex.
  const g = book({}, [841]);
  let f = g.frame();
  assert.ok(f.prints.includes("???"), "locked monsters read ???");
  assert.ok(f.prints.includes("Tigrex"), "the bought one shows");
  assert.ok(!f.prints.includes("Rathian") && !f.prints.includes("Pink Rathian"));
  f = g.frame(B.down);
  f = g.frame(B.up);
  assert.ok(f.prints.includes("Tigrex"));
  // Tigrex and Giadrome's Bird Wyvern Info: Down skips the locked, and right hops to the next known family.
  const h = book({}, [841, 836]);
  f = h.frame(B.right);
  assert.ok(f.prints.includes("- Bird Wyverns"));
  assert.ok(f.prints.includes("Giadrome"));
  assert.ok(!f.prints.includes("Hypnocatrice"), "its own book is needed");
  f = h.frame(B.right);
  assert.ok(f.prints.includes("Tigrex"), "back to the first family with a known monster");
  // Nothing bought: everything ???, and a note.
  f = book({}, []).frame();
  assert.ok(!f.prints.includes("Rathian"));
  assert.ok(f.prints.some((p) => p.includes("to fill the Bestiary")));
});

test("each monster's books are Info items of its kind", () => {
  for (const [emId, books] of Object.entries(BESTIARY_BOOKS)) {
    assert.ok(
      BESTIARY_ART.some((m) => m.id === Number(emId)),
      `${emId} is in the Bestiary`,
    );
    for (const b of books) assert.ok(b >= 1 && b <= 29, `${emId}: ${b}`);
  }
  for (const { id } of BESTIARY_ART) {
    assert.ok(BESTIARY_BOOKS[id], `${id} has a book`);
  }
});

test("the Overview's weakness stars come from the named parts, not a zone row no part is", () => {
  // Every zone row all 100s, as the Hermitaurs' last row is; the parts weak
  // only to fire (best 35 of 15 and 35: 3 stars) and thunder (20: 2 stars).
  const FIRE = 3,
    THUNDER = 6;
  const g = book(
    { rf_window: 0x0882fc50, rf_hud_sprite: 0x0882af70, rf_hud_sprites: 0x089391a8 },
    ALL_INFO,
    [180, 36],
    (page) => {
      page.fill(100, ZONES_AT, ZONES_AT + 8 * 9);
      const parts = page[9]!;
      for (let p = 0; p < parts; p++) {
        const values = PARTS_AT + p * PART_SIZE + 6;
        page.fill(0, values + 3, values + 8);
        page[values + FIRE] = p === 1 ? 35 : 15;
        if (p === 0) page[values + THUNDER] = 20;
      }
    },
  );
  const stars = g
    .frame()
    .sprites.filter(([, , , , u, v, tex]) => tex === 0x8001 && u === 122 && v === 1);
  // Fire's three, then (Water's none) Thunder's two, left to right on the first line.
  assert.equal(stars.length, 5, "3 for fire, 2 for thunder");
  const xs = stars.map(([x]) => x!).sort((a, b) => a - b);
  assert.ok(xs[2]! + 9 < xs[3]!, "fire's and thunder's stars apart");
});

test("with window and HUD sprites linked, renders notched index, 0x8001 parchment, stylized monster icon, stars and status icons", () => {
  const g = book(
    {
      rf_window: 0x0882fc50,
      rf_hud_sprite: 0x0882af70,
      rf_hud_sprites: 0x089391a8,
    },
    ALL_INFO,
    [180, 36],
  );
  // Overview: notched index window + 0x8001 parchment + hide plaque + 0x8002 monster icon + gold weakness stars.
  let f = g.frame();
  assert.deepEqual(f.windows, [[8, 8, 148, 256]], "notched index frame");
  assert.ok(
    f.sprites.some(([, , , , u, v, tex]) => tex === 0x8001 && u === 89 && v === 97),
    "native quest parchment",
  );
  assert.ok(
    f.sprites.some(([, , , , u, v, tex]) => tex === 0x8001 && u === 140 && v === 224),
    "dark hide plaque behind monster icon",
  );
  assert.ok(
    f.sprites.some(
      ([, , w, h, u, v, tex]) =>
        tex === 0x8002 && u === 180 && v === 36 && (w ?? 0) >= 40 && (h ?? 0) >= 40,
    ),
    "large stylized monster sprite on 0x8002",
  );
  assert.ok(
    f.sprites.some(([, , , , u, v, tex]) => tex === 0x8001 && u === 122 && v === 1),
    "gold weakness stars",
  );
  assert.ok(f.fills < 2500, `overview fills: ${f.fills}`);

  // Hitzones: cutaway still within budget.
  f = g.frame(B.r);
  assert.ok(f.fills < 2500, `hitzones fills: ${f.fills}`);

  // Status: all four native status icons drawn, and no rank-scaling footer note.
  f = g.frame(B.r);
  assert.ok(
    !f.prints.some((p) => p.includes("Quests scale it")),
    "no rank-scaling hint on Status page",
  );
  for (const [u, v] of [
    [216, 37],
    [204, 20],
    [192, 20],
    [228, 37],
  ]) {
    assert.ok(
      f.sprites.some(([, , , , su, sv, tex]) => tex === 0x8001 && su === u && sv === v),
      `status icon (${u},${v})`,
    );
  }
  assert.ok(f.fills < 2500, `status fills: ${f.fills}`);
});

/** Where the crown test puts the Guild Card's crown table and groups (EU's own addresses). */
const CROWNS = 0x08930bdc;
const CROWN_GROUPS = 0x0899bf40;
const GROUP_LISTS = 0x0899c200;
const SAVE_LARGEST = 0x4580;
const SAVE_SMALLEST = 0x4634;
const SILVER = 31;
const GOLD = 32;

test("the Overview shows the Guild Card's crowns for the monster's group", () => {
  const sprites = { rf_hud_sprite: 0x0882af70, rf_hud_sprites: 0x089391a8 };
  // The page first shown: the first monster of the first family.
  const b = prepareBestiary(bestiaryGame()) as Bestiary;
  const first = Array.from({ length: b.monsters }, (_, k) => bestiaryEntry(b, k)).find(
    (e) => e.family === 0,
  )!;
  const em = first.em;
  const kin = em === 1 ? 2 : 1; // another member of its group

  /** The book with a crown table: entry 5 covers `[em, kin]` (silver 115, gold 123, mini 90) unless `thresholds` says otherwise. */
  function crowned(
    records: { largest?: [number, number]; smallest?: [number, number] },
    { thresholds = [115, 123, 90], member = true } = {},
  ) {
    const g = book({ ...sprites, rf_crowns: CROWNS, rf_crown_groups: CROWN_GROUPS });
    const { cpu } = g;
    const entry = CROWNS + 5 * 14;
    cpu.setU8(entry + 3, em);
    thresholds.forEach((t, j) => cpu.setU16(entry + 4 + 2 * j, t));
    cpu.setU32(CROWN_GROUPS + em * 4, GROUP_LISTS);
    const list = member ? [em, kin, 0xff] : [kin, 0xff];
    list.forEach((id, j) => cpu.setU8(GROUP_LISTS + j, id));
    const [l0, l1] = records.largest ?? [0, 0];
    const [s0, s1] = records.smallest ?? [0, 0];
    cpu.setU16(SAVE + SAVE_LARGEST + em * 2, l0);
    cpu.setU16(SAVE + SAVE_LARGEST + kin * 2, l1);
    cpu.setU16(SAVE + SAVE_SMALLEST + em * 2, s0);
    cpu.setU16(SAVE + SAVE_SMALLEST + kin * 2, s1);
    /** The crowns drawn, as [sprite, width, height]. */
    return g
      .frame()
      .sprites.filter((q) => q[7] === SILVER || q[7] === GOLD)
      .map(([, , w, h, , , , index]) => [index, w, h]);
  }
  const big = (index: number) => [index, 16, 12];
  const mini = [GOLD, 12, 9];

  assert.deepEqual(crowned({ largest: [123, 0] }), [big(GOLD)], "at least gold: a gold crown");
  assert.deepEqual(crowned({ largest: [122, 0] }), [big(SILVER)], "at least silver: a silver one");
  assert.deepEqual(crowned({ largest: [114, 0] }), [], "below silver: none");
  assert.deepEqual(crowned({ smallest: [90, 0] }), [mini], "at most mini: the small gold one");
  assert.deepEqual(crowned({ smallest: [91, 0] }), [], "above mini: none");
  assert.deepEqual(crowned({}), [], "no records, no crowns");
  assert.deepEqual(
    crowned({ largest: [100, 124], smallest: [100, 89] }),
    [big(GOLD), mini],
    "the group's records count together, as on the Guild Card",
  );
  assert.deepEqual(
    crowned({ smallest: [0, 95] }),
    [],
    "a member without a record doesn't count as the smallest",
  );
  assert.deepEqual(
    crowned({ largest: [200, 0], smallest: [50, 0] }, { thresholds: [0, 0, 0] }),
    [],
    "a group without crowns shows none",
  );
  assert.deepEqual(
    crowned({ largest: [200, 0], smallest: [50, 0] }, { member: false }),
    [],
    "a monster in no crowned group shows none",
  );

  // Without the crown table (a disc whose crown code isn't found), none at all.
  const plain = book(sprites);
  plain.cpu.setU16(SAVE + SAVE_LARGEST + em * 2, 200);
  assert.ok(!plain.frame().sprites.some((q) => q[7] === SILVER || q[7] === GOLD));
});

test("a monster's page is read from the disc as it's shown, and once", () => {
  const g = book();
  g.frame();
  assert.equal(g.disc.reads.length, 1);
  for (const button of [0, B.r, B.triangle, B.l]) g.frame(button);
  assert.equal(g.disc.reads.length, 1, "its other pages are the same read");
  g.frame(B.down);
  g.frame(B.up);
  assert.equal(g.disc.reads.length, 3);
  assert.ok(g.disc.reads.every(({ bytes }) => bytes <= DISC_PAGE_BYTES));
});

test("a page that can't be read says so, the list still there, and is read later", () => {
  const g = book();
  const good = g.frame().prints;
  g.disc.opens = false;
  const f = g.frame(B.down);
  assert.ok(
    f.prints.some((p) => p.startsWith("Can't read this page")) && f.prints.includes("Pink Rathian"),
  );
  assert.ok(g.frame(B.up).prints.some((p) => p.startsWith("Can't read this page")));
  g.disc.opens = true;
  let last: string[] = [];
  for (let k = 0; k < 32; k++) last = g.frame().prints;
  assert.deepEqual(last, good);
});
