/* The dyes on layered armor and weapons (dyes.c), for the Wardrobe and the village's ghosts. */
#ifndef DYES_H
#define DYES_H
#include "rf.h"

/*
 * A dye byte: the body's in the low half, the trim's in the high one, each 0
 * for the piece's own colors or 1 on, in the order of scripts/dyes/color.ts'
 * DYES. A save and other hunters' discs keep these numbers: add at the end.
 */
#define DYE_COUNT 11
#define DYE_BODY(dye) ((dye) & 0xf)
#define DYE_TRIM(dye) ((dye) >> 4)

/* A dye byte from a save or another hunter's disc, without dyes this one doesn't have. */
static inline u32 dye_known(u32 dye) {
  const u32 body = DYE_BODY(dye), trim = DYE_TRIM(dye & 0xff);
  return (body < DYE_COUNT ? body : 0) | (trim < DYE_COUNT ? trim : 0) << 4;
}

/* What takes a dye: a look's five armor parts, legs first, then its weapon. */
#define DYE_WEAPON 5
#define DYE_PIECES 6

/* A ghost's equipment slot with a dye: the dye byte where its first decoration was, then this (rf_wardrobe_dress). */
#define DYE_SLOT 4
#define DYED 0xde

/*
 * Dyes a 64x64 texture's palette of 256 colors (`wide`: 8888, else 5551) in
 * place. `file` is the piece's in DATA.BIN. 0, and nothing changed, for a
 * file that isn't armor or a weapon.
 */
int rf_dye_palette(u32 file, const u8 *pixels, void *palette, int wide, u32 dye);

/* What hunter n is drawn in as part p, or holds as DYE_WEAPON (wardrobe.c). */
struct dyed_piece {
  u32 dye;
  u32 sex; /* of the armor's models */
  u32 models[2]; /* the piece's model by the record, and for the local hunter by the save */
};
/* Fills `out`; 0 when that part has no dye. */
int rf_wardrobe_dyed(u32 n, u32 p, struct dyed_piece *out);

/*
 * What the local hunter is drawn in as part p (or DYE_WEAPON) while their own piece there is
 * `real` (a weapon's as its kind << 12 | its ID; 0 for none), into `out` (wardrobe.c).
 */
struct shown_piece {
  u32 id;        /* as `real`: the look's, or `real` where it has none that shows */
  u32 colors[2]; /* its body's dye and its trim's, as a swatch's 0xRRGGBB; 0 for its own colors */
};
void rf_wardrobe_shown(u32 p, u32 real, u32 sex, struct shown_piece *out);

/* Each frame: the hunters' pieces get their dyes as they load, and as they change. */
void rf_dyes_frame(void);

#endif
