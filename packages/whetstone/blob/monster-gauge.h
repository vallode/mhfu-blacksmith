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
#define GAUGE_Y 91 /* its pieces start a pixel lower, but a crown's tip: the second name plate ends at 91 */
#define GAUGE_ROW 12
#define GAUGE_WIDTH 96 /* whole 16-pixel tiles of the frame */
#define GAUGE_FILL_Y 4
#define GAUGE_FILL_H 3
#define GAUGE_END (GAUGE_X + GAUGE_WIDTH)
#define GAUGE_CROWN_W 16
#define GAUGE_CROWN_H 12

/*
 * The name plates under the hunter's (EU 0x08841908): the hunter's, then each
 * other place of the party (0 to 3, the hunter's own left out) whose unit is
 * active and is a player or a Comrade, at x 8 and y 56, 76, 96 and 116, each
 * 16 pixels tall, none while bit 5 of the HUD's flags is set. The gauges go
 * under the second plate's place, and with two plates or more a few pixels
 * under the last (a Comrade's alone, other hunters' online). src/patches/monster-hp.ts finds
 * the globals and the lookup the plates' routine reads (weak: 0 where its code
 * doesn't match, and the gauges stay under the second).
 */
__attribute__((weak)) extern u8 *const rf_party_save[];    /* the save: u8 own place at +0x28, a record a place */
__attribute__((weak)) extern u8 *const rf_party_players[]; /* the players, as unit(players, place) takes them */
__attribute__((weak)) extern const u8 rf_party_unit[];     /* unit(players, place): a place's unit, or 0 */
#define PLATE_FIRST_Y 56 /* the hunter's plate; the next ones PLATE_STEP lower */
#define PLATE_H 16
#define PLATE_STEP 20
#define PLATES_UNDER 2 /* the plates GAUGE_Y is under */
#define PLATE_GAP 4    /* pixels between the last plate and the first gauge */
#define PARTY_PLACES 4
#define PARTY_OWN 0x28
#define PARTY_RECORDS 0x30 /* u8: nonzero while a player is in the place */
#define PARTY_RECORD_BYTES 0x8c
#define HUD_PLATES_HIDDEN 0x20

/* Whether the party's place k has a name plate: its unit is active and is a player or a Comrade. */
static int gauge_plate_at(const u8 *save, u8 *players, u32 k) {
  const u8 *u = (const u8 *)rf_call8(rf_party_unit, (u32)players, k, 0, 0, 0, 0, 0, 0);
  if (!u || !(u[UNIT_FLAGS] & 1)) return 0;
  return save[PARTY_RECORDS + k * PARTY_RECORD_BYTES] || u[UNIT_TYPE] == TYPE_COMRADE;
}

/* How many name plates the game draws this frame, as its routine counts them. */
static u32 gauge_plates(const u8 *hud) {
  if (*(const u32 *)(hud + HUD_FLAGS) & HUD_PLATES_HIDDEN) return 0;
  if (!rf_party_save || !rf_party_players || !rf_party_unit) return 0;
  const u8 *save = *rf_party_save;
  u8 *players = *rf_party_players;
  if (!save || !players) return 1;
  const u32 own = save[PARTY_OWN];
  u32 n = 1;
  for (u32 k = 0; k < PARTY_PLACES; k++) {
    if (k != own && gauge_plate_at(save, players, k)) n++;
  }
  return n;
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

/* Where the first gauge goes: where the second name plate ends, or a gap under the last with two or more. */
static u32 gauge_top(const u8 *hud) {
  const u32 n = gauge_plates(hud);
  if (n < PLATES_UNDER) return GAUGE_Y;
  return GAUGE_Y + (n - PLATES_UNDER) * PLATE_STEP + PLATE_GAP;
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
