/**
 * Languages (blob/languages.c) on the CPU: a hall of two, the local hunter
 * player 0 and a member player 1, their name tags, and the window the
 * languages are ticked in.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LANGUAGES as CARD_LANGUAGES } from "blacksmith/src/lib/online-card.js";
import { decodeObjects } from "../src/blob/link.js";
import { LANGUAGES_OBJECTS } from "../src/blob/languages-object.js";
import { FIRST_CALL_SITE, HOOK } from "../src/patches/game-hooks.js";
import { BUTTON, NET_EXTERNS_AT, SAVE, SHARED_PORT, bootBlob, netShareObjects } from "./game.js";
import { saved } from "./save-data.js";

const [EN, ES, PT, FR, DE] = [1, 2, 4, 8, 16] as const;
const JA = 1 << 8;
const NAME_PRINT = 0x088912bc;
const PAD_READ = 0x08868f50;
const CTRL = 0x09a40000;
const STATE = 0x09a30000;
const PLAYERS = 0x09a50000;
const UNITS = 0x09a4f07c;
const MEMBERS = 0x09a60000;
const PRINTER = 0x09a70000;
const HUD = 0x09a80000;
const UNIT = (n: number) => 0x09b70000 + n * 0x1000;
const OWN_MAC = Buffer.from([0, 2, 3, 4, 5, 6]);
const THEIR_MAC = Buffer.from([0, 2, 9, 9, 9, 9]);
const OTHER_MAC = Buffer.from([0, 2, 8, 8, 8, 8]);
const EVERYONE = Buffer.alloc(6, 0xff);
const THEIR_ID = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
const LANGUAGES = saved("languages");
const HIDDEN = saved("language_tags_hidden");
const EXTERNS = {
  rf_languages_site: FIRST_CALL_SITE + 1,
  rf_printer: 0x08a70110,
  rf_print: 0x08891474,
  rf_window: 0x0882d000,
  rf_fill: 0x0882e000,
  rf_text_draw: 0x08a80040,
  rf_sound: 0x0882b000,
  rf_sound_object: 0x08a63000,
  rf_menu_confirm: BUTTON.cross,
  rf_menu_back: BUTTON.circle,
  rf_add_setting: 0x08a80020,
  rf_menu_panel: 0x08a80060,
  rf_ghost_online_now: 0x08a80000,
  rf_who_plate_colours: 0x0893abac,
  rf_who_players: 0x08a70100,
  rf_who_units: 0x08a70104,
  rf_who_members: 0x08a70108,
  ...NET_EXTERNS_AT,
};
const said = (mask: number, magic = "LNG1") => {
  const out = Buffer.alloc(8);
  out.write(magic, "latin1");
  out.writeUInt32LE(mask, 4);
  return out;
};

function boot(own = 0) {
  const g = bootBlob({
    objects: [...decodeObjects(LANGUAGES_OBJECTS), ...netShareObjects()],
    externs: EXTERNS,
    hooks: {
      calls: [
        { call: 0x08835874, target: NAME_PRINT }, // the shadow's
        { call: 0x088359b8, target: NAME_PRINT },
      ],
      originals: [{ hook: HOOK.pad, target: PAD_READ }],
    },
    stubs: [PAD_READ, NAME_PRINT],
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;
  let setting = 0;
  let tags = 0;
  let panel = 0;
  cpu.native.set(EXTERNS.rf_add_setting, () => {
    if (setting) tags = arg(0);
    else setting = arg(0);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_menu_panel, () => ((panel = arg(0)), 0));
  g.init(0, SAVE);
  cpu.setU16(LANGUAGES, own);
  let village = false;
  cpu.native.set(EXTERNS.rf_ghost_online_now, () => (village ? 1 : 0));
  cpu.setU32(EXTERNS.rf_net_state, STATE);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  const hall = (on: boolean) => {
    cpu.setU32(STATE + EXTERNS.rf_net_online, on ? 1 : 0);
    cpu.setU8(EXTERNS.rf_net_link, 1);
    cpu.setU8(EXTERNS.rf_net_link + 5, 4);
  };
  hall(true);
  cpu.setU32(EXTERNS.rf_who_units, UNITS);
  cpu.setU32(EXTERNS.rf_who_players, PLAYERS);
  cpu.setU32(EXTERNS.rf_who_members, MEMBERS);
  for (const n of [0, 1]) {
    cpu.setU32(UNITS + 0xc + n * 4, UNIT(n));
    cpu.setU16(UNIT(n) + 0x1e6, n);
  }
  cpu.write(PLAYERS + 0x30 + 0x8c + 0x81, THEIR_ID);
  const member = MEMBERS + 0x57c + 0xc8;
  cpu.write(member, THEIR_MAC);
  cpu.write(member + 0x10 + 0x81, THEIR_ID);
  cpu.native.set(EXTERNS.rf_net_ether, () => (cpu.write(arg(0), OWN_MAC), 0));
  cpu.native.set(EXTERNS.rf_net_pdp_create, () => 5);
  cpu.native.set(EXTERNS.rf_net_pdp_delete, () => 0);
  const sent: { frame: number; mask: number }[] = [];
  let frame = 0;
  cpu.native.set(EXTERNS.rf_net_pdp_send, () => {
    assert.deepEqual(cpu.bytes(arg(1), 6), EVERYONE);
    assert.equal(arg(2), SHARED_PORT);
    const packet = cpu.bytes(arg(3), cpu.reg[8]! >>> 0);
    const mask = packet.readUInt32LE(4);
    assert.deepEqual(packet, said(mask));
    sent.push({ frame, mask });
    return 0;
  });
  const inbox: { from: Buffer; data: Buffer }[] = [];
  cpu.native.set(EXTERNS.rf_net_pdp_recv, () => {
    const next = inbox.shift();
    if (!next) return 0x80410709;
    cpu.write(arg(1), next.from);
    cpu.write(arg(3), next.data);
    cpu.setU32(cpu.reg[8]! >>> 0, next.data.length);
    return 0;
  });
  let printed: { x: number; y: number; text: string; colour: number; glyph: number }[] = [];
  let fills: number[][] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(cpu.string(arg(3)), "%s");
    printed.push({
      ...{ x: arg(1), y: arg(2), text: utf8(arg(4)) },
      ...{ colour: cpu.u8(PRINTER + 0x12e), glyph: cpu.u8(PRINTER + 0x12c) },
    });
    return 0;
  });
  const utf8 = (at: number) => {
    let end = at;
    while (cpu.u8(end)) end++;
    return cpu.bytes(at, end - at).toString("utf8");
  };
  cpu.native.set(EXTERNS.rf_fill, () => (fills.push([arg(1), arg(2), arg(3), arg(4)]), 0));
  let drawn = 0;
  cpu.native.set(EXTERNS.rf_text_draw, () => (drawn++, 0));
  for (const at of [EXTERNS.rf_window, EXTERNS.rf_sound]) cpu.native.set(at, () => 0);
  const word = (at: number) => cpu.u32(at);
  return {
    cpu,
    sent,
    /** The hunter in the town, or out on a quest. */
    town: (on: boolean) => cpu.native.set(g.symbol("rf_town_ready"), () => (on ? 1 : 0)),
    hall,
    village: (on: boolean) => (village = on),
    own: () => cpu.u16(LANGUAGES),
    speak: (mask: number) => cpu.setU16(LANGUAGES, mask),
    frames: (n: number) => {
      for (let k = 0; k < n; k++, frame++) cpu.call(hooks.stubs[0]!, [CTRL]);
    },
    hear: (from: Buffer, data: Buffer) => inbox.push({ from, data }),
    /** The print of slot `n`'s name, 4 characters at (100, 60): the codes over it, and their shadow. */
    tag: (n: number, { call = 1, queued = 0 } = {}) => {
      printed = [];
      drawn = 0;
      cpu.write(PRINTER + 0x12c, Buffer.from([16, 14, 7, 2]));
      cpu.setU8(PRINTER + 0x136, queued);
      cpu.reg[18] = n;
      cpu.reg[16] = 16;
      cpu.call(hooks.calls[call]!, [PRINTER, 100, 60, 0]);
      assert.deepEqual([...cpu.bytes(PRINTER + 0x12c, 4)], [16, 14, 7, 2], "the printer as it was");
      return printed;
    },
    drawn: () => drawn,
    row: () => {
      const choice = cpu.call(word(setting + 16), []);
      return { name: utf8(word(setting)), value: utf8(word(word(setting + 8) + choice * 4)) };
    },
    /** The Language tags row: what it says, once `to` is picked. */
    tags: (to?: number) => {
      if (to !== undefined) cpu.call(word(tags + 20), [to]);
      return utf8(word(word(tags + 8) + cpu.call(word(tags + 16), []) * 4));
    },
    /** Opens the window from the row; what it draws, and its buttons. */
    open: () => {
      cpu.call(word(setting + 20), [0]);
      assert.ok(panel, "a panel");
      return {
        draw: () => {
          printed = [];
          fills = [];
          cpu.call(word(panel), [HUD, PRINTER]);
          return printed.map((p) => p.text);
        },
        ticked: () => fills.filter(([, , w]) => w === 5).length,
        press: (buttons: number) => cpu.call(word(panel + 4), [buttons]),
      };
    },
  };
}
const codes = (tags: { text: string }[]) => tags.at(-1)?.text.replaceAll(/~C\d\d/g, "");

test("nobody who hasn't ticked any says or shows any", () => {
  const g = boot();
  g.frames(400);
  assert.deepEqual(g.sent, []);
  assert.deepEqual(g.tag(0), []);
  assert.deepEqual(g.tag(1), []);
});

test("the hall is told three times on a change, then every 5 seconds", () => {
  const g = boot(EN | JA);
  g.frames(330);
  assert.deepEqual(
    g.sent,
    [0, 10, 20, 170, 320].map((frame) => ({ frame, mask: EN | JA })),
  );
  g.sent.length = 0;
  g.speak(0);
  g.frames(400);
  assert.deepEqual(
    g.sent.map((s) => s.mask),
    [0, 0, 0],
    "none any more: said, then quiet",
  );
});

test("one new in the hall is told soon", () => {
  const g = boot(EN);
  g.hear(OTHER_MAC, said(0));
  g.frames(60);
  g.sent.length = 0;
  g.hear(THEIR_MAC, said(ES));
  g.frames(12);
  assert.equal(g.sent.length, 1);
  g.hear(THEIR_MAC, said(ES));
  g.frames(12);
  assert.equal(g.sent.length, 1, "known now");
});

test("a member's codes are over their name, the shared ones first and in yellow", () => {
  const g = boot(ES);
  g.frames(1);
  g.hear(THEIR_MAC, said(EN | ES));
  g.frames(1);
  const [shadow, tag, ...more] = g.tag(1);
  assert.equal(more.length, 0);
  assert.deepEqual(shadow, { x: 102, y: 48, text: "ES EN", colour: 1, glyph: 12 });
  assert.deepEqual(tag, { x: 101, y: 47, text: "~C05ES ~C00EN", colour: 0, glyph: 12 });
  assert.deepEqual(g.tag(1, { call: 0 }), [], "not at the shadow's print");
  const own = g.tag(0).at(-1)!;
  assert.deepEqual([own.text, own.colour], ["ES", 0], "nothing to tell of one's own: white");
  g.hear(THEIR_MAC, said(ES));
  g.frames(1);
  assert.deepEqual(
    g.tag(1).map((p) => [p.text, p.colour]),
    [
      ["ES", 1],
      ["ES", 5],
    ],
  );
});

test("Language tags off hides them over names on this screen, and says them still", () => {
  const g = boot(EN);
  g.frames(1);
  g.hear(THEIR_MAC, said(EN | ES));
  g.frames(1);
  assert.equal(g.tags(), "ON");
  assert.equal(g.tags(0), "OFF");
  assert.equal(g.cpu.u8(HIDDEN), 1);
  assert.deepEqual(g.tag(1), []);
  assert.deepEqual(g.tag(0), []);
  g.sent.length = 0;
  g.frames(200);
  assert.deepEqual(g.sent.at(-1)?.mask, EN);
  assert.equal(g.tags(1), "ON");
  assert.equal(codes(g.tag(1)), "EN ES");
});

test("more than three are three and a +, the shared ones among them", () => {
  const g = boot(DE);
  g.frames(1);
  g.hear(THEIR_MAC, said(EN | ES | PT | DE));
  g.frames(1);
  assert.equal(codes(g.tag(1)), "DE EN ES+");
  g.hear(THEIR_MAC, said(EN | ES | PT));
  g.frames(1);
  assert.equal(codes(g.tag(1)), "EN ES PT");
});

test("a full text layer is drawn before more goes in it", () => {
  const g = boot(EN);
  g.tag(0, { queued: 20 });
  assert.equal(g.drawn(), 0);
  g.tag(0, { queued: 100 });
  assert.equal(g.drawn(), 1);
});

test("others' packets, our own come back and unknown languages change nothing", () => {
  const g = boot(EN);
  g.frames(2);
  g.hear(THEIR_MAC, said(ES, "WAY1"));
  g.hear(THEIR_MAC, Buffer.concat([said(ES), Buffer.alloc(4)]));
  g.hear(OWN_MAC, said(ES));
  g.hear(OTHER_MAC, said(ES));
  g.hear(THEIR_MAC, said(0xffff0000));
  g.frames(1);
  assert.deepEqual(g.tag(1), []);
  assert.equal(codes(g.tag(0)), "EN");
  // More than it keeps: the newest are, and nothing else breaks.
  for (let k = 0; k < 30; k++) g.hear(Buffer.from([1, 1, 1, 1, 1, k]), said(EN));
  g.hear(THEIR_MAC, said(FR));
  g.frames(1);
  assert.equal(codes(g.tag(1)), "FR");
});

test("leaving the hall forgets the others'; one's own shows in the village, online", () => {
  const g = boot(EN);
  g.frames(1);
  g.hear(THEIR_MAC, said(ES));
  g.frames(1);
  g.hall(false);
  g.frames(1);
  assert.deepEqual(g.tag(0), []);
  g.village(true);
  assert.equal(codes(g.tag(0)), "EN");
  g.village(false);
  g.hall(true);
  g.sent.length = 0;
  g.frames(1);
  assert.deepEqual(g.tag(1), []);
  assert.equal(g.sent[0]?.mask, EN, "a new hall is told");
});

test("a hall joined from the list of halls, where the net is up with nobody to hear, is told at once", () => {
  const g = boot(EN);
  g.frames(60);
  g.sent.length = 0;
  // The server's beacon, or a hunter who has none ticked.
  g.hear(OTHER_MAC, said(0, "WAY1"));
  g.frames(30);
  assert.equal(g.sent.length, 3);
});

test("nothing is said from a quest, and one back from it says theirs at once", () => {
  const g = boot(EN);
  g.hear(THEIR_MAC, said(ES));
  g.frames(60);
  g.town(false);
  g.sent.length = 0;
  g.frames(1000);
  assert.deepEqual(g.sent, []);
  g.town(true);
  g.frames(1);
  assert.equal(g.sent.length, 1);
  assert.equal(codes(g.tag(1)), "ES", "nor is one heard before it forgotten");
});

test("one who left is forgotten, not one still saying it", () => {
  const g = boot();
  g.frames(1);
  g.hear(THEIR_MAC, said(ES));
  for (let k = 0; k < 6; k++) {
    g.frames(150);
    g.hear(THEIR_MAC, said(ES));
  }
  g.frames(400);
  assert.equal(codes(g.tag(1)), "ES");
  g.frames(150);
  assert.deepEqual(g.tag(1), [], "gone, and back with none ticked");
});

test("none is told to a new hall if some were to the last, as the server may have those", () => {
  const g = boot(EN);
  g.frames(60);
  g.hall(false);
  g.frames(1);
  g.speak(0);
  g.hall(true);
  g.sent.length = 0;
  g.frames(400);
  assert.deepEqual(
    g.sent.map((s) => s.mask),
    [0, 0, 0],
  );
  g.hall(false);
  g.frames(1);
  g.hall(true);
  g.frames(400);
  assert.equal(g.sent.length, 3, "and once is enough");
});

test("the row says which are ticked, in nine columns", () => {
  const g = boot();
  assert.deepEqual(g.row(), { name: "Languages", value: "Choose" });
  for (const [mask, value] of [
    [JA, "JA"],
    [EN | ES | JA, "EN ES JA"],
    [EN | ES | PT | JA, "EN ES+2"],
    [0xffff, "EN ES+14"],
  ] as const) {
    g.speak(mask);
    assert.equal(g.row().value, value);
    assert.ok(value.length <= 9);
  }
});

test("the window ticks and unticks the one under the cursor, and wraps round", () => {
  const g = boot(JA);
  const w = g.open();
  const texts = w.draw();
  assert.equal(texts[0], "Languages you speak");
  assert.equal(texts.length, 2 + 16 * 2);
  for (const name of ["English", "Español", "Français", "Русский", "日本語", "中文"])
    assert.ok(texts.includes(name), name);
  assert.equal(texts.at(-1), "~B01 Tick   ~B00 Back");
  assert.equal(w.ticked(), 1);
  assert.equal(w.press(BUTTON.cross), 0);
  assert.equal(g.own(), EN | JA);
  w.press(BUTTON.down);
  w.press(BUTTON.cross);
  assert.equal(g.own(), EN | ES | JA);
  w.press(BUTTON.up);
  w.press(BUTTON.right);
  w.press(BUTTON.cross);
  assert.equal(g.own(), EN | ES, "across from English is Japanese");
  w.press(BUTTON.up);
  w.press(BUTTON.cross);
  assert.equal(g.own(), EN | ES | (1 << 15), "up from the top is the bottom");
  w.draw();
  assert.equal(w.ticked(), 3);
  assert.equal(w.press(BUTTON.circle), 1, "closed");
});

test("a language keeps its number", () => {
  // The numbers are in saves and go to other discs: the order can only grow.
  const g = boot();
  const all = Array.from({ length: 16 }, (_, k) => (g.speak(1 << k), g.row().value));
  assert.equal(all.join(" "), "EN ES PT FR DE IT PL RU JA ZH KO ID TL VI TH AR");
  assert.deepEqual(all, [...CARD_LANGUAGES], "Mossie's card has them by the same numbers");
});
