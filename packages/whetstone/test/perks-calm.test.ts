import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { PERKS_OFF } from "./perks-externs.js";
import { FIRST_CALL_SITE, HOOK, assembleHooks } from "../src/patches/game-hooks.js";
import { perksObjects } from "../src/patches/perks.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUD = 0x09a04ba0;
const HUD_UPDATE = 0x0890e120;
const HUNTER = 0x090b3440;
const MANAGER_GLOBAL = 0x09c121b0;
const MANAGER = 0x09c20000;
const MONSTER = 0x09b30000;
const CHUNKS = 0x09bb89b0;
const RATHIAN = 1;
const VELOCIPREY = 4;
const LAO_SHAN_LUNG = 7;
const QUEST_GLOBAL = 0x09c30000;
const QUEST = 0x09b20000;
const RECORD = 0x09b21000;
const SPAWN_RECORD = 0x09a7b000;
/** `struct rf_save_data`'s at_ease (`blob/rf.h`). */
const AT_EASE = SAVE + 0x666e0 + 0x857;

const EXTERNS = {
  ...PERKS_OFF,
  rf_perks_site: FIRST_CALL_SITE,
  rf_chat_talk: 0x09a95b70,
  rf_town_hud: 0x089cbbec,
  rf_show_message: 0x0883095c,
  rf_pad: 0x08a62c64,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_fill: 0x0882d8dc,
  rf_item_icon: 0x0882e2c0,
  rf_sound: 0x08883988,
  rf_sound_object: 0x08a62d8c,
  rf_reward_confirm: 0x4000,
  rf_perks_board: 1,
  rf_perks_vitals: 1,
  rf_perks_vitals_monsters: MANAGER_GLOBAL,
  rf_perks_vitals_em_chunks: CHUNKS,
  rf_perks_vitals_quest: QUEST_GLOBAL,
  rf_perks_vitals_spawn_record: SPAWN_RECORD,
};

/** A quest with one monster beside the hunter, in slot 0 of the manager. */
function quest() {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()], BLOB, EXTERNS);
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [{ hook: HOOK.questFrame, target: HUD_UPDATE }]);
  cpu.load(HOOKS, hooks.code);
  cpu.native.set(HUD_UPDATE, () => 0);
  cpu.native.set(SPAWN_RECORD, () => RECORD);
  cpu.setU32(QUEST_GLOBAL, QUEST);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(MANAGER_GLOBAL, MANAGER);
  cpu.setU32(MANAGER + 0x1220, MONSTER);
  cpu.setU8(CHUNKS + RATHIAN * 0x1d0 + 0x14f, 1);
  cpu.setU8(CHUNKS + LAO_SHAN_LUNG * 0x1d0 + 0x14f, 1);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

  /** Runs a frame with the hunter tired; the stamina after it. */
  const frame = ({
    owned = true,
    em = RATHIAN,
    engaged = 0,
    area = 3,
    hp = 1000,
    stamina = 100,
    captured = false,
  } = {}) => {
    cpu.setU16(RECORD + 0x2e, captured ? 8 : 0);
    cpu.setU8(AT_EASE, owned ? 1 : 0);
    cpu.setU16(HUNTER + 0x1e6, 0);
    cpu.setU16(HUNTER + 0x29a, 3);
    cpu.setU16(HUNTER + 0x55a, stamina);
    cpu.setU16(HUNTER + 0x62e, 450);
    cpu.setU8(MONSTER + 0x4, 1);
    cpu.setU8(MONSTER + 0x1e8, em);
    cpu.setU16(MONSTER + 0x29a, area);
    cpu.setU16(MONSTER + 0x2e4, hp);
    cpu.setU8(MONSTER + 0x503, engaged);
    cpu.call(hooks.stubs[0]!, [HUD]);
    return cpu.u16(HUNTER + 0x55a);
  };
  return { frame };
}

test("At Ease fills the stamina while no large monster has spotted the hunter", () => {
  const { frame } = quest();
  assert.equal(frame(), 450);
  assert.equal(frame({ engaged: 0b10 }), 450, "it's after another hunter");
  assert.equal(frame({ engaged: 1, area: 4 }), 450, "it's in another area");
  assert.equal(frame({ engaged: 1, em: VELOCIPREY }), 450, "small monsters don't count");
  assert.equal(frame({ engaged: 1, hp: 0 }), 450, "it's dead");
  assert.equal(frame({ engaged: 1, captured: true }), 450, "it's captured");
  assert.equal(frame({ em: LAO_SHAN_LUNG, area: 4 }), 450, "the siege is elsewhere");
  assert.equal(frame({ em: LAO_SHAN_LUNG, hp: 0 }), 450, "the siege is won");
});

test("a large monster that has spotted the hunter, or no perk, leaves stamina alone", () => {
  const { frame } = quest();
  assert.equal(frame({ engaged: 1 }), 100);
  assert.equal(frame({ owned: false }), 100);
  assert.equal(frame({ em: LAO_SHAN_LUNG }), 100, "a siege needs no engagement");
});
