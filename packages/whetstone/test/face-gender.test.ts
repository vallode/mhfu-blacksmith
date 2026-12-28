import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_CALL_SITE, MENU, MENU_ENTRIES, type MenuSites } from "../src/patches/game-hooks.js";
import { faceGenderObjects } from "../src/patches/face-gender.js";
import { swapConfirmObjects } from "../src/patches/swap-confirm.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";

const CHARACTER = SAVE + 0x4a0;
const MENU_OBJECT = 0x09b20000;
const QUEUE = 0x09b30000;
const TEXT = 0x09b22d70;
const HUNTER = 0x09b40000;
const KEYBOARD = 0x09b50000;
const CARD_NAME = SAVE + 0x67758;
const HUNTER_ID = SAVE + 0x679a0;
const COMRADES = SAVE + 0x69bec;
const CHEFS = SAVE + 0x696fc;
const FOR_HIRE = SAVE + 0x69948;
const RECORD = 0x70;
const CARD_COMRADES = SAVE + 0x682f0;
const CARD_BEST = SAVE + 0x68740;
/** EU's addresses (src/patches/face-gender.ts on the EU disc). */
const EXTERNS = {
  rf_look_label_site: FIRST_CALL_SITE,
  rf_look_caption_site: FIRST_CALL_SITE + 1,
  rf_look_run_site: FIRST_CALL_SITE + 2,
  rf_look_draw_site: FIRST_CALL_SITE + 3,
  rf_look_names: 0x09b01b10,
  rf_look_confirm: 0x4000,
  rf_look_back: 0x2000,
  rf_look_buttons: 0x0884fb6c,
  rf_look_reload: 0x09a7d290,
  rf_look_busy: 0x09a7c9a8,
  rf_look_queue: 0x09b23690,
  rf_look_list: 0x0882fa24,
  rf_look_template: 0x09b02ce8,
  rf_look_hunter: 0x088dcebc,
  rf_look_players: 0x09a4f0c4,
  rf_look_hunter_sex: 0x4e0,
  rf_town_hud: 0x089cbbec,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_look_armor0: 0x08963258,
  rf_look_armor1: 0x08973838,
  rf_look_armor2: 0x08967678,
  rf_look_armor3: 0x0896b818,
  rf_look_armor4: 0x0896f850,
  rf_box: 0x0882f580,
  rf_look_banned: 0x088530c4,
  rf_keyboard: 0x08868c04,
  rf_keyboard_object: 0x08a62c60,
  rf_keyboard_busy: 0x74,
};
const SITES: MenuSites[] = [
  {
    menu: MENU.quest,
    entry: MENU_ENTRIES.quest - 1,
    label: { call: 0x08818f14, target: 0x09a63198 },
    placeholder: 0x78,
    select: { call: 0x08848f58, target: 0x08849120 },
    run: { call: 0x08849024, target: 0x08849214 },
    draw: { call: 0x0883f854, target: 0x0883fad4 },
  },
];
const CALLS = [
  { call: 0x0882f8bc, target: 0x09a7b7c0 },
  { call: 0x09a619b4, target: 0x09a7b7c0 },
  { call: 0x09a60294, target: 0x09a61008 },
  { call: 0x09a61fa8, target: 0x09a629f0 },
];
const B = BUTTON;
const GAME_TEXT = 0x08c00000;
/** HunterType bits: male, female, Blademaster. */
const MALE = 1;
const FEMALE = 2;
const BLADEMASTER = 4;
const ARMOR = [
  EXTERNS.rf_look_armor0,
  EXTERNS.rf_look_armor1,
  EXTERNS.rf_look_armor2,
  EXTERNS.rf_look_armor3,
  EXTERNS.rf_look_armor4,
];

/** Swap × and ○ on, with no sites of its own. */
const SWAPPED = {
  externs: {
    rf_swap_confirm: 2,
    sceKernelDcacheWritebackAll: 0x08800100,
    sceKernelIcacheInvalidateAll: 0x08800100,
  },
  data: { rf_swap_sites: Buffer.alloc(4) },
};

function house(swapped = false) {
  const g = bootBlob({
    objects: swapped ? [...faceGenderObjects(), ...swapConfirmObjects()] : faceGenderObjects(),
    externs: swapped ? { ...EXTERNS, ...SWAPPED.externs } : EXTERNS,
    data: swapped ? SWAPPED.data : undefined,
    hooks: { menus: SITES, calls: CALLS },
  });
  const { cpu, arg } = g;
  const hooks = g.hooks!;
  cpu.setU32(EXTERNS.rf_town_hud, HUD);
  cpu.setU32(EXTERNS.rf_look_queue, QUEUE);
  cpu.setU32(EXTERNS.rf_look_players, 0x09b3f000);
  let hunter = HUNTER;
  cpu.native.set(EXTERNS.rf_look_hunter, () => {
    assert.deepEqual([arg(0), arg(1)], [0x09b3f000, 0]);
    return hunter;
  });
  // Change Clothing's template: 8 rows at (312, 40).
  cpu.write(
    EXTERNS.rf_look_template,
    Buffer.from("380128000e0e0503140008000000000040c0008000000000", "hex"),
  );
  let buttons = 0;
  cpu.native.set(EXTERNS.rf_look_buttons, () => (assert.equal(arg(0), SAVE), buttons));
  const reloads: number[] = [];
  let busy = 0;
  cpu.native.set(EXTERNS.rf_look_reload, () => (reloads.push(arg(0)), 0));
  cpu.native.set(EXTERNS.rf_look_busy, () => (assert.equal(arg(0), QUEUE), busy));
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_sound, () => (sounds.push(arg(2)), 0));
  // list(out, template, title, 0, 0): the rows from the template, at +0x12.
  cpu.native.set(EXTERNS.rf_look_list, () => {
    cpu.setU16(arg(0) + 0x12, cpu.u16(arg(1) + 0xa));
    return 0;
  });
  const drawn: string[] = [];
  cpu.native.set(EXTERNS.rf_box, () => {
    assert.equal(arg(0), HUD);
    const list = arg(1);
    const rows = cpu.u16(list + 0x12);
    const names = cpu.u32(list + 0x14);
    const row = arg(3);
    drawn.push(
      `${cpu.string(arg(2))}: ${Array.from({ length: rows }, (_, k) => (k === row ? ">" : "") + cpu.string(cpu.u32(names + k * 4))).join(", ")}`,
    );
    return 0;
  });
  const clothing: string[] = [];
  cpu.native.set(CALLS[0]!.target, () => GAME_TEXT);
  cpu.native.set(CALLS[2]!.target, () => (clothing.push("run"), 2));
  cpu.native.set(CALLS[3]!.target, () => (clothing.push("draw"), 0));
  // The keyboard: up from its call until `type` puts it down.
  const opened: { title: string; text: string; chars: number }[] = [];
  let out = 0;
  let fails = false;
  cpu.setU32(EXTERNS.rf_keyboard_object, KEYBOARD);
  cpu.setU8(KEYBOARD + 0x74, 0);
  cpu.setU32(KEYBOARD + 0x34, KEYBOARD + 0x100);
  const utf16 = (at: number, chars = 9) => {
    let s = "";
    for (let k = 0; k < chars && cpu.u16(at + k * 2); k++)
      s += String.fromCharCode(cpu.u16(at + k * 2));
    return s;
  };
  const putName = (at: number, text: string) => {
    for (let k = 0; k < 9; k++) cpu.setU16(at + k * 2, text.charCodeAt(k) || 0);
  };
  cpu.native.set(EXTERNS.rf_keyboard, () => {
    assert.deepEqual([arg(0), arg(1)], [KEYBOARD, 2]);
    opened.push({ title: utf16(arg(2), 24), text: utf16(arg(3)), chars: arg(5) });
    out = arg(4);
    if (!fails) cpu.setU8(KEYBOARD + 0x74, 1);
    return 0;
  });
  const checked: string[] = [];
  cpu.native.set(EXTERNS.rf_look_banned, () => {
    assert.deepEqual([arg(0), arg(2)], [SAVE, 0]);
    checked.push(utf16(arg(1)));
    return utf16(arg(1)) === "Badword" ? 1 : 0;
  });
  g.init(0, SAVE);

  // The menu: Hair & Clothes open, its six rows, no armor stashed.
  cpu.setU8(MENU_OBJECT + 0x01, 1);
  cpu.setU8(MENU_OBJECT + 0x10, 1);
  cpu.setU8(MENU_OBJECT + 0x0a, 6);
  for (let k = 0; k < 5; k++) cpu.setU16(MENU_OBJECT + 0x20 + k * 2, 0xffff);
  cpu.setU8(CHARACTER + 0x13, 0);
  cpu.setU8(CHARACTER + 0x16, 16);
  cpu.setU8(CHARACTER + 0x14, 3);
  cpu.setU8(HUNTER + 0x4e0, 0);
  putName(CHARACTER, "Ellis");
  putName(CARD_NAME, "Ellis");
  for (let k = 0; k < 8; k++) cpu.setU8(HUNTER_ID + k, k + 1);
  return {
    cpu,
    opened,
    checked,
    putName,
    name: () => utf16(CHARACTER),
    cardName: () => utf16(CARD_NAME),
    keyboardFails: () => (fails = true),
    /** The keyboard goes down with `text`; `result` 2 is a changed one. */
    type: (text: string, result = 2) => {
      for (let k = 0; k < text.length; k++) cpu.setU16(out + k * 2, text.charCodeAt(k));
      cpu.setU32(KEYBOARD + 0x100 + 0x2c, result);
      cpu.setU8(KEYBOARD + 0x74, 0);
    },
    /** A Felyne's record: who hired it and the last byte of their ID. */
    hire: (at: number, by: string, id = 8) => {
      cpu.setU8(at, 1);
      putName(at + 0x4e, by);
      for (let k = 0; k < 8; k++) cpu.setU8(at + 0x60 + k, k === 7 ? id : k + 1);
    },
    hiredBy: (at: number) => utf16(at + 0x4e),
    /** The card's Comrade `k`, and its best trained Felyne `k`. */
    onCard: (k: number, by: string, id = 8) => {
      putName(CARD_COMRADES + k * 0x40 + 0x10, by);
      for (let n = 0; n < 8; n++)
        cpu.setU8(CARD_COMRADES + k * 0x40 + 0x22 + n, n === 7 ? id : n + 1);
    },
    cardComrade: (k: number) => utf16(CARD_COMRADES + k * 0x40 + 0x10),
    trained: (k: number, by: string) => putName(CARD_BEST + k * 0x1c + 8, by),
    trainer: (k: number) => utf16(CARD_BEST + k * 0x1c + 8),
    sounds,
    drawn,
    reloads,
    clothing,
    setBusy: (b: number) => (busy = b),
    noHunter: () => (hunter = 0),
    /** Takes every one of the rebuild queue's 8 requests. */
    fillQueue: () => {
      for (let k = 0; k < 8; k++) cpu.setU32(QUEUE + k * 0x84, 3);
    },
    sex: () => cpu.u8(CHARACTER + 0x13),
    face: () => cpu.u8(CHARACTER + 0x16),
    voice: () => cpu.u8(CHARACTER + 0x14),
    hunterSex: () => cpu.u8(HUNTER + 0x4e0),
    /** Opens a row, as the menu's confirm does: state 4, its step cleared. */
    open: (row: number) => {
      cpu.setU8(MENU_OBJECT + 0x09, row);
      cpu.setU8(MENU_OBJECT + 0x02, 4);
      cpu.setU8(MENU_OBJECT + 0x3c, 0);
    },
    /** A frame: the row's run with `pressed`, then its draw; the run's result. */
    frame: (pressed = 0) => {
      drawn.length = 0;
      buttons = pressed;
      const result = cpu.call(hooks.calls[2]!, [MENU_OBJECT]) >>> 0;
      cpu.call(hooks.calls[3]!, [MENU_OBJECT]);
      return result;
    },
    caption: () => {
      cpu.reg[16] = MENU_OBJECT;
      const text = cpu.call(hooks.calls[1]!, [TEXT, 0x1e]) >>> 0;
      return text === GAME_TEXT ? null : cpu.string(text);
    },
    label: (names: number, row: number) => {
      cpu.reg[18] = row;
      const text = cpu.call(hooks.calls[0]!, [TEXT, 7, names, 0]) >>> 0;
      return text === GAME_TEXT ? null : cpu.string(text);
    },
    /** Puts an armor piece in box slot `slot`, stashed as piece `k`, wearable by `bits`. */
    wear: (k: number, slot: number, id: number, bits: number) => {
      cpu.setU16(CHARACTER + 0xa8 + slot * 12 + 2, id);
      cpu.setU8(ARMOR[k]! + id * 40, bits);
      cpu.setU16(MENU_OBJECT + 0x20 + k * 2, slot);
    },
    stash: () => Array.from({ length: 5 }, (_, k) => cpu.u16(MENU_OBJECT + 0x20 + k * 2)),
  };
}

test("the Hair & Clothes list's new rows are Change Face, Gender, Voice and Name", () => {
  const h = house();
  assert.equal(h.label(EXTERNS.rf_look_names, 2), "Change Face");
  assert.equal(h.label(EXTERNS.rf_look_names, 3), "Change Gender");
  assert.equal(h.label(EXTERNS.rf_look_names, 4), "Change Voice");
  assert.equal(h.label(EXTERNS.rf_look_names, 5), "Change Name");
  assert.equal(h.label(EXTERNS.rf_look_names, 6), null);
  assert.equal(h.label(EXTERNS.rf_look_names, 1), null, "Change Clothing stays the game's");
  assert.equal(h.label(0x09b01b00, 2), null, "another list's third row");
});

test("the new rows' captions are ours in the list; the game's rows keep theirs", () => {
  const h = house();
  h.cpu.setU8(MENU_OBJECT + 0x02, 1);
  h.cpu.setU8(MENU_OBJECT + 0x09, 2);
  assert.match(h.caption()!, /^Change your face\./);
  h.cpu.setU8(MENU_OBJECT + 0x09, 3);
  assert.match(h.caption()!, /^Change your gender\./);
  h.cpu.setU8(MENU_OBJECT + 0x09, 1);
  assert.equal(h.caption(), null);
  h.cpu.setU8(MENU_OBJECT + 0x09, 2);
  h.cpu.setU8(MENU_OBJECT + 0x10, 2);
  assert.equal(h.caption(), null, "Piggie's page");
});

test("Change Clothing's run and draw stay the game's", () => {
  const h = house();
  h.open(1);
  assert.equal(h.frame(B.cross), 2);
  assert.deepEqual(h.clothing, ["run", "draw"]);
  h.open(2);
  h.frame();
  assert.deepEqual(h.clothing, ["run", "draw"], "Change Face isn't clothing's");
});

test("Change Face: the list opens on the face the hunter has, and another one is applied", () => {
  const h = house();
  h.open(2);
  assert.equal(h.frame(), 2);
  assert.equal(h.caption(), "Select the face you would like\nto change to.");
  assert.deepEqual(h.drawn, [
    "Face List 3/4~C00: >~C05Type 17~C00, Type 18, Type 19, Type 20, Type 21, Type 22, Type 23, Type 24",
  ]);
  h.frame(B.down);
  assert.deepEqual(h.sounds, [9]);
  assert.match(h.drawn[0]!, /, >Type 18,/);
  h.frame();
  assert.equal(h.face(), 17, "tried on");
  assert.deepEqual(h.reloads, [QUEUE]);
  h.setBusy(1);
  h.frame(B.cross);
  assert.equal(h.face(), 17);
  assert.deepEqual(h.reloads, [QUEUE], "one rebuild for the face tried on and kept");
  assert.equal(h.caption(), "Changing...");
  h.frame();
  assert.equal(h.caption(), "Changing...", "until the hunter is rebuilt");
  h.setBusy(0);
  h.frame();
  assert.equal(h.caption(), "Enjoy your new look!");
  h.frame(B.cross);
  assert.equal(h.caption(), "Select the face you would like\nto change to.", "back to the list");
  assert.match(h.drawn[0]!, />~C05Type 18~C00/);
  assert.equal(h.frame(B.circle), 3, "back goes to the menu");
});

test("Change Face: browsing tries each face on, waiting for the last rebuild, and back restores", () => {
  const h = house();
  h.open(2);
  h.frame();
  h.frame(B.down);
  h.setBusy(1);
  h.frame(B.down);
  h.frame();
  assert.equal(h.face(), 16, "not while the last rebuild is going");
  h.setBusy(0);
  h.frame();
  assert.equal(h.face(), 18);
  assert.deepEqual(h.reloads, [QUEUE]);
  assert.match(h.drawn.at(-1)!, /^Face List 3\/4~C00: >?~C05Type 17~C00, Type 18, >Type 19/);
  h.frame(B.circle);
  assert.equal(h.face(), 16, "back puts the own face back");
  assert.deepEqual(h.reloads, [QUEUE, QUEUE]);
});

test("Change Face: up wraps to the last face, left and right turn a page", () => {
  const h = house();
  h.cpu.setU8(CHARACTER + 0x16, 0);
  h.open(2);
  h.frame();
  h.frame(B.up);
  assert.match(h.drawn[0]!, /^Face List 4\/4~C00: .*>Type 32$/);
  h.frame(B.right);
  assert.match(h.drawn[0]!, /^Face List 1\/4~C00: .*>Type 08$/);
  h.frame(B.left);
  assert.match(h.drawn[0]!, /^Face List 4\/4~C00: .*>Type 32$/);
});

test("with Swap × and ○ on, ○ picks a face and × goes back", () => {
  const h = house(true);
  h.open(2);
  h.frame();
  h.frame(B.down);
  h.frame(B.cross);
  assert.equal(h.face(), 16, "× is back now: the own face put back");
  h.open(2);
  h.frame();
  h.frame(B.down);
  h.frame(B.circle);
  assert.equal(h.face(), 17);
  assert.equal(h.caption(), "Changing...");
});

test("the face the hunter has is refused, and nothing reloads", () => {
  const h = house();
  h.open(2);
  h.frame();
  h.frame(B.cross);
  assert.equal(h.face(), 16);
  assert.deepEqual(h.reloads, []);
  assert.deepEqual(h.sounds, [0x15]);
  assert.equal(h.caption(), "That's the face you have now.");
});

test("Change Gender: the lists count the armor only men can wear, and the stash keeps it for the menu's check", () => {
  const h = house();
  h.wear(0, 5, 40, MALE | BLADEMASTER);
  h.wear(2, 6, 41, MALE | FEMALE | BLADEMASTER);
  h.wear(4, 7, 42, MALE | BLADEMASTER);
  h.open(3);
  h.frame();
  assert.deepEqual(h.drawn, ["Gender~C00: >~C05Male~C00, Female"]);
  assert.equal(h.caption(), "Select the gender you would like\nto change to.");
  h.frame(B.down);
  assert.equal(
    h.caption(),
    "Select the gender you would like\nto change to.\n~C022 armor pieces won't fit.~C00",
  );
  h.frame(B.cross);
  assert.equal(h.sex(), 1);
  assert.equal(h.hunterSex(), 1, "the rebuild picks the body by the hunter's copy");
  assert.deepEqual(
    h.stash(),
    [5, 0xffff, 6, 0xffff, 7],
    "the game's check drops them on the way out",
  );
  assert.deepEqual(h.reloads, [QUEUE]);
  h.frame();
  assert.equal(
    h.caption(),
    "Enjoy your new look!\nArmor that doesn't fit stays\nin your Item Box.",
  );
  h.frame(B.circle);
  assert.deepEqual(h.drawn, ["Gender~C00: Male, >~C05Female~C00"]);
  h.frame(B.down);
  assert.equal(
    h.caption(),
    "Select the gender you would like\nto change to.",
    "back to Male: it all fits",
  );
});

test("Change Gender with nothing that won't fit says only the new look", () => {
  const h = house();
  h.wear(1, 3, 50, MALE | FEMALE | BLADEMASTER);
  h.open(3);
  h.frame();
  h.frame(B.down);
  assert.equal(h.caption(), "Select the gender you would like\nto change to.");
  h.frame(B.cross);
  h.frame();
  assert.equal(h.caption(), "Enjoy your new look!");
  assert.deepEqual(h.stash(), [0xffff, 3, 0xffff, 0xffff, 0xffff]);
  // And back: what fits a man again is still there for the check.
  h.frame(B.cross);
  h.frame(B.up);
  h.frame(B.cross);
  assert.equal(h.sex(), 0);
  assert.deepEqual(h.stash(), [0xffff, 3, 0xffff, 0xffff, 0xffff]);
});

test("Change Voice: 17 voices over three pages, and the pick goes to the save", () => {
  const h = house();
  h.open(4);
  h.frame();
  assert.equal(h.caption(), "Select the voice you would like\nto change to.");
  assert.match(h.drawn[0]!, /^Voice List 1\/3~C00: Type 01, Type 02, Type 03, >~C05Type 04~C00, /);
  h.frame(B.right);
  h.frame(B.right);
  assert.deepEqual(h.drawn, ["Voice List 3/3~C00: >Type 17"], "the last page has the one voice");
  h.frame(B.down);
  assert.match(h.drawn[0]!, /^Voice List 1\/3~C00: >Type 01,/);
  h.frame(B.cross);
  assert.equal(h.voice(), 0);
  assert.equal(h.sex(), 0);
  assert.equal(h.hunterSex(), 0);
  assert.deepEqual(h.reloads, [QUEUE]);
  h.frame();
  assert.equal(h.caption(), "Enjoy your new look!");
  h.frame(B.circle);
  assert.equal(h.caption(), "Select the voice you would like\nto change to.");
  h.frame(B.cross);
  assert.equal(h.caption(), "That's the voice you have now.");
});

test("with no free rebuild request, or no hunter for a change of gender, nothing changes", () => {
  const h = house();
  h.fillQueue();
  h.open(2);
  h.frame();
  h.frame(B.down);
  h.frame(B.cross);
  assert.equal(h.face(), 16);
  assert.deepEqual(h.reloads, []);
  assert.equal(h.caption(), "Your hunter can't change now.\nTry again in a moment.");
  const g = house();
  g.noHunter();
  g.open(3);
  g.frame();
  g.frame(B.down);
  g.frame(B.cross);
  assert.equal(g.sex(), 0);
  assert.deepEqual(g.reloads, []);
  assert.deepEqual(g.sounds.at(-1), 0x15);
});

test("a row that's opening shows its own help, not the last row's caption", () => {
  const h = house();
  h.open(2);
  h.frame();
  h.frame(B.cross);
  assert.equal(h.caption(), "That's the face you have now.");
  h.frame(B.circle);
  h.open(4);
  assert.match(h.caption()!, /^Change your voice\./);
  h.frame();
  assert.equal(h.caption(), "Select the voice you would like\nto change to.");
});

test("Change Name: the keyboard opens on the name, and the new one goes everywhere the save has it", () => {
  const h = house();
  h.hire(COMRADES, "Ellis");
  h.hire(COMRADES + 12 * RECORD, "Ellis");
  h.hire(COMRADES + RECORD, "Ellis", 9);
  h.hire(FOR_HIRE, "Ellis");
  h.hire(FOR_HIRE + 5 * RECORD, "Ellis");
  h.onCard(0, "Ellis");
  h.onCard(12, "Ellis");
  h.onCard(3, "Ellis", 9);
  for (const [k, by] of ["Ellis", "Robin", "Ellison", "", "Ellis"].entries()) h.trained(k, by);
  h.hire(CHEFS + 4 * RECORD, "Ellis");
  h.hire(CHEFS + 3 * RECORD, "Robin", 7);
  h.open(5);
  assert.match(h.caption()!, /^Change your name,/);
  assert.equal(h.frame(), 2);
  assert.deepEqual(h.opened, [{ title: "Your name", text: "Ellis", chars: 9 }]);
  assert.equal(h.caption(), "Enter your new name.");
  assert.equal(h.frame(B.cross), 2, "the keyboard's buttons aren't the menu's");
  assert.deepEqual(h.drawn, [], "no list");
  assert.deepEqual(h.clothing, [], "nor clothing's");
  h.type("Sam B.");
  assert.equal(h.frame(), 2);
  assert.deepEqual(h.checked, ["Sam B."]);
  assert.equal(h.name(), "Sam B.");
  assert.equal(h.cardName(), "Sam B.");
  assert.equal(h.caption(), "Your name has been changed.");
  assert.equal(h.hiredBy(COMRADES), "Sam B.");
  assert.equal(h.hiredBy(COMRADES + 12 * RECORD), "Sam B.");
  assert.equal(h.hiredBy(CHEFS + 4 * RECORD), "Sam B.");
  assert.equal(h.hiredBy(COMRADES + RECORD), "Ellis", "another hunter of that name's");
  assert.equal(h.hiredBy(FOR_HIRE), "Sam B.");
  assert.equal(h.hiredBy(FOR_HIRE + 5 * RECORD), "Sam B.");
  assert.deepEqual([0, 12, 3, 4].map(h.cardComrade), ["Sam B.", "Sam B.", "Ellis", ""]);
  assert.deepEqual([0, 1, 2, 3, 4].map(h.trainer), ["Sam B.", "Robin", "Ellison", "", "Sam B."]);
  assert.equal(h.hiredBy(CHEFS + 3 * RECORD), "Robin");
  assert.deepEqual(h.reloads, [], "nothing to rebuild");
  assert.equal(h.sex(), 0);
  assert.equal(h.face(), 16, "what's after the name is left alone");
  assert.equal(h.frame(), 2, "until a button");
  assert.equal(h.frame(B.cross), 3);
  assert.equal(h.opened.length, 1);
});

test("Change Name: a shorter name leaves nothing of the old one, and 8 characters fit", () => {
  const h = house();
  for (const name of ["Longname", "Jo"]) {
    h.open(5);
    h.frame();
    h.type(name);
    h.frame();
    assert.equal(h.name(), name);
    for (let k = name.length; k < 9; k++) {
      assert.equal(h.cpu.u16(CHARACTER + k * 2), 0);
      assert.equal(h.cpu.u16(CARD_NAME + k * 2), 0);
    }
    assert.equal(h.frame(B.circle), 3);
  }
  h.open(5);
  h.frame();
  assert.equal(h.opened.at(-1)!.text, "Jo");
});

test("Change Name: a cancelled keyboard or the same name goes back to the menu", () => {
  const h = house();
  h.open(5);
  h.frame();
  h.type("Sam", 1);
  assert.equal(h.frame(), 3);
  assert.equal(h.name(), "Ellis");
  h.open(5);
  h.frame();
  h.type("Ellis");
  assert.equal(h.frame(), 3);
  h.putName(CHARACTER, "Longname");
  h.open(5);
  h.frame();
  h.type("Longname");
  assert.equal(h.frame(), 3);
  assert.deepEqual(h.checked, []);
});

test("Change Name: an empty or blank name, or one creation refuses, is refused", () => {
  const h = house();
  for (const name of ["", "   ", "Badword"]) {
    h.open(5);
    h.frame();
    h.type(name);
    assert.equal(h.frame(), 2);
    assert.equal(h.caption(), "That name can't be used.");
    assert.equal(h.sounds.at(-1), 0x15);
    assert.equal(h.name(), "Ellis");
    assert.equal(h.cardName(), "Ellis");
    assert.equal(h.frame(B.circle), 3);
  }
  assert.deepEqual(h.checked, ["Badword"], "a blank one isn't asked about");
});

test("Change Name: with the keyboard missing, up already or failing to open, nothing changes", () => {
  const h = house();
  h.cpu.setU8(KEYBOARD + 0x74, 1);
  h.open(5);
  assert.equal(h.frame(), 2);
  assert.equal(h.caption(), "Your hunter can't change now.\nTry again in a moment.");
  assert.equal(h.frame(B.cross), 3);
  h.cpu.setU32(EXTERNS.rf_keyboard_object, 0);
  h.open(5);
  h.frame();
  assert.equal(h.caption(), "Your hunter can't change now.\nTry again in a moment.");
  assert.deepEqual(h.opened, []);
  h.cpu.setU32(EXTERNS.rf_keyboard_object, KEYBOARD);
  h.cpu.setU8(KEYBOARD + 0x74, 0);
  h.keyboardFails();
  // Changed, as another use of it left it.
  h.cpu.setU32(KEYBOARD + 0x100 + 0x2c, 2);
  h.open(5);
  assert.equal(h.frame(), 2);
  assert.equal(h.caption(), "Your hunter can't change now.\nTry again in a moment.");
  assert.equal(h.frame(B.circle), 3);
  assert.equal(h.name(), "Ellis");
});
