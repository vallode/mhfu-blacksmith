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
 * On a wider screen the same parts can sit further out than 16:9's sides
 * (camera.hudWidth): the hunter's panel towards the left, the minimap and
 * the item bar towards the right. Their flat draws are squashed across
 * towards a point between the middle and that side, so what was at 16:9's
 * edge lands that part of the way to the screen's. The START menu's HUD
 * width row opens a panel that shows where they'll sit while D-pad left and
 * right move them.
 *
 * The rest of what's drawn flat in the HUD's menu layers (10 to 14: the START
 * menu, Whetstone's settings, dialogues, shops, the weapon tree) goes out with
 * the same width, a window at a time. A window comes as pieces, its corners,
 * edges and fill each a block, so pieces that touch, one after another in one
 * layer, are taken as one window, and it goes towards the side its middle is
 * on (one in the middle stays there), or with the window it opened beside, as
 * a submenu opens by its row. Each piece is placed as it comes, and a
 * window that turns out to be centred once more of it is in has its pieces so
 * far moved back. What's drawn inside a window drawn before goes with it, and
 * so does text: the printer draws a block a glyph at the end of the frame, and
 * a glyph goes with the window round the string it belongs to in the queue.
 * Text placed on purpose (by a pinned call, or round rf_ratio_hold or
 * rf_ratio_about) stays where it was put, and so do the windows our features
 * keep in the middle with rf_ratio_middle. Layer 9 holds the names over the
 * world in town, which stay with what they name.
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
/* @fpu */
#include "hud-show.h"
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
#define PINS 11
/* The HUD object's. */
/* u32: bit 1, the item bar has drawn its open list this frame, and its arrows are to come */
#define HUD_DRAWN 0x528
#define HUD_DRAWN_LIST 2
#define PIN_MAP 2 /* the minimap's under way; 1's is drawn alone, whatever the settings */
#define PIN_ITEMS 3
#define PIN_SHOTS 7 /* drawn from the sharpness's routine */
#define PIN_LIST 8
#define PIN_CLOCK 9
#define PIN_NAMES 10 /* the name plates, not the names over the world */
#define LEAVE_PAST 4 /* how far past the screen's edge a hidden part goes */
#define TOP (-1)
#define MIDDLE 0
#define BOTTOM 1
#define LEFT (-1) /* and the side it goes towards, on a wider screen */
#define RIGHT 1
#define HUD_SCOPE 0x57b /* s8: 0 while the ammo is drawn in the scope */
/* The scope's shots, a row centred under its cross, which is from y 92 to 180. */
#define SCOPE_SHOTS 195
#define SCOPE_SHOTS_END 209
#define SCOPE_CROSS 90
#define SCOPE_CROSS_END 181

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
static s32 home_x = MIDDLE_X;
static s32 shift_x; /* how far queued text moves to land towards a side */
/* How what's drawn now is placed: its edge, its size and the corner it shrinks towards. */
struct place {
  s8 edge;  /* TOP, BOTTOM, or 0 for the middle */
  s8 side;  /* LEFT, RIGHT, or 0 for the middle, on a wider screen */
  s8 part;  /* one of the HUD's parts: its vertices take floats */
  s8 fixed; /* placed on purpose: menus' windows don't go out (a pinned call, rf_ratio_middle) */
  u32 size;
  s16 x, y;
  s16 dx, dy; /* and how far it's moved once shrunk: the item bar to the middle, a part off the screen */
}; /* 16 bytes, copied inline: the blob has no memcpy */
static const struct place middle = {MIDDLE, 0, 0, 0, ONE, 0, 0, 0, 0};
static const struct place kept = {MIDDLE, 0, 0, 1, ONE, 0, 0, 0, 0};
static struct place at = {MIDDLE, 0, 0, 0, ONE, 0, 0, 0, 0};
static u8 holding; /* between rf_ratio_hold or rf_ratio_about and rf_ratio_done */
static u32 apart; /* rf_ratio_about: drawn at its own size */
static u8 seen[2][LAYERS];           /* the queues' lengths at the last turn */

/* Where the sound's panning call of the projection returns to. */
extern const u8 rf_ratio_sound[];
/* Constants, not addresses: the first pinned call's site, and the disc's off 0 or on 1, + 1, */
extern const u8 rf_ratio_pins[];
extern const u8 rf_ratio_edges[];
extern const u8 rf_minimap_size[]; /* its minimap's size, a place in sizes + 1, */
extern const u8 rf_hud_size[];     /* and the rest of its HUD's, the same */
extern const u8 rf_hud_width[];    /* how far out its HUD sits on a wider screen, a step + 1 */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
/* The menu's (src/patches/menu.ts): only there with it. */
__attribute__((weak)) void rf_menu_panel(const struct rf_panel *panel);
__attribute__((weak)) extern const u8 rf_fill[];
__attribute__((weak)) extern const u8 rf_window[];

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

static void settle_text(void);

void rf_ratio_about(s32 x, s32 y) {
  settle_text();
  holding = 1;
  about_x = x;
  about_y = y;
  apart = 1;
}

void rf_ratio_hold(void) {
  settle_text();
  holding = 1;
  held = 1;
}

void rf_ratio_done(void) {
  settle_text(); /* what was queued meanwhile is placed already */
  holding = 0;
  about_x = home_x;
  about_y = home_y;
  held = 0;
  apart = 0;
}

static s32 grow(s32 v, s32 middle, s32 k) { return middle + (((v - middle) * k + ONE / 2) >> 16); }

void rf_ratio_out(s32 *x, s32 *y) {
  *x = grow(*x, MIDDLE_X, out_x) - shift_x;
  /* Queued by a pinned call, it'd be moved with the HUD: not this. */
  *y = grow(*y, MIDDLE_Y, out_y) - at.edge * shift;
}

static s32 squash(s32 v, s32 middle, u32 k) {
  return middle + (((v - middle) * (s32)k + ONE / 2) >> 16);
}

/* Where a flat draw's x and y go. */
static u32 size(void) { return apart ? ONE : at.size; }
static s32 moved_x(void) { return apart ? 0 : at.dx; }
static s32 moved_y(void) { return apart ? 0 : at.dy; }
static s32 placed_x(s32 x) { return squash(squash(x, at.x, size()) + moved_x(), about_x, kx); }
static s32 placed_y(s32 y) { return squash(squash(y, at.y, size()) + moved_y(), about_y, ky); }
static int as_drawn(void) {
  return kx == ONE && ky == ONE && size() == ONE && !moved_x() && !moved_y();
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
 * returns 0 if it draws into another frame buffer; without, squashes them, or
 * with `by` moves them (and its scissor) that far across.
 */
static int walk(u32 lists, u32 *commands, u32 words, struct bounds *found, s32 by) {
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
      if (by) {
        x += by;
      } else {
        x = placed_x(x + end) - end;
        y = placed_y(y + end) - end;
      }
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
        } else if (by) {
          p[0] = (s16)(p[0] + by);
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
static u32 group_count, member_count, mark_count; /* the menus' windows this frame (below) */
static u32 spare_buffer, spare_used, spare_filled;

/* A frame starts over in the other buffer, or in the same one from its start. */
static void follow(u32 lists) {
  const u32 buffer = *(const u32 *)(lists + LISTS_BUFFER) & 1;
  const u32 filled = *(const u32 *)(lists + LISTS_FILLED);
  if (buffer != spare_buffer || filled < spare_filled) spare_used = group_count = member_count = mark_count = 0;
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
static float fine(s32 v, s32 corner, s32 by, s32 about, float k) {
  const float shrunk = (float)(corner + by) + (float)(v - corner) * ((float)at.size / (float)ONE);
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
          q[0] = fine(p[0], at.x, at.dx, about_x, across);
          q[1] = fine(p[1], at.y, at.dy, about_y, down);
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

/* The hooks' own entry points: the loader's stubs call them with the game's arguments. */
static s32 menu_side(u32 lists, u32 *commands, u32 words, const struct bounds *b, u32 layer);
static s32 slide(s32 side);

void rf_hook9(u32 lists, u32 *commands, u32 words, u32 layer) {
  follow(lists);
  if (held || as_drawn() || words > MAX_WORDS) return;
  struct bounds found = {32767, -32768, 32767, -32768};
  if (!walk(lists, commands, words, &found, 0)) return;
  if (found.left <= 0 && found.top <= 0 && found.right >= WIDTH && found.bottom >= HEIGHT) return;
  if (size() != ONE || (at.part && !apart)) {
    const u32 bytes = refine(lists, commands, words, 0), to = bytes ? take(bytes) : 0;
    if (to) refine(lists, commands, words, to);
  }
  /* A menu's window, in its own place: which side it goes to, before it's squashed. */
  const s32 side = menu_side(lists, commands, words, &found, layer);
  /* The scissor, and whatever still has whole pixels. */
  walk(lists, commands, words, 0, 0);
  if (side) walk(lists, commands, words, 0, slide(side));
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

/* Where a queued string or icon covers, as the printer will draw it. */
static void queued_box(const u8 *queued, int text, struct bounds *b) {
  const s16 *p = (const s16 *)queued;
  s32 wide = 0, tall = 0;
  if (text) {
    const u16 *c = *(const u16 *const *)(queued + TEXT_CHARS);
    const s32 half = queued[TEXT_W] >> 1;
    s32 halves = 0, lines = 0;
    for (u32 k = 0; c && rf_in_ram(c) && k < 256 && c[k]; k++) {
      if (c[k] == '\n') {
        lines++;
        halves = 0;
        continue;
      }
      halves += narrow(c[k]) ? 1 : 2;
      if (halves * half > wide) wide = halves * half;
    }
    tall = lines * queued[TEXT_LINE] + queued[TEXT_H];
  } else {
    wide = tall = *(const s16 *)(queued + ICON_SIZE);
  }
  b->left = p[0];
  b->top = p[1];
  b->right = p[0] + wide;
  b->bottom = p[1] + tall;
}

/*
 * Text placed on purpose this frame: a string or icon by its place in its
 * queue, and where it was when it was placed. One that's still there is drawn
 * as it is, not moved with a menu's window.
 */
#define KEPT 64
static struct {
  u8 list, layer, index, pad;
  s16 x, y;
} kept_text[KEPT];
static u32 kept_count;

/* Shrinks and moves what's been queued on one list since the last turn. */
static void settle_list(u8 *list, u32 bytes, u8 *from, u32 count, void (*shrink)(u8 *),
                        u32 which, u32 layer) {
  /* The queues start again each frame: so does what was kept. */
  if (count < *from) kept_count = 0;
  const s32 across = shift_x + at.dx, by = at.edge * shift + at.dy;
  if (list && (by || across || at.size != ONE)) {
    for (u32 k = *from; k < count; k++) {
      u8 *queued = list + k * bytes;
      if (at.size != ONE) shrink(queued);
      *(s16 *)queued += (s16)across;
      *(s16 *)(queued + 2) += (s16)by;
    }
  }
  if (list && (at.fixed || holding)) {
    for (u32 k = *from; k < count && kept_count < KEPT; k++) {
      kept_text[kept_count].list = (u8)which;
      kept_text[kept_count].layer = (u8)layer;
      kept_text[kept_count].index = (u8)k;
      kept_text[kept_count].x = *(s16 *)(list + k * bytes);
      kept_text[kept_count++].y = *(s16 *)(list + k * bytes + 2);
    }
  }
  *from = (u8)count;
}

static u32 width_choice(void);

/* How far towards a side its part's draws are squashed: a tenth of the half screen a step. */
static s32 reach(void) { return (s32)width_choice() * MIDDLE_X / 10; }

static s32 rounded(float v) { return v < 0.0f ? -(s32)(0.5f - v) : (s32)(v + 0.5f); }

/* Places what's been queued since the last turn as the part being drawn says. */
static void settle_text(void) {
  u8 *printer = *rf_printer;
  if (printer) {
    for (u32 layer = 0; layer < LAYERS; layer++) {
      settle_list(*(u8 **)(printer + TEXT_LIST + layer * 4), TEXT_BYTES, &seen[0][layer],
                  printer[TEXT_COUNT + layer], shrink_text, 0, layer);
      settle_list(printer + ICON_LIST + layer * ICON_LAYER, ICON_BYTES, &seen[1][layer],
                  printer[ICON_COUNT + layer], shrink_icon, 1, layer);
    }
  }
}

/* Ends one part of the frame, placed one way, and starts another's. */
static void turn(const struct place *to) {
  settle_text();
  at = *to;
  home_y = at.edge == TOP ? 0 : at.edge == BOTTOM ? HEIGHT : MIDDLE_Y;
  about_y = home_y;
  home_x = MIDDLE_X + at.side * reach();
  about_x = home_x;
  /* Drawn at the end of the frame, squashed towards the middle: x + (home - middle)(1/k - 1). */
  shift_x = rounded((float)(home_x - MIDDLE_X) * (back_x - 1.0f));
}

static struct place outer; /* how rf_ratio_middle, rf_ratio_full, rf_ratio_corner or rf_ratio_bottom found it */

void rf_ratio_middle(void) {
  outer = at;
  turn(&kept);
}

u32 rf_ratio_size(void) { return at.size; }

void rf_ratio_full(void) {
  struct place full = at;
  outer = at;
  full.size = ONE;
  full.fixed = 1;
  turn(&full);
}

/* --- Menus' windows towards the sides on a wider screen (see the top). --- */

#define MENU_LAYER 10 /* the HUD's layers from here on are its menus' */
#define GROUPS 48
#define MEMBERS 320
#define MARKS 160 /* of them, for what's drawn in windows done already: the rest are for the open one's blocks */
#define RECENT 4  /* runs back a block can go on: a cell's marks take turns */
#define NEAR 2 /* pieces this close are one window */
#define DEAD 24 /* a window whose middle is this near the screen's stays in the middle */
#define BESIDE 24 /* a submenu opens no further than this from the side of the window it's from */
#define FULL 24   /* windows beside each other that reach this near both sides are a whole screen */

static struct {
  struct bounds b;
  s8 side;
  u8 layer;
  s8 parent; /* the window it opened beside (a submenu), whose side it takes; -1 none */
  s8 pinned; /* its side is rf_ratio_side's */
  s8 screen; /* with its submenus, it covers the screen from side to side */
} groups[GROUPS];
/*
 * What's drawn in them, to move if they turn out to go elsewhere: blocks of as
 * many words, one after another at one step, are kept as one. A page of the
 * box has up to 1,900 fills over its cells (pips, stars, S's).
 */
static struct {
  u32 *commands; /* the first block's */
  u32 step;      /* bytes from one to the next */
  u16 words, count;
  u8 group;
} members[MEMBERS];
static s32 open_group = -1; /* the window whose pieces are coming */
static s32 forced = RF_RATIO_AUTO; /* rf_ratio_side's */

void rf_ratio_side(s32 side) {
  forced = side == RF_RATIO_LEFT || side == RF_RATIO_RIGHT || side == 0 ? side : RF_RATIO_AUTO;
  open_group = -1; /* what comes next is another window */
}
static u32 group_lists;     /* the lists object they're in */

/* How far a side's draws move once squashed towards the middle: (about - middle)(1 - k). */
static s32 slide(s32 side) {
  return rounded((float)(side * reach()) * (1.0f - (float)kx / (float)ONE));
}

static s32 side_of(const struct bounds *b) {
  const s32 middle2 = b->left + b->right; /* twice its middle */
  return middle2 < 2 * (MIDDLE_X - DEAD) ? LEFT : middle2 > 2 * (MIDDLE_X + DEAD) ? RIGHT : 0;
}

static int inside(const struct bounds *in, const struct bounds *b) {
  return b->left >= in->left - NEAR && b->right <= in->right + NEAR && b->top >= in->top - NEAR &&
         b->bottom <= in->bottom + NEAR;
}

/* The smallest window drawn so far that `b` is inside, or -1. */
static s32 around(const struct bounds *b) {
  s32 best = -1, area = 0x7fffffff;
  for (u32 g = 0; g < group_count; g++) {
    const struct bounds *w = &groups[g].b;
    const s32 a = (w->right - w->left) * (w->bottom - w->top);
    if (inside(w, b) && a < area) best = (s32)g, area = a;
  }
  return best;
}

/* Which side queued text goes to: the window round it, else its own middle's. */
static s32 text_side(const struct bounds *b) {
  const s32 g = around(b);
  return g >= 0 ? groups[g].side : side_of(b);
}

/* Whether a block is a glyph or icon the printer queued, and if so the side it goes to. */
static int queued_side(const struct bounds *b, s32 *side) {
  u8 *printer = *rf_printer;
  if (!printer) return 0;
  for (u32 layer = 0; layer < LAYERS; layer++) {
    for (u32 which = 0; which < 2; which++) {
      const u32 count = printer[(which ? ICON_COUNT : TEXT_COUNT) + layer];
      u8 *list = which ? printer + ICON_LIST + layer * ICON_LAYER
                       : *(u8 **)(printer + TEXT_LIST + layer * 4);
      const u32 bytes = which ? ICON_BYTES : TEXT_BYTES;
      if (!list || !rf_in_ram(list)) continue;
      for (u32 k = 0; k < count; k++) {
        const u8 *queued = list + k * bytes;
        struct bounds q;
        queued_box(queued, !which, &q);
        if (!inside(&q, b)) continue;
        *side = text_side(&q);
        for (u32 n = 0; n < kept_count; n++) {
          if (kept_text[n].list == which && kept_text[n].layer == layer && kept_text[n].index == k &&
              kept_text[n].x == q.left && kept_text[n].y == q.top) {
            *side = 0;
          }
        }
        return 1;
      }
    }
  }
  return 0;
}

/*
 * Whether window `b` sits beside window `w` as a submenu does by the row it
 * opened from: its top within the other's height, and at its side. The game draws a submenu
 * before the window it's from (the Item Box's Arrange Items: the submenu at x
 * 176 to 264, then the menu at 16 to 176), so either can come first.
 */
static int beside(const struct bounds *b, const struct bounds *w) {
  /* Its top by one of the rows: it may run on below (Change Equipment's six rows do). */
  if (b->top < w->top - NEAR || b->top > w->bottom) return 0;
  return (b->left >= w->right - BESIDE && b->left <= w->right + BESIDE) ||
         (b->right <= w->left + BESIDE && b->right >= w->left - BESIDE);
}

/* Keeps a block drawn in window `g`, already placed on its side; `mark`: the window was done before it. */
static void remember(u32 *commands, u32 words, u32 g, int mark) {
  for (u32 back = 1; back <= RECENT && back <= member_count; back++) {
    const u32 m = member_count - back, n = members[m].count;
    const u32 step = (u32)commands - ((u32)members[m].commands + (n - 1) * members[m].step);
    if (members[m].group == g && members[m].words == words && n < 0xffff &&
        (n == 1 || step == members[m].step)) {
      members[m].step = step;
      members[m].count++;
      return;
    }
  }
  if (member_count == MEMBERS || (mark && mark_count == MARKS)) return;
  if (mark) mark_count++;
  members[member_count].commands = commands;
  members[member_count].step = 0;
  members[member_count].words = (u16)words;
  members[member_count].count = 1;
  members[member_count++].group = (u8)g;
}

/* Moves a window to a side, and the submenus that go with it. */
static void place(u32 g, s32 side, u32 depth) {
  const s32 by = slide(side) - slide(groups[g].side);
  groups[g].side = (s8)side;
  if (by) {
    for (u32 m = 0; m < member_count; m++) {
      if (members[m].group != g) continue;
      for (u32 k = 0; k < members[m].count; k++) {
        walk(group_lists, (u32 *)((u32)members[m].commands + k * members[m].step), members[m].words, 0, by);
      }
    }
  }
  if (depth >= 4) return;
  for (u32 c = 0; c < group_count; c++) {
    if (c != g && groups[c].parent == (s8)g && groups[c].side != side) place(c, side, depth + 1);
  }
}

/* Grows `s` to cover window `w` and its submenus. */
static void span(struct bounds *s, u32 w) {
  for (u32 g = 0; g < group_count; g++) {
    if (g != w && groups[g].parent != (s8)w) continue;
    if (groups[g].b.left < s->left) s->left = groups[g].b.left;
    if (groups[g].b.right > s->right) s->right = groups[g].b.right;
    if (groups[g].b.top < s->top) s->top = groups[g].b.top;
    if (groups[g].b.bottom > s->bottom) s->bottom = groups[g].b.bottom;
  }
}

/* Whether window `g` touches the whole screen at `w`: its title, its help bar. */
static int on_screen(u32 g, u32 w) {
  if (g == w || !groups[w].screen || groups[g].pinned || groups[g].layer != groups[w].layer) {
    return 0;
  }
  struct bounds s = groups[w].b;
  span(&s, w);
  const struct bounds *b = &groups[g].b;
  return b->left <= s.right + NEAR && b->right >= s.left - NEAR && b->top <= s.bottom + NEAR &&
         b->bottom >= s.top - NEAR;
}

/* After a window found from its pieces grows: what it's a submenu of, its side, and its submenus. */
static void settle_group(u32 o) {
  if (groups[o].pinned) return;
  const struct bounds *b = &groups[o].b;
  s32 p = -1;
  for (u32 g = 0; p < 0 && g < group_count; g++) {
    if (on_screen(o, g)) p = (s32)g;
  }
  if (p < 0 && groups[o].parent >= 0 && beside(b, &groups[groups[o].parent].b)) p = groups[o].parent;
  for (u32 g = 0; p < 0 && g < group_count; g++) {
    if (g != o && groups[g].layer == groups[o].layer && groups[g].parent != (s8)o &&
        beside(b, &groups[g].b)) {
      p = (s32)g;
    }
  }
  groups[o].parent = (s8)p;
  const u32 root = p >= 0 ? (u32)p : o;
  s32 side = p >= 0 ? groups[p].side : side_of(b);
  if (!groups[root].pinned) {
    /*
     * Two columns that fill the screen (the smithy's weapon screens), not a menu and its
     * submenu: it all stays in the middle, where the game's camera keeps the preview's model.
     */
    struct bounds s = *b;
    span(&s, root);
    if (groups[root].screen || (s.left <= FULL && s.right >= WIDTH - FULL)) {
      groups[root].screen = 1;
      side = 0;
      if (groups[root].side) place(root, 0, 0);
    }
  }
  if (side != groups[o].side) place(o, side, 0);
  for (u32 g = 0; g < group_count; g++) {
    if (g == o || (s32)g == p || groups[g].parent >= 0 || groups[g].pinned ||
        groups[g].layer != groups[o].layer || !beside(&groups[g].b, b)) {
      continue;
    }
    groups[g].parent = (s8)o;
    if (groups[g].side != groups[o].side) place(g, groups[o].side, 0);
  }
  /* What was drawn before the screen was known to be one. */
  for (u32 g = 0; g < group_count; g++) {
    if (g == root || groups[g].parent >= 0 || !on_screen(g, root)) continue;
    groups[g].parent = (s8)root;
    if (groups[g].side) place(g, 0, 0);
  }
}

/* Whether a block draws from a texture, as every glyph and icon does and a fill doesn't. */
static int textured(const u32 *commands, u32 words) {
  for (u32 i = 0; i < words; i++) {
    if (commands[i] >> 24 == GE_VERTEX_TYPE && (commands[i] & TEXTURE)) return 1;
  }
  return 0;
}

static s32 menu_side(u32 lists, u32 *commands, u32 words, const struct bounds *b, u32 layer) {
  if (group_count == 0) open_group = -1;
  if (layer < MENU_LAYER || at.fixed || holding || apart || kx == ONE || !reach()) return 0;
  if (b->left > b->right) return 0; /* no vertices, only state for what's next: in no window */
  s32 side;
  if (textured(commands, words) && queued_side(b, &side)) return side;
  const s32 g = forced != RF_RATIO_AUTO ? -1 : around(b);
  if (g >= 0 && g != open_group) {
    /* It moves with its window if that does later (the smithy's box, once the window beside it is in). */
    remember(commands, words, (u32)g, 1);
    return groups[g].side;
  }
  /* A piece of the window coming, or the first of another; a forced window takes all that comes. */
  const struct bounds *w = open_group >= 0 ? &groups[open_group].b : 0;
  const int joins = w && (forced != RF_RATIO_AUTO ||
                          (groups[open_group].layer == layer && b->left <= w->right + NEAR &&
                           b->right >= w->left - NEAR && b->top <= w->bottom + NEAR &&
                           b->bottom >= w->top - NEAR));
  if (!joins) {
    if (group_count == GROUPS) return side_of(b);
    open_group = (s32)group_count++;
    groups[open_group].b = *b;
    groups[open_group].layer = (u8)layer;
    groups[open_group].parent = -1;
    groups[open_group].screen = 0;
    groups[open_group].pinned = forced != RF_RATIO_AUTO;
    groups[open_group].side = (s8)(forced != RF_RATIO_AUTO ? forced : side_of(b));
    group_lists = lists;
    settle_group((u32)open_group);
  } else {
    struct bounds *w = &groups[open_group].b;
    if (b->left < w->left) w->left = b->left;
    if (b->right > w->right) w->right = b->right;
    if (b->top < w->top) w->top = b->top;
    if (b->bottom > w->bottom) w->bottom = b->bottom;
    group_lists = lists;
    settle_group((u32)open_group);
  }
  group_lists = lists;
  remember(commands, words, (u32)open_group, 0);
  return groups[open_group].side;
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

/* How far out the HUD sits on a wider screen: from 16:9's sides (0) to the screen's (10). */
#define WIDTHS 11
static u32 width_choice(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 saved = d ? d->hud_width : 0;
  const u32 c = saved && saved <= WIDTHS ? saved - 1 : (u32)rf_hud_width - 1;
  return c < WIDTHS ? c : 0;
}

/*
 * The HUD's parts: the edge each goes to, the corner it shrinks towards, its
 * size's setting, the side it goes towards, and a box round where the game
 * draws it, for the width's panel to show and to know when it's off the screen.
 */
enum { PANEL, MAP, ITEMS, CORNER, BOTTOM_CENTER, VITALS, BLADE, NAMES, REST, AMMO };
static const struct {
  signed char edge, side;
  s16 x, y;
  u32 (*size)(void);
  s16 left, top, right, bottom;
} parts[] = {
    [PANEL] = {TOP, LEFT, 8, 8, hud_size, 8, 6, 200, 46},
    [MAP] = {TOP, RIGHT, 468, 32, map_size, 316, 32, 468, 184}, /* drawn 152 x 152 at (316, 32) */
    [ITEMS] = {BOTTOM, RIGHT, 472, 260, hud_size, 312, BAR_TOP, 472, 262},
    /* Ours, across from the item bar (rf_ratio_corner): not always there, so not in the width's panel. */
    [CORNER] = {BOTTOM, LEFT, 8, 260, hud_size, 0, 0, 0, 0},
    /* Ours, centred along the bottom edge (rf_ratio_bottom: monster health): stays centred on wider screens. */
    [BOTTOM_CENTER] = {BOTTOM, 0, MIDDLE_X, 269, hud_size, 0, 0, 0, 0},
    /* The panel's own, each hidden on its own (hud-show.c): the bars and the clock, the sharpness or shots, the names. */
    [VITALS] = {TOP, LEFT, 8, 8, hud_size, 8, 6, 460, 56},
    [BLADE] = {TOP, LEFT, 8, 8, hud_size, 56, 28, 256, 56}, /* a Hunting Horn's staff reaches the furthest, 248 */
    [NAMES] = {TOP, LEFT, 8, 8, hud_size, 8, 54, 264, 140},
};

/* How one of the HUD's parts is placed, by the settings. */
static void part_place(u32 part, struct place *p) {
  p->edge = edges_on() ? parts[part].edge : MIDDLE;
  p->side = parts[part].side;
  p->part = p->fixed = 1;
  p->size = sizes[parts[part].size()];
  p->x = parts[part].x;
  p->y = parts[part].y;
  p->dx = p->dy = 0;
  if (part == ITEMS && rf_show_items_middle()) {
    p->side = 0;
    p->dx = (s16)(MIDDLE_X - squash((parts[ITEMS].left + parts[ITEMS].right) / 2, p->x, p->size));
  }
}

/*
 * Moves a part off the screen's nearest edge, `out` of the way (hud-show.c):
 * slow by its place, fast by the edge. The minimap goes right, the item bar
 * down, the bars up, and the sharpness and names left. The screen's edge is
 * where the squash towards the part's own puts it.
 */
static void part_leave(u32 part, u32 out, struct place *p) {
  if (!out) return;
  const int across = part != ITEMS && part != VITALS, back = part != MAP && part != ITEMS;
  const s32 home = across                ? MIDDLE_X + p->side * reach()
                   : p->edge == TOP      ? 0
                   : p->edge == BOTTOM   ? HEIGHT
                                         : MIDDLE_Y;
  const s32 end = (back ? 0 : across ? WIDTH : HEIGHT) - home;
  const s32 edge = home + (s32)((float)end * (across ? back_x : back_y)) + (back ? -LEAVE_PAST : LEAVE_PAST);
  /* The item bar with a gunner's ammo over it, whoever's it is; its list only shows with the bar in place. */
  const s32 top = part == ITEMS ? BAR_TOP_AMMO : parts[part].top;
  const s32 from = across ? squash(back ? parts[part].right : parts[part].left, p->x, p->size) + p->dx
                          : squash(back ? parts[part].bottom : top, p->y, p->size) + p->dy;
  const s32 by = (edge - from) * (s32)(out * out) / (SHOW_OUT * SHOW_OUT);
  if (across) p->dx = (s16)(p->dx + by);
  else p->dy = (s16)(p->dy + by);
}

void rf_ratio_corner(void) {
  struct place corner;
  part_place(CORNER, &corner);
  outer = at;
  turn(&corner);
}

void rf_ratio_bottom(void) {
  struct place bottom;
  part_place(BOTTOM_CENTER, &bottom);
  outer = at;
  turn(&bottom);
}

/* A part of the panel as it is this frame. */
static void panel_part(u32 part) {
  struct place next;
  part_place(part, &next);
  part_leave(part, rf_show_out(part == VITALS ? SHOW_VITALS : part == BLADE ? SHOW_BLADE : SHOW_NAMES), &next);
  turn(&next);
}
void rf_ratio_vitals(void) { outer = at, panel_part(VITALS); }
void rf_ratio_blade(void) { outer = at, panel_part(BLADE); }
void rf_ratio_names(void) { outer = at, panel_part(NAMES); }

/*
 * The panel's routine draws the clock, the bars (then our HUD hook), the
 * sharpness and the names in a row. The clock's call and the names' are
 * pinned, and the hook is between the other two.
 */
void rf_ratio_bars_drawn(void) {
  struct place panel;
  part_place(PANEL, &panel);
  turn(&panel);
}
void rf_ratio_blade_next(void) { panel_part(BLADE); }

/*
 * An item bar in the middle, or its open list, reaches the scope's shots: they
 * go up over it, or over the cross if there's no room between the two. The same
 * call draws a sign on the cross while there's nothing to fire (RELOAD), by the
 * tests here (EU 0x088428EC), and that one stays.
 */
static s32 scope_shots(const u8 *hud) {
  const u8 *hunter = *(const u8 *const *)(hud + HUD_HUNTER);
  const s32 full = (s32)rf_show_items_top(hunter);
  if (!full || rf_show_out(SHOW_ITEMS) == SHOW_OUT) return 0;
  const u32 motion = *(const u16 *)(hunter + UNIT_MOTION);
  if (!hunter[HUNTER_SHOTS_IN] || !*(const s16 *)(hunter + HUNTER_SHOTS_LEFT)) return 0;
  if (motion == 1404 || motion == 1422 || motion == 1423) return 0; /* reloading */
  const s32 up = SCOPE_SHOTS_END + 1 - squash(full, parts[ITEMS].y, sizes[hud_size()]);
  if (up <= 0) return 0;
  return SCOPE_SHOTS - up > SCOPE_CROSS_END ? -up : SCOPE_CROSS - SCOPE_SHOTS_END;
}

static void pin(u8 *arg) {
  /* The panel, the minimap's two, the item bar, the names over the world, the scope, the ammo's two, the item bar's cursor, the clock, the name plates. */
  static const u8 calls[PINS] = {PANEL, MAP, MAP, ITEMS, REST, REST, AMMO, AMMO, ITEMS, VITALS, NAMES};
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 k = m->site - (u32)rf_ratio_pins;
  if (k >= PINS || m->handled) return;
  const struct place was = at;
  struct place next = middle;
  u32 part = calls[k];
  /* The gunner's loaded shots: in the panel, or mid-screen in the scope. */
  if (part == AMMO) part = ((const signed char *)m->args[0])[HUD_SCOPE] ? k == PIN_SHOTS ? BLADE : PANEL : REST;
  if (part != REST) part_place(part, &next);
  const u8 *hud = (const u8 *)m->args[0];
  if (k == PIN_CLOCK) {
    /* The names too: the hook, before their call, draws beside them (rf_ratio_names). */
    rf_show_step(SHOW_BLADE, hud);
    rf_show_step(SHOW_NAMES, hud);
    part_leave(VITALS, rf_show_step(SHOW_VITALS, hud), &next);
  }
  if (calls[k] == AMMO && part == REST) next.dy = (s16)scope_shots(hud);
  if (k == PIN_SHOTS && part == BLADE) part_leave(BLADE, rf_show_out(SHOW_BLADE), &next);
  if (k == PIN_NAMES) part_leave(NAMES, rf_show_out(SHOW_NAMES), &next);
  if (k == PIN_MAP) part_leave(MAP, rf_show_step(SHOW_MAP, hud), &next);
  if (k == PIN_ITEMS) part_leave(ITEMS, rf_show_step(SHOW_ITEMS, hud), &next);
  if (k == PIN_LIST) {
    /* The open list's arrows go with the bar. What else that layer draws (the supply box) doesn't. */
    if (*(const u32 *)(hud + HUD_DRAWN) & HUD_DRAWN_LIST) {
      part_leave(ITEMS, rf_show_out(SHOW_ITEMS), &next);
    } else {
      next.side = parts[ITEMS].side;
      next.dx = 0;
    }
  }
  next.fixed = 1;
  turn(&next);
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  /* The bars are next after the clock, with it. After the names, the panel again. */
  if (k == PIN_NAMES) rf_ratio_bars_drawn();
  else if (k != PIN_CLOCK) turn(&was);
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
    .kind = RF_ROW_SWITCH,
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

/* --- The HUD's width on a wider screen, and the panel that shows it as it's moved. --- */

static const char *const width_names[WIDTHS] = {"16:9", "10%", "20%", "30%", "40%", "50%",
                                                "60%", "70%", "80%", "90%", "FULL"};
static u8 width_was; /* the save's choice when the panel opened, for a cancel */

static void set_width(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < WIDTHS) d->hud_width = (u8)(choice + 1);
}

#define WINDOW_W 256
#define WINDOW_LINES 3
#define WINDOW_ROW 16
#define WINDOW_BELOW 24 /* clear of a phone's navigation bar, as the START menu is (menu.c) */
#define LINE_W 2 /* the bounds' lines, in the frame's pixels */
static char width_text[160];

/* Where a part's x lands in the frame on this screen: shrunk, then squashed towards its side. */
static s32 part_x(const struct place *p, s32 x) {
  return squash(squash(x, p->x, p->size) + p->dx, MIDDLE_X + p->side * reach(), kx);
}
static s32 part_y(u32 part, s32 y) { return squash(y, parts[part].y, sizes[parts[part].size()]); }

static void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  rf_call9(rf_fill, (u32)hud, (u32)x & 0xffff, (u32)y & 0xffff, (u32)w, (u32)h, rgb >> 16,
           (rgb >> 8) & 0xff, rgb & 0xff, alpha);
}

static void draw_width(u8 *hud, u8 *printer) {
  const int wider = kx != ONE;
  /* In the frame's own pixels: the stretch puts its sides on the screen's. */
  rf_ratio_hold();
  fill(hud, 0, 0, WIDTH, HEIGHT, 0x000000, 0x90);
  /* 16:9's sides, dim, and where the HUD's sides are now, bright. */
  const s32 inner = squash(0, MIDDLE_X, kx), outer_x = squash(0, MIDDLE_X - reach(), kx);
  if (wider) {
    fill(hud, inner - LINE_W / 2, 0, LINE_W, HEIGHT, 0x808080, 0xa0);
    fill(hud, WIDTH - inner - LINE_W / 2, 0, LINE_W, HEIGHT, 0x808080, 0xa0);
  }
  fill(hud, outer_x, 0, LINE_W, HEIGHT, 0xf0b040, 0xff);
  fill(hud, WIDTH - outer_x - LINE_W, 0, LINE_W, HEIGHT, 0xf0b040, 0xff);
  for (u32 k = PANEL; k <= ITEMS; k++) {
    struct place p;
    part_place(k, &p);
    const s32 left = part_x(&p, parts[k].left), right = part_x(&p, parts[k].right);
    const s32 top = part_y(k, parts[k].top), bottom = part_y(k, parts[k].bottom);
    fill(hud, left, top, right - left, bottom - top, 0xf0b040, 0x70);
  }
  rf_ratio_done();

  char *p = rf_copy(width_text, "~C05HUD width~C00   ");
  p = rf_copy(p, width_names[width_choice()]);
  p = rf_copy(p, "\n");
  if (!wider) p = rf_copy(p, "Only on screens wider than 16:9.");
  *p = 0;
  /* Field by field: an initializer with these sums would be a memcpy, which the blob hasn't. */
  static rf_rect box;
  box.w = WINDOW_W, box.h = 18 + WINDOW_LINES * WINDOW_ROW;
  box.x = (WIDTH - WINDOW_W) / 2, box.y = (u16)(HEIGHT - WINDOW_BELOW - box.h);
  box.glyph_w = box.glyph_h = 14;
  box.colour = box.style = 0;
  box.text_x = (s16)(box.x + 8), box.text_y = (s16)(box.y + 9);
  box.line_height = WINDOW_ROW;
  rf_draw_window(hud, &box, width_text, 0xff);
  rf_hints(printer, box.x + WINDOW_W - 8u, box.text_y + (WINDOW_LINES - 1) * WINDOW_ROW,
           rf_confirm_is_cross() ? "~B09 Move  ~B01 Keep" : "~B09 Move  ~B00 Keep");
}

/* Left and right move the sides; confirm or START keeps them, back puts them as they were. */
static u32 width_buttons(u32 pressed) {
  struct rf_save_data *d = rf_save_data();
  if (!d) return 1;
  const u32 c = width_choice();
  if ((pressed & RF_BUTTON_LEFT) && c) set_width(c - 1);
  if ((pressed & RF_BUTTON_RIGHT) && c + 1 < WIDTHS) set_width(c + 1);
  if (pressed & (rf_confirm_button() | RF_BUTTON_START)) return 1;
  if (pressed & rf_back_button()) {
    d->hud_width = width_was;
    return 1;
  }
  return 0;
}

/* Global for the tests, which press its buttons and draw it. */
const struct rf_panel rf_ratio_width_panel = {draw_width, width_buttons};

/* The row opens the panel (RF_ROW_OPENS: the confirm button only); without one it steps. */
static void open_width(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (!rf_menu_panel || !rf_fill || !rf_window) {
    set_width(choice);
    return;
  }
  width_was = d ? d->hud_width : 0;
  rf_menu_panel(&rf_ratio_width_panel);
}

const struct rf_setting rf_ratio_width_setting = {
    "HUD width",
    "On a screen wider than\n16:9, how far out to its\nsides the HUD and menus\nsit. Press to move them\nand see where they go.",
    width_names,
    WIDTHS,
    width_choice,
    open_width,
    RF_GROUP_HUD,
    .kind = RF_ROW_OPENS,
};

void rf_ratio_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  at = middle;
  home_y = MIDDLE_Y;
  home_x = MIDDLE_X;
  shift_x = 0;
  holding = 0;
  group_count = member_count = mark_count = kept_count = 0;
  open_group = -1;
  forced = RF_RATIO_AUTO;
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
