/** A quest for the Hunt Statistics blob (`hunt-stats.c` and `hunt-log.c`), for their tests. */
import assert from "node:assert/strict";
import {
  MONSTER_CHUNK_COUNT,
  MONSTER_CHUNK_SIZE,
  MULTIPLIER_SET_OFFSET,
} from "mhfu-extract/src/monsters/hitzones.js";
import { MONSTER_NAME_BYTES, huntStatsObjects } from "../src/patches/hunt-stats.js";
import { floatBits } from "../src/patches/mips.js";
import { BLOB, BUTTON, GAME_TASK, HUD, HUNTER, QUEST, SAVE, bootBlob } from "./game.js";

const REWARD_DRAW = 0x08824b14;
const TOWN_DRAW = 0x088346d8;
const CARVE = 0x08871000;
const GATHER = 0x08870ac4;
const EVADE = 0x09a8b618;
const NODES = 0x08869570;
const CALLS = {
  reward: 0x088753a4,
  town: 0x088343dc,
  carve: 0x09aa0000,
  gather: 0x09aaab28,
  evade: 0x09aa1000,
  save: 0x088bb390,
};
const ADD_ENTRY = 0x08900078;
const PACT_RECORD = 0x08900088;
const PERKS_OWNED = 0x08900090;
const PERKS_PROGRESS = 0x08900098;
const FAINT_CAUSE = 0x089000a0;
const EMERGENCY_ON = 0x09d40000;
const EMERGENCY_ASIDE = 0x09d40100;
const EMERGENCY_UNPAID = 0x09d40200;
const SPAWN_RECORD = 0x09d40300;
const ELITE_IS = 0x09d40400;
const CAPTURE_QUEST_GLOBAL = 0x08a62c88;
/** `struct hunt`'s foes. */
const HUNT_FOES_AT = 64;
const COPY = 0x0880c144;
const EMERGENCY_SECOND = 0x09d40500;
const TASK_GLOBAL = 0x09a44c60;
const TASK = 0x09a61000;
const FILES = {
  sceIoOpen: 0x08900040,
  sceIoRead: 0x08900048,
  sceIoClose: 0x08900050,
  rf_hunts_write: 0x08900058,
  rf_hunts_lseek: 0x08900060,
  rf_hunts_rename: 0x08900068,
  rf_hunts_clock: 0x08900070,
};
const VILLAGE_MENU = 1;
/** `sceIo`'s failures, as the PSP's are: negative. */
const NO_FILE = 0x80010002 | 0;
const EXISTS = 0x80010011 | 0;
const BUSY = 0x80010010 | 0;
const QUEST_GLOBAL = 0x08a62c7c;
const UNITS_GLOBAL = 0x08a62c80;
const PAD_GLOBAL = 0x089cbbe8;
const PRINTER_GLOBAL = 0x089cbbf0;
const STATE_GLOBAL = 0x08a62c84;
const PRINTER = 0x09a20000;
const PAD = 0x09a30000;
export const CTRL = 0x09a31000;
export const UNITS = 0x09a32000;
export const CHUNKS = 0x09b00000;
export const HEADER = 0x09a40000;
export const NODE_LIST = 0x09a41000;
const HIT = 0x09a42000;
const ATTACK = 0x09a43000;
const ZONE = 0x09a44000;
export const MONSTER = 0x09a45000;
/** The monster manager and its global: `MONSTER` is in its third place. */
const MONSTERS_GLOBAL = 0x09c121b0;
export const MANAGER = 0x09a53000;
export const PLACE = 2;
export const COMRADE = 0x09a50000;
export const STATE = 0x09a60000;
export const LINK = 0x08a70000;
const PRINT = 0x08891474;
const WINDOW = 0x0882e2a0;
const FILL = 0x0882e000;
const NET = {
  create: 0x08900000,
  delete: 0x08900008,
  send: 0x08900010,
  recv: 0x08900018,
  ether: 0x08900020,
};
const WOULD_BLOCK = 0x80410709;
export const PACKET_BYTES = 168;
export const CREDIT_BYTES = 444;
/** Another hunter's unit, online. */
export const PEER = 0x09a52000;

export const ONE = 0x3f800000;
export const KUT_KU = 6;
export const SMALL = 23;
export const ROCKS = 0x1d;
export const VEGGIE_ELDER = 10;
export const MINER = 74;
export const QUEST_ID = 1234;
export const OWN_ID = [1, 2, 3, 4, 5, 6, 7, 8];
export const PEER_ID = [9, 9, 9, 9, 1, 1, 1, 1];
export const PEER_MAC = [2, 0, 0, 0, 0, 7];

/** The species named as large ones, as `largeMonsterNames` has them: some real, then `Large 60` on. */
const LARGE_NAMES: Record<number, string> = { 1: "Rathian", 6: "Yian Kut-Ku", 11: "Rathalos" };
for (let em = 60; em < MONSTER_CHUNK_COUNT; em++) LARGE_NAMES[em] = `Large ${em}`;
const NAME_TABLE = Buffer.alloc(MONSTER_CHUNK_COUNT * MONSTER_NAME_BYTES);
for (const [em, name] of Object.entries(LARGE_NAMES)) {
  NAME_TABLE.write(name, Number(em) * MONSTER_NAME_BYTES, "latin1");
}

/** A quest under way, with the local hunter in slot 0, and a memory stick of `files`. */
export function hunt({
  online = false,
  files = new Map<string, Buffer>(),
  pacts,
  emergency,
  perks,
  faintCause,
  captures,
  eliteIs,
}: {
  online?: boolean;
  files?: Map<string, Buffer>;
  /** What pact.c would answer for the record, as linked: none, and it isn't. */
  pacts?: () => number;
  /**
   * What emergency.c would: whether its second hunt is on, what's left out of
   * a species' counts, and whether its stake is still unpaid.
   */
  emergency?: {
    on: () => boolean;
    aside: (em: number) => number;
    unpaid?: () => boolean;
    second?: () => number;
  };
  /** What perks.c would answer for the record, as linked. */
  perks?: { owned: () => number; progress: () => number };
  /** What pact-keep.c would answer as a faint is seen, as linked. */
  faintCause?: () => number;
  /** Whether the quest's record says a unit was captured, as linked: nothing says so without it. */
  captures?: (unit: number) => boolean;
  /** What elite.c would answer of a monster, as linked: `RF_ELITE_*`. */
  eliteIs?: (unit: number, roll: number) => number;
} = {}) {
  const g = bootBlob({
    objects: huntStatsObjects(),
    externs: {
      rf_stats_reward_draw: REWARD_DRAW,
      rf_stats_town_draw: TOWN_DRAW,
      rf_stats_carve: CARVE,
      rf_stats_gather: GATHER,
      rf_stats_evade: EVADE,
      rf_stats_nodes: NODES,
      rf_stats_quest: QUEST_GLOBAL,
      rf_stats_units: UNITS_GLOBAL,
      rf_net_state: STATE_GLOBAL,
      rf_net_online: 0x100,
      rf_net_link: LINK,
      rf_net_pdp_create: NET.create,
      rf_stats_sync_on: online ? 1 : 0,
      rf_net_pdp_delete: NET.delete,
      rf_net_pdp_send: NET.send,
      rf_net_pdp_recv: NET.recv,
      rf_net_ether: NET.ether,
      rf_game_task: GAME_TASK,
      rf_em_chunks: CHUNKS,
      rf_monsters: MONSTERS_GLOBAL,
      rf_printer: PRINTER_GLOBAL,
      rf_print: PRINT,
      rf_window: WINDOW,
      rf_fill: FILL,
      rf_pad: PAD_GLOBAL,
      ...FILES,
      rf_stats_save_copy: COPY,
      rf_hunts_task: TASK_GLOBAL,
      rf_add_entry: ADD_ENTRY,
      ...(pacts && { rf_pact_record: PACT_RECORD }),
      ...(perks && { rf_perks_owned: PERKS_OWNED, rf_perks_progress: PERKS_PROGRESS }),
      ...(faintCause && { rf_faint_cause: FAINT_CAUSE }),
      ...(captures && { rf_quest: CAPTURE_QUEST_GLOBAL, rf_spawn_record: SPAWN_RECORD }),
      ...(eliteIs && { rf_elite_is: ELITE_IS }),
      ...(emergency && {
        rf_emergency_on: EMERGENCY_ON,
        rf_emergency_aside: EMERGENCY_ASIDE,
        ...(emergency.second && { rf_emergency_second: EMERGENCY_SECOND }),
        ...(emergency.unpaid && { rf_emergency_unpaid: EMERGENCY_UNPAID }),
      }),
    },
    data: {
      rf_hunts_folder: Buffer.from("WHSTONE_EU\0"),
      rf_stats_names: NAME_TABLE,
      rf_version: Buffer.from("2026.12.17\0"),
    },
    hooks: {
      calls: [
        { call: CALLS.reward, target: REWARD_DRAW },
        { call: CALLS.town, target: TOWN_DRAW },
        { call: CALLS.carve, target: CARVE },
        { call: CALLS.gather, target: GATHER },
        { call: CALLS.evade, target: EVADE },
        { call: CALLS.save, target: COPY },
      ],
    },
    stubs: [REWARD_DRAW, TOWN_DRAW, CARVE, GATHER, EVADE, WINDOW, FILL, COPY],
  });
  const { cpu } = g;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.native.set(NODES, () => NODE_LIST);
  if (pacts) cpu.native.set(PACT_RECORD, pacts);
  if (perks) {
    cpu.native.set(PERKS_OWNED, perks.owned);
    cpu.native.set(PERKS_PROGRESS, perks.progress);
  }
  if (faintCause) cpu.native.set(FAINT_CAUSE, faintCause);
  if (eliteIs) cpu.native.set(ELITE_IS, () => eliteIs(reg(4), reg(5)));
  if (captures) {
    const record = 0x09d41000;
    cpu.setU32(CAPTURE_QUEST_GLOBAL, 0x09a70000);
    cpu.native.set(SPAWN_RECORD, () => {
      cpu.setU16(record + 0x2e, captures(reg(5)) ? 8 : 2);
      return record;
    });
  }
  if (emergency) {
    cpu.native.set(EMERGENCY_ON, () => Number(emergency.on()));
    cpu.native.set(EMERGENCY_ASIDE, () => emergency.aside(reg(4)));
    if (emergency.second) cpu.native.set(EMERGENCY_SECOND, emergency.second);
    if (emergency.unpaid) cpu.native.set(EMERGENCY_UNPAID, () => Number(emergency.unpaid!()));
  }
  const prints: string[] = [];
  cpu.native.set(PRINT, () => {
    const text = cpu.string(reg(7)).replace("%s", cpu.string(reg(8)));
    prints.push(Buffer.from(text, "latin1").toString("utf8"));
    return 0;
  });
  const fills: { x: number; y: number; w: number; colour: number }[] = [];
  cpu.native.set(FILL, () => {
    const colour = (reg(9) << 16) | (reg(10) << 8) | reg(11);
    fills.push({ x: reg(5), y: reg(6), w: reg(7), colour });
    return 0;
  });
  /* The memory stick: whole files, and what can go wrong with one. */
  const stick = {
    open: new Map<number, { path: string; at: number }>(),
    next: 3,
    writes: 0,
    full: false,
    /** A file that's there can't be opened to write. */
    busy: false,
    /** Which calls fail on a path's file, if any. */
    broken: undefined as ((call: "open" | "read" | "write", path: string) => boolean) | undefined,
  };
  cpu.setU32(TASK_GLOBAL, TASK);
  let villageEntry = 0;
  cpu.native.set(ADD_ENTRY, () => {
    if (reg(4) === VILLAGE_MENU) villageEntry = cpu.u32(reg(5) + 8);
    return 0;
  });
  cpu.native.set(FILES.sceIoOpen, () => {
    const path = cpu.string(reg(4));
    const flags = reg(5);
    if (stick.broken?.("open", path)) return NO_FILE;
    if (path.startsWith("ms0:/PSP/SAVEDATA/WHSTONE_EU/") && flags & 0x200) {
      if (files.has(path) && flags & 0x800) return EXISTS;
      if (!files.has(path) || flags & 0x400) files.set(path, Buffer.alloc(0));
    }
    if (stick.busy && files.has(path) && flags & 2) return BUSY;
    if (!files.has(path)) return NO_FILE;
    stick.open.set(stick.next, { path, at: 0 });
    return stick.next++;
  });
  const opened = () => {
    const file = stick.open.get(reg(4));
    assert.ok(file, "the file is open");
    return file;
  };
  cpu.native.set(FILES.sceIoClose, () => (stick.open.delete(reg(4)) ? 0 : NO_FILE));
  cpu.native.set(FILES.rf_hunts_lseek, () => {
    assert.equal(reg(7), 0, "an offset's high word");
    assert.ok(reg(6) <= files.get(opened().path)!.length, "never past the end");
    return (opened().at = reg(6));
  });
  cpu.native.set(FILES.sceIoRead, () => {
    const file = opened();
    if (stick.broken?.("read", file.path)) return NO_FILE;
    const data = files.get(file.path)!.subarray(file.at, file.at + reg(6));
    cpu.write(reg(5), data);
    file.at += data.length;
    return data.length;
  });
  cpu.native.set(FILES.rf_hunts_write, () => {
    stick.writes++;
    const file = opened();
    if (stick.full || stick.broken?.("write", file.path)) return NO_FILE;
    const data = files.get(file.path)!;
    const bytes = cpu.bytes(reg(5), reg(6));
    files.set(
      file.path,
      Buffer.concat([data.subarray(0, file.at), bytes, data.subarray(file.at + bytes.length)]),
    );
    file.at += bytes.length;
    return bytes.length;
  });
  cpu.native.set(FILES.rf_hunts_rename, () => {
    const [from, to] = [cpu.string(reg(4)), cpu.string(reg(5))];
    files.set(to, files.get(from)!);
    files.delete(from);
    return 0;
  });
  cpu.native.set(FILES.rf_hunts_clock, () => {
    [2026, 12, 17, 21, 30, 5].forEach((v, k) => cpu.setU16(reg(4) + k * 2, v));
    return 0;
  });
  const sent: Buffer[] = [];
  const inbox: { mac: number[]; data: Buffer }[] = [];
  cpu.native.set(NET.create, () => 5);
  cpu.native.set(NET.delete, () => 0);
  cpu.native.set(NET.ether, () => {
    cpu.write(reg(4), Buffer.from([2, 0, 0, 0, 0, 1]));
    return 0;
  });
  cpu.native.set(NET.send, () => {
    sent.push(cpu.bytes(reg(7), reg(8)));
    return 0;
  });
  cpu.native.set(NET.recv, () => {
    const next = inbox.shift();
    if (!next) return WOULD_BLOCK | 0;
    cpu.write(reg(5), Buffer.from(next.mac));
    cpu.write(reg(7), next.data);
    cpu.setU32(reg(8), next.data.length);
    return 0;
  });
  const loaded = (on: boolean) => {
    cpu.setU32(GAME_TASK + 0x20, on ? 0x656d6167 : 0);
    cpu.setU32(GAME_TASK + 0x24, on ? 0x7361745f : 0);
  };
  loaded(true);
  cpu.setU32(QUEST_GLOBAL, 0x09a70000);
  cpu.setU32(UNITS_GLOBAL, UNITS);
  cpu.setU32(MONSTERS_GLOBAL, MANAGER);
  cpu.setU32(MANAGER + 0x1220 + PLACE * 4, MONSTER);
  cpu.setU32(MONSTER + 4, 1);
  cpu.setU8(MONSTER + 0x1e8, KUT_KU);
  cpu.setU32(PAD_GLOBAL, PAD);
  cpu.setU32(PRINTER_GLOBAL, PRINTER);
  cpu.setU32(STATE_GLOBAL, STATE);
  cpu.setU32(STATE + 0x100, 1);
  cpu.setU8(LINK, 1);
  cpu.setU8(LINK + 5, 4);
  cpu.setU32(NODE_LIST, 0xbf800000);
  // A large monster has a stat set in the species table.
  cpu.setU8(CHUNKS + KUT_KU * MONSTER_CHUNK_SIZE + MULTIPLIER_SET_OFFSET, 1);
  cpu.write(SAVE + 0x4a0, Buffer.from("Ellis\0\0\0", "utf16le"));
  const record = (n: number) => SAVE + 0x30 + n * 0x8c;
  cpu.setU8(record(0), 1);
  cpu.write(record(0) + 0x81, Buffer.from(OWN_ID));
  cpu.setU8(record(1), 1);
  cpu.write(record(1) + 0x81, Buffer.from(PEER_ID));
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU32(UNITS + 0xc, HUNTER);
  cpu.setU16(HUNTER + 0x2e4, 150);
  cpu.setU8(HUNTER + 0x4e9, 5);
  cpu.setU32(QUEST + 0x10, 90_000);
  cpu.setU32(QUEST + 0x14, 1500);
  cpu.setU32(QUEST + 0x4c, HEADER);
  cpu.setU16(HEADER + 0x64, QUEST_ID);
  cpu.setU32(HUD + 0x1214, 3600);
  g.init();
  let time = 90_000;
  /** `n` quest frames, with no button held. */
  const frames = (n = 1) => {
    for (let k = 0; k < n; k++) {
      cpu.setU32(CTRL + 4, 0);
      g.hook(2, CTRL);
      g.hook(0, HUD);
      cpu.setU32(QUEST + 0x10, --time);
    }
  };
  /** Another feature's hit callback (RF_HOOK_HIT): adds the next strike's `added` to its part damage. */
  const ADDER = 0x08800f00;
  let extra = 0;
  cpu.native.set(ADDER, () => {
    const m = cpu.u32(HIT);
    cpu.setU16(m + 0x3b8, cpu.u16(m + 0x3b8) + extra);
    extra = 0;
    return 0;
  });
  const strike = (
    damage: number,
    o: {
      by?: number;
      crit?: number;
      quality?: number;
      kind?: number;
      element?: number;
      type?: number;
      hp?: number;
      shot?: number;
      defense?: number;
      monster?: number;
      /** What another feature's hit callback adds to it (a Guild perk's second helping). */
      added?: number;
      /** For a hit with no attacker (`by` 0): who set it, the attack's `+0x10`, as a barrel bomb's blast. */
      owner?: number;
      /** Online, on a monster another console runs (hook 16): `damage` is the attack's power. */
      elsewhere?: boolean;
    } = {},
  ) => {
    const m = o.monster ?? MONSTER;
    cpu.setU8(ATTACK + 0x0e, o.owner === undefined ? 0 : 0xff);
    cpu.setU32(ATTACK + 0x10, o.owner ?? 0);
    cpu.setU8(m + 0x1e9, o.monster ? 0 : 1);
    cpu.setU8(m + 0x1e8, o.type ?? KUT_KU);
    cpu.setU16(m + 0x2e4, o.hp ?? 5000);
    cpu.setU32(m + 0x384, floatBits(o.defense ?? 1));
    cpu.setU8(ATTACK + 0x2b, o.crit ?? 0);
    cpu.setU8(ATTACK + 0x74, o.quality ?? 0);
    cpu.setU8(ATTACK + 0x1f, o.kind ?? 0);
    cpu.setU8(ZONE + 3, o.shot ?? 0);
    [m, ATTACK, o.by ?? HUNTER, 0, ZONE, damage, floatBits(o.element ?? 0), 0, 0].forEach((v, k) =>
      cpu.setU32(HIT + k * 4, v),
    );
    if (o.elsewhere) {
      cpu.setU8(ATTACK + 0x1e, damage);
      cpu.setU32(HIT + 20, 0x5555); // not worked out yet
      [ONE, ONE, 0].forEach((v, k) => cpu.setU32(HIT + 36 + k * 4, v));
      g.hook(16, HIT);
      return;
    }
    if (o.added) {
      extra = o.added;
      cpu.call(g.symbol("rf_on"), [7, ADDER]);
    }
    g.hook(7, HIT);
  };
  const pad = (buttons = 0) => {
    cpu.setU32(CTRL + 4, buttons);
    cpu.setU8(CTRL + 8, 0x10);
    g.hook(2, CTRL);
    return cpu.u32(CTRL + 4) & 0xffff;
  };
  const rewards = () => {
    prints.length = 0;
    cpu.call(g.hooks!.calls[0]!, [HUD, 0]);
    return [...prints];
  };
  const town = () => {
    prints.length = fills.length = 0;
    cpu.call(g.hooks!.calls[1]!, [HUD]);
    return [...prints];
  };
  /** A press of `buttons` on the reward screen, or the one `draw` draws, and what's drawn after it. */
  const press = (buttons: number, draw = rewards) => {
    pad(buttons);
    draw();
    pad(0);
    return draw();
  };
  const over = () => cpu.setU8(QUEST, 2);
  /** The quest's end and the way back to town, `cleared` or not. */
  const home = (cleared = true) => {
    if (cleared) g.hook(4, QUEST);
    over();
    loaded(false);
    pad();
  };
  /** Another quest, `n` frames into it. */
  const depart = (n = 1) => {
    loaded(true);
    cpu.setU8(QUEST, 0);
    cpu.setU8(QUEST + 6, 0);
    cpu.setU32(QUEST + 0x10, (time = 90_000));
    frames(n);
  };
  /** A save from the dialogs, whose utility ends with `result`. */
  const save = (result = 0) => {
    cpu.call(g.hooks!.calls[5]!, [0x09b80000, SAVE + 0x4a0, 0x6a938]);
    cpu.setU32(TASK + 0x48, 1);
    pad();
    cpu.setU8(TASK + 0x970, 1);
    pad();
    cpu.setU32(TASK + 0x34, result);
    cpu.setU8(TASK + 0x970, 0);
    pad();
    assert.equal(stick.open.size, 0, "no file is left open");
  };
  /** The page as SELECT opens it over the rewards. */
  const page = () => {
    over();
    pad(0);
    rewards();
    return press(BUTTON.select);
  };
  /** The values in `row` of what was printed. */
  const row = (shown: string[], name: string) => {
    const at = shown.indexOf(name);
    assert.notEqual(at, -1, `no "${name}" in ${shown.join(" | ")}`);
    const rest = shown.slice(at + 1);
    const end = rest.findIndex((text) => !/^(-|[\d:]+[%m]?)$/.test(text));
    return end < 0 ? rest : rest.slice(0, end);
  };
  /**
   * The `struct hunt_extra` of each hunt handed to hunt-log.c from now on,
   * which takes rf_hunts_add's place: nothing is kept.
   */
  const handed = () => {
    const extras: Buffer[] = [];
    cpu.native.set(g.symbol("rf_hunts_add"), () => {
      extras.push(cpu.bytes(cpu.u32(reg(4) + 68), 32));
      return 0;
    });
    return extras;
  };
  /**
   * The quest goes into the hunts, and what hunt-stats.c hands over as foes, by emID, without
   * HUNT_FOE_THERE: `there` says whether it's on the quest. hunt-log.c is stood in for.
   */
  const foes = () => {
    let at = 0;
    cpu.native.set(g.symbol("rf_hunts_add"), () => ((at = cpu.u32(reg(4) + HUNT_FOES_AT)), 0));
    home();
    assert.ok(at, "a hunt was handed over");
    return Object.assign((em: number) => cpu.u8(at + em) & 0x7f, {
      there: (em: number) => cpu.u8(at + em) !== 0,
    });
  };
  return {
    handed,
    cpu,
    foes,
    symbol: g.symbol,
    files,
    stick,
    home,
    depart,
    save,
    /** The page from the village's START menu, drawn once. */
    village: () => {
      cpu.call(villageEntry, []);
      pad();
      return town();
    },
    /** The blob loaded again, as after the save is. */
    reload: () => {
      cpu.write(BLOB, g.blob.image);
      g.init();
    },
    frames,
    setTime: (clock: number) => cpu.setU32(QUEST + 0x10, (time = clock)),
    strike,
    pad,
    rewards,
    press,
    page,
    row,
    over,
    /** The rewards rolled: the quest is cleared (hook 4). */
    rewarded: () => g.hook(4, QUEST),
    sent,
    inbox,
    loaded,
    carve: () => cpu.call(g.hooks!.calls[2]!, []),
    gather: () => cpu.call(g.hooks!.calls[3]!, []),
    evade: (hunter = HUNTER) => cpu.call(g.hooks!.calls[4]!, [hunter, 6]),
    town,
    /** What the village's page last filled: `town`'s. */
    fills,
  };
}
