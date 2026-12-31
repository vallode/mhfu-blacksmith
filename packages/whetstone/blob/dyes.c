/* @fpu: color math */
/*
 * Dyes on layered armor and weapons (box.wardrobe). An armor piece's file, and a
 * weapon's, holds one picture of 256 colors, so dyeing a piece is rewriting those once, after the
 * game loads it: nothing is drawn differently, and it costs nothing after.
 *
 * Which of the colors are the piece's body and which its trim is worked out
 * for every model beforehand (scripts/dyes, docs/dyes.md), a bit a color, in
 * rf_dye_data. The dyes themselves are `recolor` in scripts/dyes/recolor.ts,
 * done here in the same steps; test/dyes.test.ts holds the two together.
 *
 * Where the pieces are: the EBOOT keeps every hunter's in one object
 * (*rf_dye_pieces), 48 slots, a hunter's 8 from n * 8. A slot has the
 * file's number, its state and where it was read to. A dyed one is marked in
 * a word of its texture's header the game doesn't use (0 in every armor
 * and weapon file), which goes with it when the game reads another file there or hands
 * the slot to another hunter.
 */
#include "dyes.h"
#include "rf-util.h"

extern u8 *const rf_dye_pieces[];  /* the pieces' object's global */
extern const u8 rf_dye_data[];     /* struct dye_data */
extern const u16 rf_dye_files[];   /* the file model 0 of each of RANGES is, or would be */
void sceKernelDcacheWritebackAll(void);

#define HUNTERS 4
#define PIECES DYE_PIECES
#define STATES 0x803d8 /* a byte a slot */
#define FILES 0x80408  /* a u16 */
#define DATA 0x80258   /* a pointer */
#define LOADED 3
#define NO_SPLIT 0xffff
#define COLORS 256
#define TEXELS 4096

/* Whose models there are, in the data's order: a man's armor (legs, head, chest, arms, waist), a woman's, the weapons. */
#define RANGES (2 * DYE_WEAPON + 1)
static u32 range_of(u32 sex, u32 p) { return p == DYE_WEAPON ? RANGES - 1 : (sex ? DYE_WEAPON : 0) + p; }

#define HUES 8
#define SHADES 11
struct dye_data {
  float ramps[HUES][SHADES][2]; /* each hue's a and b, dark to light (color.ts, learnRamps) */
  struct {
    u16 first, count;
  } ranges[RANGES]; /* in `splits` */
  u16 splits[];       /* a model each; then each split's 32 bytes, a bit a color, set for body */
};
#define THE_DATA ((const struct dye_data *)rf_dye_data)

/* The object's part numbers, in a look's order, then the weapon's. */
static const u8 slot_part[PIECES] = {0, 2, 3, 4, 5, 6};

/* --- Math. The dyes need about 1 part in 1,000. --- */

#define PI 3.14159265f

union bits {
  float f;
  s32 i;
};

/* log2(x), x over 0. */
static float log2_(float x) {
  union bits v = {.f = x};
  s32 e = (v.i >> 23) - 127;
  v.i = (v.i & 0x7fffff) | 0x3f800000;
  if (v.f > 1.41421356f) v.f *= 0.5f, e++;
  const float t = (v.f - 1.0f) / (v.f + 1.0f), q = t * t;
  return (float)e + 2.88539008f * t * (1.0f + q * (1.0f / 3 + q * (1.0f / 5 + q * (1.0f / 7))));
}

/* 2 to the x, 0 under what a float holds. */
static float exp2_(float x) {
  if (x < -126.0f) return 0.0f;
  const s32 whole = (s32)(x + (x < 0 ? -0.5f : 0.5f));
  const float f = (x - (float)whole) * 0.693147181f;
  union bits v = {.i = (whole + 127) << 23};
  return v.f *
         (1.0f + f * (1.0f + f * (1.0f / 2 + f * (1.0f / 6 + f * (1.0f / 24 + f * (1.0f / 120))))));
}

/* x to the y; 0 for an x of 0 or less. */
static float power(float x, float y) { return x > 0.0f ? exp2_(log2_(x) * y) : 0.0f; }

static float root(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

static float absolute(float x) { return x < 0 ? -x : x; }

/* The angle of (x, y), -PI to PI. */
static float angle(float y, float x) {
  const float ax = absolute(x), ay = absolute(y);
  const float high = ax > ay ? ax : ay;
  if (high == 0.0f) return 0.0f;
  const float z = (ax > ay ? ay : ax) / high, q = z * z;
  float a = z * (0.99997726f + q * (-0.33262347f + q * (0.19354346f + q * (-0.11643287f +
                                    q * (0.05265332f + q * -0.01172120f)))));
  if (ay > ax) a = PI / 2 - a;
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
}

static float sine(float x) {
  while (x > PI) x -= 2 * PI;
  while (x < -PI) x += 2 * PI;
  if (x > PI / 2) x = PI - x;
  if (x < -PI / 2) x = -PI - x;
  const float q = x * x;
  return x * (1.0f + q * (-1.0f / 6 + q * (1.0f / 120 + q * (-1.0f / 5040 + q * (1.0f / 362880)))));
}

static float clamp(float x, float low, float high) { return x < low ? low : x > high ? high : x; }

static float smoothstep(float x, float from, float to) {
  const float t = clamp((x - from) / (to - from), 0.0f, 1.0f);
  return t * t * (3.0f - 2.0f * t);
}

/* --- Color: OKLab, lightness 0 to 1, then green to red and blue to yellow. --- */

struct lab {
  float L, a, b;
};

static float linear(float x) {
  return x <= 0.04045f ? x * (1.0f / 12.92f) : power((x + 0.055f) * (1.0f / 1.055f), 2.4f);
}
static float gamma_(float x) {
  x = clamp(x, 0.0f, 1.0f);
  return x <= 0.0031308f ? x * 12.92f : 1.055f * power(x, 1 / 2.4f) - 0.055f;
}

static void to_lab(const float *c, struct lab *out) {
  const float r = c[0], g = c[1], b = c[2];
  const float l = power(0.4122214708f * r + 0.5363325363f * g + 0.0514459929f * b, 1.0f / 3);
  const float m = power(0.2119034982f * r + 0.6806995451f * g + 0.1073969566f * b, 1.0f / 3);
  const float s = power(0.0883024619f * r + 0.2817188376f * g + 0.6299787005f * b, 1.0f / 3);
  out->L = 0.2104542553f * l + 0.793617785f * m - 0.0040720468f * s;
  out->a = 1.9779984951f * l - 2.428592205f * m + 0.4505937099f * s;
  out->b = 0.0259040371f * l + 0.7827717662f * m - 0.808675766f * s;
}

static float cube(float x) { return x * x * x; }

static void unlab(float L, float a, float b, float *out) {
  const float l = cube(L + 0.3963377774f * a + 0.2158037573f * b);
  const float m = cube(L - 0.1055613458f * a - 0.0638541728f * b);
  const float s = cube(L - 0.0894841775f * a - 1.291485548f * b);
  out[0] = 4.0767416621f * l - 3.3077115913f * m + 0.2309699292f * s;
  out[1] = -1.2684380046f * l + 2.6097574011f * m - 0.3413193965f * s;
  out[2] = -0.0041960863f * l - 0.7034186147f * m + 1.707614701f * s;
}

static int on_screen(const float *c) {
  for (u32 k = 0; k < 3; k++)
    if (c[k] < -0.002f || c[k] > 1.002f) return 0;
  return 1;
}

/* Out of the screen's range, a color gives up saturation, never brightness. */
static void to_rgb(const struct lab *c, float *out) {
  float keep = 1.0f;
  for (u32 i = 0; i < 20; i++, keep *= 0.9f) {
    unlab(c->L, c->a * keep, c->b * keep, out);
    if (on_screen(out)) break;
    if (i == 19) unlab(c->L, 0.0f, 0.0f, out);
  }
  for (u32 k = 0; k < 3; k++) out[k] = gamma_(out[k]);
}

/* --- The dyes. --- */

enum { ORIGINAL, WHITE = HUES + 1, BLACK };
_Static_assert(BLACK + 1 == DYE_COUNT, "the dyes");

/* Each hue's angle in OKLab, in degrees (scripts/dyes/color.ts, HUES). */
static const u16 hue_at[HUES] = {27, 55, 88, 140, 195, 258, 305, 350};

static struct lab labs[COLORS]; /* the palette being dyed */
static u16 uses[COLORS];        /* how many of the picture's texels have each color */
static float linear5[32];       /* linear() of each 5-bit shade, worked out once */

/* What a palette says of the piece, before any dye: all of an armor's, a weapon's trim alone. */
struct piece {
  float chroma;         /* its mean */
  float main_x, main_y; /* its main hue, as a direction */
  float stray;          /* how much of a color's distance from that hue it keeps */
  float middle[2];      /* the middle lightness of its trim and its body */
};

static float chroma_of(const struct lab *c) { return root(c->a * c->a + c->b * c->b); }
static int is_body(const u8 *split, u32 i) { return split[i >> 3] >> (i & 7) & 1; }

/* A side's middle lightness, of `order` (the colors from dark to light); deep shadow says little of it. */
static float middle(const u8 *order, const u8 *split, int side) {
  float sum = 0.0f, half = 0.0f;
  for (u32 pass = 0; pass < 2; pass++) {
    sum = 0.0f;
    for (u32 k = 0; k < COLORS; k++) {
      const u32 i = order[k];
      if (is_body(split, i) != side || !uses[i]) continue;
      sum += (float)uses[i] * (0.2f + 0.8f * smoothstep(labs[i].L, 0.13f, 0.3f));
      if (pass && sum >= half) return clamp(labs[i].L, 0.12f, 0.95f);
    }
    half = sum * 0.5f;
    if (half == 0.0f) break;
  }
  return 0.4f;
}

static void measure(const u8 *split, int weapon, struct piece *out) {
  static u8 order[COLORS];
  float n = 0.0f, a = 0.0f, b = 0.0f, chroma = 0.0f;
  for (u32 i = 0; i < COLORS; i++) {
    order[i] = (u8)i;
    if (weapon && is_body(split, i)) continue;
    const float c = chroma_of(&labs[i]), w = (float)uses[i];
    n += w;
    chroma += w * c;
    a += w * c * labs[i].a;
    b += w * c * labs[i].b;
  }
  for (u32 gap = 121; gap; gap /= 3)
    for (u32 i = gap; i < COLORS; i++) {
      const u8 it = order[i];
      u32 k = i;
      for (; k >= gap && labs[order[k - gap]].L > labs[it].L; k -= gap) order[k] = order[k - gap];
      order[k] = it;
    }
  const float length = root(a * a + b * b);
  out->chroma = chroma / (n > 0.0f ? n : 1.0f);
  out->main_x = length > 0.0f ? a / length : 1.0f;
  out->main_y = length > 0.0f ? b / length : 0.0f;
  out->stray = weapon ? 0.15f : 0.4f;
  out->middle[0] = middle(order, split, 0);
  out->middle[1] = middle(order, split, 1);
}

/* White and black: the same piece in more or less light, every shade in its place. */
static float pale(float L, float middle) {
  const float x = (middle > 0.64f ? middle : 0.64f) * root(L / middle);
  return x < 0.8f ? x : 0.8f + 0.17f * (1.0f - exp2_((0.8f - x) * (1.44269504f / 0.17f)));
}
static float deep(float L, float middle) {
  const float x = (middle < 0.25f ? middle : 0.25f) * power(L / middle, 0.85f);
  return x < L ? x : L;
}

/* A color, dyed: scripts/dyes/recolor.ts says why each step. */
static void dye_color(struct lab *c, u32 dye, float middle, const struct piece *p) {
  if (c->L < 0.0f) c->L = 0.0f; /* black, by a rounding */
  if (dye == WHITE) {
    c->L = pale(c->L, middle);
    c->a = c->a * 0.18f + 0.002f;
    c->b = c->b * 0.18f + 0.004f;
    return;
  }
  if (dye == BLACK) {
    c->L = deep(c->L, middle);
    c->a = c->a * 0.15f;
    c->b = c->b * 0.15f - 0.006f;
    return;
  }
  const float chroma = chroma_of(c);
  const float at = clamp(c->L, 0.0f, 0.999f) * (SHADES - 1);
  const u32 low = (u32)(s32)at;
  const float part = at - (float)low;
  const float(*ramp)[2] = THE_DATA->ramps[dye - 1];
  const float strength =
      0.9f * clamp(0.55f + 0.45f * chroma / (p->chroma > 0.02f ? p->chroma : 0.02f), 0.5f, 1.15f);
  const float own_a = (ramp[low][0] * (1.0f - part) + ramp[low + 1][0] * part) * strength;
  const float own_b = (ramp[low][1] * (1.0f - part) + ramp[low + 1][1] * part) * strength;
  /* How far its hue strays from the main one, -PI to PI. */
  const float stray =
      angle(c->b * p->main_x - c->a * p->main_y, c->a * p->main_x + c->b * p->main_y);
  const float turned = (float)hue_at[dye - 1] * (PI / 180) + stray * p->stray;
  const float w = smoothstep(p->chroma, 0.022f, 0.05f);
  c->a = chroma * sine(turned + PI / 2) * w + own_a * (1.0f - w);
  c->b = chroma * sine(turned) * w + own_b * (1.0f - w);
}

/* The split of the model that's DATA.BIN's file `file`, or 0. */
static const u8 *split_of(u32 file) {
  const struct dye_data *d = THE_DATA;
  const u32 last = d->ranges[RANGES - 1].first + d->ranges[RANGES - 1].count;
  const u8 *splits = (const u8 *)(d->splits + ((last + 1) & ~1u));
  for (u32 r = 0; r < RANGES; r++) {
    const u32 model = file - rf_dye_files[r];
    if (model >= d->ranges[r].count) continue;
    const u32 split = d->splits[d->ranges[r].first + model];
    return split == NO_SPLIT ? 0 : splits + split * (COLORS / 8);
  }
  return 0;
}

int rf_dye_palette(u32 file, const u8 *pixels, void *palette, int wide, u32 dye) {
  const u8 *split = split_of(file);
  if (!split) return 0;
  if (linear5[31] == 0.0f)
    for (u32 k = 0; k < 32; k++) linear5[k] = linear((float)k * (1.0f / 31));
  for (u32 i = 0; i < COLORS; i++) uses[i] = 0;
  for (u32 i = 0; i < TEXELS; i++) uses[pixels[i]]++;
  u8 *wide_at = palette;
  u16 *at = palette;
  for (u32 i = 0; i < COLORS; i++) {
    float c[3];
    for (u32 k = 0; k < 3; k++)
      c[k] = wide ? linear((float)wide_at[i * 4 + k] * (1.0f / 255)) : linear5[at[i] >> k * 5 & 31];
    to_lab(c, &labs[i]);
  }
  struct piece p;
  measure(split, file - rf_dye_files[RANGES - 1] < THE_DATA->ranges[RANGES - 1].count, &p);
  for (u32 i = 0; i < COLORS; i++) {
    const int body = is_body(split, i);
    const u32 with = body ? DYE_BODY(dye) : DYE_TRIM(dye);
    if (with == ORIGINAL || !uses[i]) continue;
    float c[3];
    dye_color(&labs[i], with, p.middle[body], &p);
    to_rgb(&labs[i], c);
    if (wide) {
      for (u32 k = 0; k < 3; k++) wide_at[i * 4 + k] = (u8)(s32)(c[k] * 255.0f + 0.5f);
    } else {
      u32 v = at[i] & 0x8000;
      for (u32 k = 0; k < 3; k++) v |= (u32)(s32)(c[k] * 31.0f + 0.5f) << k * 5;
      at[i] = (u16)v;
    }
  }
  return 1;
}

/* --- The hunters' pieces. --- */

#define TMH_MAGIC 0x484d542e /* ".TMH" */
#define TMH_MARK 0xc         /* 0 in every file: where a dyed one is marked */
#define TMH_PIXELS 0x30
#define TMH_FORMAT 0x1038
#define TMH_PALETTE 0x1040
#define TMH_BYTES 0x1240 /* at least: a palette of 16-bit colors */
#define FORMAT_8888 3
#define MOST_ENTRIES 8

/* A mark: this, which of `kept` has the colors the piece came with, and its dye. */
#define MARK 0xd7e00000
#define MARK_MASK 0xfff00000
#define MARK_KEPT(mark) ((mark) >> 8 & 0xff)
#define MARK_DYE(mark) ((mark) & 0xff)

/*
 * The colors each dyed piece came with, to dye it again or put them back
 * without a reload. Loading a character reads the blob anew and empties
 * these, but no dyed piece outlives that for long: quitting to the title
 * releases every slot, as Load Game does its hunters' (EU 0x088C13E8) when it ends,
 * loaded or backed out of, and the village reads each piece from the disc again.
 * Until then Load Game's keep the dyes they have, which are the save's.
 */
#define KEPT (HUNTERS * PIECES)
static struct {
  u32 file;
  u32 palette[COLORS];
} kept[KEPT];

/*
 * Pieces recolored a frame at most, of 24: one takes some 2 ms on a PSP, and
 * the first row of the Wardrobe's dyes changes 6 at once.
 */
#define A_FRAME 2

/* The texture in a loaded piece's package, or 0. */
static u8 *texture(u8 *pac) {
  if (!rf_in_ram_words(pac)) return 0;
  const u32 *head = (const u32 *)pac;
  for (u32 k = 0; k < head[0] && k < MOST_ENTRIES; k++) {
    const u32 at = head[1 + k * 2], size = head[2 + k * 2];
    if ((at & 3) || at >= 0x100000 || size < TMH_BYTES) continue;
    if (!rf_in_ram_words(pac + at + TMH_PALETTE + COLORS * 4)) continue;
    if (*(const u32 *)(pac + at) == TMH_MAGIC) return pac + at;
  }
  return 0;
}

static u8 *slot_texture(u8 *pieces, u32 n, u32 p) {
  const u32 slot = n * 8 + slot_part[p];
  if (pieces[STATES + slot] != LOADED) return 0;
  return texture(*(u8 **)(pieces + DATA + slot * 4));
}

static u32 mark_of(const u8 *tmh) {
  const u32 mark = *(const u32 *)(tmh + TMH_MARK);
  return (mark & MARK_MASK) == MARK && MARK_KEPT(mark) < KEPT ? mark : 0;
}

/* A place in `kept` no loaded piece needs. */
static u32 spare(u8 *pieces) {
  u32 taken = 0;
  for (u32 n = 0; n < HUNTERS; n++)
    for (u32 p = 0; p < PIECES; p++) {
      const u8 *tmh = slot_texture(pieces, n, p);
      const u32 mark = tmh ? mark_of(tmh) : 0;
      if (mark) taken |= 1u << MARK_KEPT(mark);
    }
  u32 k = 0;
  while (k < KEPT - 1 && (taken >> k & 1)) k++;
  return k;
}

static void copy_words(u32 *to, const u32 *from, u32 bytes) {
  for (u32 k = 0; k < bytes / 4; k++) to[k] = from[k];
}

void rf_dyes_frame(void) {
  u8 *pieces = *rf_dye_pieces;
  if (!rf_in_ram_words(pieces)) return;
  /* Made here and copied over at once: the last frame may still be drawn with the palette. */
  static u32 made[COLORS];
  u32 wrote = 0, dyed = 0;
  for (u32 n = 0; n < HUNTERS; n++)
    for (u32 p = 0; p < PIECES; p++) {
      u8 *tmh = slot_texture(pieces, n, p);
      if (!tmh) continue;
      const u32 file = *(const u16 *)(pieces + FILES + (n * 8 + slot_part[p]) * 2);
      const u32 mark = mark_of(tmh);
      struct dyed_piece is;
      u32 dye = 0;
      /* Only the piece the hunter is drawn in: a shop's preview goes in the same slot. */
      if (rf_wardrobe_dyed(n, p, &is)) {
        const u32 first = rf_dye_files[range_of(is.sex, p)];
        if ((file == first + is.models[0] || file == first + is.models[1]) && split_of(file)) dye = is.dye;
      }
      if (dye == (mark ? MARK_DYE(mark) : 0) || (dye && dyed == A_FRAME)) continue;
      const int wide = *(const u32 *)(tmh + TMH_FORMAT) == FORMAT_8888;
      const u32 bytes = wide ? COLORS * 4 : COLORS * 2;
      u32 *palette = (u32 *)(tmh + TMH_PALETTE);
      u32 k = MARK_KEPT(mark);
      if (!mark) {
        k = spare(pieces);
        kept[k].file = file;
        copy_words(kept[k].palette, palette, bytes);
      } else if (kept[k].file != file) {
        continue; /* its colors are gone (a savestate of another build): it stays as it is */
      }
      copy_words(made, kept[k].palette, bytes);
      if (dye) {
        dyed++;
        rf_dye_palette(file, tmh + TMH_PIXELS, made, wide, dye);
      }
      copy_words(palette, made, bytes);
      *(u32 *)(tmh + TMH_MARK) = dye ? MARK | k << 8 | dye : 0;
      wrote = 1;
    }
  if (wrote) sceKernelDcacheWritebackAll();
}
