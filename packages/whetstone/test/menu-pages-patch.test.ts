/**
 * The START menus' longer pages on the disc's side (`src/patches/menu-pages.ts`):
 * the calls it takes and the words it changes, on a stand-in EBOOT with the
 * shapes of the EU code it looks for. `menu-pages.test.ts` has the blob's side.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import type { HookSites, MenuSites } from "../src/patches/game-hooks.js";
import { BOX_SIGNATURE } from "../src/patches/menu.js";
import { menuPages, prepareMenuPages } from "../src/patches/menu-pages.js";
import { hi16, jalTo } from "../src/patches/mips.js";
import { HELP_DRAW_SIGNATURE } from "../src/patches/send-all.js";

const VADDR = 0x08804000;
const OFFSET = 0x40;
const SIZE = 0x8000;
const FRAME = 0x27bdff90; // addiu $sp, $sp, -0x70
const JR_RA = 0x03e00008;
const LABEL = 0x09a63198;
const SOUND = 0x08883988;
const SOUND_OBJECT = 0x08a62d8c;
const lo = (address: number) => address & 0xffff;

const NAV = VADDR + 0x100;
const BOX = VADDR + 0x400;
const HELP = VADDR + 0x800;
const HELP_RECT = VADDR + 0x7000;
/** Each menu's input and list, by the game's rows a page. */
const MENUS = [
  { size: 6, input: VADDR + 0x1000, list: VADDR + 0x2000, row: 18 },
  { size: 7, input: VADDR + 0x3000, list: VADDR + 0x4000, row: 17 },
] as const;
/** In the menus' code, from its start. */
const AT = { nav: 0x38, run: 0x100, box: 0xf8, label: 0x280, loop: 0x2ac, end: 0x2d8 };
/** The quest's hint, the function after its list. */
const HINT = MENUS[0].list + AT.end + 8;
const HINT_AT = { text: 0x78, box: 0xf0, second: 0xe0, end: 0x110 };

/** The stand-in, with `change` made to it, and what the finder is given. */
function eboot(change: (put: (vaddr: number, word: number) => void) => void = () => {}) {
  const buf = Buffer.alloc(OFFSET + SIZE);
  const put = (vaddr: number, word: number) =>
    void buf.writeUInt32LE(word >>> 0, OFFSET + vaddr - VADDR);
  // nav, as far as its page change's sound.
  put(NAV, FRAME);
  put(NAV + 0xd0, 0x3c020000 | hi16(SOUND_OBJECT));
  put(NAV + 0xd4, 0x8c440000 | lo(SOUND_OBJECT));
  put(NAV + 0xd8, 0x00002821);
  put(NAV + 0xdc, 0x24060011);
  put(NAV + 0xf0, jalTo(SOUND));
  BOX_SIGNATURE.forEach((w, k) => put(BOX + k * 4, w));
  HELP_DRAW_SIGNATURE.forEach((w, k) => put(HELP + k * 4, w));
  put(HELP + 0x25c, 0x3c100000 | hi16(HELP_RECT));
  put(HELP + 0x260, 0x26100000 | lo(HELP_RECT));
  for (const { size, input, list, row } of MENUS) {
    put(input, FRAME);
    put(input + AT.nav, jalTo(NAV));
    put(input + AT.nav + 4, 0x24070000 | (size * 2));
    put(list, FRAME);
    put(list + AT.box, jalTo(BOX));
    put(list + AT.label, jalTo(LABEL));
    put(list + AT.loop, 0x28030000 | (row << 21) | size); // slti $v1, row, size
    put(list + AT.end, JR_RA);
  }
  put(HINT, FRAME);
  put(HINT + HINT_AT.text, 0x240600b1);
  put(HINT + HINT_AT.second, 0x240600b1);
  put(HINT + HINT_AT.box, 0x240600a8);
  put(HINT + HINT_AT.end, JR_RA);
  change(put);
  const sites = { segment: { offset: OFFSET, vaddr: VADDR, size: SIZE } } as HookSites;
  const menus = MENUS.map(({ size, input, list }, menu) => ({
    menu,
    entry: size * 2 - 1,
    label: { call: list + AT.label, target: LABEL },
    run: { call: input + AT.run, target: 0 },
  })) as MenuSites[];
  return { buf, sites, menus };
}

test("the lists' rows are made 10 and 12, and the quest's hint goes under its longer list", () => {
  const { buf, sites, menus } = eboot();
  const before = Buffer.from(buf);
  const context = { game: { eboot: before }, sites, menus } as unknown as Parameters<
    typeof menuPages.prepare
  >[0];
  const part = menuPages.prepare(context);
  assert.ok(part && typeof part === "object");
  part.patch!({ eboot: () => buf } as unknown as Parameters<NonNullable<typeof part.patch>>[0]);
  const changed: Record<string, string> = {};
  for (let at = 0; at < buf.length; at += 4) {
    if (buf.readUInt32LE(at) === before.readUInt32LE(at)) continue;
    changed[(VADDR + at - OFFSET).toString(16)] = buf.readUInt32LE(at).toString(16);
  }
  const hex = (address: number) => address.toString(16);
  assert.deepEqual(changed, {
    [hex(MENUS[0].list + AT.loop)]: "2a43000a",
    [hex(HINT + HINT_AT.text)]: "240600f1",
    [hex(HINT + HINT_AT.second)]: "240600f1",
    [hex(HINT + HINT_AT.box)]: "240600e8",
    [hex(MENUS[1].list + AT.loop)]: "2a23000c",
  });
});

test("the blob gets the cursor moves, the lists' box() and the help bar's rect", () => {
  const { buf, sites, menus } = eboot();
  const found = prepareMenuPages(buf, sites, menus);
  assert.ok(typeof found === "object", String(found));
  assert.deepEqual(found.calls, [
    { call: MENUS[0].input + AT.nav, target: NAV, site: "rf_nav_quest_site" },
    { call: MENUS[1].input + AT.nav, target: NAV, site: "rf_nav_village_site" },
    { call: MENUS[0].list + AT.box, target: BOX, site: "rf_list_quest_site" },
    { call: MENUS[1].list + AT.box, target: BOX, site: "rf_list_village_site" },
  ]);
  assert.deepEqual(found.externs, {
    rf_help_rect: HELP_RECT,
    rf_menu_sound: SOUND,
    rf_menu_sound_object: SOUND_OBJECT,
  });
});

for (const [name, vaddr] of [
  ["a cursor move", MENUS[1].input + AT.nav],
  ["a list's box()", MENUS[0].list + AT.box],
  ["a list's row loop", MENUS[1].list + AT.loop],
  ["the hint's second text", HINT + HINT_AT.second],
  ["the hint's box", HINT + HINT_AT.box],
  ["the help bar's rect", HELP + 0x25c],
  ["box() itself", BOX],
  ["the page change's sound", NAV + 0xdc],
] as const) {
  test(`without ${name} where it should be, it's left out`, () => {
    const { buf, sites, menus } = eboot((put) => put(vaddr, 0));
    assert.equal(
      prepareMenuPages(buf, sites, menus),
      "this EBOOT's START menu paging doesn't match",
    );
  });
}

test("each added entry's help fits the help bar: two lines of up to 34 columns", () => {
  const blob = new URL("../blob/", import.meta.url);
  let entries = 0;
  for (const file of readdirSync(blob).filter((f) => f.endsWith(".c"))) {
    const source = readFileSync(new URL(file, blob), "utf8");
    for (const [, body] of source.matchAll(/struct rf_entry \w+ = \{([^}]*)\}/g)) {
      const strings = [...body!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
      assert.ok(strings.length >= 2, `${file}: a name and its help`);
      const lines = strings.slice(1).join("").split("\\n");
      assert.ok(lines.length <= 2, `${file}: ${lines.length} lines`);
      for (const line of lines) assert.ok(line.length <= 34, `${file}: "${line}"`);
      entries++;
    }
  }
  assert.ok(entries >= 5, `${entries} entries found`);
});
