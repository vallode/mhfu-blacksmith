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
 * rf_ratio_hold around it, or places its text with rf_ratio_out (rf.h).
 *
 * On a narrower screen the quest HUD can sit at the top and bottom instead
 * (camera.hudEdges). RF_HOOK_MENU takes some of the HUD's calls: the
 * hunter's panel and the minimap go to the top, the item bar to the bottom.
 * What the panel's routine draws elsewhere stays in the middle: the names
 * over the world, a bowgun's scope and the ammo in it. Flat draws made
 * during a call are squashed towards that edge instead of the middle. Text is
 * only queued then, and drawn at the end of the frame, so what a call queued
 * is moved so that the squash towards the middle lands it by the edge too.
 *
 * The minimap can be drawn smaller, on any screen (hud.minimapSize): flat
 * draws made during its calls shrink towards its top right corner, before any
 * squash. It queues no text.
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
#define MAX_RANGES 32     /* a block's separate runs of vertices */

/* The display lists: which of two buffers is being filled, and the buffers. */
#define LISTS_BUFFER 0x4
#define LISTS_BUFFERS 0x198
#define BUFFER_BYTES 0x40000

/*
 * The text printer's queues, drawn at the end of the frame, by HUD layer:
 * strings (x and y first, then the rest of 12 bytes) and button icons.
 */
#define LAYERS 6
#define TEXT_COUNT 0x134 /* u8 a layer */
#define TEXT_LIST 0x140  /* a pointer a layer */
#define TEXT_BYTES 12
#define ICON_COUNT 0x13a
#define ICON_LIST 0x22b18
#define ICON_LAYER 0x50
#define ICON_BYTES 8

/* The pinned calls, in src/patches/ratio.ts's order, and where each one goes. */
#define PINS 8
#define MAP_FIRST 1 /* the minimap's two */
#define MAP_LAST 2
#define TOP (-1)
#define MIDDLE 0
#define BOTTOM 1
#define AMMO 2 /* the gunner's loaded shots: in the panel, or mid-screen in the scope */
/* The minimap's top right corner, which it shrinks towards: it's drawn 152 x 152 at (316, 32). */
#define MAP_RIGHT 468
#define MAP_TOP 32
#define HUD_SCOPE 0x57b /* s8: 0 while the ammo is drawn in the scope */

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
static s32 out_x = ONE, out_y = ONE; /* the inverse, 16.16 */
static s32 edge;                     /* TOP, BOTTOM, or 0 for the middle */
static s32 shift;                    /* how far queued text moves to land by an edge */
static s32 home_y = MIDDLE_Y;        /* what draws are squashed towards */
static u32 size = ONE;               /* the minimap's, during its call */
static u8 seen[2][LAYERS];           /* the queues' lengths at the last turn */

/* Where the sound's panning call of the projection returns to. */
extern const u8 rf_ratio_sound[];
extern u8 *const rf_printer[]; /* the global holding the text printer */
/* Constants, not addresses: the first pinned call's site, and the disc's off 0 or on 1, + 1. */
extern const u8 rf_ratio_pins[];
extern const u8 rf_ratio_edges[];
extern const u8 rf_minimap_size[]; /* and its minimap size, a place in map_sizes + 1 */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

void rf_ratio_set(float factor) {
  if (!(factor > 0.0f)) factor = 1.0f;
  const int wider = factor > 1.0f;
  back_x = wider ? factor : 1.0f;
  back_y = wider ? 1.0f : 1.0f / factor;
  kx = wider ? (u32)((float)ONE / factor + 0.5f) : ONE;
  ky = wider ? ONE : (u32)((float)ONE * factor + 0.5f);
  out_x = (s32)(back_x * (float)ONE + 0.5f);
  out_y = (s32)(back_y * (float)ONE + 0.5f);
  shift = (s32)((float)MIDDLE_Y * (back_y - 1.0f) + 0.5f);
}

void rf_ratio_about(s32 x, s32 y) {
  about_x = x;
  about_y = y;
}

void rf_ratio_hold(void) { held = 1; }

void rf_ratio_done(void) {
  about_x = MIDDLE_X;
  about_y = home_y;
  held = 0;
}

static s32 grow(s32 v, s32 middle, s32 k) { return middle + (((v - middle) * k + ONE / 2) >> 16); }

void rf_ratio_out(s32 *x, s32 *y) {
  *x = grow(*x, MIDDLE_X, out_x);
  /* Queued by a pinned call, it'd be moved with the HUD: not this. */
  *y = grow(*y, MIDDLE_Y, out_y) - edge * shift;
}

static s32 squash(s32 v, s32 middle, u32 k) {
  return middle + (((v - middle) * (s32)k + ONE / 2) >> 16);
}

/* Where a flat draw's x and y go. */
static s32 placed_x(s32 x) { return squash(squash(x, MAP_RIGHT, size), about_x, kx); }
static s32 placed_y(s32 y) { return squash(squash(y, MAP_TOP, size), about_y, ky); }
static int as_drawn(void) { return kx == ONE && ky == ONE && size == ONE; }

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
      x = placed_x(x + end) - end;
      y = placed_y(y + end) - end;
      if (x < 0) x = 0;
      if (x > WIDTH - 1) x = WIDTH - 1;
      if (y < 0) y = 0;
      if (y > HEIGHT - 1) y = HEIGHT - 1;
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
          p[0] = (s16)placed_x(p[0]);
          p[1] = (s16)placed_y(p[1]);
        }
      }
      if (!found) note(&done, from, vertices);
    }
  }
  return 1;
}

/* The hooks' own entry points: the loader's stubs call them with the game's arguments. */
void rf_hook9(u32 lists, u32 *commands, u32 words) {
  if (held || as_drawn() || words > MAX_WORDS) return;
  struct bounds found = {32767, -32768, 32767, -32768};
  if (!walk(lists, commands, words, &found)) return;
  if (found.left <= 0 && found.top <= 0 && found.right >= WIDTH && found.bottom >= HEIGHT) return;
  walk(lists, commands, words, 0);
}

/* Moves what's been queued on one list since the last turn. */
static void settle_list(u8 *list, u32 bytes, u8 *from, u32 count, s32 by) {
  if (by && list) {
    for (u32 k = *from; k < count; k++) *(s16 *)(list + k * bytes + 2) += (s16)by;
  }
  *from = (u8)count;
}

/* Ends one edge's stretch of the frame and starts another's. */
static void turn(s32 to) {
  u8 *printer = *rf_printer;
  if (printer) {
    const s32 by = edge * shift;
    for (u32 layer = 0; layer < LAYERS; layer++) {
      settle_list(*(u8 **)(printer + TEXT_LIST + layer * 4), TEXT_BYTES, &seen[0][layer],
                  printer[TEXT_COUNT + layer], by);
      settle_list(printer + ICON_LIST + layer * ICON_LAYER, ICON_BYTES, &seen[1][layer],
                  printer[ICON_COUNT + layer], by);
    }
  }
  edge = to;
  home_y = to == TOP ? 0 : to == BOTTOM ? HEIGHT : MIDDLE_Y;
  about_y = home_y;
}

static s32 outer; /* the edge rf_ratio_middle left */

void rf_ratio_middle(void) {
  outer = edge;
  turn(MIDDLE);
}

void rf_ratio_middle_done(void) { turn(outer); }

/* The setting: the one chosen in game (kept in Whetstone's save data), else the disc's. */
static u32 edges_on(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 chosen = d ? d->hud_edges : 0;
  return chosen && chosen <= 2 ? chosen - 1 : (u32)rf_ratio_edges - 1;
}

/* The minimap's sizes; the save and the disc have a place in it + 1, so new ones go at the end. */
#define MAP_SIZES 3
static const u32 map_sizes[MAP_SIZES] = {ONE, ONE * 3 / 4, ONE / 2};

static u32 map_size(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 chosen = d ? d->minimap_size : 0;
  return chosen && chosen <= MAP_SIZES ? chosen - 1 : (u32)rf_minimap_size - 1;
}

static void pin(u8 *arg) {
  /* The panel, the minimap's two, the item bar, the names, the scope, the ammo's two. */
  static const signed char to[PINS] = {TOP,    TOP,    TOP,  BOTTOM,
                                       MIDDLE, MIDDLE, AMMO, AMMO};
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 k = m->site - (u32)rf_ratio_pins;
  if (k >= PINS || m->handled) return;
  const s32 was = edge;
  s32 next = to[k];
  if (next == AMMO) next = ((const signed char *)m->args[0])[HUD_SCOPE] ? TOP : MIDDLE;
  turn(edges_on() ? next : MIDDLE);
  if (k >= MAP_FIRST && k <= MAP_LAST) size = map_sizes[map_size()];
  m->result = (s32)rf_call8(m->game, m->args[0], m->args[1], m->args[2], m->args[3], 0, 0, 0, 0);
  size = ONE;
  turn(was);
  m->handled = 1;
}

/* --- The settings, in Whetstone's START menu entry: camera.c adds the edges' by the ratio's. --- */

static const char *const edge_names[2] = {"OFF", "ON"};
static void set_edges(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->hud_edges = (u8)(choice + 1);
}
const struct rf_setting rf_ratio_edges_setting = {
    "HUD at edges",
    "On a screen narrower\nthan 16:9, keep the quest\nHUD at the top and the\nbottom.",
    edge_names,
    2,
    edges_on,
    set_edges,
};

static const char *const map_names[MAP_SIZES] = {"100%", "75%", "50%"};
static void set_map(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MAP_SIZES) d->minimap_size = (u8)(choice + 1);
}
static const struct rf_setting map_setting = {
    "Minimap size",
    "How big the minimap is in\na quest. It stays in the\ntop right corner.",
    map_names,
    MAP_SIZES,
    map_size,
    set_map,
};

void rf_ratio_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  edge = 0;
  home_y = MIDDLE_Y;
  size = ONE;
  rf_on(RF_HOOK_MENU, pin);
  if (rf_add_setting) rf_add_setting(&map_setting);
}

void rf_hook10(const u8 *camera, float *screen, u32 unused, const u8 *caller) {
  (void)camera;
  (void)unused;
  if (held || (kx == ONE && ky == ONE) || caller == rf_ratio_sound) return;
  screen[0] = (float)MIDDLE_X + (screen[0] - (float)MIDDLE_X) * back_x;
  screen[1] = (float)MIDDLE_Y + (screen[1] - (float)MIDDLE_Y) * back_y;
}
