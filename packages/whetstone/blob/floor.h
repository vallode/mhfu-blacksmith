/*
 * The stage's floor, from its collision: the height of the ground under a
 * point. Read by the area exit glow (area-exits.c), which lays its outlines
 * on it, attack hitboxes (hitboxes.c), whose footprints lie on it, and the
 * shadows (monster-shadows.c), which take a hunter's slope from it too. The
 * collision is behind a global its patch finds (COLLISION_SIGNATURE,
 * src/patches/area-exits.ts); its floor is at COLLISION_FLOOR.
 */
#ifndef RF_FLOOR_H
#define RF_FLOOR_H
#include "rf-util.h"

/* The collision: its floor, a grid of cells, each a list of triangles ended by -1. */
#define COLLISION_FLOOR 0x214
#define CELL_WIDTH 0x0 /* u32, as the three after it */
#define CELL_DEPTH 0x4
#define CELLS_X 0x8
#define CELLS_Z 0xc
#define GRID 0x18
#define TRIANGLE_POINTS 0x4  /* three f32 x, y, z */
#define TRIANGLE_NORMAL 0x28 /* f32 x, y, z, then the plane's d */
#define FLAT 0.3f            /* the least of a floor's normal that points up */
#define MAX_TRIANGLES 512    /* a cell's, at most */

/* The highest floor under (x, z) within [low, high): its normal and height, or 0. */
static inline const float *floor_under(const u8 *floor, float x, float z, float low, float high, float *y) {
  const u32 width = *(const u32 *)(floor + CELL_WIDTH), depth = *(const u32 *)(floor + CELL_DEPTH);
  const u32 across = *(const u32 *)(floor + CELLS_X), along = *(const u32 *)(floor + CELLS_Z);
  const u32 *const *grid = *(const u32 *const *const *)(floor + GRID);
  if (!width || !depth || !rf_in_ram(grid) || !(x >= 0.0f) || !(z >= 0.0f)) return 0;
  const u32 gx = (u32)(s32)(x / (float)(s32)width), gz = (u32)(s32)(z / (float)(s32)depth);
  if (gx >= across || gz >= along) return 0;
  const u32 *list = grid[gx * along + gz];
  if (!rf_in_ram(list)) return 0;
  const float *found = 0;
  for (u32 k = 0; k < MAX_TRIANGLES && list[k] != 0xffffffff; k++) {
    const u8 *t = (const u8 *)list[k];
    if (!rf_in_ram(t)) return found;
    const float *n = (const float *)(t + TRIANGLE_NORMAL);
    if (!(n[1] > FLAT)) continue;
    const float *p = (const float *)(t + TRIANGLE_POINTS);
    /* Inside, seen from above: on the same side of all three edges. */
    int left = 0, right = 0;
    for (u32 e = 0; e < 3; e++) {
      const float *a = p + e * 3, *b = p + (e == 2 ? 0 : e + 1) * 3;
      const float side = (b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0]);
      if (side > 0.0f) left = 1;
      if (side < 0.0f) right = 1;
    }
    if (left && right) continue;
    const float height = -(n[0] * x + n[2] * z + n[3]) / n[1];
    if (height < low || !(height < high) || (found && height <= *y)) continue;
    *y = height;
    found = n;
  }
  return found;
}

/* The same: 1 and its height, or 0. */
static inline int floor_at(const u8 *floor, float x, float z, float low, float high, float *y) {
  return floor_under(floor, x, z, low, high, y) != 0;
}

#endif
