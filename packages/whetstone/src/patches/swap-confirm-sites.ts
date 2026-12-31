/**
 * Where the EU release traded × and ○ against the Japanese one, for Swap ×
 * and ○ (`swap-confirm.ts`): the game's instructions that test confirm and
 * back (and Yes/No, talking to people in town and the like), which the
 * localisation changed from ○ to × and × to ○. The tests it left alone, the
 * hunter's actions (attacks, rolls, gathering, carving, the Supply Box, the
 * item bar), aren't here.
 *
 * Worked out by static analysis of the EU and JP discs: every instruction
 * with an immediate holding one of the two bits (`andi`, `ori`, `xori`, and
 * `addiu` from `$zero`), lined up with the other disc's by the code around
 * it, where the other disc's has the two bits traded. The scripts that made
 * it need both discs and stay outside the repo. Generated: don't edit by
 * hand.
 *
 * By disc family (`eu`: EU and US, whose code is at the same offsets; `jp`:
 * JP and FUComplete, likewise), then by file: the sites' offsets in the
 * file, in words, each as the base-36 difference from the one before it.
 * The EBOOT's are offsets in the ELF file. The title's overlays (`demo_task`,
 * `option_task`, `download_task`, `install_task`) are here too: the swap runs from
 * boot, with the build's setting until a save is loaded. A few sites are in one
 * disc's overlay only (the EU boot notice's confirm in `demo_task`, and a second
 * test of Options' back in `option_task`); they're the EU release's own, and
 * trade like the rest. One was added by hand, in the EU's `game_task` only: the
 * Veggie Elder's text (EU 0x09A702CC), which goes on at × on the Japanese disc
 * too, so comparing the discs doesn't find it. Left alone there, × is what
 * the swap makes confirm.
 */
export const SWAP_SITE_FILES = [
  "EBOOT.BIN",
  "game_sub.ovl",
  "game_task.ovl",
  "lobby_task.ovl",
  "edit_task.ovl",
  "arcade_task.ovl",
  "demo_task.ovl",
  "option_task.ovl",
  "download_task.ovl",
  "install_task.ovl",
] as const;

export type SwapSiteFile = (typeof SWAP_SITE_FILES)[number];

export const SWAP_SITES: Readonly<Record<"eu" | "jp", Readonly<Record<SwapSiteFile, string>>>> = {
  eu: {
    "EBOOT.BIN":
      "lez 2 28 7 16 h 2 2 5w 3 a 19 c l 3 1h 1z 39 f 3 a t 5 p 3 11 3 c 53 7 2 1l t 1g d 2 36 2 4t b 2 6 3 26 i 10 3p d i 2n 4 15 2j u 44y 2 2l 3w 2p 2c 1r 2 3c r 4 37i 1i 2 d p 2 1l 2 9ee 11 q 3o3 22 u6 2r k 4 cq 2 33 cq 1k 4t 2 51 1n 2 1j l fz 3 7 u 1z dm 11a 3p 2 d p 2 1l 2 6sg 40 n9 dc x 2 1m e4 78 5 ypn 6n 3p 2q cg 1d hx 23 27g 15 kl 1j g4 r2 ag i0 10 cb 1c izi 3n e 1c srv j h 23 2 5r l 2e j h cr j h 2m j h 21 1e j h 3b j h nb q 5u j h 33 8x j h 74 j h 85 j h 2m j h 8p 1s 15 j h 4r 5a j h 2n j h 2t 14 4 24 13 h 1rd m 36 j h z 1z j h 8p q 3a j h z 1z j h 100p cu 2d z 21 1w 4 1m 1k 1a 5s 2 60 2 3a 39 c 2 3r c 2 2s 5h z 1r p 1t 4 25 w w w p 3 4v 34 1w 22 1g 4 j as 11",
    "game_sub.ovl":
      "2zl 2 21 2 1c c 2hi 2 52 2 3y 2 6j 2 5z 2 8e 1f gc 2 3h 2 21 5a 2f 1a 23 b 1i 5 gj 3 2p b 1i b b 1p 6ms 2",
    "game_task.ovl": "126 vg bjd 13re 10q 27 5i8 40o7 1a",
    "lobby_task.ovl":
      "4l 2 5l 2 1c 2 2g 2 9v 11 9l 2 3h 5 2v 1m 5 cp 2 1z 6n 2 3p 15d 2 2l 4r 2 x8 2 1i 2 nk 2 hr 2 3h b 1wl 2 68 2 1n 2 2b 2 26 2 2m 2 2i 2 1y 5 y 2 2n 2 9i 2 1j 1d s 2 4fc 2l 3q go 2f 4e 2 bv 2 h 4j 7ll 23 34d 2 2l 2 4f 2 cd 1g 3j 2 60r ce 2 mh 2 38 br 2t 1p 143 3fn z f 5j 2 8c 2 1vg 2e om 2 fw 2 jg 2 lg 2 1s 2 86p 2 6o 2 z1 2 2q 2 1s2 2 1cq 2 2cg 2 li 2 40 2 28s 1c9 6f 4m 25 j 323 1e 5 26 1j i 1c0 k0 sh vh3 a 3h 7 q 2i 2 3d 2 25 22 s 6i 2 d p 5d 2 2o 2 28 3 2f 4o 2 4j 2 4a 2 5t 8 1u q 3x 6 2 1q 2f 37 2 13 3n 6l 8 65 3 23 1q n 3g 2i 2o 17 5i 1 2t 2 2n 2 3a 2 4u 2c 2 3v 1p 2 7f 2l 2 22 1g 1y 8f 2 8 26 7 e2 20 2 10 2 3w 22 15 m 3a r 12 1a 2vg 5 zs 2 d 5 e f c 2 3 p f 4 33k 2 2rf 2 8h d 3k 2",
    "edit_task.ovl": "2p m d5 2 26 i 2 20 2 28 2 bu 2 1r 5o 2 1q 4c 2 18 cq by 5 3 2 2t2 16 4z 2",
    "arcade_task.ovl":
      "nk o 42 2 3 5j 9w 2 9y 3t p ca n 7i 3s 2 6k t 6j 1v 7p q 70 3u 2f 79 i 4s 1l t 7f 88 22 3 79 t 5i 58 r 62 p 67 1c 4 45 2l 7a 3a 3l p 5y 58 2 58 2n 6j 2 6u 14 2 49 49 q 3f 3h t 2e 1h 4 4o 1m 2 5j 14 2 3vq",
    "demo_task.ovl": "k4 51 21 3i 9j p7 2",
    "option_task.ovl": "69 2 r",
    "download_task.ovl":
      "a19 3gx i 58 33 70 5 1k 3f f 7 9 13 k7 7c 1m 16 3j 2 b5 2w 1q a8 1b8 eh 39 2nj f njp j o d2 4h u",
    "install_task.ovl": "43 2 3f i 2 4b 1p 8r 2 i 1v x 1a 2 i jk 2 i 2x",
  },
  jp: {
    "EBOOT.BIN":
      "lz4 2 28 7 16 h 2 2 5w 3 a 19 c l 3 1h 1z 39 f 3 a t 5 p 3 11 3 c 53 7 2 1l t 1g d 2 36 2 4t b 2 6 3 26 i 10 3p d i 2n 4 15 2j u 3zn 2 2l 3w 2p 2c 1r 2 3c r 4 34f 1i 2 d p 2 1l 2 92x 11 q 3oo 22 u6 2r k 4 cq 2 33 cq 1k 4t 2 51 1n 2 1j l fz 3 7 u 1z dm 10m 3p 2 d p 2 1l 2 6rp 40 n9 dc x 2 1m dv 6u 5 yqs 6n 3p 2q cg 1d gy 23 25s 15 jk 1j fl r2 ag i0 10 bs 1c iv7 3n e 1c v78 j h 23 2 5r l 2e j h cr j h 2m j h 21 1e j h 3b j h mk q 5t j h 33 5s j h 74 j h 85 j h 2m j h 8p 1s 15 j h 4r 5a j h 2n j h 2t 14 4 24 13 h 1qe m 36 j h z 1z j h 8p q 3a j h z 1z j h 10ht cu 2d z 21 1w 4 1m 1k 1a 5s 2 60 2 39 39 c 2 3r c 2 2v 5h z 1r p 1t 4 25 w w w p 3 4v 34 1w 22 1g 4 j as 11",
    "game_sub.ovl":
      "2zl 2 21 2 1c c 2fw 2 52 2 3y 2 6j 2 5z 2 8e 1f gc 2 3h 2 21 5a 2f 1a 23 b 1i 5 gj 3 2p b 1i b b 1p 6ju 2",
    "game_task.ovl": "122 vg 1f9z 10e 27 5i8 40nv 1a",
    "lobby_task.ovl":
      "4l 2 5l 2 1c 2 2g 2 9v 11 9l 2 3h 5 2v 1m 5 cp 2 1z 73 2 3p 153 2 2l 4r 2 wi 2 1i 2 nk 2 hr 2 3h b 1wf 2 68 2 1n 2 2b 2 26 2 2m 2 2i 2 1y 5 y 2 2n 2 9i 2 1j 1d s 2 4ec 2l 3q go 2f 4e 2 bv 2 h 4j 7ll 23 347 2 2l 2 4f 2 cd 1g 3j 2 5yx ce 2 mh 2 38 br 2t 1p 145 3d7 z f 5j 2 8d 2 1vt 2e oc 2 fw 2 jg 2 lu 2 1s 2 85l 2 6o 2 yt 2 2q 2 1s2 2 1cq 2 2cg 2 li 2 40 2 28s 1c9 6f 4m 25 j 323 1e 5 26 1j i 1c0 k0 sh vh3 a 3h 7 q 2i 2 3d 2 25 22 s 6i 2 d p 5d 2 2o 2 28 3 2f 4o 2 4j 2 4a 2 5t 8 1u q 3x 6 2 1q 2f 37 2 13 3n 6l 8 65 3 23 1q n 3g 2i 2o 17 5i 1 2t 2 2n 2 3a 2 4u 2c 2 3v 1p 2 7f 2l 2 22 1g 1y 8f 2 8 26 7 e2 20 2 10 2 3w 22 15 m 3a r 12 1a 2t0 5 yi 2 d 5 e f c 2 3 p f 4 34u 2 2rf 2 8h d 3k 2",
    "edit_task.ovl": "2o m cm 2 26 i 2 20 2 28 2 bu 2 1r 5o 2 1q 4c 2 18 cq by 5 3 2 2t2 16 4z 2",
    "arcade_task.ovl":
      "na o 42 2 3 5j 9w 2 9y 3t p ca n 7i 3s 2 6k t 6j 1v 7p q 70 3u 2f 79 i 4s 1l t 7f 88 22 3 79 t 5i 58 r 62 p 67 1c 4 45 2l 7a 3a 3l p 5y 58 2 58 2n 6j 2 6u 14 2 49 49 q 3f 3h t 2e 1h 4 4o 1m 2 5j 14 2 3vk",
    "demo_task.ovl": "fk 51 21 3i 98 2",
    "option_task.ovl": "5u 2",
    "download_task.ovl":
      "gab 3gx i 58 33 70 5 1k 3f f 7 9 13 k7 7c 1m 16 3j 2 b5 2w 1q a8 1b8 eh 39 2nj f n4l j o d2 4e u",
    "install_task.ovl": "43 2 3f i 2 4b 1p 8r 2 i 1v x 1a 2 i j4 2 i 2x",
  },
};

/**
 * What a US disc has differently from `eu`: its title menu (`demo_task`) has the
 * same seven tests, at other offsets (a US disc has no language choice, and
 * loads its overlays 0x100 higher).
 */
export const SWAP_SITES_US: Readonly<Partial<Record<SwapSiteFile, string>>> = {
  "demo_task.ovl": "iq 51 21 3i 9j p7 2",
};
