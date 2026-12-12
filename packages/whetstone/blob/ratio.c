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
 * The quest HUD can be drawn smaller, on any screen: the minimap
 * (hud.minimapSize), and the hunter's panel and the item bar (hud.size). Flat
 * draws made during their calls shrink towards the part's own corner, before
 * any squash, and so does the text they queued, glyphs and all. What the
 * panel's routine draws elsewhere keeps its size, and so do our own features'
 * draws over the world or with rf_ratio_middle or rf_ratio_full around them.
 *
 * A shrunk or squashed part's vertices become floats, in memory of their own:
 * rounded to whole pixels, a gauge's fill and its frame would each move by up
 * to half of one, which shows on an emulator that renders at several times the
 * PSP's resolution. A sprite's own rows stay where the squash puts them, so
 * what's filled over one (sharpness-edge.c's bar over the blade) would land
 * between them.
 *
 * Built with the FPU (single precision only), like camera.c.
 */
#include "rf.h"
#include "rf-util.h"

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
#define LISTS_FILLED 0x80198 /* where the next block goes in the buffer being filled */

/*
 * The text printer's queues, drawn at the end of the frame, by HUD layer:
 * strings (x and y first, then the rest of 12 bytes) and button icons.
 */
#define LAYERS 6
#define TEXT_COUNT 0x134 /* u8 a layer */
#define TEXT_LIST 0x140  /* a pointer a layer */
#define TEXT_BYTES 12
#define TEXT_W 4 /* u8: a glyph's; half of it for a narrow character's */
#define TEXT_H 5 /* u8 */
#define TEXT_LINE 7 /* u8: a line's height */
#define TEXT_CHARS 8 /* UTF-16, in the printer's own buffer */
#define ICON_SIZE 4 /* s16 */
#define ICON_COUNT 0x13a
#define ICON_LIST 0x22b18
#define ICON_LAYER 0x50
#define ICON_BYTES 8

/* The pinned calls, in src/patches/ratio.ts's order, and where each one goes. */
#define PINS 9
#define TOP (-1)
#define MIDDLE 0
#define BOTTOM 1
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
#define POSITION 0x180   /* and their format: s16 2, float 3 */
#define POSITION_FLOAT 0x180
#define TEXTURE 3 /* texture coordinates' format, in texels: u16 2, float 3 */
#define TEXTURE_SHORT 2
#define SPRITES 6 /* a primitive: two corners each */

static u32 kx = ONE, ky = ONE;           /* the squash across and down */
static float back_x = 1.0f, back_y = 1.0f; /* and its inverse */
static s32 about_x = MIDDLE_X, about_y = MIDDLE_Y;
static u32 held;
static s32 out_x = ONE, out_y = ONE; /* the inverse, 16.16 */
static s32 shift;                    /* how far queued text moves to land by an edge */
static s32 home_y = MIDDLE_Y;        /* what draws are squashed towards */
/* How what's drawn now is placed: its edge, its size and the corner it shrinks towards. */
struct place {
  s16 edge; /* TOP, BOTTOM, or 0 for the middle */
  s16 part; /* one of the HUD's parts: its vertices take floats */
  u32 size;
  s32 x, y;
};
static const struct place middle = {MIDDLE, 0, ONE, 0, 0};
static struct place at = {MIDDLE, 0, ONE, 0, 0};
static u32 apart; /* rf_ratio_about: drawn at its own size */
static u8 seen[2][LAYERS];           /* the queues' lengths at the last turn */

/* Where the sound's panning call of the projection returns to. */
extern const u8 rf_ratio_sound[];
/* Constants, not addresses: the first pinned call's site, and the disc's off 0 or on 1, + 1, */
extern const u8 rf_ratio_pins[];
extern const u8 rf_ratio_edges[];
extern const u8 rf_minimap_size[]; /* its minimap's size, a place in sizes + 1, */
extern const u8 rf_hud_size[];     /* and the rest of its HUD's, the same */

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
  apart = 1;
}

void rf_ratio_hold(void) { held = 1; }

void rf_ratio_done(void) {
  about_x = MIDDLE_X;
  about_y = home_y;
  held = 0;
  apart = 0;
}

static s32 grow(s32 v, s32 middle, s32 k) { return middle + (((v - middle) * k + ONE / 2) >> 16); }

void rf_ratio_out(s32 *x, s32 *y) {
  *x = grow(*x, MIDDLE_X, out_x);
  /* Queued by a pinned call, it'd be moved with the HUD: not this. */
  *y = grow(*y, MIDDLE_Y, out_y) - at.edge * shift;
}

static s32 squash(s32 v, s32 middle, u32 k) {
  return middle + (((v - middle) * (s32)k + ONE / 2) >> 16);
}

/* Where a flat draw's x and y go. */
static u32 size(void) { return apart ? ONE : at.size; }
static s32 placed_x(s32 x) { return squash(squash(x, at.x, size()), about_x, kx); }
static s32 placed_y(s32 y) { return squash(squash(y, at.y, size()), about_y, ky); }
static int as_drawn(void) { return kx == ONE && ky == ONE && size() == ONE; }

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

/*
 * Room for float vertices: a part for each of the lists object's two buffers,
 * since the GE still reads the last frame's while the next is made. A quest's
 * panel, minimap and item bar need about 6 KB. The game's own buffers won't
 * do: the panel is drawn first, so nothing says yet how much the rest of the
 * frame fills. The game writes the whole data cache back before it starts the
 * list.
 */
#define SPARE_BYTES 0x4000
u8 rf_ratio_spare[2][SPARE_BYTES] __attribute__((aligned(16)));
static u32 spare_buffer, spare_used, spare_filled;

/* A frame starts over in the other buffer, or in the same one from its start. */
static void follow(u32 lists) {
  const u32 buffer = *(const u32 *)(lists + LISTS_BUFFER) & 1;
  const u32 filled = *(const u32 *)(lists + LISTS_FILLED);
  if (buffer != spare_buffer || filled < spare_filled) spare_used = 0;
  spare_buffer = buffer;
  spare_filled = filled;
}

static u32 take(u32 bytes) {
  if (bytes > SPARE_BYTES - spare_used) return 0;
  const u32 to = (u32)&rf_ratio_spare[spare_buffer][spare_used];
  spare_used += (bytes + 15) & ~15u;
  return to;
}

/* Where a shrunk draw's x or y goes, to the fraction of a pixel. */
static float fine(s32 v, s32 corner, s32 about, float k) {
  const float shrunk = (float)corner + (float)(v - corner) * ((float)at.size / (float)ONE);
  return (float)about + (shrunk - (float)about) * k;
}

/*
 * A sprite whose edge falls on a pixel's middle can take that pixel's texel
 * from just outside it, its neighbour's on the sheet. So its corners' texture
 * coordinates, floats, come in by a bit.
 */
#define INSET (3.0f / 16.0f)
static void inset(float *a, float *b) {
  const float wide = *b - *a;
  if (wide > 1.0f) {
    *a += INSET;
    *b -= INSET;
  } else if (wide < -1.0f) {
    *a -= INSET;
    *b += INSET;
  }
}

static u32 refined(u32 type) {
  return type | POSITION_FLOAT | ((type & TEXTURE) == TEXTURE_SHORT ? TEXTURE : 0);
}

/*
 * Shrinks a block with its vertices as floats, `to` where they go, or with 0
 * counts their bytes: 0 if there are none, or it isn't the HUD's own plain
 * kind, with a base and an address for each primitive and s16 positions
 * throughout.
 */
static u32 refine(u32 lists, u32 *commands, u32 words, u32 to) {
  const u32 buffer = lists + LISTS_BUFFERS + *(const u32 *)(lists + LISTS_BUFFER) * BUFFER_BYTES;
  const float across = (float)kx / (float)ONE, down = (float)ky / (float)ONE;
  u32 base = 0, type = 0, bytes = 0, high = words, address = words; /* words: not yet */
  for (u32 i = 0; i < words; i++) {
    const u32 c = commands[i], op = c >> 24;
    if (op == GE_BASE) {
      base = (c & 0x0f0000) << 8;
      high = i;
    } else if (op == GE_VADDR) {
      /* Its top bits are the base's before it, which have to be its own to change. */
      if (high == words) return 0;
      address = i;
    } else if (op == GE_VERTEX_TYPE) {
      type = c & 0xffffff;
      if (to) commands[i] = (c & 0xff000000) | refined(type);
    } else if (op == GE_PRIM) {
      const u32 n = c & 0xffff;
      if (!(type & THROUGH) || address == words || high > address || ((type >> 11) & 3)) return 0;
      if ((type & POSITION) != 0x100 || n > MAX_VERTICES) return 0;
      u32 from_at = 0, to_at = 0;
      const u32 from_stride = layout(type, &from_at),
                to_stride = layout(refined(type), &to_at);
      const u32 from = base | (commands[address] & 0xffffff);
      const int textured = (type & TEXTURE) == TEXTURE_SHORT;
      if (from < buffer || from + n * from_stride > buffer + BUFFER_BYTES) return 0;
      if (to) {
        for (u32 k = 0; k < n; k++) {
          const u8 *v = (const u8 *)(from + k * from_stride);
          u8 *f = (u8 *)(to + bytes + k * to_stride);
          if (textured) {
            ((float *)f)[0] = (float)(s32)((const u16 *)v)[0];
            ((float *)f)[1] = (float)(s32)((const u16 *)v)[1];
          }
          /* The colour, after them. */
          for (u32 b = textured ? 4 : 0; b < from_at; b++) f[textured ? b + 4 : b] = v[b];
          const s16 *p = (const s16 *)(v + from_at);
          float *q = (float *)(f + to_at);
          q[0] = fine(p[0], at.x, about_x, across);
          q[1] = fine(p[1], at.y, about_y, down);
          q[2] = (float)(s32)(u16)p[2];
          if (textured && (k & 1) && ((c >> 16) & 7) == SPRITES) {
            float *end = (float *)f, *start = (float *)(f - to_stride);
            inset(&start[0], &end[0]);
            inset(&start[1], &end[1]);
          }
        }
        commands[high] = (u32)GE_BASE << 24 | (((to + bytes) >> 8) & 0x0f0000);
        commands[address] = (u32)GE_VADDR << 24 | ((to + bytes) & 0xffffff);
      }
      bytes += n * to_stride;
      high = address = words;
    }
  }
  return bytes;
}

__attribute__((weak)) void rf_button_icons_draw(const u32 *commands, u32 words);

/* The hooks' own entry points: the loader's stubs call them with the game's arguments. */
void rf_hook9(u32 lists, u32 *commands, u32 words) {
  if (rf_button_icons_draw) rf_button_icons_draw(commands, words);
  follow(lists);
  if (held || as_drawn() || words > MAX_WORDS) return;
  struct bounds found = {32767, -32768, 32767, -32768};
  if (!walk(lists, commands, words, &found)) return;
  if (found.left <= 0 && found.top <= 0 && found.right >= WIDTH && found.bottom >= HEIGHT) return;
  if (size() != ONE || (at.part && !apart)) {
    const u32 bytes = refine(lists, commands, words, 0), to = bytes ? take(bytes) : 0;
    if (to) refine(lists, commands, words, to);
  }
  /* The scissor, and whatever still has whole pixels. */
  walk(lists, commands, words, 0);
}

/* Whether a character is half as wide as its glyph (EU 0x08894874, for what the HUD prints). */
static int narrow(u32 c) { return c < 0x250 || (c >= 0x2000 && c < 0x2070) || (c >= 0xff60 && c < 0xffe0); }

/*
 * A queued string, shrunk with what's around it. The printer steps half a
 * glyph at a time in whole pixels, so its width can't be exact: it keeps its
 * middle, and the item's name stays centred on its plate.
 */
static void shrink_text(u8 *text) {
  s16 *p = (s16 *)text;
  const u16 *c = *(const u16 *const *)(text + TEXT_CHARS);
  s32 halves = 0;
  for (u32 k = 0; c && k < 128 && c[k] && c[k] != '\n'; k++) halves += narrow(c[k]) ? 1 : 2;
  const s32 half = text[TEXT_W] >> 1, small = squash(half, 0, at.size);
  p[0] = (s16)(squash(p[0], at.x, at.size) + (squash(halves * half, 0, at.size) - halves * small) / 2);
  p[1] = (s16)squash(p[1], at.y, at.size);
  text[TEXT_W] = (u8)(small * 2);
  text[TEXT_H] = (u8)squash(text[TEXT_H], 0, at.size);
  text[TEXT_LINE] = (u8)squash(text[TEXT_LINE], 0, at.size);
}

static void shrink_icon(u8 *icon) {
  s16 *p = (s16 *)icon;
  p[0] = (s16)squash(p[0], at.x, at.size);
  p[1] = (s16)squash(p[1], at.y, at.size);
  *(s16 *)(icon + ICON_SIZE) = (s16)squash(*(s16 *)(icon + ICON_SIZE), 0, at.size);
}

/* Shrinks and moves what's been queued on one list since the last turn. */
static void settle_list(u8 *list, u32 bytes, u8 *from, u32 count, void (*shrink)(u8 *)) {
  const s32 by = at.edge * shift;
  if (list && (by || at.size != ONE)) {
    for (u32 k = *from; k < count; k++) {
      u8 *queued = list + k * bytes;
      if (at.size != ONE) shrink(queued);
      *(s16 *)(queued + 2) += (s16)by;
    }
  }
  *from = (u8)count;
}

/* Ends one part of the frame, placed one way, and starts another's. */
static void turn(const struct place *to) {
  u8 *printer = *rf_printer;
  if (printer) {
    for (u32 layer = 0; layer < LAYERS; layer++) {
      settle_list(*(u8 **)(printer + TEXT_LIST + layer * 4), TEXT_BYTES, &seen[0][layer],
                  printer[TEXT_COUNT + layer], shrink_text);
      settle_list(printer + ICON_LIST + layer * ICON_LAYER, ICON_BYTES, &seen[1][layer],
                  printer[ICON_COUNT + layer], shrink_icon);
    }
  }
  at = *to;
  home_y = at.edge == TOP ? 0 : at.edge == BOTTOM ? HEIGHT : MIDDLE_Y;
  about_y = home_y;
}

static struct place outer; /* how rf_ratio_middle or rf_ratio_full found it */

void rf_ratio_middle(void) {
  outer = at;
  turn(&middle);
}

void rf_ratio_full(void) {
  struct place full = at;
  outer = at;
  full.size = ONE;
  turn(&full);
}

void rf_ratio_middle_done(void) { turn(&outer); }

/* The setting: the one chosen in game (kept in Whetstone's save data), else the disc's. */
static u32 edges_on(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 chosen = d ? d->hud_edges : 0;
  return chosen && chosen <= 2 ? chosen - 1 : (u32)rf_ratio_edges - 1;
}

/* The HUD's sizes; the save and the disc have a place in it + 1, so new ones go at the end. */
#define SIZES 3
static const u32 sizes[SIZES] = {ONE, ONE * 3 / 4, ONE / 2};

static u32 chosen_size(u32 saved, const u8 *disc) {
  return saved && saved <= SIZES ? saved - 1 : (u32)disc - 1;
}
static u32 map_size(void) {
  const struct rf_save_data *d = rf_save_data();
  return chosen_size(d ? d->minimap_size : 0, rf_minimap_size);
}
static u32 hud_size(void) {
  const struct rf_save_data *d = rf_save_data();
  return chosen_size(d ? d->hud_size : 0, rf_hud_size);
}

/* The HUD's parts: the edge each goes to, the corner it shrinks towards and its size's setting. */
enum { PANEL, MAP, ITEMS, REST, AMMO };
static const struct {
  signed char edge;
  s16 x, y;
  u32 (*size)(void);
} parts[] = {
    [PANEL] = {TOP, 8, 8, hud_size},
    [MAP] = {TOP, 468, 32, map_size}, /* drawn 152 x 152 at (316, 32) */
    [ITEMS] = {BOTTOM, 472, 260, hud_size},
};

static void pin(u8 *arg) {
  /* The panel, the minimap's two, the item bar, the names, the scope, the ammo's two, the item bar's cursor. */
  static const u8 calls[PINS] = {PANEL, MAP, MAP, ITEMS, REST, REST, AMMO, AMMO, ITEMS};
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 k = m->site - (u32)rf_ratio_pins;
  if (k >= PINS || m->handled) return;
  const struct place was = at;
  struct place next = middle;
  u32 part = calls[k];
  /* The gunner's loaded shots: in the panel, or mid-screen in the scope. */
  if (part == AMMO) part = ((const signed char *)m->args[0])[HUD_SCOPE] ? PANEL : REST;
  if (part != REST) {
    if (edges_on()) next.edge = parts[part].edge;
    next.size = sizes[parts[part].size()];
    next.x = parts[part].x;
    next.y = parts[part].y;
    next.part = 1;
  }
  turn(&next);
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  turn(&was);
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
    RF_GROUP_HUD,
};

static const char *const size_names[SIZES] = {"100%", "75%", "50%"};
static void set_map(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < SIZES) d->minimap_size = (u8)(choice + 1);
}
static void set_hud(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < SIZES) d->hud_size = (u8)(choice + 1);
}
static const struct rf_setting hud_setting = {
    "HUD size",
    "How big your health,\nsharpness, name and item\nbar are in a quest. Each\nstays in its corner.",
    size_names,
    SIZES,
    hud_size,
    set_hud,
    RF_GROUP_HUD,
};
static const struct rf_setting map_setting = {
    "Minimap size",
    "How big the minimap is in\na quest. It stays in the\ntop right corner.",
    size_names,
    SIZES,
    map_size,
    set_map,
    RF_GROUP_HUD,
};

void rf_ratio_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  at = middle;
  home_y = MIDDLE_Y;
  apart = 0;
  spare_buffer = spare_used = spare_filled = 0;
  rf_on(RF_HOOK_MENU, pin);
  if (rf_add_setting) {
    rf_add_setting(&hud_setting);
    rf_add_setting(&map_setting);
  }
}

void rf_hook10(const u8 *camera, float *screen, u32 unused, const u8 *caller) {
  (void)camera;
  (void)unused;
  if (held || (kx == ONE && ky == ONE) || caller == rf_ratio_sound) return;
  screen[0] = (float)MIDDLE_X + (screen[0] - (float)MIDDLE_X) * back_x;
  screen[1] = (float)MIDDLE_Y + (screen[1] - (float)MIDDLE_Y) * back_y;
}
