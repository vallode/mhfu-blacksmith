/* Written by scripts/duel-pan.ts; don't edit. */
#define PAN_PIXEL 4
#define PAN_W (17 * PAN_PIXEL)
#define PAN_H (16 * PAN_PIXEL)
enum { PAN_INK }; /* the first of its colours, all round it */
static const u32 pan_colours[] = {0x1c1410, 0x7c828c, 0x2c3036, 0x946030};
static const struct {
  u8 x, y, w, h, colour;
} pan_rects[] = {
  {4, 2, 6, 14, 0},
  {0, 6, 14, 6, 0},
  {2, 3, 11, 11, 0},
  {13, 0, 3, 3, 0},
  {2, 3, 10, 12, 0},
  {1, 4, 12, 10, 0},
  {12, 1, 5, 1, 0},
  {11, 2, 4, 2, 0},
  {13, 0, 1, 5, 0},
  {4, 3, 6, 12, 1},
  {2, 4, 10, 10, 1},
  {1, 6, 12, 6, 1},
  {3, 5, 8, 8, 2},
  {4, 4, 6, 10, 2},
  {2, 6, 10, 6, 2},
  {13, 1, 2, 2, 3},
  {12, 2, 2, 2, 3},
  {13, 1, 3, 1, 3},
};
