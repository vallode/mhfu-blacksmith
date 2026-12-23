/*
 * A monster's health gauge, centred along the bottom edge (below the item
 * bar's name strip), built from the HUD's own pieces: the health bar's frame
 * (teeth up) over the stamina bar's (teeth down), a peg through it at each
 * third, and the stamina bar's eye and feathers on both ends (mirrored on the
 * left), or a gold crown on the right. Monster health (monster-hp.c) draws it,
 * and the Vitals perks (perks-vitals.c) where that isn't in.
 */
#ifndef RF_MONSTER_GAUGE_H
#define RF_MONSTER_GAUGE_H
#include "rf.h"

#define GAUGE_TOP_SPRITE 3    /* the health bar's frame, 16x8 */
#define GAUGE_BOTTOM_SPRITE 4 /* the stamina bar's */
#define GAUGE_TEXTURE 0x8001
#define GAUGE_WIDTH 288 /* 18 whole 16-pixel tiles (6 per third, pegs on the big teeth) */
#define GAUGE_X 96      /* centred on 480: 96 to 384, caps 72 to 408 */
#define GAUGE_Y 259     /* clears the item bar's name strip (ends at 258) and bottom edge (272) */
#define GAUGE_ROW 12
#define GAUGE_FILL_Y 5
#define GAUGE_FILL_H 3
#define GAUGE_END (GAUGE_X + GAUGE_WIDTH)
#define GAUGE_CROWN_W 16
#define GAUGE_CROWN_H 12

/*
 * The name plates under the hunter's (EU 0x08841908): the hunter's, then each
 * other place of the party (0 to 3, the hunter's own left out) whose unit is
 * active and is a player or a Comrade, at x 8 and y 56, 76, 96 and 116, each
 * 16 pixels tall. Watchful Eye (perks-vitals.c) reads these to place each
 * Comrade's health line under its own plate. src/patches/monster-hp.ts finds
 * the globals and the lookup the plates' routine reads (weak: 0 where its code
 * doesn't match).
 */
__attribute__((weak)) extern u8 *const rf_party_save[];    /* the save: u8 own place at +0x28, a record a place */
__attribute__((weak)) extern u8 *const rf_party_players[]; /* the players, as unit(players, place) takes them */
__attribute__((weak)) extern const u8 rf_party_unit[];     /* unit(players, place): a place's unit, or 0 */
#define PLATE_FIRST_Y 56 /* the hunter's plate; the next ones PLATE_STEP lower */
#define PLATE_H 16
#define PLATE_STEP 20
#define PARTY_PLACES 4
#define PARTY_OWN 0x28
#define PARTY_RECORDS 0x30 /* u8: nonzero while a player is in the place */
#define PARTY_RECORD_BYTES 0x8c

/* Whether the party's place k has a name plate: its unit is active and is a player or a Comrade. */
static int gauge_plate_at(const u8 *save, u8 *players, u32 k) {
  const u8 *u = (const u8 *)rf_call8(rf_party_unit, (u32)players, k, 0, 0, 0, 0, 0, 0);
  if (!u || !(u[UNIT_FLAGS] & 1)) return 0;
  return save[PARTY_RECORDS + k * PARTY_RECORD_BYTES] || u[UNIT_TYPE] == TYPE_COMRADE;
}

/*
 * Which plate, counting the hunter's as 0, the party's place `place` has: the plates
 * before it are the places under it, the hunter's own left out. Without the plates' code
 * it is the place itself (the hunter's own is 0 solo).
 */
__attribute__((unused)) static u32 gauge_plate_of(u32 place) {
  if (!rf_party_save || !rf_party_players || !rf_party_unit) return place;
  const u8 *save = *rf_party_save;
  u8 *players = *rf_party_players;
  if (!save || !players) return place;
  const u32 own = save[PARTY_OWN];
  u32 n = 1;
  for (u32 k = 0; k < place && k < PARTY_PLACES; k++) {
    if (k != own && gauge_plate_at(save, players, k)) n++;
  }
  return n;
}

/* The HUD's routines and sprite table, which src/patches/monster-hp.ts finds. */
struct gauge_hud {
  const u8 *frame;   /* frame(hud, x, y, w, h, sprite), tiled */
  const u8 *fill;    /* fill(hud, x, y, w, h, r, g, b) */
  const u8 *sprite;  /* sprite(hud, x, y, w, h, sprite), stretched */
  const u8 *sprites; /* the table `sprite` indexes */
};

/*
 * Pieces cut from the HUD texture, in the table's 12-byte format, and where
 * they go. The stamina bar's eye and feathers sit on both ends, mirrored on
 * the left with a negative width (rf_hud_sprite passes u and u + w to the GE).
 * Each cap is in three to leave out its lowest feather, which would reach past
 * the bar.
 */
struct gauge_piece {
  s16 u, v, w, h;
  u16 texture, set;
  s16 x, y; /* from the gauge's end and top */
};
#define GAUGE_LEFT_PIECES 3
#define GAUGE_FEATHERS 3 /* the right cap's feathers in gauge_pieces */
#define GAUGE_PIECES 6
static const struct gauge_piece gauge_pieces[GAUGE_PIECES] __attribute__((aligned(4))) = {
    {76, 44, -10, 7, GAUGE_TEXTURE, 0, GAUGE_X - GAUGE_END - 24, 3},
    {66, 44, -14, 5, GAUGE_TEXTURE, 0, GAUGE_X - GAUGE_END - 14, 3},
    {63, 49, -11, 1, GAUGE_TEXTURE, 0, GAUGE_X - GAUGE_END - 11, 8},
    {66, 44, 10, 7, GAUGE_TEXTURE, 0, 14, 3},
    {52, 44, 14, 5, GAUGE_TEXTURE, 0, 0, 3},
    {52, 49, 11, 1, GAUGE_TEXTURE, 0, 0, 8},
};

/* Draws a piece, `right` pixels right of its place. */
static void gauge_piece(const struct gauge_hud *g, u8 *hud, const struct gauge_piece *p, u32 y, u32 right) {
  /* The index that the routine's table + index × 12 wraps to `p` (× 0xAAAAAAAB is ÷ 3). */
  const u32 index = (((u32)p - (u32)g->sprites) >> 2) * 0xaaaaaaabu;
  const u32 w = p->w < 0 ? (u32)-p->w : (u32)p->w;
  const u32 h = p->h < 0 ? (u32)-p->h : (u32)p->h;
  rf_call8(g->sprite, (u32)hud, (u32)(GAUGE_END + p->x) + right, y + (u32)p->y, w, h, index, 0, 0);
}

static void gauge_fill(const struct gauge_hud *g, u8 *hud, u32 x, u32 y, u32 w, u32 h, u32 red, u32 green, u32 blue) {
  if (w) rf_call8(g->fill, (u32)hud, x, y, w, h, red, green, blue);
}

/* The gauge at `y`: `w` pixels of health, a trail up to `trail`, and a crown for the right cap when `crown`. */
static void gauge_draw(const struct gauge_hud *g, u8 *hud, u32 y, u32 w, u32 trail, int crown) {
  if (rf_ratio_bottom) rf_ratio_bottom();
  rf_call8(g->frame, (u32)hud, GAUGE_X, y, GAUGE_WIDTH, 7, GAUGE_TOP_SPRITE, 0, 0);
  rf_call8(g->frame, (u32)hud, GAUGE_X, y + 4, GAUGE_WIDTH, 8, GAUGE_BOTTOM_SPRITE, 0, 0);
  for (u32 k = 0; k < GAUGE_LEFT_PIECES; k++) gauge_piece(g, hud, &gauge_pieces[k], y, 0);

  /* The HUD's own colours: the stamina yellow, and the hunter's red (health lost). */
  if (trail > w) gauge_fill(g, hud, GAUGE_X + w, y + GAUGE_FILL_Y, trail - w, GAUGE_FILL_H, 0xf0, 0xf0, 0x00);
  gauge_fill(g, hud, GAUGE_X, y + GAUGE_FILL_Y, w, GAUGE_FILL_H, 0xc0, 0x10, 0x10);

  /* A peg is the frame's big tooth, drawn on through the bar where a third ends. */
  for (u32 k = 1; k < 3; k++) {
    const u32 x = GAUGE_X + k * (GAUGE_WIDTH / 3) - 4;
    gauge_fill(g, hud, x, y + 3, 4, 6, 0, 0, 0);
    gauge_fill(g, hud, x + 1, y + 2, 2, 8, 0x84, 0x54, 0x2d);
    gauge_fill(g, hud, x + 1, y + 5, 2, 3, 0xac, 0x6e, 0x38);
  }

  if (crown) {
    gauge_piece(g, hud, &gauge_pieces[GAUGE_FEATHERS], y, 1);
    rf_call8(g->sprite, (u32)hud, GAUGE_END, y, GAUGE_CROWN_W, GAUGE_CROWN_H, GOLD_CROWN_SPRITE, 0, 0);
  } else {
    for (u32 k = GAUGE_FEATHERS; k < GAUGE_PIECES; k++) gauge_piece(g, hud, &gauge_pieces[k], y, 0);
  }
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

#endif
