/**
 * Keeps the HUD, menus and text in shape on another screen ratio
 * (`camera.aspect`): two hooks for `blob/ratio.c`, found here on each disc.
 *
 * What the game does (EU addresses; the code is the same on every disc):
 *
 * - Everything drawn flat is "through" vertices in screen pixels, written
 *   into the frame's display list buffer, and a block of GE commands that
 *   one routine, `link(lists, commands, words, layer)` (EU 0x088596C8),
 *   chains into its layer. The lists object (`*0x08A62C40`) keeps which
 *   buffer is being filled (+4) and two 256 KB buffers from +0x198.
 * - The world-to-screen projection, `project(camera, out, in)` (EU
 *   0x08814674), places what's drawn flat over the world.
 *
 * Moving the projection's point moves it for whoever asked, so three of the
 * game's checks that it's on screen get wider bounds (`BOUNDS_CHECKS`), and
 * the one caller that isn't drawing, the sound's panning (EU 0x08884F6C), is
 * told apart by where the projection returns to.
 *
 * The routine's first two words and the projection's `jr $ra` jump to the
 * hooks' gate (`game-hooks.ts`), which runs `rf_hook9` or `rf_hook10` once
 * the blob is loaded: from the village on. The title screens stretch.
 */
import { decodeObjects } from "../blob/link.js";
import { RATIO_OBJECTS } from "../blob/ratio-object.js";
import { PROJECT_SIGNATURE } from "./damage.js";
import { HOOK, type EntryHook } from "./game-hooks.js";
import { codeSegment, findUnique, maskWord } from "./mips.js";

/** The linking routine, whole: exact words. */
export const LINK_SIGNATURE = [
  0x00071080, 0x00444021, 0x24c2fffe, 0x00021080, 0x00a23021, 0x3c02ff00, 0x00a21024, 0x00051a00,
  0x8d070148, 0x00022202, 0x3c021000, 0x8ce50000, 0x00822025, 0x00031a02, 0xacc50000, 0x8ce50004,
  0x3c020800, 0x00621025, 0xacc50004, 0xace40000, 0xace20004, 0xad060148, 0x03e00008, 0x24020001,
];
/** `jr $ra` in the projection, from its start, and the words there. */
const PROJECT_RETURN = 0x14c;
const JR_RA = 0x03e00008;
const PROJECT_DELAY = 0x27bd0020; // addiu $sp, $sp, 0x20

/**
 * The game's checks that a projected point is on screen, whose bounds have to
 * take the point the hook moved: each bound's `lui` goes to where the widest
 * ratio would put it. What's further off screen is only drawn and clipped.
 */
export const BOUNDS_CHECKS = [
  {
    // EU 0x08835560: -60 < x < 700, -20 < y < 500.
    signature: [
      0x3c02433e, 0x4482d000, 0x3c023f80, 0x4482c800, 0x3c02442f, 0x4482c000, 0x3c02c270,
      0x4482b800, 0x3c0243fa, 0x4482b000, 0x3c02c1a0, 0x00009021, 0x4482a800, 0x4480a000,
    ],
    words: [
      [4, 0x3c024492], // x < 1168
      [6, 0x3c02c3b8], // x > -368
      [8, 0x3c02441c], // y < 624
      [10, 0x3c02c290], // y > -72
    ],
  },
  {
    // EU 0x08842678: -50 < x < 562, -20 < y < 272.
    signature: [
      0x3c024348, 0x4482d000, 0x3c023f80, 0x4482c800, 0x3c02440c, 0x34428000, 0x4482b800,
      0x3c02c248, 0x4482b000, 0x3c024388, 0x4482a800, 0x3c02c1a0, 0x00008821, 0x4480c000,
      0x4482a000,
    ],
    words: [
      [4, 0x3c02445f], // x < 894
      [7, 0x3c02c3ae], // x > -348
      [9, 0x3c02439f], // y < 318
      [11, 0x3c02c290], // y > -72
    ],
  },
  {
    // EU 0x088394CC: culls an x over 0xFFFF as unsigned, so any negative one.
    // Compared signed, those are drawn.
    signature: [
      0x24038000, 0x4600000d, 0x44040000, 0x00831825, 0x02c3082b, 0x14200059, 0x00000000,
      0x92430480, 0x2402001c, 0x5462000f, 0x92030016, 0x82030003,
    ],
    words: [[4, 0x02c3082a]], // slt for sltu
  },
] as const;
/** What follows the sound panning's call of the projection (EU 0x08884F74). */
export const SOUND_SIGNATURE = [
  0xc7a10030, 0x44800000, 0x4600083c, 0x00000000, 0x45020003, 0xc7a00030, 0xe7a00030, 0xc7a00030,
  0x3c0343f0, 0x44830800, 0x4601003f, 0x00000000,
];

export interface RatioSites {
  hooks: EntryHook[];
  externs: Record<string, number>;
  /** Widens the on-screen checks; goes in with the hooks. */
  patch: (eboot: Buffer) => void;
}

/** The hooks' sites and the rest in the vanilla EBOOT, or why not. */
export function findRatioSites(vanillaEboot: Buffer): RatioSites | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [link, project] = findUnique(vanillaEboot, segment, [
    LINK_SIGNATURE.map(maskWord),
    PROJECT_SIGNATURE,
  ]);
  if (link == null) return "this EBOOT's drawing code doesn't match";
  const offsetOf = (vaddr: number) => segment.offset + (vaddr - segment.vaddr);
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(offsetOf(vaddr));
  const end = project == null ? null : project + PROJECT_RETURN;
  if (end == null || at(end) !== JR_RA || at(end + 4) !== PROJECT_DELAY) {
    return "this EBOOT's projection code doesn't match";
  }
  const [sound, ...checks] = findUnique(
    vanillaEboot,
    segment,
    [SOUND_SIGNATURE, ...BOUNDS_CHECKS.map((c) => c.signature)],
    (word) => word,
  );
  if (sound == null) return "this EBOOT's sound code doesn't match";
  if (checks.some((c) => c == null)) return "this EBOOT's on-screen checks don't match";
  const j = (target: number) => ((0x02 << 26) | ((target >>> 2) & 0x03ffffff)) >>> 0;
  return {
    hooks: [
      // The two words it loses run in the stub, which goes on at the third.
      { hook: HOOK.draw, site: link, words: 2, resume: [at(link), j(link + 8), at(link + 4)] },
      // Its delay slot stays; the stub returns for it.
      { hook: HOOK.project, site: end, words: 1, resume: [JR_RA, 0], caller: true },
    ],
    externs: { rf_ratio_sound: sound },
    patch: (eboot) => {
      BOUNDS_CHECKS.forEach(({ words }, k) => {
        for (const [n, word] of words) eboot.writeUInt32LE(word, offsetOf(checks[k]! + n * 4));
      });
    },
  };
}

export const ratioObjects = () => decodeObjects(RATIO_OBJECTS);
