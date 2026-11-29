/*
 * Keeps what's drawn flat in shape on another screen ratio (camera.aspect).
 * camera.c builds the scene for a frame that gets stretched to the screen;
 * this squashes the HUD, menus and text by as much, so they come out as
 * they are on a PSP. See src/patches/ratio.ts, which finds the two places
 * hooked on each disc.
 *
 * RF_HOOK_DRAW: the one routine that links each flat draw into the frame's
 * display list, `link(lists, commands, words, layer)`. Its blocks' vertices
 * are still the CPU's to change: "through" vertices (screen pixels, s16),
 * written that frame into the list's buffer. They move towards the screen's
 * middle, down the stretched axis, and so do the scissor's corners. A block
 * that covers the whole screen (a background, a fade, a screen effect) is
 * left to stretch, and so is one drawing into another frame buffer.
 *
 * RF_HOOK_PROJECT: the end of the game's world-to-screen projection, which
 * places what's drawn flat over the world (name tags and markers). Its point
 * moves away from the middle by as much, so the squash puts it back where it
 * belongs. The game's checks that it's on screen are widened to match
 * (src/patches/ratio.ts). The sound's panning asks too, and gets the point
 * as it is.
 *
 * What our own features draw over the world calls rf_ratio_about or
 * rf_ratio_hold around it (rf.h).
 *
 * Built with the FPU (single precision only), like camera.c.
 */
#include "rf.h"

#define ONE 0x10000 /* 16.16 */
#define WIDTH 480
#define HEIGHT 272
#define MIDDLE_X (WIDTH / 2)
#define MIDDLE_Y (HEIGHT / 2)
#define MAX_WORDS 2048   /* a block's commands; more is no block */
#define MAX_VERTICES 4096 /* a primitive's */
#define MAX_RANGES 16     /* a block's separate runs of vertices */

/* The display lists: which of two buffers is being filled, and the buffers. */
#define LISTS_BUFFER 0x4
#define LISTS_BUFFERS 0x198
#define BUFFER_BYTES 0x40000

/* GE commands, by their top byte. */
#define GE_VADDR 0x01
#define GE_PRIM 0x04
#define GE_BASE 0x10
#define GE_VERTEX_TYPE 0x12
#define GE_FRAME_BUFFER 0x9c
#define GE_SCISSOR_FROM 0xd4
#define GE_SCISSOR_TO 0xd5
#define THROUGH 0x800000 /* in the vertex type: positions are screen pixels */

static u32 kx = ONE, ky = ONE;           /* the squash across and down */
static float back_x = 1.0f, back_y = 1.0f; /* and its inverse */
static s32 about_x = MIDDLE_X, about_y = MIDDLE_Y;
static u32 held;

/* Where the sound's panning call of the projection returns to. */
extern const u8 rf_ratio_sound[];

void rf_ratio_set(float factor) {
  const int wider = factor > 1.0f;
  back_x = wider ? factor : 1.0f;
  back_y = wider ? 1.0f : 1.0f / factor;
  kx = wider ? (u32)((float)ONE / factor + 0.5f) : ONE;
  ky = wider ? ONE : (u32)((float)ONE * factor + 0.5f);
}

void rf_ratio_about(s32 x, s32 y) {
  about_x = x;
  about_y = y;
}

void rf_ratio_hold(void) { held = 1; }

void rf_ratio_done(void) {
  about_x = MIDDLE_X;
  about_y = MIDDLE_Y;
  held = 0;
}

static s32 squash(s32 v, s32 middle, u32 k) {
  return middle + (((v - middle) * (s32)k + ONE / 2) >> 16);
}

/* A through vertex's stride, and where its position starts. */
static u32 layout(u32 type, u32 *position) {
  static const u8 texture[4] = {0, 1, 2, 4}, colour[8] = {0, 0, 0, 0, 2, 2, 2, 4},
                  part[4] = {0, 1, 2, 4};
  const u32 size[4] = {texture[type & 3], colour[(type >> 2) & 7], part[(type >> 5) & 3],
                       part[(type >> 7) & 3]};
  static const u8 count[4] = {2, 1, 3, 3};
  u32 at = 0, widest = 1;
  for (u32 k = 0; k < 4; k++) {
    const u32 s = size[k];
    if (!s) continue;
    at = (at + s - 1) & ~(s - 1);
    if (k == 3) *position = at;
    at += count[k] * s;
    if (s > widest) widest = s;
  }
  return (at + widest - 1) & ~(widest - 1);
}

struct bounds {
  s32 left, right, top, bottom;
};

/* The runs of memory whose vertices are squashed already. */
struct done {
  u32 count, from[MAX_RANGES], to[MAX_RANGES];
};

static int squashed(const struct done *d, u32 vertex) {
  for (u32 k = 0; k < d->count; k++) {
    if (vertex >= d->from[k] && vertex < d->to[k]) return 1;
  }
  return 0;
}

/* One that follows on from the last run joins it; 0 when there's no room. */
static int note(struct done *d, u32 from, u32 to) {
  if (d->count && d->to[d->count - 1] == from) {
    d->to[d->count - 1] = to;
    return 1;
  }
  if (d->count == MAX_RANGES) return 0;
  d->from[d->count] = from;
  d->to[d->count++] = to;
  return 1;
}

/*
 * Walks a block's commands. With `found`, measures its vertices into it and
 * returns 0 if it draws into another frame buffer; without, squashes them.
 */
static int walk(u32 lists, u32 *commands, u32 words, struct bounds *found) {
  const u32 buffer = lists + LISTS_BUFFERS + *(const u32 *)(lists + LISTS_BUFFER) * BUFFER_BYTES;
  u32 base = lists & 0x0f000000, vertices = 0, type = 0, known = 0;
  struct done done;
  done.count = 0;
  for (u32 i = 0; i < words; i++) {
    const u32 c = commands[i], op = c >> 24;
    if (op == GE_BASE) {
      base = (c & 0x0f0000) << 8;
    } else if (op == GE_VADDR) {
      vertices = base | (c & 0xffffff);
      known = 1;
    } else if (op == GE_VERTEX_TYPE) {
      type = c & 0xffffff;
    } else if (op == GE_FRAME_BUFFER) {
      return 0;
    } else if ((op == GE_SCISSOR_FROM || op == GE_SCISSOR_TO) && !found) {
      const s32 end = op == GE_SCISSOR_TO; /* the last pixel inside */
      s32 x = c & 0x3ff, y = (c >> 10) & 0x3ff;
      if (end ? x >= WIDTH - 1 && y >= HEIGHT - 1 : !x && !y) continue;
      x = squash(x + end, about_x, kx) - end;
      y = squash(y + end, about_y, ky) - end;
      commands[i] = (c & 0xff000000) | ((u32)x & 0x3ff) | (((u32)y & 0x3ff) << 10);
    } else if (op == GE_PRIM) {
      const u32 n = c & 0xffff;
      /* Indexed ones aren't drawn flat by the game; without an address there's nothing to find. */
      if (!(type & THROUGH) || !known || ((type >> 11) & 3)) continue;
      u32 position = 0;
      const u32 stride = layout(type, &position), from = vertices;
      vertices += n * stride;
      if (((type >> 7) & 3) != 2 || n > MAX_VERTICES) continue; /* s16 positions only */
      if (from < buffer || vertices > buffer + BUFFER_BYTES) continue;
      for (u32 k = 0; k < n; k++) {
        const u32 vertex = from + k * stride;
        /* Drawn twice from the same vertices: squashing them once is enough. */
        if (!found && squashed(&done, vertex)) continue;
        s16 *p = (s16 *)(vertex + position);
        if (found) {
          if (p[0] < found->left) found->left = p[0];
          if (p[0] > found->right) found->right = p[0];
          if (p[1] < found->top) found->top = p[1];
          if (p[1] > found->bottom) found->bottom = p[1];
        } else {
          p[0] = (s16)squash(p[0], about_x, kx);
          p[1] = (s16)squash(p[1], about_y, ky);
        }
      }
      if (!found && !note(&done, from, vertices)) return 1;
    }
  }
  return 1;
}

/* The hooks' own entry points: the loader's stubs call them with the game's arguments. */
void rf_hook9(u32 lists, u32 *commands, u32 words) {
  if (held || (kx == ONE && ky == ONE) || words > MAX_WORDS) return;
  struct bounds found = {32767, -32768, 32767, -32768};
  if (!walk(lists, commands, words, &found)) return;
  if (found.left <= 0 && found.top <= 0 && found.right >= WIDTH && found.bottom >= HEIGHT) return;
  walk(lists, commands, words, 0);
}

void rf_hook10(const u8 *camera, float *screen, u32 unused, const u8 *caller) {
  (void)camera;
  (void)unused;
  if (held || caller == rf_ratio_sound) return;
  screen[0] = (float)MIDDLE_X + (screen[0] - (float)MIDDLE_X) * back_x;
  screen[1] = (float)MIDDLE_Y + (screen[1] - (float)MIDDLE_Y) * back_y;
}
