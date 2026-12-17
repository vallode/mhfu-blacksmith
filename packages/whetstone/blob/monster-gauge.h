/*
 * A monster's health gauge, built from the HUD's own pieces: the health bar's
 * frame (teeth up) over the stamina bar's (teeth down), a wooden post at the
 * start as the hunter's bars start at the clock's right side, a peg through
 * it at each third, and the stamina bar's end cap, or a crown in its place.
 * Monster health (monster-hp.c) draws it, and the Vitals perks
 * (perks-vitals.c) where that isn't in.
 */
#ifndef RF_MONSTER_GAUGE_H
#define RF_MONSTER_GAUGE_H
#include "rf.h"

#define GAUGE_TOP_SPRITE 3    /* the health bar's frame, 16x8 */
#define GAUGE_BOTTOM_SPRITE 4 /* the stamina bar's */
#define GAUGE_TEXTURE 0x8001
#define GAUGE_POST_X 8 /* the name plate's left edge */
#define GAUGE_POST_W 5
#define GAUGE_X (GAUGE_POST_X + GAUGE_POST_W)
#define GAUGE_Y 91 /* its pieces start a pixel lower, but a crown's tip: a comrade's plate ends at 91 */
#define GAUGE_ROW 12
#define GAUGE_WIDTH 96 /* whole 16-pixel tiles of the frame */
#define GAUGE_FILL_Y 4
#define GAUGE_FILL_H 3
#define GAUGE_END (GAUGE_X + GAUGE_WIDTH)
#define GAUGE_CROWN_W 16
#define GAUGE_CROWN_H 12

/* The HUD's routines and sprite table, which src/patches/monster-hp.ts finds. */
struct gauge_hud {
  const u8 *frame;   /* frame(hud, x, y, w, h, sprite), tiled */
  const u8 *fill;    /* fill(hud, x, y, w, h, r, g, b) */
  const u8 *sprite;  /* sprite(hud, x, y, w, h, sprite), stretched */
  const u8 *sprites; /* the table `sprite` indexes */
};

/*
 * Pieces cut from the HUD texture, in the table's 12-byte format, and where
 * they go. The post is the top of the clock's right side, and then the same
 * upside down (a negative height), as the clock's goes on down around the dial.
 * The cap is in three to leave out its lowest feather, which would reach the
 * next row.
 */
struct gauge_piece {
  s16 u, v, w, h;
  u16 texture, set;
  s16 x, y; /* from the gauge's end and top */
};
#define GAUGE_POST_PIECES 2
#define GAUGE_FEATHERS 2 /* the feathers' place in gauge_pieces */
#define GAUGE_PIECES 5
static const struct gauge_piece gauge_pieces[GAUGE_PIECES] __attribute__((aligned(4))) = {
    {43, 39, GAUGE_POST_W, 5, GAUGE_TEXTURE, 0, GAUGE_POST_X - GAUGE_END, 1},
    {43, 44, GAUGE_POST_W, -5, GAUGE_TEXTURE, 0, GAUGE_POST_X - GAUGE_END, 6},
    {66, 44, 10, 7, GAUGE_TEXTURE, 0, 14, 3},
    {52, 44, 14, 5, GAUGE_TEXTURE, 0, 0, 3},
    {52, 49, 11, 1, GAUGE_TEXTURE, 0, 0, 8},
};

/* Draws a piece, `right` pixels right of its place. */
static void gauge_piece(const struct gauge_hud *g, u8 *hud, const struct gauge_piece *p, u32 y, u32 right) {
  /* The index that the routine's table + index × 12 wraps to `p` (× 0xAAAAAAAB is ÷ 3). */
  const u32 index = (((u32)p - (u32)g->sprites) >> 2) * 0xaaaaaaabu;
  const u32 h = p->h < 0 ? (u32)-p->h : (u32)p->h;
  rf_call8(g->sprite, (u32)hud, (u32)(GAUGE_END + p->x) + right, y + (u32)p->y, (u32)p->w, h, index, 0, 0);
}

static void gauge_fill(const struct gauge_hud *g, u8 *hud, u32 x, u32 y, u32 w, u32 h, u32 red, u32 green, u32 blue) {
  if (w) rf_call8(g->fill, (u32)hud, x, y, w, h, red, green, blue);
}

/* The gauge at `y`: `w` pixels of health, a trail up to `trail`, and a crown for a cap when `crown`. */
static void gauge_draw(const struct gauge_hud *g, u8 *hud, u32 y, u32 w, u32 trail, int crown) {
  rf_call8(g->frame, (u32)hud, GAUGE_X, y, GAUGE_WIDTH, 7, GAUGE_TOP_SPRITE, 0, 0);
  rf_call8(g->frame, (u32)hud, GAUGE_X, y + 4, GAUGE_WIDTH, 8, GAUGE_BOTTOM_SPRITE, 0, 0);
  for (u32 k = 0; k < GAUGE_POST_PIECES; k++) gauge_piece(g, hud, &gauge_pieces[k], y, 0);

  /* The HUD's own colours: the stamina yellow, and the hunter's red (health lost). */
  if (trail > w) gauge_fill(g, hud, GAUGE_X + w, y + GAUGE_FILL_Y, trail - w, GAUGE_FILL_H, 0xf0, 0xf0, 0x00);
  gauge_fill(g, hud, GAUGE_X, y + GAUGE_FILL_Y, w, GAUGE_FILL_H, 0xc0, 0x10, 0x10);

  /* A peg is the frame's big tooth, drawn on through the bar where a third ends. */
  for (u32 k = 1; k < 3; k++) {
    const u32 x = GAUGE_X + k * (GAUGE_WIDTH / 3) - 4;
    gauge_fill(g, hud, x, y + 3, 4, 6, 0, 0, 0);
    gauge_fill(g, hud, x + 1, y + 2, 2, 8, 0x84, 0x54, 0x2d);
    gauge_fill(g, hud, x + 1, y + 4, 2, 3, 0xac, 0x6e, 0x38);
  }

  if (crown) {
    gauge_piece(g, hud, &gauge_pieces[GAUGE_FEATHERS], y, 1);
    rf_call8(g->sprite, (u32)hud, GAUGE_END, y, GAUGE_CROWN_W, GAUGE_CROWN_H, GOLD_CROWN_SPRITE, 0, 0);
  } else {
    for (u32 k = GAUGE_FEATHERS; k < GAUGE_PIECES; k++) gauge_piece(g, hud, &gauge_pieces[k], y, 0);
  }
}

#endif
