/**
 * Poogie's luck (`poogie.enabled`): pet Poogie successfully before a hunt and
 * that hunt's carves, captures, breaks and quest rewards favour rarer
 * rewards, more so the more often Poogie has been happy (its affection).
 *
 * What the game already does (found on the EU and JP discs):
 *
 * - Save event flags are a bit array at save `+0x508`, with set, clear and
 *   test helpers in the EBOOT. The save is reached through a global pointer.
 * - Petting Poogie at home (`lobby_task.ovl`) sets flag 0x1AC when Poogie
 *   lies down happily and 0x1AB when it knocks the hunter over. The quest's
 *   return-to-village step (`game_task.ovl`) clears both, so 0x1AC means
 *   "petted successfully since the last hunt" for the whole of the next one.
 * - Carves, captures and breaks draw from one weighted picker in the EBOOT,
 *   `pick(list, qtyOut)`: entries are (chance, item) or, with a quantity
 *   pointer, (chance, item, qty), ending at chance 0xFFFF. It rolls
 *   rng() % total chance and walks the list.
 * - The quest's own rewards are rolled in the reward state of `game_task`,
 *   one state before the flags are cleared, by an EBOOT function that does
 *   the same roll and walk inline over the quest's `RewardItem` lists
 *   (chance, item, amount) and writes each pick into the save's reward box
 *   (item at `+0x390`, amount at `+0x392`, 4 bytes a slot). A list whose
 *   header is 0x8000 always gives its first entry in its first slot.
 *
 * The luck is blob code (`blob/poogie.c`), on the code loader: the picker's
 * first words jump to the blob's `rf_hook5` (hook 5, `game-hooks.ts`), which
 * rolls as the game's does, except that while flag 0x1AC is set it rolls 2
 * to 4 times, by affection, and keeps the entry with the lower chance. The
 * blob counts happy pets and tumbles in Whetstone's save data (`blob/rf.h`).
 * This patch also replaces the quest rewards' inline walk with a call to the
 * picker, keeping the forced first entry, so they get the luck too. Without
 * the blob (the title screen) the game's own picker runs. Everything is
 * found by code signatures, which match the EU and JP (FUC) EBOOTs, and
 * nothing is patched if one doesn't match.
 */
import { decodeObjects } from "../blob/link.js";
import { POOGIE_OBJECTS } from "../blob/poogie-object.js";
import type { Edits } from "../edits.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import type { PickSite } from "./game-hooks.js";
import {
  ADDIU,
  ADDU,
  Assembler,
  BEQ,
  BEQL,
  BNE,
  LHU,
  ORI,
  R,
  SH,
  codeSegment,
  findUnique,
  jumpTarget,
  luiLwAddress,
  maskWord,
  signed16,
} from "./mips.js";

/**
 * Masked code signatures. `maskWord` drops the parts that move between
 * regions: jump targets, `lui` and `lw`/`sw` offsets, and constants loaded
 * from `$zero`.
 */
export const PICKER_SIGNATURE = [
  0x27bdffe0, 0xafbf0000, 0xafb30000, 0xafb20000, 0xafb10000, 0x00a09021, 0xafb00000, 0x16400003,
  0x00809821, 0x10000002, 0x24100000, 0x24100000, 0x96620000, 0x34040000, 0x00008821, 0x10440009,
  0x02602821, 0x00101840, 0x94a20000, 0x02221021, 0x3051ffff, 0x00a32821, 0x94a20000, 0x5444fffb,
  0x94a20000, 0x3c020000, 0x8c440000, 0x0c000000,
];
/** The game's picker ends with `jr $ra` at 0x108. */
export const PICKER_WORDS = 68;
/** `lui $v0, hi(save)`, `lw $v0, lo(save)($v0)`, then `lui $at, 6; ori $at, $at, 0xA5EA`. */
export const SAVE_POINTER_SIGNATURE = [0x3c020000, 0x8c420000, 0x3c010000, 0x3421a5ea];
/**
 * The quest rewards' inline roll and walk, then the code after it that stores
 * the pick into the reward box. In: `$s3` the list, `$s6` the list's header,
 * `$s1` the slot of the list, `$s2` the reward box offset. Out: `$a2` points at
 * the picked item and its amount.
 */
export const QUEST_REWARD_SIGNATURE = [
  0x96620000, 0x34030000, 0x00008021, 0x10430008, 0x02602021, 0x94820000, 0x02021021, 0x3050ffff,
  0x24840006, 0x94820000, 0x5443fffb, 0x94820000, 0x3c020000, 0x8c440000, 0x0c000000, 0x00002821,
  0x3043ffff, 0x3202ffff, 0x0062001a, 0x96c30000, 0x00002010, 0x34020000, 0x14620004, 0x3084ffff,
  0x56200003, 0x96620000, 0x00002021, 0x96620000, 0x34050000, 0x00003821, 0x1045000c, 0x02603021,
  0x3084ffff, 0x94c20000, 0x24c30002, 0x00e21021, 0x3047ffff, 0x0087102a, 0x14400004, 0x00603021,
  0x94620004, 0x1445fff7, 0x24660004, 0x94c40000, 0x5080000d, 0x2a810010, 0x3c020000, 0x8c430000,
  0x26940001, 0x00721821, 0xa4640390, 0x3c020000, 0x8c420000, 0x94c30002, 0x00521021, 0xa4430392,
  0x26520004,
];
/** Words of the inline walk the patch replaces: up to `lhu $a0, 0($a2)`, which reads the pick. */
export const QUEST_REWARD_WORDS = 43;
/** The reward box in the save: item and amount, 4 bytes a slot. */
const REWARD_BOX = 0x390;
/** A reward list header that makes the list's first slot always give its first entry. */
const FIRST_ENTRY_LIST = 0x8000;

/** A lucky pick's rolls in the test build (`guaranteed`): 1 << 10, plus one. */
const GUARANTEED_ROLLS = (1 << 10) + 1;

export interface PoogieLuckOptions {
  /**
   * For testing in game: a lucky pick rolls 1025 times instead of 2 to 4, so
   * it all but always lands on the rarest entry (a 1% entry is missed about
   * once in 30,000 picks).
   */
  guaranteed?: boolean;
  /** Poogie's Pen: the Guild perks chart is on (`guild.perks`), so its perks' bits count. */
  perks?: boolean;
  /**
   * For testing in game: Bonded starts at least this high, so Poogie's Pen's
   * perks can be tried without thousands of pets.
   */
  bonded?: number;
  /** `lobby_task`'s code and load address, for Gentle Hands' pet action. */
  lobby?: { buf: Buffer; base: number };
}

/**
 * Gentle Hands: the hunter's pet action in `lobby_task` (EU 0x09AACFF4):
 * `lh $a0, 0x698($s1)` (the frame count), `slti $v1, $a0, 280` (a tumble from
 * 280), `bnezl`, `slti $v1, $a0, 268`, `li $v1, 3`, `b`, `sb $v1, 0x69A($s1)`.
 */
export const PET_SIGNATURE = [
  0x86240698, 0x28830118, 0x54600004, 0x2883010c, 0x24030003, 0x10000019, 0xa223069a,
].map(maskWord);
/** The hunters' action byte, which `lobby_task`'s action dispatch switches on. */
const ACTION = 0x299;
/** The pet action's number in that switch. */
const PET_ACTION = 0x1f;
/** The pet action's handler, from its start to the signature, is about 0x330 bytes. */
const PET_REACH = 0x800;

export interface PetSites {
  /** The signature's first word, and that word, to tell `lobby_task` is loaded. */
  site: number;
  word: number;
  /** The EBOOT's `hunter(object, index)` and the global holding the object. */
  hunter: number;
  hunters: number;
}

/**
 * The pet action and the local hunter, or why not. The action is entry
 * 0x1F of the hunter's action dispatch (`lbu $v1, 0x299(hunter)`, `sltiu
 * $at, $v1, 0x20`, then its table by `lui`/`addiu`), a case that calls the
 * handler holding the signature. The hunter is `hunter(*hunters,
 * save[0x28])`, which the EBOOT calls the same way many times: `lui $v0`,
 * `lw $a0, lo($v0)`, `lbu $a1, 0x28($v1)`, `jal hunter`.
 */
export function findPetSites(
  eboot: Buffer,
  lobby: { buf: Buffer; base: number },
): PetSites | string {
  const { buf, base } = lobby;
  const mismatch = "lobby_task's pet code doesn't match";
  const [site] = findUnique(buf, { offset: 0, vaddr: base, size: buf.length }, [PET_SIGNATURE]);
  if (site == null) return mismatch;
  const at = (vaddr: number) => {
    const o = vaddr - base;
    return o >= 0 && o + 4 <= buf.length ? buf.readUInt32LE(o) : null;
  };
  // The dispatch whose entry 0x1F leads to the signature.
  let dispatches = 0;
  for (let o = 0; o + 40 <= buf.length; o += 4) {
    const lbu = buf.readUInt32LE(o);
    if (lbu >>> 26 !== 0x24 || (lbu & 0xffff) !== ACTION) continue;
    const reg = (lbu >>> 16) & 31;
    const sltiu = buf.readUInt32LE(o + 4);
    if (sltiu >>> 26 !== 0x0b || ((sltiu >>> 21) & 31) !== reg || (sltiu & 0xffff) !== 0x20)
      continue;
    let hi: number | null = null;
    let table: number | null = null;
    for (let k = 2; k < 10 && table === null; k++) {
      const w = buf.readUInt32LE(o + k * 4);
      if (w >>> 26 === 0x0f) hi = (w & 0xffff) << 16;
      else if (hi !== null && w >>> 26 === 0x09) table = (hi + signed16(w & 0xffff)) >>> 0;
    }
    // The case calls the action's handler: `jal handler`, first thing.
    const entry = table === null ? null : at(table + PET_ACTION * 4);
    const call = entry === null ? null : at(entry);
    const handler = call !== null && call >>> 26 === 0x03 ? jumpTarget(call, entry!) : null;
    if (handler !== null && handler <= site && site - handler < PET_REACH) dispatches++;
  }
  if (dispatches !== 1) return mismatch;

  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const calls = new Map<string, number>();
  const end = segment.offset + segment.size;
  for (let o = segment.offset; o + 16 <= end; o += 4) {
    const lui = eboot.readUInt32LE(o);
    const lw = eboot.readUInt32LE(o + 4);
    if (lui >>> 16 !== 0x3c02 || lw >>> 16 !== 0x8c44) continue;
    if (eboot.readUInt32LE(o + 8) !== 0x90650028) continue;
    const jal = eboot.readUInt32LE(o + 12);
    if (jal >>> 26 !== 0x03) continue;
    const key = `${luiLwAddress(lui, lw)},${jumpTarget(jal, segment.vaddr + (o - segment.offset) + 12)}`;
    calls.set(key, (calls.get(key) ?? 0) + 1);
  }
  const [best] = [...calls].sort((a, b) => b[1] - a[1]);
  if (!best || best[1] < 3) return "the EBOOT's hunter lookup doesn't match";
  const [hunters, hunter] = best[0].split(",").map(Number) as [number, number];
  // hunter(object, index): `object[3 + index]` for an index under 6.
  const word = (vaddr: number) => eboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  if (word(hunter + 0x24) !== 0x8c42000c || word(hunter + 0x28) !== 0x03e00008) {
    return "the EBOOT's hunter lookup doesn't match";
  }
  return { site, word: at(site)!, hunter, hunters };
}

export const poogieObjects = () => decodeObjects(POOGIE_OBJECTS);

/**
 * The quest rewards' walk, as a call to the picker: it rolls with the luck,
 * writes the amount into the reward box slot, and the item next to it, then
 * leaves `$a2` at the slot for the game's code after it. The list's forced
 * first entry stays as it was. Every register it uses is free there: the
 * game's version calls the RNG, and `$s0` is set again before it's read.
 */
export function assembleQuestRewardWalk(addresses: { save: number; picker: number }): number[] {
  const a = new Assembler();
  const s1 = 17;
  const s2 = 18;
  const s3 = 19;
  const s6 = 22;
  const move = (rd: number, rs: number) => a.r(rs, R.zero, rd, 0, ADDU);
  const slot = (reg: number) => {
    a.loadWord(reg, addresses.save);
    a.r(reg, s2, reg, 0, ADDU);
  };

  move(R.a0, s3);
  slot(R.a1);
  a.jal(addresses.picker);
  a.i(ADDIU, R.a1, R.a1, REWARD_BOX + 2); // the amount goes straight into the slot
  slot(R.a2);
  a.i(ADDIU, R.a2, R.a2, REWARD_BOX);
  a.i(LHU, s6, R.v1, 0);
  a.i(ORI, R.zero, R.a0, FIRST_ENTRY_LIST);
  a.branch(BNE, R.v1, R.a0, "store");
  a.emit(0);
  a.branch(BNE, s1, R.zero, "store");
  move(R.a0, s3);
  a.label("first"); // the first entry with a chance, as a roll of 0 finds
  a.i(LHU, R.a0, R.v1, 0);
  a.branch(BEQL, R.v1, R.zero, "first");
  a.i(ADDIU, R.a0, R.a0, 6);
  a.i(ORI, R.zero, R.v0, 0xffff);
  a.branch(BEQ, R.v1, R.v0, "store"); // empty 0x8000 list: don't read past 0xFFFF
  a.emit(0);
  a.i(LHU, R.a0, R.v0, 2);
  a.i(LHU, R.a0, R.v1, 4);
  a.i(SH, R.a2, R.v1, 2);
  a.label("store");
  // Empty list (0xFFFF from picker or 0x8000 walk) means no item, like 0.
  a.i(ORI, R.zero, R.v1, 0xffff);
  a.branch(BEQL, R.v0, R.v1, "empty");
  a.i(ADDIU, R.zero, R.v0, 0);
  a.branch(BNE, R.v0, R.zero, "item");
  a.emit(0);
  a.label("empty");
  a.i(SH, R.a2, R.zero, 2);
  a.label("item");
  a.i(SH, R.a2, R.v0, 0);
  return a.link();
}

const TITLE = "Poogie";

export interface PoogieLuck {
  /** The picker, for the code loader's hook 5. */
  pick: PickSite;
  /** `blob/poogie.c`'s externs. */
  externs: Record<string, number>;
  /**
   * Routes the quest rewards through the picker once the loader is in, and
   * reports. Without the loader nothing is patched.
   */
  finish(applied: boolean): Report;
}

/** Finds what Poogie's luck needs, or says why it can't go in this EBOOT. */
export function preparePoogieLuck(
  vanillaEboot: Buffer,
  edits: Edits,
  options: PoogieLuckOptions = {},
): PoogieLuck | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [picker, savePointer, questRewards] = findUnique(vanillaEboot, segment, [
    PICKER_SIGNATURE,
    SAVE_POINTER_SIGNATURE,
    QUEST_REWARD_SIGNATURE,
  ]);
  if (picker == null || savePointer == null || questRewards == null) {
    return "this EBOOT's code doesn't match";
  }

  const word = (vaddr: number) =>
    vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  if (word(picker + (PICKER_WORDS - 2) * 4) !== 0x03e00008) {
    return "this EBOOT's code doesn't match";
  }
  const save = luiLwAddress(word(savePointer), word(savePointer + 4));
  // The game's picker loads the RNG's context and calls it at +0x64.
  const rngContext = luiLwAddress(word(picker + 0x64), word(picker + 0x68));
  const rng = (((word(picker + 0x6c) & 0x03ffffff) << 2) | (picker & 0xf0000000)) >>> 0;
  // Gentle Hands needs the pet action; without it, the rest of Poogie's Pen still goes in.
  const petFound =
    options.perks && options.lobby ? findPetSites(vanillaEboot, options.lobby) : null;
  const pet = typeof petFound === "string" ? null : petFound;

  return {
    pick: { picker, prologue: [word(picker), word(picker + 4)] },
    externs: {
      rf_pick_rand: rng,
      rf_pick_rng: rngContext,
      rf_poogie_test_rolls: options.guaranteed ? GUARANTEED_ROLLS : 1,
      rf_poogie_perks: options.perks ? 1 : 0,
      rf_poogie_test_bonded: Math.max(0, Math.min(0xffff, Math.floor(options.bonded ?? 0))),
      rf_poogie_pet_site: pet?.site ?? 0,
      rf_poogie_pet_word: pet?.word ?? 0,
      rf_poogie_hunter: pet?.hunter ?? 0,
      rf_poogie_hunters: pet?.hunters ?? 0,
    },
    finish(applied) {
      if (!applied) {
        const why = "the code loader isn't in this image";
        return {
          title: TITLE,
          notes: [`Poogie's luck isn't in this image: ${why}.`],
          lines: [],
          summary: `${TITLE}: not applied (${why})`,
        };
      }
      const walk = assembleQuestRewardWalk({ save, picker });
      if (walk.length > QUEST_REWARD_WORDS) {
        throw new Error(
          `Poogie's quest reward walk is ${walk.length} words, room for ${QUEST_REWARD_WORDS}`,
        );
      }
      const out = edits.eboot();
      const start = segment.offset + (questRewards - segment.vaddr);
      for (let k = 0; k < QUEST_REWARD_WORDS; k++) out.writeUInt32LE(walk[k] ?? 0, start + k * 4);
      const notes = [
        "Pet Poogie at home before a hunt. If it lies down happily, that hunt's carves, captures, breaks and quest rewards lean towards rarer rewards: each draw rolls twice and keeps the rarer, three times after 50 happy hunts and four after 200.",
      ];
      if (options.guaranteed) {
        notes.push("Test build: a happy Poogie always gives the rarest reward. Not for play.");
      }
      if (options.perks) {
        notes.push(
          "Poogie's Pen: the Guild perks chart's Poogie island, gated by Bonded (hunts cleared after a happy pet), makes the luck stronger and more frequent.",
        );
        if (typeof petFound === "string") {
          notes.push(`Gentle Hands isn't in: ${petFound}.`);
        }
      }
      if (options.bonded) {
        notes.push(`Test build: Bonded starts at ${options.bonded}. Not for play.`);
      }
      return {
        title: TITLE,
        notes,
        lines: [],
        summary: options.guaranteed
          ? `${TITLE}: test build, rarest reward guaranteed`
          : `${TITLE}: on`,
      };
    },
  };
}

/**
 * Poogie's luck (`poogie.enabled`, on unless a randomizer turns it off), on
 * the picker (hook 5): it needs only the pad hook, so it doesn't wait on the
 * HUD and reward code matching.
 */
export const poogieLuck: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["poogie.enabled"] ?? true,
  prepare({ game, edits, settings, hookSites, options }) {
    const luck =
      typeof hookSites === "string"
        ? hookSites
        : preparePoogieLuck(game.eboot, edits, {
            guaranteed: options.poogieTest,
            perks: settings["guild.perks"],
            bonded: options.poogieBonded,
            lobby: { buf: game.lobbyTask.ovl.reader.buf, base: game.lobbyTask.ovl.loadBase },
          });
    if (typeof luck === "string") return luck;
    return {
      objects: poogieObjects(),
      externs: luck.externs,
      pick: luck.pick,
      finish: (applied) => luck.finish(applied),
    };
  },
};
