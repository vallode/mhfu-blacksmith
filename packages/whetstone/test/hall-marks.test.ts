import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { HALL_MARKS_OBJECTS } from "../src/blob/hall-marks-object.js";
import { LANGUAGES_OBJECTS } from "../src/blob/languages-object.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import {
  bootBlob,
  NET_EXTERNS_AT,
  netShareObjects,
  type Objects,
  SAVE,
  SHARED_PORT,
} from "./game.js";
import { saved } from "./save-data.js";

// The EU disc's, as src/patches/hall-marks.ts finds them.
const DRAW = 0x09a78f30;
const TABLE = 0x09a28950;
const PRINT = 0x08891474;
const PRINTER_GLOBAL = 0x08a631a8;
const HUD_GLOBAL = 0x089cbbec;
const FILL = 0x08827000;
const FRAME = 0x08828000;
const TITLE_BAR = 0x08829000;
const SPRITE = 0x0882a000;
const SPRITES = 0x089a0000;
const RESET = 0x088988ec;
const SCAN = 0x08899874;
const SOUND = 0x0882b000;
const SOUND_OBJECT = 0x08a63000;
/** requests.ts's table, 8 bytes a monster: `+4` u, `+5` v, `+6` whether it has an icon. */
const MONSTERS = 0x08a90000;
const SCAN_INFO = 0x0890e4b0;
const PEER_LIST = 0x0890e4c0;
const NETCONF = 0x0890e370;
const MESSAGE = 0x09a7b790;
const NET_GLOBAL = 0x09a0b544;
const BEGIN = 0x088acc60;
const MEET = 0x088a748c;
const LINKS = 0x09a11ef0;
const EXTERNS = {
  rf_hall_draw: DRAW,
  rf_hall_table: TABLE,
  rf_hall_frame: FRAME,
  rf_hall_title_bar: TITLE_BAR,
  rf_hall_net_reset: RESET,
  rf_hall_net_scan: SCAN,
  rf_print: PRINT,
  rf_printer: PRINTER_GLOBAL,
  rf_fill: FILL,
  rf_town_hud: HUD_GLOBAL,
  rf_sound: SOUND,
  rf_sound_object: SOUND_OBJECT,
  rf_menu_confirm: 0x4000,
  rf_hud_sprite: SPRITE,
  rf_hud_sprites: SPRITES,
  rf_req_disc_table: MONSTERS,
  rf_hall_scan_info: SCAN_INFO,
  rf_hall_peer_list: PEER_LIST,
  rf_hall_netconf: NETCONF,
  rf_hall_message: MESSAGE,
  rf_hall_net: NET_GLOBAL,
  rf_hall_begin: BEGIN,
  rf_hall_meet: MEET,
  rf_hall_links: LINKS,
  /** ppsspp-setup.c's: PPSSPP's settings are written, and wait for the next start. */
  rf_setup_waits: 0x08a8f000,
  rf_setup_local: 0x08a8f008,
  /** hall-entry.c's: the join without a dialog, and whether the hall filled up meanwhile. */
  rf_hall_join: 0x08a8f010,
  rf_hall_filled: 0x08a8f020,
  rf_hall_full_id: 0x09b0555c,
  rf_hall_scan_on: 0x08a8f030,
  /** ... and a map's name. */
  rf_hall_map_name: 0x08a8f040,
  ...NET_EXTERNS_AT,
};
const NET_STATE = 0x09a50000;
const SOCKET = 7;
const CALLS = [DRAW, SCAN_INFO, PEER_LIST, NETCONF, MESSAGE, BEGIN, MEET, DRAW] as const;
/** The hall's own call of the draw, and another of the same list. */
const OWN = 0;
const OTHER = 7;

const PRINTER = 0x08b10000;
const COLOUR = PRINTER + 0x12e;
const HUD = 0x08b20000;
/** lobby_task's object, its state 5 the list. */
const OBJECT = 0x08b30000;
const CTRL = 0x09ffe000;
const BUSY = 0x12c0;
const SELECT = 0x0001;
const CROSS = 0x4000;
const CIRCLE = 0x2000;
const DOWN = 0x0040;
const NET = 0x09a0c000;
const NET_FAILED = NET + 0x1afc;
/** The game's scan buffer (812 bytes), its length, and its peer list's. */
const ENTRIES = 0x09a28534;
const LENGTH = 0x09a20000;
const ROOM = 0x32c;
const PEERS = 0x09a30000;
/** The connect's dialog params (EU 0x09A1DB0C) and their group (EU 0x09A1DB00). */
const PARAMS = 0x09a1db0c;
const GROUP = 0x09a1db00;
const GAME_HEADING = 0x09b10000;
const FULL = 0x0055;
const ERROR = 0x0077;

const BEACON = ["WHTSTN01", [0x3e, 0x5d, 0x1a, 0xbe, 0x7b, 0xd8]] as const;
/** The roster's header: the halls in use, and how many hunters the roster lists. */
function header(halls: number[], hunters: number): Entry {
  const bits = halls.reduce((m, h) => m | (1 << h), 0);
  return ["WHSTHALL", [0x06, 0xff, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, hunters]];
}
const hall = (n: number) => `MHP2Q0${String(n).padStart(2, "0")}`;

type Entry = readonly [string | Buffer, readonly number[]];
/** A hunter's two roster entries, as apps/adhoc-server/src/hall.ts lists them. */
function hunter(h: number, slot: number, name: string, state: number): Entry[] {
  const utf16 = Buffer.alloc(16);
  utf16.write(name, "utf16le");
  return [0, 1].map((half) => [
    utf16.subarray(half * 8, half * 8 + 8),
    [0x06, h, slot, half, state, 0x57],
  ]);
}

/** A NUL-ended UTF-8 string in the CPU's memory. */
const CODES = /^[A-Z]{2}( (~C00)?[A-Z]{2})*$/;
/** Languages as printed, with a * before each in yellow. */
function starred(text: string, colour: number): string {
  let yellow = colour === 5;
  return text
    .split(" ")
    .map((code) => ((yellow &&= !code.startsWith("~C00")) ? "*" : "") + code.replace("~C00", ""))
    .join(" ");
}

function utf8(cpu: { u8(a: number): number }, at: number): string {
  const bytes: number[] = [];
  for (let c = cpu.u8(at); c !== 0; c = cpu.u8(++at)) bytes.push(c);
  return Buffer.from(bytes).toString("utf8");
}

/** The option by which the hunter picks a hall, not the game. */
const HALL_PICKED = SAVE + 0x6ade3;

function game(more: Record<string, number> = {}, objects: Objects = []) {
  const g = bootBlob({
    objects: [...decodeObjects(HALL_MARKS_OBJECTS), ...objects, ...netShareObjects()],
    externs: { ...EXTERNS, rf_hall_list_site: FIRST_CALL_SITE + OWN, ...more },
    hooks: { calls: CALLS.map((target, k) => ({ call: 0x08900000 + k * 8, target })) },
    names: { DRAW, SCAN_INFO, PEER_LIST, NETCONF, MESSAGE, PRINT, BEGIN, MEET },
  });
  const { cpu, arg } = g;
  let waits = 0;
  let local = 0;
  cpu.native.set(EXTERNS.rf_setup_waits, () => waits);
  cpu.native.set(EXTERNS.rf_setup_local, () => local);
  const hooks = g.hooks!;
  const stub = (target: number) => hooks.calls[CALLS.indexOf(target as (typeof CALLS)[number])]!;
  /** hall-entry.c's: whether it takes a join, those it was offered, and whether the hall filled up. */
  const entry = { takes: 0, filled: 0, joins: [] as { hall: string; room: number }[], bssid: 0 };
  cpu.native.set(EXTERNS.rf_hall_join, () => {
    assert.equal(arg(0), PARAMS);
    const at = arg(1);
    const name = Buffer.from(at ? [...Array(8).keys()].map((k) => cpu.u8(at + 8 + k)) : "none");
    entry.bssid = at ? cpu.u8(at + 16) : 0;
    entry.joins.push({ hall: name.toString("latin1").replace(/\0+$/, ""), room: arg(2) });
    return entry.takes;
  });
  cpu.native.set(EXTERNS.rf_hall_filled, () => {
    const was = entry.filled;
    entry.filled = 0;
    return was;
  });
  cpu.setU16(EXTERNS.rf_hall_full_id, FULL);
  /** ... and whether the list's own scan is still under way. */
  let scanOn = 0;
  cpu.native.set(EXTERNS.rf_hall_scan_on, () => scanOn);
  const MAP_NAME = 0x09b10200;
  cpu.write(MAP_NAME, Buffer.from("Snowy Mountains (Night)\0"));
  cpu.native.set(EXTERNS.rf_hall_map_name, () => (arg(0) === 21 ? MAP_NAME : 0));
  let list: Entry[] = [];
  let peers: number[][] = [];
  let scanError = 0;
  let peerError = 0;
  const scanCalls: number[] = [];
  let printed: { x: number; y: number; text: string; colour: number; glyph: number }[] = [];
  let icons: number[][] = [];
  let fills: number[][] = [];
  const scans: string[] = [];
  const actions: number[] = [];
  /** PPSSPP's sceNetAdhocctlGetScanInfo and GetPeerList: the size with no buffer, else what fits. */
  const fill = (size: number, items: Buffer[]) => {
    const length = arg(0);
    const buf = arg(1);
    if (!buf) {
      cpu.setU32(length, items.length * size);
      return 0;
    }
    const n = Math.min(items.length, Math.floor(cpu.u32(length) / size));
    for (let k = 0; k < n; k++) {
      cpu.write(buf + k * size, items[k]!);
      cpu.setU32(buf + k * size, k + 1 < n ? buf + (k + 1) * size : 0);
    }
    cpu.setU32(length, n * size);
    return 0;
  };
  cpu.native.set(SCAN_INFO, () => {
    scanCalls.push(arg(1));
    if (scanError) return scanError;
    return fill(
      28,
      list.map(([name, bssid]) => {
        const e = Buffer.alloc(28);
        if (typeof name === "string") e.write(name, 8, "latin1");
        else name.copy(e, 8);
        Buffer.from(bssid).copy(e, 16);
        return e;
      }),
    );
  });
  cpu.native.set(PEER_LIST, () =>
    peerError
      ? (cpu.setU32(arg(0), 0), peerError)
      : fill(
          152,
          peers.map((mac) => {
            const e = Buffer.alloc(152);
            Buffer.from(mac).copy(e, 132);
            return e;
          }),
        ),
  );
  cpu.native.set(DRAW, () => assert.fail("the game's own list"));
  cpu.native.set(FILL, () => (fills.push([arg(1), arg(2), arg(3), arg(4)]), 0));
  for (const drawn of [FRAME, TITLE_BAR, SOUND]) cpu.native.set(drawn, () => 0);
  cpu.native.set(SPRITE, () => (icons.push([arg(1), arg(2), arg(5)]), 0));
  cpu.native.set(RESET, () => (scans.push("reset"), 0));
  cpu.native.set(SCAN, () => {
    scans.push(`scan ${arg(1)}`);
    cpu.setU32(NET + BUSY, 1);
    return 0;
  });
  const FULL_TEXT = 0x09b10100;
  cpu.write(FULL_TEXT, Buffer.from("(full)\0"));
  cpu.native.set(MESSAGE, () => (arg(1) === FULL ? FULL_TEXT : GAME_HEADING));
  cpu.native.set(PRINT, () => {
    assert.equal(utf8(cpu, arg(3)), "%s");
    printed.push({
      ...{ x: arg(1), y: arg(2), text: utf8(cpu, arg(4)) },
      ...{ colour: cpu.u8(COLOUR), glyph: cpu.u8(PRINTER + 0x12c) },
    });
    return 0;
  });
  cpu.native.set(NETCONF, () => (actions.push(cpu.u32(PARAMS + 0x30)), 0));
  cpu.native.set(BEGIN, () => 0);
  /** The features' shared socket: what the disc sends the server, and what comes. */
  const sent: Buffer[] = [];
  const inbox: { from: readonly number[]; data: Buffer }[] = [];
  cpu.native.set(NET_EXTERNS_AT.rf_net_ether, () => 0);
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_create, () => SOCKET);
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_delete, () => 0);
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_send, () => {
    assert.deepEqual([...cpu.bytes(arg(1), 6)], BEACON[1]);
    assert.equal(arg(2), SHARED_PORT);
    sent.push(Buffer.from(cpu.bytes(arg(3), cpu.reg[8]!)));
    return 0;
  });
  cpu.native.set(NET_EXTERNS_AT.rf_net_pdp_recv, () => {
    const next = inbox[0];
    if (!next) return 0x80410709;
    // As PPSSPP: one longer than the room stays first in the queue.
    if (next.data.length > cpu.u32(cpu.reg[8]! >>> 0)) return 0x80400706;
    inbox.shift();
    cpu.write(arg(1), Buffer.from(next.from));
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  cpu.setU32(NET_EXTERNS_AT.rf_net_state, NET_STATE);
  cpu.setU8(NET_EXTERNS_AT.rf_net_link, 1);
  cpu.setU8(NET_EXTERNS_AT.rf_net_link + 5, 4);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(NET_GLOBAL, NET);
  cpu.setU32(HUD_GLOBAL, HUD);
  cpu.setU32(OBJECT + 0x1c, 5);
  g.init();
  cpu.setU8(HALL_PICKED, 1);

  return {
    cpu,
    blob: g.blob,
    /** The game's call of `target`, through the hook. */
    call: (target: number, args: number[]) => cpu.call(stub(target), args),
    actions,
    scans,
    scanCalls,
    entry,
    sent,
    inbox,
    /** The game's own net: up in a hall. */
    online: () => cpu.setU32(NET_STATE + NET_EXTERNS_AT.rf_net_online, 1),
    offline: () => cpu.setU32(NET_STATE + NET_EXTERNS_AT.rf_net_online, 0),
    set scanOn(value: number) {
      scanOn = value;
    },
    set waits(value: number) {
      waits = value;
    },
    set local(value: number) {
      local = value;
    },
    lan: () => cpu.call(g.symbol("rf_online_lan"), []) !== 0,
    judged: () => cpu.call(g.symbol("rf_online_judged"), []) !== 0,
    set list(entries: Entry[]) {
      list = entries;
    },
    set peers(macs: number[][]) {
      peers = macs;
    },
    set scanError(code: number) {
      scanError = code;
    },
    set peerError(code: number) {
      peerError = code;
    },
    /** The scan's end: the game's call with its 812 bytes. Returns the groups it got. */
    scan(): string[] {
      cpu.setU32(LENGTH, ROOM);
      cpu.fill(ENTRIES, ROOM, 0xee);
      cpu.call(stub(SCAN_INFO), [LENGTH, ENTRIES]);
      const n = cpu.u32(LENGTH) / 28;
      const out: string[] = [];
      for (let k = 0; k < n; k++) {
        const at = ENTRIES + k * 28;
        assert.equal(cpu.u32(at), k + 1 < n ? at + 28 : 0, "next");
        out.push(
          cpu
            .bytes(at + 8, 8)
            .toString("latin1")
            .replace(/\0+$/, ""),
        );
        // As the game's scan end does: the halls it got are found.
        const h = /^MHP2Q0(\d\d)$/.exec(out[k]!);
        if (h) cpu.setU8(TABLE + Number(h[1]) * 16 + 0xc, 1);
      }
      return out;
    },
    /**
     * A frame of the list, the cursor on `cursor`: each hall's row, a dot "●" for
     * a hunter of its, and
     * "-" before a hall that's grey and "▶" before the yellow one under the cursor; the lines beside it; the keys; and the monsters' icons.
     */
    frame(cursor: number, call = OWN) {
      printed = [];
      icons = [];
      fills = [];
      cpu.setU8(COLOUR, 3);
      cpu.call(hooks.calls[call]!, [OBJECT, cursor]);
      assert.equal(cpu.u8(COLOUR), 3, "the printer as it was");
      const [title, ...rest] = printed;
      const rows = Array<string>(24).fill("");
      const lines = new Map<number, string>();
      let keys = "";
      // The first of the arrow's columns, the tallest.
      const drawn = fills.filter(([, , w, h]) => w === 1 && h !== 1);
      const arrow = [drawn[0]![0]! + 10, drawn[0]![1]! - 1];
      assert.equal(drawn.length, 5, "one arrow");
      let row = 0;
      for (const { x, y, text: raw, colour, glyph } of rest) {
        const codes = CODES.test(raw);
        const text = codes ? starred(raw, colour) : raw;
        assert.ok(y >= 24 && (y <= 225 || y >= 250), `${text} at ${y}`);
        const keyed = text.startsWith("~B"); // its icons are two columns each: measured below
        const ends = x + [...raw.replaceAll(/~C\d\d/g, "")].length * 7;
        assert.ok(x >= 8 && (keyed || ends <= 466), text);
        if (y >= 250) {
          keys = text;
          const columns = raw.replaceAll(/~B\d\d/g, "..").length;
          assert.equal(x + columns * 7, 468, "the keys end at the window's right edge");
        } else if (x >= 232) lines.set(y, lines.has(y) ? `${lines.get(y)} | ${text}` : text);
        else if (/^\d\d$/.test(text)) {
          row = Number(text) - 1;
          const chosen = colour === 5;
          assert.equal(chosen, x === arrow[0] && y === arrow[1], "yellow, by the arrow");
          rows[row] = (chosen ? "▶" : colour === 10 ? "-" : "") + text;
        } else {
          assert.equal(glyph, codes ? 14 : 10);
          const right = x + (codes ? raw.replaceAll("~C00", "").length * 7 : text.length * 10);
          assert.ok(right <= (codes ? (row < 12 ? 120 : 228) : (row < 12 ? 22 : 130) + 61), text);
          rows[row] += " " + text;
        }
      }
      return { title: title!.text, rows, lines: [...lines.values()], keys, icons };
    },
    /** What was printed since the last `frame`, cleared. */
    printed: () => {
      const was = printed;
      printed = [];
      return was;
    },
    /** The last text of the frame in yellow. */
    yellow: () => printed.filter((p) => p.colour === 5).at(-1)!.text,
    /** What it says of a hall. */
    shown(cursor: number): string[] {
      return this.frame(cursor).lines;
    },
    /** A pad read with these buttons held; what the game gets of them. */
    press(buttons = 0): number {
      cpu.setU32(CTRL + 4, buttons);
      g.hook(2, CTRL);
      return cpu.u32(CTRL + 4);
    },
    /** The net's scan ends. */
    scanEnds: () => cpu.setU32(NET + BUSY, 0),
    /** A frame's pad read (hook 2). */
    pad: () => g.hook(2, CTRL),
    errorText: () => {
      const at = cpu.call(stub(MESSAGE), [0x09b00000, ERROR]) >>> 0;
      return at === GAME_HEADING ? "(game's)" : utf8(cpu, at);
    },
    /** The game's GetPeerList calls: the size, then the list with that much room. */
    peerList(room?: number): number[] {
      cpu.setU32(LENGTH, 0);
      cpu.call(stub(PEER_LIST), [LENGTH, 0]);
      const size = cpu.u32(LENGTH);
      cpu.setU32(LENGTH, room ?? size);
      cpu.call(stub(PEER_LIST), [LENGTH, PEERS]);
      const n = cpu.u32(LENGTH) / 152;
      const out: number[] = [];
      for (let k = 0; k < n; k++) {
        assert.equal(cpu.u32(PEERS + k * 152), k + 1 < n ? PEERS + (k + 1) * 152 : 0, "next");
        out.push(cpu.u8(PEERS + k * 152 + 132 + 5));
      }
      return [size / 152, ...out];
    },
    /** The connect's dialog for `group` with `action`; the action it started with. */
    connect(group: string, action = 2): number {
      cpu.fill(GROUP, 8, 0);
      cpu.write(GROUP, Buffer.from(group, "latin1"));
      cpu.setU32(PARAMS + 0x34, GROUP);
      cpu.setU32(PARAMS + 0x30, action);
      cpu.call(stub(NETCONF), [PARAMS]);
      return actions[actions.length - 1]!;
    },
  };
}

/** Whetstone's server with the roster: every hall, the header, the beacon, the hunters. */
const ROSTERED: Entry[] = [
  BEACON,
  ...Array.from({ length: 24 }, (_, n): Entry => [hall(n), [0x02, 1, 2, 3, 4, n]]),
  ["POKKE", [0x02, 9, 9, 9, 9, 9]],
  header([0, 2, 5], 5),
  ...hunter(0, 0, "ellis", 5),
  ...hunter(2, 0, "Bravo", 2),
  ...hunter(2, 1, "Carlotta", 0),
  ...hunter(5, 0, "Dan", 3),
  ...hunter(5, 1, "Eve", 5),
];

test("with the roster, the game gets the halls with hunters in and the other groups, as before", () => {
  const g = game();
  g.list = ROSTERED;
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000", "MHP2Q002", "MHP2Q005", "POKKE"]);
  assert.equal(g.cpu.u8(NET_FAILED), 0);
  // Its own call had room for all of it; the game's buffer isn't read.
  assert.notEqual(g.scanCalls[0], ENTRIES);
});

test("every hall is listed, with a dot for each hunter, out on a quest or not", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  const { title, rows } = g.frame(1);
  assert.equal(title, "Online Gathering Hall");
  assert.equal(rows[0], "01 ●");
  assert.equal(rows[1], "▶02");
  assert.equal(rows[2], "03 ●●");
  assert.equal(rows[3], "-04");
  assert.equal(rows[5], "06 ●●");
  assert.equal(rows[23], "-24");
  // Another call of the game's draws the same list, with no Refresh.
  assert.deepEqual(g.frame(1, OTHER).rows, rows);
});

test("more than four in a hall are four dots", () => {
  const g = game();
  const many = (h: number, states: number[]) =>
    states.flatMap((state, slot) => hunter(h, slot, `H${slot}`, state));
  const halls = [0, 1].map((h): Entry => [hall(h), [2, 0, 0, 0, 0, h]]);
  g.list = [
    BEACON,
    header([0, 1], 11),
    ...halls,
    ...many(0, [2, 2, 2, 5, 5]),
    ...many(1, [2, 2, 2, 2, 2, 5]),
  ];
  g.scan();
  const { rows } = g.frame(0);
  assert.equal(rows[0], "▶01 ●●●●");
  assert.equal(rows[1], "02 ●●●●");
});

test("beside the list, the cursor's hall's hunters: in it, and out on a quest", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  assert.deepEqual(g.shown(0), ["Hall 01", "Out on a quest", "ellis"]);
  assert.deepEqual(g.shown(2), ["Hall 03", "In the hall", "Bravo, Carlotta"]);
  // A quest taken isn't one under way: Dan's still in the hall.
  assert.deepEqual(g.shown(5), ["Hall 06", "In the hall", "Dan", "Out on a quest", "Eve"]);
  assert.deepEqual(g.shown(1), ["Hall 02", "Empty"]);
  assert.deepEqual(g.shown(30), g.shown(0), "no hall at all");
});

/** A party's entries, as the server makes them (apps/adhoc-server/src/hall.ts, partyEntries). */
function party(
  h: number,
  k: number,
  slots: number[],
  minutes: number,
  quest: string,
  monster?: number,
  stars = 0,
  map = 0,
  limit = 0,
  poster = 0,
): Entry[] {
  const bytes = Buffer.concat([
    Buffer.from([slots.reduce((bits, s) => bits | (1 << s), 0), minutes]),
    Buffer.from(quest),
    Buffer.from(
      monster === undefined
        ? []
        : [0, monster, stars, ...(map || limit || poster ? [map, limit, poster] : [])],
    ),
  ]);
  const count = Math.ceil(bytes.length / 8);
  return Array.from({ length: count }, (_, part) => [
    bytes.toString("latin1", part * 8, part * 8 + 8),
    [0x06, h, 0x10 | k, part, count, 0x57],
  ]);
}

/** A game whose hall 0 has these hunters, those in `inHall` in it and the rest out, and what it shows. */
function withParties(names: string[], inHall: number[], ...more: Entry[]) {
  const g = game();
  g.cpu.write(MONSTERS + 11 * 8 + 4, Buffer.from([36, 72, 1]));
  g.list = [
    BEACON,
    header([0], names.length),
    [hall(0), [2, 0, 0, 0, 0, 1]],
    ...names.flatMap((name, slot) => hunter(0, slot, name, inHall.includes(slot) ? 2 : 5)),
    ...more,
  ];
  // The game gets none of it.
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000"]);
  return g.frame(0);
}

test("each party's quest, how long it's been out, and its monster", () => {
  const { lines, icons } = withParties(
    ["Ana", "Ben"],
    [1],
    ...party(0, 0, [0], 12, "Absolute Power", 11),
  );
  assert.deepEqual(lines, [
    "Hall 01",
    "In the hall",
    "Ben",
    "Out on a quest | 12 min",
    "Absolute Power",
    "Ana",
  ]);
  assert.equal(icons.length, 1);
  // A monster with no icon, none, or one past the table: the quest from the left, as from an older server.
  for (const monster of [12, undefined, 0, 250]) {
    const one = withParties(["Ana"], [], ...party(0, 0, [0], 12, "Absolute Power", monster));
    assert.deepEqual(one.lines, ["Hall 01", "Out on a quest | 12 min", "Absolute Power", "Ana"]);
    assert.deepEqual(one.icons, []);
  }
  // The longest name fills its five entries, with the monster's.
  const longest = "Magazine: Battle of the Great Birds";
  const full = withParties(["Ana"], [], ...party(0, 0, [0], 125, longest, 11));
  assert.deepEqual(full.lines, [
    "Hall 01",
    "Out on a quest | 125 min",
    "Magazine: Battle of the",
    "Great Birds",
    "Ana",
  ]);
  assert.equal(full.icons.length, 1);
});

test("a quest's stars are before its name, G-rank's with a G", () => {
  const show = (quest: string, stars: number, monster = 0) =>
    withParties(["Ana"], [], ...party(0, 0, [0], 1, quest, monster, stars)).lines.slice(2);
  assert.deepEqual(show("Absolute Power", 5), ["★5 | Absolute Power", "Ana"]);
  assert.deepEqual(show("Absolute Power", 0x12, 11), ["G★2 | Absolute Power", "Ana"]);
  // The longest, by its icon: only the first line makes way for them.
  assert.deepEqual(show("Magazine: Battle of the Great Birds", 0x13, 11), [
    "G★3 | Magazine: Battle of",
    "the Great Birds",
    "Ana",
  ]);
});

test("a quest's name with no spaces wraps between characters", () => {
  const show = (quest: string) =>
    withParties(["Ana"], [], ...party(0, 0, [0], 1, quest, 11, 0x13)).lines.slice(2);
  assert.deepEqual(show("あいうえおかきくけこさ"), ["G★3 | あいうえおかきくけ", "こさ", "Ana"]);
  assert.deepEqual(show("A Superlongworddddddddddddddddddddd"), [
    "G★3 | A",
    "Superlongwordddddddddddd",
    "ddddddddd",
    "Ana",
  ]);
});

test("SELECT waits for the list's own scan to be over", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  g.scanOn = 1;
  g.frame(0);
  g.press(SELECT);
  assert.match(g.frame(0).keys, /Refreshing/);
  assert.deepEqual(g.scans, []);
  assert.equal(g.press(CROSS), 0);
  g.scanOn = 0;
  g.frame(0);
  assert.deepEqual(g.scans, ["reset", "scan 0"]);
  // PPSSPP has the last scan's list until the answer: not taken for this one's.
  assert.equal(g.cpu.call(g.blob.symbols.get("rf_hall_listed")!, []), 0);
  g.scanEnds();
  g.frame(0);
  assert.equal(g.cpu.call(g.blob.symbols.get("rf_hall_listed")!, []), 1);
});

test("parties in any order, one with no quest's name, and those of none", () => {
  const six = ["Ana", "Ben", "Cat", "Dan", "Eve", "Fay"];
  const first = party(0, 0, [0, 3], 125, "Reckless Bulldrome Hunter");
  // As PPSSPP lists them.
  const { lines } = withParties(six, [2], ...party(0, 1, [1], 0, ""), ...[...first].reverse());
  assert.deepEqual(lines, [
    "Hall 01",
    "In the hall",
    "Cat",
    "Out on a quest | 125 min",
    "Reckless Bulldrome Hunter",
    "Ana, Dan",
    "Out on a quest | 0 min",
    "Ben",
    "Out on a quest",
    "Eve, Fay",
  ]);
  // One with a part missing, or of hunters who aren't out, isn't shown.
  const without = ["Hall 01", "In the hall", "Cat", "Out on a quest", "Ana, Ben, Dan, Eve, Fay"];
  assert.deepEqual(
    withParties(six, [2], ...first.slice(1), ...party(0, 1, [2], 7, "Quest")).lines,
    without,
  );
  // The next scan has none of it.
  assert.deepEqual(withParties(six, [2]).lines, without);
});

test("a full hall wraps inside its window, a line for each three", () => {
  const eight = Array<string>(8).fill("Annelies");
  assert.deepEqual(withParties(eight, [...eight.keys()]).lines, [
    "Hall 01",
    "In the hall",
    "Annelies, Annelies, Annelies,",
    "Annelies, Annelies, Annelies,",
    "Annelies, Annelies",
  ]);
});

test("a quest's map and time limit, its minutes no more than that", () => {
  const show = (minutes: number, map: number, limit: number) =>
    withParties(["Ana"], [], ...party(0, 0, [0], minutes, "Absolute Power", 11, 5, map, limit));
  assert.deepEqual(show(6, 21, 50).lines, [
    "Hall 01",
    "Out on a quest | 6/50 min",
    "★5 | Absolute Power",
    "Snowy Mountains (Night)",
    "Ana",
  ]);
  assert.equal(show(53, 21, 50).lines[1], "Out on a quest | 50/50 min");
  // A map it doesn't know, and no limit.
  assert.deepEqual(show(6, 99, 0).lines.slice(1), [
    "Out on a quest | 6 min",
    "★5 | Absolute Power",
    "Ana",
  ]);
});

test("who posted the quest is first and yellow", () => {
  const show = (names: string[], poster: number) => {
    const g = game();
    const slots = [...names.keys()];
    g.list = [
      BEACON,
      header([0], names.length),
      [hall(0), [2, 0, 0, 0, 0, 1]],
      ...names.flatMap((name, slot) => hunter(0, slot, name, 5)),
      ...party(0, 0, slots, 6, "Hunt", 0, 5, 21, 50, poster),
    ];
    g.scan();
    const { lines } = g.frame(0);
    return { lines: lines.slice(4), yellow: g.yellow() };
  };
  const names = ["Ana", "Ben", "Cat"];
  assert.deepEqual(show(names, 3), { lines: ["Cat | , Ana, Ben"], yellow: "Cat" });
  assert.deepEqual(show(names, 1), { lines: ["Ana | , Ben, Cat"], yellow: "Ana" });
  assert.deepEqual(show(["Ana"], 1), { lines: ["Ana"], yellow: "Ana" });
  // Nobody known, one who isn't out with them, or no place at all.
  for (const poster of [0, 4, 9, 255])
    assert.deepEqual(show(names, poster), { lines: ["Ana, Ben, Cat"], yellow: "★5" });
  // A long list still wraps between names, the yellow one's width counted.
  const four = Array<string>(4).fill("Annelies");
  assert.deepEqual(show(four, 2).lines, ["Annelies | , Annelies, Annelies,", "Annelies"]);
});

test("two parties and those in the hall fit whole; with more to say, the maps go first", () => {
  const two = (quest: string) =>
    withParties(
      ["Ana", "Ben", "Cat", "Dan"],
      [0],
      ...party(0, 0, [1, 2], 31, "Absolute Power", 11, 5, 21, 50),
      ...party(0, 1, [3], 6, quest, 11, 0x11, 21, 50),
    );
  const whole = two("Absolute Power");
  assert.equal(whole.icons.length, 2);
  assert.deepEqual(whole.lines, [
    "Hall 01",
    "In the hall",
    "Ana",
    "Out on a quest | 31/50 min",
    "★5 | Absolute Power",
    "Snowy Mountains (Night)",
    "Ben, Cat",
    "Out on a quest | 6/50 min",
    "G★1 | Absolute Power",
    "Snowy Mountains (Night)",
    "Dan",
  ]);
  const longer = two("Magazine: The Tyrant Tigrex");
  assert.equal(longer.icons.length, 2);
  assert.deepEqual(longer.lines.slice(3), [
    "Out on a quest | 31/50 min",
    "★5 | Absolute Power",
    "Ben, Cat",
    "Out on a quest | 6/50 min",
    "G★1 | Magazine: The",
    "Tyrant Tigrex",
    "Dan",
  ]);
});

test("four hunters each on their own quest fit under one heading, each with its minutes", () => {
  const four = ["Ana", "Ben", "Cat", "Dan"];
  const each = (quest: string, from = 0, ...place: number[]) =>
    four.slice(from).flatMap((_, k) => party(0, k, [from + k], 6 + k, quest, 11, 0x13, ...place));
  const { lines, icons } = withParties(four, [], ...each("Absolute Power", 0, 21, 50));
  assert.deepEqual(icons, []);
  assert.deepEqual(lines, [
    "Hall 01",
    "Out on a quest",
    ...four.flatMap((name, k) => [`${6 + k}/50 min | G★3 | Absolute Power`, name]),
  ]);
  // A name wraps if they all fit so, and is cut if not.
  const wraps = withParties(four, [0, 1], ...each("Reckless Bulldrome Hunter", 2));
  assert.deepEqual(wraps.icons.length, 2);
  const named = "Reckless Bulldrome Hunter";
  assert.deepEqual(withParties(four, [], ...each(named, 1, 21, 50)).lines.slice(1, 5), [
    "Out on a quest",
    "6/50 min | G★3 | Reckless",
    "Bulldrome Hunter",
    "Ben",
  ]);
  assert.deepEqual(withParties(four, [], ...each(named, 0, 21, 50)).lines, [
    "Hall 01",
    "Out on a quest",
    ...four.flatMap((name, k) => [`${6 + k}/50 min | G★3 | Reckless Bulld...`, name]),
  ]);
  // Three of the longest names, and one in the hall.
  const quest = "Magazine: Battle of the Great Birds";
  assert.deepEqual(withParties(four, [0], ...each(quest, 1)).lines.slice(3), [
    "Out on a quest",
    ...["Ben", "Cat", "Dan"].flatMap((name, k) => [
      `${6 + k} min | G★3 | Magazine: Battle...`,
      name,
    ]),
  ]);
  // Cut between two characters.
  assert.equal(
    withParties(four, [], ...each("テスト".repeat(3) + "テ", 0, 21, 50)).lines[2],
    "6/50 min | G★3 | テストテストテ...",
  );
  // More than there's room for stops at the window's end (frame checks where each line is).
  const eight = Array<string>(8).fill("Annelies");
  withParties(eight, [4, 5, 6, 7], ...[0, 1, 2, 3].flatMap((k) => party(0, k, [k], 99, quest, 11)));
});

test("a name or quest with the print's codes in it shows as it is, a ~ as -", () => {
  const { lines } = withParties(["%s~C05"], [], ...party(0, 0, [0], 3, "100% ~sure"));
  assert.deepEqual(lines.slice(2), ["100% -sure", "%s-C05"]);
});

test("SELECT scans again with the list up, × and ○ kept from the game until it's done", () => {
  const g = game();
  g.list = [BEACON, header([], 0)];
  g.scan();
  /** A frame of the game's: the pad's read, then the list drawn. */
  const frame = (buttons = 0) => {
    const got = g.press(buttons);
    return { got, keys: g.frame(0).keys };
  };
  assert.deepEqual(frame(), { got: 0, keys: "~B01 Join   ~B07 Refresh" });
  assert.equal(frame(CROSS).got, CROSS);
  frame();
  assert.equal(frame(SELECT | CROSS).got, SELECT);
  assert.deepEqual(g.scans, ["reset", "scan 0"]);
  assert.deepEqual(frame(SELECT | CROSS | CIRCLE | DOWN), {
    got: SELECT | DOWN,
    keys: "~B01 Join   ~B07 Refreshing...",
  });
  frame();
  frame(SELECT);
  assert.equal(g.scans.length, 2, "one at a time");
  frame();
  g.list = ROSTERED;
  g.scan();
  g.scanEnds();
  assert.equal(frame().keys, "~B01 Join   ~B07 Refresh");
  assert.deepEqual(g.shown(2), ["Hall 03", "In the hall", "Bravo, Carlotta"]);
  assert.equal(frame(CROSS | CIRCLE).got, CROSS | CIRCLE);
});

test("a button held as the refresh ends is kept until it's let go", () => {
  const g = game();
  g.frame(0);
  g.press(SELECT);
  g.frame(0);
  assert.equal(g.press(CROSS), 0);
  g.scanEnds();
  g.frame(0);
  assert.equal(g.press(CROSS), 0);
  assert.equal(g.press(CROSS | DOWN), DOWN);
  g.frame(0);
  g.press();
  assert.equal(g.press(CROSS), CROSS);
});

test("on a disc where ○ confirms, × is the one given back", () => {
  const g = game({ rf_menu_confirm: CIRCLE, rf_menu_back: CROSS });
  g.frame(0);
  g.press(SELECT);
  g.frame(0);
  assert.equal(g.press(CROSS | CIRCLE), 0);
  for (let k = 0; k < 300; k++) {
    g.press();
    g.frame(0);
  }
  assert.equal(g.press(CROSS | CIRCLE), CROSS);
  assert.equal(g.frame(0).keys, "~B07 Refreshing...", "joining is off, and back is never said");
});

test("a scan that never ends lets the hunter leave after ten seconds", () => {
  const g = game();
  g.frame(0);
  g.press(SELECT);
  g.frame(0);
  let frames = 0;
  while (!g.press(CIRCLE)) {
    g.frame(0);
    assert.ok(++frames < 1000);
  }
  assert.ok(frames > 280 && frames <= 300, `${frames} frames at 30 a second`);
  assert.equal(g.press(CROSS), 0);
  assert.equal(g.frame(0).keys, "~B07 Refreshing...");
});

test("SELECT anywhere but on the list is the game's, and doesn't scan", () => {
  const g = game();
  assert.equal(g.press(SELECT | CROSS), SELECT | CROSS);
  g.press();
  g.frame(0);
  assert.deepEqual(g.scans, [], "not remembered for when the list opens");
  // On the frame a hall is chosen or the net has failed, or in the other drawing.
  g.cpu.setU32(OBJECT + 0x1c, 6);
  g.press(SELECT);
  g.frame(0);
  g.cpu.setU32(OBJECT + 0x1c, 5);
  g.frame(0);
  g.press();
  g.cpu.setU8(NET_FAILED, 1);
  g.press(SELECT);
  g.frame(0);
  g.cpu.setU8(NET_FAILED, 0);
  g.frame(0);
  assert.deepEqual(g.scans, []);
  // Closed, it gives the buttons back.
  g.press();
  g.press(SELECT);
  g.frame(0);
  assert.equal(g.scans.length, 2);
  for (let k = 0; k < 3; k++) g.press();
  assert.equal(g.press(CROSS), CROSS);
});

test("a name the game's font can't take in one byte goes as UTF-8", () => {
  const g = game();
  g.list = [BEACON, header([0], 1), [hall(0), [2, 0, 0, 0, 0, 1]], ...hunter(0, 0, "Zoë★", 2)];
  g.scan();
  assert.deepEqual(g.shown(0), ["Hall 01", "In the hall", "Zoë★"]);
});

test("a roster short of what its header says: the halls in use have one dot, and nobody is named", () => {
  const g = game();
  const [, second] = hunter(0, 0, "Bravo", 2);
  // Half a name is no hunter, so the roster lists 1 of the header's 2.
  g.list = [
    BEACON,
    header([0, 1], 2),
    [hall(0), [2, 0, 0, 0, 0, 1]],
    [hall(1), [2, 0, 0, 0, 0, 2]],
    second!,
    ...hunter(1, 0, "Carlotta", 2),
  ];
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000", "MHP2Q001"]);
  const { rows } = g.frame(0);
  assert.equal(rows[0], "▶01 ●");
  assert.equal(rows[1], "02 ●");
  assert.deepEqual(g.shown(0), ["Hall 01", "Hunters inside"]);
  assert.deepEqual(g.shown(1), ["Hall 02", "Hunters inside"]);
});

test("a hall in use that the roster left out still has a dot", () => {
  const g = game();
  g.list = [
    BEACON,
    header([0, 9], 1),
    [hall(0), [2, 0, 0, 0, 0, 1]],
    [hall(1), [2, 0, 0, 0, 0, 2]],
    [hall(9), [2, 0, 0, 0, 0, 3]],
    ...hunter(0, 0, "ellis", 2),
  ];
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000", "MHP2Q009"]);
  const { rows } = g.frame(0);
  assert.equal(rows[0], "▶01 ●");
  assert.equal(rows[1], "-02");
  assert.equal(rows[9], "10 ●");
  assert.deepEqual(g.shown(9), ["Hall 10", "Hunters inside"]);
});

/** How many are in each hall, as the server lists them when it can't name them all. */
function counts(halls: Record<number, number>): Entry {
  const bytes = Buffer.alloc(12);
  for (const [h, n] of Object.entries(halls)) bytes[Number(h) >> 1]! |= n << (4 * (Number(h) & 1));
  return [bytes.subarray(0, 8), [0x06, 0xfe, ...bytes.subarray(8)]];
}

test("a hall the roster left out has a dot for each hunter, and says how many", () => {
  const g = game();
  const halls = Array.from({ length: 24 }, (_, n): Entry => [hall(n), [0x02, 1, 2, 3, 4, n]]);
  const full: Entry[] = [
    BEACON,
    header([0, 9, 22, 23], 1),
    counts({ 0: 1, 9: 4, 22: 3, 23: 4 }),
    ...halls,
    ...hunter(0, 0, "ellis", 2),
  ];
  g.list = full;
  assert.deepEqual(g.scan(), ["WHTSTN01", hall(0), hall(9), hall(22), hall(23)], "not the game's");
  const { rows } = g.frame(0);
  assert.equal(rows[0], "▶01 ●");
  assert.equal(rows[9], "10 ●●●●");
  assert.equal(rows[22], "23 ●●●");
  assert.equal(rows[23], "24 ●●●●");
  assert.deepEqual(g.shown(0), ["Hall 01", "In the hall", "ellis"]);
  assert.deepEqual(g.shown(9), ["Hall 10", "Hunters: 4"]);
  assert.deepEqual(g.shown(1), ["Hall 02", "Empty"]);
  g.connect(hall(22));
  g.connect(hall(23));
  assert.deepEqual(
    g.entry.joins.map(({ room }) => room),
    [1, 0],
    "a place in one, none in the full one",
  );
  // The next scan's roster has room for all: the counts are gone with the last one.
  g.list = [BEACON, header([9], 1), ...halls, ...hunter(9, 0, "Dan", 2)];
  g.scan();
  assert.equal(g.frame(0).rows[9], "10 ●");
  assert.equal(g.frame(0).rows[23], "-24");
});

test("all eight of a hall are named, however long their names are in UTF-8", () => {
  const { lines } = withParties(Array<string>(8).fill("ハンターハンター"), [...Array(8).keys()]);
  assert.equal(lines.join().match(/ハンターハンター/g)?.length, 8);
});

test("names of one letter have their commas too", () => {
  assert.deepEqual(withParties(["A", "Ben", "C"], [0, 1, 2]).lines[2], "A, Ben, C");
});

test("a name without its start shows ?", () => {
  const g = game();
  g.list = [BEACON, header([0], 1), [hall(0), [2, 0, 0, 0, 0, 1]], ...hunter(0, 0, "", 2)];
  g.scan();
  assert.equal(g.frame(0).rows[0], "▶01 ●");
  assert.deepEqual(g.shown(0), ["Hall 01", "In the hall", "?"]);
});

test("a server without the roster: the halls it lists have one dot, and nobody is named", () => {
  const g = game();
  g.list = [BEACON, [hall(3), [2, 0, 0, 0, 0, 3]]];
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q003"]);
  assert.equal(g.frame(3).rows[3], "▶04 ●");
  assert.deepEqual(g.shown(3), ["Hall 04", "Hunters inside"]);
});

test("roster entries that aren't one are left to the game", () => {
  const g = game();
  g.list = [
    BEACON,
    header([], 0),
    ["BADHALL", [0x06, 24, 0, 0, 0, 0x57]], // hall 24
    ["BADSLOT", [0x06, 0, 8, 0, 0, 0x57]], // hunter 8
    ["BADHALF", [0x06, 0, 0, 2, 0, 0x57]], // half 2
    ["BADEND", [0x06, 0, 0, 0, 0, 0x58]],
    ["BADPARTY", [0x06, 0, 0x14, 0, 1, 0x57]], // party 4
    ["BADPART", [0x06, 0, 0x10, 1, 1, 0x57]], // part 1 of 1
    ["BADPARTS", [0x06, 0, 0x10, 0, 6, 0x57]], // 6 parts
  ];
  assert.deepEqual(g.scan(), [
    "WHTSTN01",
    "BADHALL",
    "BADSLOT",
    "BADHALF",
    "BADEND",
    "BADPARTY",
    "BADPART",
    "BADPARTS",
  ]);
  assert.deepEqual(g.shown(0), ["Hall 01", "Empty"]);
});

test("the game's buffer takes what fits, the beacon first", () => {
  const g = game();
  g.list = [BEACON, ...Array.from({ length: 40 }, (_, n): Entry => [`G${n}`, [2, 0, 0, 0, 1, n]])];
  const got = g.scan();
  assert.equal(got.length, Math.floor(ROOM / 28));
  assert.equal(got[0], "WHTSTN01");
});

test("a scan without the beacon refuses, once", () => {
  const g = game();
  g.list = [header([0], 1), [hall(0), [2, 0, 0, 0, 0, 1]], ...hunter(0, 0, "ellis", 2)];
  assert.deepEqual(g.scan(), []);
  assert.equal(g.cpu.u8(NET_FAILED), 1);
  assert.match(g.errorText(), /adhoc\.vallode\.com\nand packet relay \(1\.20\+\) to Yes/);
  assert.equal(g.errorText(), "(game's)");
  // Nothing is joined as listed, and nothing is shown.
  assert.equal(g.connect(hall(0)), 2);
  assert.deepEqual(g.shown(0), ["Hall 01", "Empty"]);
});

test("refused while PPSSPP's settings wait for the next start, it says to start again", () => {
  const g = game();
  g.waits = 1;
  g.list = [];
  g.scan();
  assert.match(g.errorText(), /^PPSSPP is set up[^]*start it again, in PPSSPP\n1\.20 or later\.$/);
});

test("a scan that fails is the game's own call, with its own error", () => {
  const g = game();
  g.scanError = -0x7fbef97e;
  g.cpu.setU32(LENGTH, ROOM);
  const result = g.call(SCAN_INFO, [LENGTH, ENTRIES]);
  assert.equal(result | 0, -0x7fbef97e);
  assert.deepEqual(g.scanCalls.slice(-1), [ENTRIES]);
  assert.equal(g.cpu.u8(NET_FAILED), 0);
});

test("a scan that fails says nothing of who's in, and forgets the last one's halls", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  assert.equal(g.connect(hall(5)), 5);
  g.scanError = -0x7fbef97e;
  g.cpu.setU32(LENGTH, ROOM);
  g.call(SCAN_INFO, [LENGTH, ENTRIES]);
  assert.equal(g.connect(hall(5)), 2);
  g.cpu.fill(TABLE, 24 * 16, 0); // as the game's scan end clears it
  assert.deepEqual(g.shown(5), ["Hall 06"]);
  assert.equal(g.frame(5).rows[0], "01", "not grey: nobody has said it's empty");
});

test("a hall the scan listed is joined, not looked for; anything else connects as it did", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  assert.equal(g.connect(hall(5)), 5, "with hunters in");
  assert.equal(g.connect(hall(7)), 5, "empty, but listed");
  assert.equal(g.connect("POKKE"), 2);
  assert.equal(g.connect(hall(7), 0), 0, "another action");
  // A server without the roster lists only the halls with hunters in.
  g.list = [BEACON, [hall(1), [2, 0, 0, 0, 0, 1]]];
  g.scan();
  assert.equal(g.connect(hall(1)), 5);
  assert.equal(g.connect(hall(7)), 2);
});

test("a hall the scan listed is offered to hall-entry.c, with whether it has a place", () => {
  const g = game();
  const join = (h: number) => {
    g.connect(hall(h));
    return g.entry.joins.splice(0);
  };
  const four = [0, 1, 2, 3].flatMap((slot) => hunter(3, slot, `H${slot}`, 0));
  const halls = Array.from({ length: 24 }, (_, n): Entry => [hall(n), [0x02, 1, 2, 3, 4, n]]);
  g.list = [BEACON, ...halls, header([3, 5], 5), ...four, ...hunter(5, 0, "Dan", 3)];
  g.scan();
  assert.deepEqual(join(5), [{ hall: hall(5), room: 1 }]);
  assert.deepEqual(join(7), [{ hall: hall(7), room: 1 }], "empty");
  assert.deepEqual(join(3), [{ hall: hall(3), room: 0 }], "full");
  g.connect("POKKE");
  assert.deepEqual(g.entry.joins.splice(0), [{ hall: "none", room: 0 }], "not a hall");
  // The game picks the hall, and tries the next if this one has filled up.
  g.cpu.setU8(HALL_PICKED, 0);
  assert.deepEqual(join(5), [{ hall: hall(5), room: 0 }]);
  g.cpu.setU8(HALL_PICKED, 1);
  // Whole, but for a hall past the 64 hunters it takes.
  g.list = [BEACON, ...halls, header([5, 20], 1), ...hunter(5, 0, "Dan", 3)];
  g.scan();
  assert.deepEqual(join(20), [{ hall: hall(20), room: 0 }], "in use, by who knows how many");
  assert.deepEqual(join(5), [{ hall: hall(5), room: 1 }]);
  assert.deepEqual(join(7), [{ hall: hall(7), room: 1 }]);
  // A roster that's short, or none: nobody knows whether there's a place.
  g.list = [BEACON, ...halls, header([5], 3), ...hunter(5, 0, "Dan", 3)];
  g.scan();
  assert.deepEqual(join(5), [{ hall: hall(5), room: 0 }]);
  g.list = [BEACON, [hall(1), [2, 0, 0, 0, 0, 1]]];
  g.scan();
  assert.deepEqual(join(1), [{ hall: hall(1), room: 0 }]);
  assert.deepEqual(join(7), [{ hall: "none", room: 0 }], "not listed");
  g.connect(hall(1), 0);
  assert.deepEqual(g.entry.joins, [], "another action");
});

test("a scan's list is there early once Whetstone's beacon is in it", () => {
  const g = game();
  const listed = () => g.cpu.call(g.blob.symbols.get("rf_hall_listed")!, []);
  g.list = [];
  assert.equal(listed(), 0);
  g.list = [[hall(1), [2, 0, 0, 0, 0, 1]]];
  assert.equal(listed(), 0, "another server's");
  g.list = ROSTERED;
  assert.notEqual(listed(), 0);
  assert.equal(g.cpu.u8(NET_FAILED), 0);
  g.scanError = -0x7fbef97e;
  assert.equal(listed(), 0);
});

test("a join hall-entry.c takes starts no dialog", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  g.connect(hall(5));
  const dialogs = g.actions.length;
  g.entry.takes = 1;
  g.connect(hall(5));
  assert.equal(g.actions.length, dialogs);
  g.entry.takes = 0;
  g.connect(hall(5));
  assert.equal(g.actions.length, dialogs + 1);
});

test("a hall that filled up as the hunter came in says it's full, once", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  g.entry.filled = 1;
  assert.equal(g.errorText(), "(full)");
  assert.equal(g.errorText(), "(game's)");
});

test("the peer list leaves the beacon out, for the size and the list", () => {
  const g = game();
  const beacon = [...BEACON[1]];
  const peer = (n: number) => [2, 0, 0, 0, 0, n];
  g.peers = [peer(1), beacon, peer(2)];
  assert.deepEqual(g.peerList(), [2, 1, 2]);
  assert.deepEqual(g.peerList(152), [2, 1]);
  g.peers = [beacon];
  assert.deepEqual(g.peerList(), [0]);
  g.peers = [peer(1), peer(2), peer(3)];
  assert.deepEqual(g.peerList(), [3, 1, 2, 3]);
});

const SESSION = 0x09a50000;
const FAILED = 7;
/** The server's, always on the list in a hall. */
const beacon = [...BEACON[1]];
/** A party as it departs, this hunter its second: `at(seconds)` steps the connects, and gives the links' states. */
function departing(states: number[], began = 10) {
  const g = game();
  const float = (at: number, value: number) => {
    const raw = Buffer.alloc(4);
    raw.writeFloatLE(value);
    g.cpu.write(at, raw);
  };
  const mac = (k: number) => [2, 0, 0, 0, 0, k];
  g.cpu.write(SESSION, Buffer.alloc(0x158));
  g.cpu.write(LINKS, Buffer.alloc(0x80));
  g.cpu.write(SESSION + 0x22, Buffer.from([states.length, 1]));
  const depart = (from: number) =>
    states.forEach((state, k) => {
      g.cpu.setU32(LINKS + k * 0x20, state);
      float(LINKS + k * 0x20 + 8, from);
      g.cpu.write(LINKS + k * 0x20 + 0xc, Buffer.from(mac(k)));
    });
  depart(began);
  g.peers = [beacon];
  let steps = 0;
  g.cpu.native.set(MEET, () => {
    steps++;
    return 1;
  });
  return {
    g,
    mac,
    depart,
    at(seconds: number) {
      float(SESSION + 0x78, seconds);
      const before = steps;
      assert.equal(g.call(MEET, [SESSION]), 1, "the game's own answer");
      assert.equal(steps, before + 1, "the game's step runs");
      return states.map((_, k) => g.cpu.u32(LINKS + k * 0x20));
    },
  };
}

test("departing, a link to a hunter off the peer list for more than 4 seconds fails, and only theirs", () => {
  for (const trying of [1, 2, 3, 4, 5]) {
    const p = departing([trying, 6, trying]);
    p.g.peers = [p.mac(0), beacon];
    assert.deepEqual(p.at(10.95), [trying, 6, trying]);
    assert.deepEqual(p.at(14.9), [trying, 6, trying]);
    assert.deepEqual(p.at(15), [trying, 6, FAILED]);
  }
});

test("departing, a link that's up, given up or nobody's is left alone", () => {
  for (const state of [0, 6, 7, 8]) {
    const p = departing([state, 6]);
    p.at(10);
    assert.deepEqual(p.at(30), [state, 6]);
  }
  // This hunter's own, in whatever state: they're never on their own list.
  const own = departing([6, 3]);
  own.at(10);
  assert.deepEqual(own.at(30), [6, 3]);
});

test("departing, a hunter back on the peer list in time starts the wait again", () => {
  const p = departing([3, 6]);
  p.at(10);
  p.g.peers = [p.mac(0), beacon];
  p.at(13);
  p.g.peers = [beacon];
  assert.deepEqual(p.at(15), [3, 6]);
  assert.deepEqual(p.at(19.9), [3, 6]);
  assert.deepEqual(p.at(20), [FAILED, 6]);
});

test("departing, a MAC whose first byte differs is still the hunter's, as PPSSPP has it", () => {
  const p = departing([3, 6]);
  p.g.peers = [[3, ...p.mac(0).slice(1)], beacon];
  p.at(10);
  assert.deepEqual(p.at(30), [3, 6]);
});

test("departing with this hunter's own login lost, an error or an empty list, nobody is given up on", () => {
  for (const [peers, error] of [
    [[beacon], 0x80410682],
    [[], 0],
  ] as const) {
    const p = departing([3, 6]);
    p.at(10);
    p.g.peers = [...peers];
    p.g.peerError = error;
    assert.deepEqual(p.at(13), [3, 6]);
    assert.deepEqual(p.at(20), [3, 6]);
    // Listed again: the wait starts over.
    p.g.peers = [beacon];
    p.g.peerError = 0;
    assert.deepEqual(p.at(21), [3, 6]);
    assert.deepEqual(p.at(26), [FAILED, 6]);
  }
});

test("departing on a LAN, where nobody lists a beacon, an empty list means the last of the others has gone", () => {
  const p = departing([3, 6]);
  p.g.local = 1;
  p.g.list = [];
  p.g.scan();
  assert.equal(p.g.lan(), true);
  p.g.peers = [p.mac(0)];
  assert.deepEqual(p.at(10), [3, 6]);
  p.g.peers = [];
  assert.deepEqual(p.at(13), [3, 6]);
  assert.deepEqual(p.at(17), [3, 6]);
  assert.deepEqual(p.at(18), [FAILED, 6]);
});

test("departing on a LAN, everyone off the list at once is this hunter's own login lost: nobody is given up on", () => {
  const p = departing([3, 6, 3]);
  p.g.local = 1;
  p.g.list = [];
  p.g.scan();
  p.g.peers = [p.mac(0), p.mac(2)];
  assert.deepEqual(p.at(10), [3, 6, 3]);
  p.g.peers = [];
  assert.deepEqual(p.at(12), [3, 6, 3]);
  assert.deepEqual(p.at(40), [3, 6, 3]);
});

test("departing on a LAN with an empty list from the start, only a party's one other hunter has gone", () => {
  const two = departing([3, 6]);
  two.g.local = 1;
  two.g.list = [];
  two.g.scan();
  two.g.peers = [];
  assert.deepEqual(two.at(10), [3, 6]);
  assert.deepEqual(two.at(15), [FAILED, 6]);
  // In a party of three it's this hunter's own login, even straight after one of two.
  const three = departing([3, 6, 3]);
  three.g.local = 1;
  three.g.list = [];
  three.g.scan();
  three.g.peers = [three.mac(0)];
  three.at(10);
  three.at(15);
  three.depart(2);
  three.g.peers = [];
  for (const second of [2, 12, 16, 40]) assert.deepEqual(three.at(second), [3, 6, 3]);
});

test("departing on a LAN, one whose link is up and then leaves counts as gone too", () => {
  const p = departing([6, 6, 3]);
  p.g.local = 1;
  p.g.list = [];
  p.g.scan();
  p.g.peers = [p.mac(0), p.mac(2)];
  p.at(10);
  p.g.peers = [p.mac(2)];
  p.at(11);
  p.g.peers = [];
  assert.deepEqual(p.at(12), [6, 6, 3]);
  assert.deepEqual(p.at(17), [6, 6, FAILED]);
});

test("departing on a LAN, hunters who leave one by one are all given up on", () => {
  const p = departing([3, 6, 3]);
  p.g.local = 1;
  p.g.list = [];
  p.g.scan();
  p.g.peers = [p.mac(0), p.mac(2)];
  p.at(10);
  p.g.peers = [p.mac(2)];
  assert.deepEqual(p.at(11), [3, 6, 3]);
  p.g.peers = [];
  assert.deepEqual(p.at(12), [3, 6, 3]);
  assert.deepEqual(p.at(17), [FAILED, 6, FAILED]);
});

test("a wait from an earlier quest doesn't count in the next, its clock on or started over", () => {
  for (const next of [100, 2]) {
    const p = departing([3, 6]);
    p.at(10); // off the list from here, and never seen again
    p.depart(next);
    assert.deepEqual(p.at(next + 0.5), [3, 6]);
    assert.deepEqual(p.at(next + 4.5), [3, 6]);
    assert.deepEqual(p.at(next + 5), [FAILED, 6]);
  }
});

test("outside a group, the peer list is the game's own call and error", () => {
  const g = game();
  g.peerError = 0x80410682;
  g.cpu.setU32(LENGTH, 0x1234);
  assert.equal(g.call(PEER_LIST, [LENGTH, PEERS]) >>> 0, 0x80410682);
  assert.equal(g.cpu.u32(LENGTH), 0);
});

test("a refusal not yet shown is forgotten once the net's teardown clears the failure byte", () => {
  const g = game();
  g.list = [];
  g.scan();
  assert.equal(g.cpu.u8(NET_FAILED), 1);
  g.cpu.setU8(NET_FAILED, 0);
  g.pad();
  assert.equal(g.errorText(), "(game's)");
});

test("the hall's bring-up gets Whetstone's product code", () => {
  const g = game();
  let product = "";
  g.cpu.native.set(BEGIN, () => ((product = g.cpu.string(g.cpu.reg[5]! >>> 0)), 0));
  g.cpu.write(0x089b2840, Buffer.from("ULES01213\0"));
  g.call(BEGIN, [1, 0x089b2840]);
  assert.equal(product, "WHST00002");
});

/** The server's ROSTERs to ask `number` (apps/adhoc-server/src/hall.ts, rosterPackets). */
function answers(number: number, entries: Entry[], from: readonly number[] = BEACON[1]) {
  const parts = Math.ceil(entries.length / 72);
  return Array.from({ length: parts }, (_, part) => {
    const some = entries.slice(part * 72, (part + 1) * 72);
    const data = Buffer.alloc(12 + some.length * 14);
    data.write("LNK1");
    data[4] = 27;
    data.set([number, part, parts, some.length], 8);
    some.forEach(([name, bssid], k) => {
      if (typeof name === "string") data.write(name, 12 + k * 14, "latin1");
      else name.copy(data, 12 + k * 14);
      data.set(bssid, 12 + k * 14 + 8);
    });
    return { from, data };
  });
}

/** A game that scanned, joined a hall and is in it, its list of halls closed. */
function inHall() {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  g.frame(2);
  g.online();
  for (let k = 0; k < 20; k++) g.pad();
  assert.equal(g.sent.length, 0, "a closed list asks nothing");
  return {
    ...g,
    /** `n` frames of the list, the pad read first. */
    frames(n: number, cursor: number) {
      let last = g.frame(cursor);
      for (let k = 0; k < n; k++) {
        g.pad();
        last = g.frame(cursor);
      }
      return last;
    },
    number: () => g.sent.at(-1)![8]!,
  };
}
const NOW = [
  header([2, 6], 3),
  ...hunter(2, 0, "Me", 2),
  ...hunter(6, 0, "Ana", 2),
  ...hunter(6, 1, "Ben", 5),
];

test("a list with a scan of its own asks the server nothing, even online", () => {
  const g = game();
  g.list = ROSTERED;
  g.scan();
  g.online();
  for (let k = 0; k < 200; k++) {
    g.frame(2);
    g.pad();
  }
  assert.equal(g.sent.length, 0);
  assert.deepEqual(g.shown(2), ["Hall 03", "In the hall", "Bravo, Carlotta"]);
});

test("in a hall the list asks the server who's in, and shows nothing of the old scan before it answers", () => {
  const g = inHall();
  const before = g.frames(1, 2);
  assert.deepEqual(before.lines, ["Hall 03"]);
  assert.ok(before.rows.every((row) => !/[●-]/.test(row)));
  assert.equal(g.sent.length, 1);
  assert.deepEqual([...g.sent[0]!], [...Buffer.from("LNK1"), 26, 0, 0, 0, g.number(), 0, 0, 0]);

  g.inbox.push(
    ...answers(g.number(), [...NOW, ...party(6, 0, [1], 12, "Reckless Bulldrome Hunter")]),
  );
  const { rows } = g.frames(1, 6);
  assert.equal(rows[0], "-01", "the scan had one in");
  assert.equal(rows[2], "03 ●");
  assert.equal(rows[6], "▶07 ●●");
  assert.equal(g.connect(hall(3)), 5, "the halls the scan listed are still there to join");
  assert.equal(g.entry.joins.at(-1)!.hall, hall(3), "by their entries in it");
  assert.deepEqual(g.shown(6), [
    "Hall 07",
    "In the hall",
    "Ana",
    "Out on a quest | 12 min",
    "Reckless Bulldrome Hunter",
    "Ben",
  ]);
});

test("an open list asks again: after 2 seconds with no answer, then every 3; one opened again asks at once", () => {
  const g = inHall();
  g.frames(61, 2);
  assert.equal(g.sent.length, 1);
  g.frames(1, 2);
  assert.equal(g.sent.length, 2);
  g.inbox.push(...answers(g.number(), NOW));
  g.frames(90, 2);
  assert.equal(g.sent.length, 2);
  g.frames(1, 2);
  assert.equal(g.sent.length, 3);
  g.inbox.push(...answers(g.number(), NOW));
  g.frames(90, 2);
  assert.equal(g.sent.length, 3);
  g.frames(1, 2);
  assert.equal(g.sent.length, 4);
  for (let k = 0; k < 200; k++) g.pad();
  assert.equal(g.sent.length, 4, "closed");
  assert.deepEqual(g.frames(1, 6).lines, ["Hall 07"], "what it said is old now");
  assert.equal(g.sent.length, 5);
});

test("a hall picked in another is scanned for with no list: the next list asks, not shows that scan", () => {
  const g = inHall();
  g.frames(1, 2);
  g.scan();
  for (let k = 0; k < 20; k++) g.pad();
  const asks = g.sent.length;
  assert.deepEqual(g.frames(1, 2).lines, ["Hall 03"]);
  assert.equal(g.sent.length, asks + 1);
});

test("asks with no answer come further apart, so one that takes seconds still counts", () => {
  const g = inHall();
  const at: number[] = [];
  for (let k = 0; k < 1700; k++) {
    const asks = g.sent.length;
    g.frames(1, 6);
    if (g.sent.length > asks) at.push(k);
  }
  assert.deepEqual(
    at.map((k, n) => (n ? k - at[n - 1]! : k)),
    [0, 61, 121, 181, 241, 301, 301, 301],
  );
});

test("answers that take longer than the asks are apart keep the list up", () => {
  const g = inHall();
  const due: { at: number; number: number }[] = [];
  let filled = 0;
  for (let k = 0; k < 3000; k++) {
    const asks = g.sent.length;
    const { lines } = g.frames(1, 6);
    if (g.sent.length > asks) due.push({ at: k + 105, number: g.number() });
    if (due[0]?.at === k) g.inbox.push(...answers(due.shift()!.number, NOW));
    if (lines.length > 1) filled = filled || k;
    else assert.equal(filled, 0, `gone again after ${k - filled} frames`);
  }
  assert.ok(filled);
});

test("a hunter named as a hall's group is a hunter, and the hall is joined by its own entry", () => {
  const g = game();
  // Half of the name, as UTF-16, is the bytes "MHP2Q005".
  const forged = Buffer.concat([Buffer.from("MHP2Q005"), Buffer.alloc(8)]).toString("utf16le");
  g.list = [
    header([2], 2),
    ...hunter(2, 0, forged, 2),
    ...hunter(2, 1, "Bravo", 2),
    ...ROSTERED.slice(0, 26),
  ];
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q002", "POKKE"]);
  assert.match(g.shown(2)[2]!, /, Bravo$/);
  assert.equal(g.frame(2).rows[2], "▶03 ●●");
  assert.equal(g.connect(hall(5)), 5);
  assert.equal(g.entry.bssid, 0x02, "not the hunter's");
});

test("an answer stands for two asks with none, and not past the socket", () => {
  const g = inHall();
  g.frames(1, 6);
  g.inbox.push(...answers(g.number(), NOW));
  assert.match(g.frames(2, 6).lines[2]!, /^Ana/);
  // Two asks, neither answered, and what they said until a third is due.
  g.frames(2 * 91, 6);
  assert.match(g.frames(1, 6).lines[2]!, /^Ana/);
  assert.deepEqual(g.frames(181, 6).lines, ["Hall 07"]);
  g.inbox.push(...answers(g.number(), NOW));
  assert.match(g.frames(2, 6).lines[2]!, /^Ana/);
  g.offline();
  assert.deepEqual(g.frames(2, 6).lines, ["Hall 07"]);
});

test("an answer to another ask, in part, malformed or not the server's changes nothing", () => {
  const g = inHall();
  g.frames(1, 6);
  const n = g.number();
  const full = [
    header([0, 1, 2, 3, 4, 5, 6, 7], 64),
    ...Array.from({ length: 8 }, (_, h) =>
      Array.from({ length: 8 }, (_, s) => hunter(h, s, `H${h}${s}`, 2)).flat(),
    ).flat(),
  ];
  const [first, second] = answers(n, full);
  const bad = (at: number, value: number) => {
    const data = Buffer.from(first!.data);
    data[at] = value;
    return { from: BEACON[1], data };
  };
  g.inbox.push(
    ...answers(n + 1, NOW),
    ...answers(n, NOW, [2, 2, 2, 2, 2, 2]),
    bad(9, 2),
    bad(10, 0),
    bad(10, 4),
    bad(11, 71),
    bad(11, 73),
    { from: BEACON[1], data: first!.data.subarray(0, 900) },
    { from: BEACON[1], data: first!.data.subarray(0, 10) },
    second!,
  );
  for (let k = 0; k < 8; k++) assert.deepEqual(g.frames(1, 6).lines, ["Hall 07"]);
  assert.equal(g.inbox.length, 0);
  // The rest of it, the parts out of order.
  g.inbox.push(first!);
  const { rows } = g.frames(1, 6);
  assert.equal(rows[7], "08 ●●●●");
  assert.match(g.shown(7)[2]!, /^H70, H71/);
});

/** What the server says a hall speaks (apps/adhoc-server/src/languages.ts): languages by their numbers from 1. */
const speaks = (h: number, ...numbers: number[]): Entry => [
  Buffer.from([...numbers, ...Array<number>(8 - numbers.length).fill(0)]),
  [6, h, 0x20, 0, 0, 0x57],
];
const SPOKEN: Entry[] = [...ROSTERED, speaks(2, 2, 1), speaks(5, 9, 40, 1)];
const SQUARE = 0x8000;
const START = 0x0008;
const SAVED = saved("languages");
const HIDDEN = saved("language_tags_hidden");

/** With languages.c in too. */
function speaking() {
  const more = {
    ...{ rf_languages_site: 0xffff, rf_window: 0x0882d000, rf_text_draw: 0x08a80040 },
    ...{ rf_who_plate_colours: 0x0893abac, rf_who_players: 0x08a70100 },
    ...{ rf_who_units: 0x08a70104, rf_who_members: 0x08a70108 },
  };
  const g = game(more, decodeObjects(LANGUAGES_OBJECTS));
  g.cpu.native.set(more.rf_window, () => 0);
  return g;
}

test("each hall's languages are after its dots, the two that say most, and all by its name", () => {
  const g = speaking();
  g.cpu.setU16(SAVED, 1);
  g.list = SPOKEN;
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000", "MHP2Q002", "MHP2Q005", "POKKE"]);
  const { rows, lines } = g.frame(0);
  assert.equal(lines[0], "Hall 01");
  assert.equal(rows[0], "▶01 ●", "nobody there has said");
  assert.equal(rows[2], "03 ●● *EN ES", "the one this player speaks first, in yellow");
  assert.equal(rows[5], "06 ●● *EN JA", "one it doesn't know is left out");
  assert.equal(g.frame(2).lines[0], "Hall 03 | *EN ES");
  g.list = [...ROSTERED, speaks(2, 2, 3, 4, 5, 1, 6, 7, 8)];
  g.scan();
  assert.equal(g.frame(2).rows[2], "▶03 ●● *EN ES");
  assert.equal(g.frame(2).lines[0], "Hall 03 | *EN ES PT FR DE IT PL");
  g.cpu.setU16(SAVED, 0x82);
  assert.equal(g.frame(2).rows[2], "▶03 ●● *ES *RU");
  g.cpu.setU16(SAVED, 0);
  assert.equal(g.frame(2).rows[2], "▶03 ●● ES PT");
  g.cpu.setU8(HIDDEN, 1);
  assert.equal(g.frame(2).rows[2], "▶03 ●● ES PT", "Language tags is of names");
  g.list = ROSTERED;
  g.scan();
  assert.equal(g.frame(2).rows[2], "▶03 ●●", "only the last scan's");
  assert.equal(g.frame(2).lines[0], "Hall 03");
});

test("a list with more text than the printer keeps is drawn as it goes", () => {
  const g = speaking();
  let drawn = 0;
  g.cpu.native.set(0x08a80040, () => (drawn++, 0));
  g.list = SPOKEN;
  g.scan();
  g.frame(2);
  assert.equal(drawn, 0);
  g.cpu.setU8(PRINTER + 0x134 + 4, 100);
  g.frame(2);
  assert.equal(drawn, 1);
});

test("a disc without Languages lists the halls as ever, and says it doesn't take them", () => {
  const g = game();
  g.list = SPOKEN;
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000", "MHP2Q002", "MHP2Q005", "POKKE"]);
  assert.deepEqual(g.shown(2), ["Hall 03", "In the hall", "Bravo, Carlotta"]);
  assert.ok(!g.frame(2).keys.includes("~B03"));
  assert.equal(g.press(SQUARE), SQUARE, "□ is the game's");
});

test("in a hall it asks for them too, and takes an answer in three parts", () => {
  const g = speaking();
  g.online();
  for (let k = 0; k < 2; k++) {
    g.frame(2);
    g.pad();
  }
  const ask = g.sent.find((s) => s[4] === 26)!;
  assert.deepEqual([...ask.subarray(8)], [ask[8], 1, 0, 0]);
  const filler = Array.from({ length: 146 }, (_, k): Entry => [`X${k}`, [2, 0, 0, 0, 0, k]]);
  const parts = answers(ask[8]!, [...NOW, ...filler, speaks(6, 9)]);
  assert.equal(parts.length, 3);
  g.inbox.push(...parts);
  g.pad();
  assert.equal(g.frame(6).lines[0], "Hall 07 | JA");
});

test("□ opens the languages in the list's place, with the buttons kept from the game until they're let go", () => {
  const g = speaking();
  g.list = ROSTERED;
  g.scan();
  assert.ok(g.frame(2).keys.endsWith("   ~B03 Languages"));
  assert.equal(g.press(SQUARE), 0);
  const drawn = () => {
    g.printed();
    g.call(DRAW, [OBJECT, 2]);
    return g.printed().map((p) => p.text);
  };
  assert.equal(drawn()[0], "Languages you speak");
  assert.equal(g.press(SQUARE | CROSS), 0);
  assert.equal(g.cpu.u16(SAVED), 1, "English, ticked");
  assert.equal(g.press(SELECT), 0);
  drawn();
  assert.deepEqual(g.scans, [], "no refresh meanwhile");
  assert.equal(g.press(CIRCLE), 0);
  assert.equal(g.press(CIRCLE), 0, "still held: the game would leave the list");
  assert.equal(drawn()[0], "Online Gathering Hall");
  assert.equal(g.press(0), 0);
  assert.equal(g.press(CIRCLE), CIRCLE);
  // The pad's other bits, as the wireless switch's on a PSP, are never let go: they hold nothing up.
  const WIRELESS = 0x40000;
  g.press(WIRELESS);
  drawn();
  g.press(WIRELESS | SQUARE);
  assert.equal(drawn()[0], "Languages you speak");
  assert.equal(g.press(WIRELESS | CIRCLE), WIRELESS);
  assert.equal(g.press(WIRELESS), WIRELESS);
  assert.equal(g.press(WIRELESS | CIRCLE), WIRELESS | CIRCLE);
  // The list closing takes it along.
  g.press(0);
  drawn();
  g.press(SQUARE);
  for (let k = 0; k < 4; k++) g.press(0);
  assert.equal(g.press(START), START);
});

test("without the beacon, a local ad hoc server opens the hall list with plain marks and sends no ROSTER_ASK", () => {
  const g = game();
  g.list = [
    [hall(0), [2, 1, 2, 3, 4, 5]],
    [hall(3), [2, 1, 2, 3, 4, 6]],
  ];

  // Public or missing server: still refused.
  assert.equal(g.judged(), false);
  assert.deepEqual(g.scan(), []);
  assert.equal(g.judged(), true);
  g.call(BEGIN, [1, 0x089b2840]);
  assert.equal(g.judged(), false, "the next hall's net may be on another server");
  assert.equal(g.cpu.u8(NET_FAILED), 1);
  assert.equal(g.lan(), false);

  // Local server: allowed on LAN, occupied marks fall back to the plain scan.
  g.cpu.setU8(NET_FAILED, 0);
  g.local = 1;
  assert.deepEqual(g.scan(), ["MHP2Q000", "MHP2Q003"]);
  assert.equal(g.cpu.u8(NET_FAILED), 0);
  assert.equal(g.lan(), true);
  const f = g.frame(0);
  assert.equal(f.rows[0], "▶01 ●");
  assert.equal(f.rows[1], "-02");
  assert.equal(f.rows[3], "04 ●");
  assert.deepEqual(f.lines, ["Hall 01", "Hunters inside"]);
  assert.deepEqual(g.shown(1), ["Hall 02", "Empty"]);

  // With packet relay on Yes, which PPSSPP's own server doesn't have, every hall's window says so.
  g.call(BEGIN, [1, 0x089b2840]);
  g.local = 2;
  g.scan();
  assert.equal(g.lan(), true);
  const WARNING = [
    "Packet relay is on",
    "For LAN play, everyone should",
    "turn it off: close the game and",
    "set it to No in PPSSPP's",
    "Networking settings.",
  ];
  assert.deepEqual(g.shown(0), ["Hall 01", "Hunters inside", ...WARNING]);
  assert.deepEqual(g.shown(1), ["Hall 02", "Empty", ...WARNING]);
  g.call(BEGIN, [1, 0x089b2840]);
  g.local = 1;
  g.scan();
  assert.deepEqual(g.shown(1), ["Hall 02", "Empty"]);

  // A refresh doesn't read PPSSPP's settings again; the hall's next net does.
  g.local = 0;
  assert.deepEqual(g.scan(), ["MHP2Q000", "MHP2Q003"]);
  g.call(BEGIN, [1, 0x089b2840]);
  assert.deepEqual(g.scan(), []);
  g.cpu.setU8(NET_FAILED, 0);
  g.local = 1;
  assert.deepEqual(g.scan(), ["MHP2Q000", "MHP2Q003"]);

  // Inside a LAN hall, Select Destination doesn't ask a missing server for a roster.
  g.online();
  for (let k = 0; k < 20; k++) g.press(0); // close the initial scan's list
  for (let k = 0; k < 5; k++) {
    g.frame(0, OTHER);
    g.press(0);
  }
  assert.deepEqual(g.sent, []);

  // A later scan with Whetstone's beacon present (e.g. local Node server) isn't LAN mode.
  g.list = [BEACON, header([0], 1), ...hunter(0, 0, "Anna", 2), [hall(0), [2, 1, 2, 3, 4, 5]]];
  assert.deepEqual(g.scan(), ["WHTSTN01", "MHP2Q000"]);
  assert.equal(g.lan(), false);
  assert.deepEqual(g.shown(0), ["Hall 01", "In the hall", "Anna"]);
});
