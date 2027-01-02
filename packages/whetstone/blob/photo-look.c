/*
 * Photo mode's looks (photo.c's Effect tab, its Frame, and the hunter's Hidden): GE
 * commands of ours at the end of the scene's layer 9, after its 3D and before
 * the HUD's layers draw over it. Included by photo.c, whose state it reads.
 *
 * The scene's draw (hook 8's call, rf_photo_scene_draw) puts an object of
 * ours at the end of that layer's one bucket, as silhouette.c does in layer
 * 5. Its draw writes where the scene's commands go (rf_photo_ge_list):
 *
 * - The tone: the frame buffer read back as a texture through a palette. It
 *   is 16 bits a pixel (5551), and a 16-bit indexed texture takes its index
 *   as (pixel >> shift) & mask: red's 5 bits, green's or blue's, each through
 *   a 32-entry palette of its curve, written to that channel alone (the
 *   pixel mask keeps the others); or, for the one-colour looks (MONO on), red's
 *   top 3 bits and green's 5 through a 256-entry palette of their luminance,
 *   written to all three. The alpha bit, which is the stencil, is kept. The
 *   frame buffers' VRAM addresses are in the game's clear lists, and the
 *   main loop's lists object's +4 (0 or 1) is the one its swap last cleared
 *   (src/patches/photo.ts finds both). The scene's list is built in one
 *   frame and run in the next, after the next swap: the frame it draws is
 *   the other one.
 * - The vignette: a 32 x 32 texture of black with the alpha growing to the
 *   edges, stretched over the screen and blended.
 * - The grain: a 64 x 64 texture of noise, repeated over the screen twice,
 *   added and taken away, from a place that changes with the frames shown.
 * - Letterbox and pillarbox bars, in black.
 *
 * Each pass is drawn in strips 64 wide, as the GE's texture cache likes.
 * After them the GE state is put back as the HUD's draws expect it (what
 * village-night.c puts back, and the texture function).
 *
 * Hidden: the hunter's object in the scene's layer 5 gives its place to one
 * of ours, whose draw has the hunter draw themselves; while photo mode hides
 * them, the drawing commands that draw wrote (primitives and calls) are
 * turned into NOPs after, and its state left as it was. The village's online
 * ghosts are drawn from that same draw, after the hunter's own commands
 * (village-ghosts.c says where they start): theirs are kept. Whether the
 * scene keeps its objects from a stopped frame to the next or the game puts
 * them in again, the hunter shows again as soon as they're not hidden.
 * Their particles (the BBQ Spit's fire and smoke) aren't in that draw: each is
 * a node of its own in layers 5 to 7, drawn through an emitter, whose `+0xC`
 * is who made it. While the hunter is hidden, the nodes of their emitters are
 * taken out of the buckets.
 *
 * Built with the FPU (single precision only), as photo.c is.
 */

#define GE(op, v) ((u32)(op) << 24 | ((u32)(v) & 0xffffff))
#define UNCACHED 0x40000000u
#define SCREEN_W 480
#define SCREEN_H 272
#define STRIP 64
#define STRIPS ((SCREEN_W + STRIP - 1) / STRIP)

/* GE commands. */
#define G_VADDR 0x01
#define G_PRIM 0x04
#define G_BASE 0x10
#define G_VTYPE 0x12
#define G_LIGHTING 0x17
#define G_CULL 0x1d
#define G_TEXTURE 0x1e
#define G_FOG 0x1f
#define G_BLEND 0x21
#define G_ALPHA_TEST 0x22
#define G_DEPTH_TEST 0x23
#define G_STENCIL_TEST 0x24
#define G_TEX_ADDR 0xa0
#define G_TEX_WIDTH 0xa8
#define G_CLUT_ADDR 0xb0
#define G_CLUT_HIGH 0xb1
#define G_TEX_SIZE 0xb8
#define G_TEX_MODE 0xc2
#define G_TEX_FORMAT 0xc3
#define G_CLUT_LOAD 0xc4
#define G_CLUT_FORMAT 0xc5
#define G_TEX_FILTER 0xc6
#define G_TEX_WRAP 0xc7
#define G_TEX_FUNCTION 0xc9
#define G_TEX_FLUSH 0xcb
#define G_BLEND_MODE 0xdf
#define G_BLEND_SRC 0xe0
#define G_BLEND_DST 0xe1
#define G_DEPTH_KEEP 0xe7
#define G_COLOUR_KEEP 0xe8
#define G_ALPHA_KEEP 0xe9

#define SPRITES (6 << 16)
#define THROUGH (1u << 23)
#define TEXTURED (THROUGH | 2 | 2 << 7)        /* s16 texel u, v; s16 x, y, z */
#define COLOURED (THROUGH | 7 << 2 | 2 << 7)   /* ABGR 8888; s16 x, y, z */
#define FORMAT_4444 2
#define FORMAT_8888 3
#define FORMAT_INDEXED16 6
#define FRAME_WIDTH 512
#define FRAME_SIZE (9 << 8 | 9) /* 512 x 512 */
#define REPLACE_RGB 3
#define REPLACE_RGBA 0x103
#define CLAMP 0x101
#define LINEAR 0x101
#define BY_ALPHA 0x32
#define ADD_FIXED 0x0aa      /* source times BLEND_SRC, plus the pixel times BLEND_DST */
#define TAKE_FIXED 0x2aa     /* the pixel times BLEND_DST, less the source times BLEND_SRC */

/* The red, green and blue channels of a 5551 pixel: shift, and what COLOUR_KEEP keeps of the rest. */
static const u8 channel_shift[3] = {0, 5, 10};
static const u32 channel_keep[3] = {0xffff00, 0xff00ff, 0x00ffff};
#define CHANNEL_MASK 0x1f
#define MONO_SHIFT 2 /* red's top 3 bits and green's 5 */
#define MONO_MASK 0xff

/* The game's draw-object (silhouette.c's). */
struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth;
};
#define DRAW 3
#define LOOK_LAYER 9 /* the last of the 3D: the HUD's layers draw after it */
#define SOLID 5      /* the solid things that move: the hunters among them */
#define SOLID_BUCKETS 32
#define MAX_OBJECTS 256

/* The looks: filters, from Normal. */
enum { NORMAL, WARM, GOLDEN, COOL, MOONLIT, CINEMA, FADED, VINTAGE, MONO, SEPIA, NOIR, INK, CYAN, BLOOD, FILTERS };
#define BARS 5 /* Off, 2.39:1, 2:1, 4:3, 1:1 */
/* Each setting's bars: top and bottom (letterbox), or from FIRST_PILLARBOX left and right. */
#define FIRST_PILLARBOX 3
static const u8 bar_size[BARS] = {0, 35, 16, 58, 104};

static u32 clut_rgb[3][32] __attribute__((aligned(64)));
static u32 clut_mono[256] __attribute__((aligned(64)));
static u32 vignette_texture[32 * 32] __attribute__((aligned(64)));
static u16 noise_texture[64 * 64] __attribute__((aligned(64))); /* 4 bits a channel: the frame has 5 */
static s16 strips[STRIPS * 2][5] __attribute__((aligned(16)));
static s16 vignette_sprite[2][5] __attribute__((aligned(16)));
/* What changes with the frame, a set for each of the two frames the GE may still be reading. */
struct moving {
  s16 grain[4][5];
  struct {
    u32 colour;
    s16 x, y, z, pad;
  } bars[4];
};
static struct moving moving[2] __attribute__((aligned(16)));

static u32 graded = (u32)-1;  /* the settings the palettes were built for */
static u32 vignetted = (u32)-1;
static u32 made;              /* strips, vignette sprite and noise */

static float clamp01(float x) { return x < 0.0f ? 0.0f : x > 1.0f ? 1.0f : x; }

/* 2 to the power of 0.2 × (k - 5): the exposure's gain for −5 to +5. */
static const float exposure_gain[11] = {0.5f,    0.574349f, 0.659754f, 0.757858f, 0.870551f, 1.0f,
                                        1.148698f, 1.319508f, 1.515717f, 1.741101f, 2.0f};

static float curve(float x) {
  x *= exposure_gain[looks.exposure + 5];
  x = (x - 0.5f) * (1.0f + 0.12f * (float)looks.contrast) + 0.5f;
  if (x > 0.5f) x = 0.5f + (x - 0.5f) * (1.0f + 0.12f * (float)looks.highlights);
  return clamp01(x);
}

/*
 * The filters. Up to VINTAGE each channel has a curve of its own; from MONO on, the picture's
 * brightness picks the colour. Some are a gain and a lift a channel, red, green and blue (Normal,
 * Mono and Noir are neither: as they come)...
 */
static const struct {
  u32 filter;
  float gain[3], lift[3];
} linear[] = {
    {WARM, {1.06f, 1.0f, 0.86f}, {0.02f, 0.0f, 0.0f}},
    {COOL, {0.88f, 0.98f, 1.06f}, {0.0f, 0.01f, 0.03f}},
    {FADED, {0.82f, 0.82f, 0.82f}, {0.1f, 0.1f, 0.11f}},
    {SEPIA, {1.07f, 0.93f, 0.72f}, {0.03f, 0.02f, 0.0f}},
};
/* ... and the others colours from black to white, 0xRRGGBB, evenly spaced: `last` is the last one's index. */
#define MAX_STOPS 7
static const struct {
  u32 filter, last, colour[MAX_STOPS];
} stops[] = {
    {GOLDEN, 4, {0x0a0308, 0x5c3d26, 0xa8804f, 0xe6bf7a, 0xffeda8}},
    {MOONLIT, 4, {0x000312, 0x142445, 0x385280, 0x6687ba, 0xa8ccf5}},
    {CINEMA, 4, {0x00081a, 0x2b4052, 0x80807d, 0xdbc2a3, 0xfff2d1}},
    {VINTAGE, 4, {0x21172b, 0x54474f, 0x948575, 0xd1c29c, 0xf7e8bd}},
    {INK, 6, {0x1e1b1d, 0x2f2c2b, 0x867e70, 0xd4c8af, 0xe7dbbf, 0xf2e6c7, 0xf2e6c7}},
    {CYAN, 4, {0x06142e, 0x123d70, 0x3f7fae, 0x9fc6d8, 0xf2f6ee}},
    {BLOOD, 4, {0x050203, 0x3a0509, 0x9c1216, 0xe2583a, 0xffe9cf}},
};

/* A channel's colour under the filter, from its curve: c is 0 red, 1 green, 2 blue. */
static float tint(u32 c, float x) {
  const u32 filter = (u32)looks.filter;
  for (u32 f = 0; f < sizeof linear / sizeof *linear; f++)
    if (linear[f].filter == filter) return clamp01(linear[f].lift[c] + x * linear[f].gain[c]);
  for (u32 f = 0; f < sizeof stops / sizeof *stops; f++) {
    if (stops[f].filter != filter) continue;
    const u32 last = stops[f].last, shift = 16 - 8 * c;
    const float at = x * (float)last;
    u32 k = (u32)at;
    if (k >= last) k = last - 1;
    const float from = (float)(stops[f].colour[k] >> shift & 0xff), to = (float)(stops[f].colour[k + 1] >> shift & 0xff);
    return (from + (to - from) * (at - (float)k)) * (1.0f / 255.0f);
  }
  return x;
}

static u32 byte(float x) { return (u32)(clamp01(x) * 255.0f + 0.5f); }

/* The palettes for the settings, when they've changed. */
static void grade(void) {
  const u32 key = (u32)looks.filter | (u32)(looks.exposure + 5) << 4 | (u32)(looks.contrast + 5) << 8 |
                  (u32)(looks.highlights + 5) << 12;
  if (key == graded) return;
  graded = key;
  if (looks.filter >= MONO) {
    u32 *out = (u32 *)((u32)clut_mono | UNCACHED);
    for (u32 i = 0; i < 256; i++) {
      const float r = (float)((i & 7) * 4 + 2) * (1.0f / 31.0f), g = (float)(i >> 3) * (1.0f / 31.0f);
      float l = curve((0.299f * r + 0.587f * g) * (1.0f / 0.886f));
      if (looks.filter == NOIR) l = clamp01((l - 0.5f) * 1.5f + 0.47f);
      out[i] = 0xff000000u | byte(tint(2, l)) << 16 | byte(tint(1, l)) << 8 | byte(tint(0, l));
    }
    return;
  }
  for (u32 c = 0; c < 3; c++) {
    u32 *out = (u32 *)((u32)clut_rgb[c] | UNCACHED);
    for (u32 i = 0; i < 32; i++) out[i] = byte(tint(c, curve((float)i * (1.0f / 31.0f)))) << (8 * c);
  }
}

/* Whether the tone does anything. */
static int toned(void) {
  return looks.filter || looks.exposure || looks.contrast || looks.highlights;
}

static void make(void) {
  if (made) return;
  made = 1;
  s16(*s)[5] = (s16(*)[5])((u32)strips | UNCACHED);
  for (u32 k = 0; k < STRIPS; k++) {
    const s16 x0 = (s16)(k * STRIP), x1 = (s16)(x0 + STRIP > SCREEN_W ? SCREEN_W : x0 + STRIP);
    s16 *a = s[2 * k], *b = s[2 * k + 1];
    a[0] = a[2] = x0, a[1] = a[3] = 0, a[4] = 0;
    b[0] = b[2] = x1, b[1] = b[3] = SCREEN_H, b[4] = 0;
  }
  s16(*v)[5] = (s16(*)[5])((u32)vignette_sprite | UNCACHED);
  v[0][0] = v[0][1] = v[0][2] = v[0][3] = v[0][4] = 0;
  v[1][0] = v[1][1] = 32, v[1][2] = SCREEN_W, v[1][3] = SCREEN_H, v[1][4] = 0;
  u16 *n = (u16 *)((u32)noise_texture | UNCACHED);
  u32 seed = 0x9e3779b9u;
  for (u32 k = 0; k < 64 * 64; k++) {
    seed ^= seed << 13, seed ^= seed >> 17, seed ^= seed << 5;
    n[k] = (u16)(0xf000 | (seed >> 28) * 0x111);
  }
}

/* The vignette's texture for its strength: black, more opaque towards the edges. */
static void vignette(void) {
  if ((u32)looks.vignette == vignetted) return;
  vignetted = (u32)looks.vignette;
  u32 *out = (u32 *)((u32)vignette_texture | UNCACHED);
  const float strength = (float)looks.vignette * 0.2f;
  for (u32 y = 0; y < 32; y++) {
    for (u32 x = 0; x < 32; x++) {
      const float dx = ((float)x + 0.5f) * (1.0f / 16.0f) - 1.0f, dy = ((float)y + 0.5f) * (1.0f / 16.0f) - 1.0f;
      float t = clamp01((dx * dx + dy * dy - 0.25f) * (1.0f / 1.35f));
      t = t * t * (3.0f - 2.0f * t) * strength;
      out[y * 32 + x] = byte(t * 0.9f) << 24;
    }
  }
}

static u32 *texture(u32 *out, u32 address, u32 width, u32 size, u32 format) {
  *out++ = GE(G_TEX_FORMAT, format);
  *out++ = GE(G_TEX_ADDR, address);
  *out++ = GE(G_TEX_WIDTH, (address >> 8 & 0xf0000) | width);
  *out++ = GE(G_TEX_SIZE, size);
  *out++ = GE(G_TEX_FLUSH, 0);
  return out;
}

static u32 *vertices(u32 *out, const void *at, u32 type) {
  *out++ = GE(G_VTYPE, type);
  *out++ = GE(G_BASE, (u32)at >> 8 & 0xf0000);
  *out++ = GE(G_VADDR, (u32)at);
  return out;
}

/* One tone pass: the frame through `clut`, `entries` long, written where `keep` lets it. */
static u32 *tone_pass(u32 *out, const u32 *clut, u32 entries, u32 shift, u32 mask, u32 keep) {
  *out++ = GE(G_COLOUR_KEEP, keep);
  *out++ = GE(G_CLUT_ADDR, (u32)clut);
  *out++ = GE(G_CLUT_HIGH, (u32)clut >> 8 & 0xf0000);
  *out++ = GE(G_CLUT_LOAD, entries / 8);
  *out++ = GE(G_CLUT_FORMAT, FORMAT_8888 | shift << 2 | mask << 8);
  *out++ = GE(G_TEX_FLUSH, 0);
  out = vertices(out, strips, TEXTURED);
  *out++ = GE(G_PRIM, SPRITES | STRIPS * 2);
  return out;
}

/* The bars' sprites for the setting, into `m`; how many vertices. */
static u32 bars(struct moving *m) {
  const u32 s = bar_size[looks.bars], across = looks.bars >= FIRST_PILLARBOX;
  if (!s) return 0;
  for (u32 k = 0; k < 4; k++) {
    m->bars[k].colour = 0xff000000u;
    m->bars[k].z = m->bars[k].pad = 0;
  }
  if (across) {
    m->bars[0].x = 0, m->bars[0].y = 0, m->bars[1].x = (s16)s, m->bars[1].y = SCREEN_H;
    m->bars[2].x = (s16)(SCREEN_W - s), m->bars[2].y = 0, m->bars[3].x = SCREEN_W, m->bars[3].y = SCREEN_H;
  } else {
    m->bars[0].x = 0, m->bars[0].y = 0, m->bars[1].x = SCREEN_W, m->bars[1].y = (s16)s;
    m->bars[2].x = 0, m->bars[2].y = (s16)(SCREEN_H - s), m->bars[3].x = SCREEN_W, m->bars[3].y = SCREEN_H;
  }
  return 4;
}

/* The grain's two sprites, from a place in the noise that moves on as the game's frames do. */
static void grain_at(struct moving *m) {
  u32 seed = played_frames * 0x9e3779b9u + 0x7f4a7c15u;
  for (u32 k = 0; k < 2; k++) {
    seed ^= seed << 13, seed ^= seed >> 17, seed ^= seed << 5;
    const s16 u = (s16)(seed & 63), v = (s16)((seed >> 8) & 63);
    s16 *a = m->grain[2 * k], *b = m->grain[2 * k + 1];
    a[0] = u, a[1] = v, a[2] = 0, a[3] = 0, a[4] = 0;
    b[0] = (s16)(u + SCREEN_W), b[1] = (s16)(v + SCREEN_H), b[2] = SCREEN_W, b[3] = SCREEN_H, b[4] = 0;
  }
}

/* Whether any look is on. */
static int any_look(void) { return toned() || looks.vignette || looks.grain || looks.bars; }

/* Whether a look is being drawn over the frame: 60 FPS (frames60.c) draws no frames in between then,
 * since a tone is the frame buffer drawn over itself, and that's the buffer the game's own frames use. */
u32 rf_photo_hides_hunter(void) { return on && looks.hunter_hidden; }
u32 rf_photo_looking(void) { return on && any_look(); }
/* frames60.c: it has left the game drawing each buffer's list into the other's frame buffer. */
__attribute__((weak)) u32 rf_frames60_flip(void);

/* Which frame buffer the list being built will draw into, 0 or 1, or -1 if it can't be
 * known: the one the swap at the start of the next frame clears. */
static s32 frame_drawn(void) {
  if ((u32)rf_photo_lists <= 1) return -1;
  const u8 *lists = *(u8 *const *)rf_photo_lists;
  if (!rf_in_ram_words(lists)) return -1;
  return (s32)((*(const u32 *)(lists + 4) & 1) ^ 1);
}

static u32 looked_at = (u32)-1; /* the pad hook's frame the looks were last drawn in */
static u32 looks_drawn;         /* times they were drawn in it: once is enough */

/* Our object's draw, last in layer 9 (called by the game; it takes no arguments). */
static void draw_looks(void) {
  if (looked_at != frames) looked_at = frames, looks_drawn = 0;
  if (!on || !any_look() || looks_drawn++) return;
  const s32 drawn = frame_drawn();
  if (drawn < 0) return;
  const u32 fb = rf_photo_buffers[rf_frames60_flip ? (u32)drawn ^ (rf_frames60_flip() & 1) : (u32)drawn];
  make();
  struct moving *m = (struct moving *)((u32)&moving[drawn] | UNCACHED);
  u32 *out = *rf_photo_ge_list;
  *out++ = GE(G_LIGHTING, 0);
  *out++ = GE(G_FOG, 0);
  *out++ = GE(G_CULL, 0);
  *out++ = GE(G_ALPHA_TEST, 0);
  *out++ = GE(G_DEPTH_TEST, 0);
  *out++ = GE(G_STENCIL_TEST, 0);
  *out++ = GE(G_DEPTH_KEEP, 1);
  *out++ = GE(G_ALPHA_KEEP, 0xff); /* the alpha bit is the stencil: kept */
  *out++ = GE(G_TEX_MODE, 0);
  if (toned()) {
    grade();
    *out++ = GE(G_BLEND, 0);
    *out++ = GE(G_TEXTURE, 1);
    *out++ = GE(G_TEX_FILTER, 0);
    *out++ = GE(G_TEX_WRAP, CLAMP);
    *out++ = GE(G_TEX_FUNCTION, REPLACE_RGB);
    out = texture(out, fb, FRAME_WIDTH, FRAME_SIZE, FORMAT_INDEXED16);
    if (looks.filter >= MONO) {
      out = tone_pass(out, clut_mono, 256, MONO_SHIFT, MONO_MASK, 0);
    } else {
      for (u32 c = 0; c < 3; c++)
        out = tone_pass(out, clut_rgb[c], 32, channel_shift[c], CHANNEL_MASK, channel_keep[c]);
    }
  }
  *out++ = GE(G_COLOUR_KEEP, 0);
  if (looks.vignette) {
    vignette();
    *out++ = GE(G_BLEND, 1);
    *out++ = GE(G_BLEND_MODE, BY_ALPHA);
    *out++ = GE(G_TEXTURE, 1);
    *out++ = GE(G_TEX_FILTER, LINEAR);
    *out++ = GE(G_TEX_WRAP, CLAMP);
    *out++ = GE(G_TEX_FUNCTION, REPLACE_RGBA);
    out = texture(out, (u32)vignette_texture, 32, 5 << 8 | 5, FORMAT_8888);
    out = vertices(out, vignette_sprite, TEXTURED);
    *out++ = GE(G_PRIM, SPRITES | 2);
  }
  if (looks.grain) {
    grain_at(m);
    const u32 amount = (u32)looks.grain * 7 * 0x010101u;
    *out++ = GE(G_BLEND, 1);
    *out++ = GE(G_TEXTURE, 1);
    *out++ = GE(G_TEX_FILTER, 0);
    *out++ = GE(G_TEX_WRAP, 0); /* repeated */
    *out++ = GE(G_TEX_FUNCTION, REPLACE_RGB);
    out = texture(out, (u32)noise_texture, 64, 6 << 8 | 6, FORMAT_4444);
    *out++ = GE(G_BLEND_SRC, amount);
    *out++ = GE(G_BLEND_DST, 0xffffff);
    *out++ = GE(G_BLEND_MODE, ADD_FIXED);
    out = vertices(out, m->grain[0], TEXTURED);
    *out++ = GE(G_PRIM, SPRITES | 2);
    *out++ = GE(G_BLEND_MODE, TAKE_FIXED);
    out = vertices(out, m->grain[2], TEXTURED);
    *out++ = GE(G_PRIM, SPRITES | 2);
  }
  const u32 n = bars(m);
  if (n) {
    *out++ = GE(G_BLEND, 0);
    *out++ = GE(G_TEXTURE, 0);
    out = vertices(out, m->bars, COLOURED);
    *out++ = GE(G_PRIM, SPRITES | n);
  }
  /* Back as the game's draws expect it: a palette's whole index, as most of them load it. */
  *out++ = GE(G_CLUT_FORMAT, FORMAT_8888 | 0xff << 8);
  *out++ = GE(G_TEX_WRAP, 0);
  *out++ = GE(G_TEX_FILTER, LINEAR);
  *out++ = GE(G_ALPHA_KEEP, 0);
  *out++ = GE(G_DEPTH_KEEP, 0);
  *out++ = GE(G_DEPTH_TEST, 1);
  *out++ = GE(G_LIGHTING, 1);
  *out++ = GE(G_ALPHA_TEST, 1);
  *out++ = GE(G_FOG, 1);
  *out++ = GE(G_TEXTURE, 1);
  *out++ = GE(G_TEX_FUNCTION, 0x100);
  *out++ = GE(G_BLEND, 1);
  *out++ = GE(G_BLEND_MODE, BY_ALPHA);
  *out++ = GE(G_BLEND_SRC, 0xffffff);
  *out++ = GE(G_BLEND_DST, 0xffffff);
  *rf_photo_ge_list = out;
}

#define G_NOP 0x00
#define G_BEZIER 0x05
#define G_SPLINE 0x06
#define G_JUMP 0x08
#define G_CALL 0x0a
#define G_OFFSET 0x13
#define G_MAX_BLANKED 0x10000 /* words: more than one hunter's draw writes */
#define G_ADDRESS 0x0fffffffu

/* The drawing commands from `from` to `to` turned into NOPs, data a JUMP passes over left be. */
static void blank(u32 *from, u32 *to) {
  u32 base = 0, offset = 0;
  for (u32 *w = from; w < to; w++) {
    const u32 op = *w >> 24, arg = *w & 0xffffff;
    if (op == G_BASE) base = (arg & 0xf0000) << 8;
    if (op == G_OFFSET) offset = arg << 8;
    if (op == G_JUMP) {
      const u32 target = ((base | arg) + offset) & G_ADDRESS & ~3u;
      if (target > ((u32)w & G_ADDRESS) && target <= ((u32)to & G_ADDRESS))
        w = (u32 *)(((u32)w & ~G_ADDRESS) | target) - 1;
      continue;
    }
    if (op == G_PRIM || op == G_BEZIER || op == G_SPLINE || op == G_CALL) *w = GE(G_NOP, 0);
  }
}

/* The hunter's stand-in: they draw themselves, and while photo mode hides them their drawing
 * commands are taken back, but for the village ghosts' crowd's after them. */
static struct node *hidden_hunter;
static void draw_hunter(void) {
  struct node *h = hidden_hunter;
  if (!h) return;
  const int hide = on && looks.hunter_hidden;
  if (hide && &rf_ghost_crowd_at) rf_ghost_crowd_at = 0;
  u32 *from = *rf_photo_ge_list;
  ((void (*)(struct node *))h->vtable[DRAW])(h);
  if (!hide) return;
  u32 *to = *rf_photo_ge_list;
  if (&rf_ghost_crowd_at && rf_ghost_crowd_at > from && rf_ghost_crowd_at <= to) to = rf_ghost_crowd_at;
  if (to > from && to - from <= G_MAX_BLANKED) blank(from, to);
}

static const void *const looks_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_looks};
static const void *const hunter_vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_hunter};
static struct node looks_node = {looks_vtable, 0, 0, 0.0f};
static struct node hunter_node = {hunter_vtable, 0, 0, 0.0f};

/* Whether `node` is in the list from `*at` (at most MAX_OBJECTS on); `at` left at its end. */
static int listed_in(struct node ***at, const struct node *node) {
  for (u32 k = 0; **at && k < MAX_OBJECTS; k++) {
    if (**at == node) return 1;
    *at = &(**at)->next;
  }
  return **at != 0; /* too long to tell: as if there */
}

/*
 * A particle node: its emitter at +0x24, drawn through it; the emitter's +0xC is what made it.
 * They are in layers 5 to 7, of 32, 8 and 64 buckets.
 */
#define PARTICLE_EMITTER 0x24
#define EMITTER_OWNER 0x0c
#define PARTICLE_LAYERS 3
static const u8 particle_buckets[PARTICLE_LAYERS] = {32, 8, 64};

/* The particles the hunter made taken out of the scene's buckets (the game puts them in again). */
static void hide_particles(u8 *scene, const u8 *hunter) {
  if (!rf_photo_particle_draw) return;
  u32 count = MAX_OBJECTS;
  for (u32 layer = 0; layer < PARTICLE_LAYERS; layer++) {
    struct node **buckets = *(struct node ***)(scene + SCENE_BUCKETS + (SOLID + layer) * 4);
    for (u32 k = 0; buckets && k < particle_buckets[layer]; k++) {
      struct node **at = &buckets[k];
      while (*at && count) {
        struct node *n = *at;
        count--;
        const int particle = rf_in_ram_words(n->vtable) && n->vtable[DRAW] == (const void *)rf_photo_particle_draw;
        const u8 *emitter = particle ? *(u8 *const *)((u8 *)n + PARTICLE_EMITTER) : 0;
        if (rf_in_ram_words(emitter) && *(u8 *const *)(emitter + EMITTER_OWNER) == hunter) {
          *at = n->next;
        } else {
          at = &n->next;
        }
      }
    }
  }
}

/* The scene's draw (hook 8): our objects into it, while photo mode is on. */
static void scene_call(u8 *arg) {
  const struct rf_menu *m = (const struct rf_menu *)arg;
  if (m->game != rf_photo_scene_draw) return;
  scene_seen = 1;
  if (!on) return;
  u8 *scene = (u8 *)m->args[0];
  if (any_look()) {
    struct node **buckets = *(struct node ***)(scene + SCENE_BUCKETS + LOOK_LAYER * 4);
    struct node **at = buckets;
    if (buckets && !listed_in(&at, &looks_node)) {
      looks_node.next = 0;
      *at = &looks_node;
    }
  }
  if (looks.hunter_hidden && rf_in_ram_words(scene_hunter)) {
    hide_particles(scene, scene_hunter);
    struct node **buckets = *(struct node ***)(scene + SCENE_BUCKETS + SOLID * 4);
    u32 count = MAX_OBJECTS;
    for (u32 k = 0; buckets && k < SOLID_BUCKETS; k++) {
      for (struct node **at = &buckets[k]; *at && count; at = &(*at)->next, count--) {
        if (*at != (struct node *)scene_hunter) continue;
        struct node *h = *at;
        hidden_hunter = h;
        hunter_node.flags = h->flags;
        hunter_node.next = h->next;
        hunter_node.depth = h->depth;
        *at = &hunter_node;
        return;
      }
    }
  }
}
