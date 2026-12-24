/*
 * The village ghosts' equipment (ghost-gear.c), for the crowd's drawing
 * (village-ghosts.c).
 */
#ifndef GHOST_GEAR_H
#define GHOST_GEAR_H

#include "rf.h"

#define RF_GEAR_HUNTERS 12 /* hunters that can wear their equipment a frame, nearest the local one first */
#define RF_GEAR_PIECES 7 /* plate, gauntlets, waist, leggings, helmet or hair, face, weapon */

/* A hunter's pieces, each in the cache: what one equipped copy draws. */
/* The material colours the game draws a hunter's meshes with (hair apart). */
#define RF_GEAR_AMBIENT 0x4c4c4c
#define RF_GEAR_DIFFUSE 0xb2b2b2

struct rf_gear_set {
  u8 n;
  u8 mask;                  /* the face's materials the helmet hides */
  u8 piece[RF_GEAR_PIECES]; /* cache entries */
  u8 skin;                  /* the skin's entry */
  u8 hair;                  /* the helmet piece is the hunter's own hair, to dye */
  u16 indices;              /* vertex indices drawn: the GE's time */
  u32 words;                /* list words drawing it takes, at most */
};

/* The cache, for a debugger (rf_ghost_box). */
struct rf_gear_stats {
  u32 bytes;     /* the cache's memory, 0 without any */
  u32 used;      /* ... and how much of it holds pieces */
  u32 entries;   /* pieces held */
  u32 loads;     /* files read so far */
  u32 evictions; /* pieces given up for a well nearer hunter's */
  u32 failed;    /* tries for memory that got none */
};
extern struct rf_gear_stats rf_gear_stats;

/* From the ghosts' init: the cache's hook on the load arena's allocations. */
void rf_gear_init(void);
/* Once a frame, from the pad hook: `live` while equipped ghosts are wanted; `cap` limits the cache (a debugger's). */
void rf_gear_frame(u32 live, u32 cap);
/* Nothing is read for now (the players table is gone): DATA.BIN is closed, the cache kept. */
void rf_gear_quiet(void);
/* The cache's memory goes back to the game at once. */
void rf_gear_drop(void);
/* A frame's drawing starts: the pieces asked for from here on are this frame's. */
void rf_gear_begin(u32 frame);
/*
 * The pieces of a peer's equipment (its record's bytes) for a hunter of
 * `sex`, `apart` from the local one: 1 with `set` filled in when all of them are
 * in the cache. If not, the missing ones are asked for, nearest hunter's first.
 */
u32 rf_gear_resolve(const u8 *gear, u32 sex, u32 apart, struct rf_gear_set *set);
/* Draws `set` on the joints `W` (21 of 12 floats: the axes' rows, then the place), from the list at `o`. */
u32 *rf_gear_draw(u32 *o, const struct rf_gear_set *set, const float (*W)[12]);

#endif
