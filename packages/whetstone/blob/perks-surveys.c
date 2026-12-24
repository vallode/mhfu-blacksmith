/*
 * Guild perks' Surveys (setting guild.perks): the seven area Surveys
 * ("Forest and Hills Survey" ... "Great Forest Survey"), found by name in the
 * chart (`perks-chart.h`).
 *
 * While the Survey of the quest's map is owned and the minimap is drawn (an
 * area Chart or a Map makes it show), each gathering point of the current
 * area is marked on the minimap: hand gathers green, mining orange and bug
 * points yellow, the same 3x3 marks "Nodes on the map" paints into the map
 * textures. A point with no gathers left (`+0x12` 0) is drawn dim; the mark
 * stays where the point is. Day and night share a Survey (map IDs 2/16 and
 * so on), and the Snowy Mountains' peak (23) counts as Snowy Mountains.
 *
 * What it found (EU; JP (FUC) is the same code lower down; every address is
 * found by signature on both, src/patches/perks-surveys.ts):
 * - The quest minimap draws in the HUD's dispatch (EU 0x08842EE8): when
 *   shown, it calls one of two views (EU 0x08842F70, 0x08843A7C). The
 *   normal view (the one all savestates use, HUD +0x576 0) places each
 *   monster's icon from its +0x260/+0x268, its place on the whole map: the
 *   HUD's +0x564/+0x568 scale both axes, the icon landing at
 *   `x0 + world * 152 * scale`, with `x0 = arg + 76 * (1 - zoom)` and the
 *   map's zoom (`packages/mhfu-extract/src/tables/map-layout.ts`'s per-map
 *   zoom, EU 0x08938A7C); the view draws it at 0x08844744.
 * - The gathering points are in their area's own coordinates, the hunter's
 *   +0x200/+0x208. A unit's +0x260 is that plus its area's origin, game_sub's
 *   32-byte entry per stage ID (EU 0x09CDEF40, `f32 x, f32 z` first), which
 *   the view reads for a unit with no place of its own. So the marks add the
 *   origin, then use the monsters' transform.
 * - `get_area_nodes(quest, hunter + 0x29A)` (EU 0x08869570) returns the
 *   current area's 24-byte nodes: x, y, z, radius; table index at +0x10;
 *   gathers at +0x12; kind at +0x14 (0 hand, 3 mine, 4 bug). Lists end at
 *   x == -1.0. The quest is the global at 0x08A62C7C.
 * - The save's +0x6AF10 is the quest's map ID; the HUD's hunter is at
 *   +0x530 and the map draw asks `has_map(_, hunter)` (EU 0x08844654).
 *
 * - The zoomed view (EU 0x08843A7C, HUD +0x576 set; □ toggles it, "Map Zoom
 *   In/Out") places a point at the same map-frame position
 *   `P = 150 * (0.5 * (1 - zoom) + local * scale)`, then shows a window of
 *   30.4 of those round the hunter's: its corner `w` is the hunter's P less
 *   15.2, clamped to 0 and 150 - 30.4, and kept whole (even across, when
 *   HUD +0x578 is set). It draws the window 5 times as large at
 *   `arg - trunc(5 * (w_float - w))` and a point that falls in it at
 *   `that + 152 * (5 * (P - w)) / 150`. Checked against two savestates of
 *   the same spot, one in each view: the hunter's arrow lands where the
 *   formulas put it.
 *
 * Marks appear only while the minimap does, so a Survey without a Chart or
 * a Map changes nothing.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-surveys.ts); 0 means not built. */
__attribute__((weak)) extern const u8 rf_perks_surveys[];       /* 1 when the map code was found */
__attribute__((weak)) extern const u8 rf_perks_surveys_site[];  /* the normal view's call's site */
__attribute__((weak)) extern u8 *const rf_perks_surveys_save[]; /* the global holding the save */
__attribute__((weak)) extern const u8 rf_perks_surveys_zooms[]; /* the f32 map zoom per quest map ID */
__attribute__((weak)) extern const u8 rf_perks_surveys_has_map[]; /* has_map(map, hunter) */
__attribute__((weak)) extern const u8 rf_perks_surveys_nodes[]; /* get_area_nodes(quest, stage) */
__attribute__((weak)) extern u8 *const rf_perks_surveys_quest[]; /* the global holding the quest */
__attribute__((weak)) extern const u8 rf_perks_surveys_origins[]; /* each stage's origin, 32 bytes a stage ID */
/*
 * The dispatch's `lui` of the zoomed view's scale: 1.0, but FUComplete's
 * "Minimap scale" writes 0.75 or 0.5 there, and into the normal view's
 * after it, as it boots. This one is a branch's delay slot, so it reads back
 * as the game's; the normal view's starts a JIT block, where PPSSPP before
 * 2026-10-11 leaves its own word (0x68xxxxxx), a scale of next to nothing.
 */
__attribute__((weak)) extern const u32 rf_perks_surveys_scale[];
#define LUI_V0 0x3c02
extern const u8 rf_perks_charts[]; /* 1 when the Charts' code was found (blob/perks-charts.c) */

/* The HUD's hunter and the two scales the minimap places icons with. */
#define HUD_SCALE_X 0x564
#define HUD_SCALE_Z 0x568
/* The save's quest map ID, and the hunter's stage (area). */
/* A gathering point's place (src/patches/perks-gathering.ts). */
#define NODE_X 0
#define NODE_Z 8
/* A stage's origin on its map: f32 x, z at the start of its 32 bytes. */
#define ORIGIN_BYTES 32
#define ORIGIN_X 0
#define ORIGIN_Z 4
/* How big the map the view draws is, and the marks. */
#define MINIMAP_SIZE 200
#define MARK_SIZE 3

/* The seven charted areas' map IDs, day and night; the peak is Snowy's. */
#define SURVEY_AREAS 7
static const u8 surveys_maps[SURVEY_AREAS][3] = {
    {2, 16, 0xff}, {3, 17, 0xff}, {4, 18, 0xff}, {5, 19, 0xff},
    {6, 20, 0xff}, {11, 21, 23}, {30, 31, 0xff},
};

/* Floats as bits: the blob is soft-float, so the map's arithmetic is in asm. */
#define F32_ONE 0x3f800000u
#define F32_76 0x42980000u
#define F32_150 0x43160000u
#define F32_HALF 0x3f000000u
#define F32_5 0x40a00000u
#define F32_152 0x43180000u
#define F32_HALF_WINDOW 0x41733333u /* 15.2 */
#define F32_WINDOW 0x41f33333u      /* 30.4 */
/* The zoomed view's: the hunter, whose position picks the window, and the
 * HUD's flag that keeps the window's corner even across. */
#define HUNTER_X 0x260
#define HUNTER_Z 0x268
#define HUD_EVEN 0x578
#define MARK_ALPHA 0xff
#define DIM_ALPHA 0x60

/* Single-precision helpers, the game's own FPU (as blob/ratio.c uses). */
static u32 surveys_mul(u32 a, u32 b) {
  register u32 r8 __asm__("$8") = a;
  register u32 r9 __asm__("$9") = b;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\nmtc1 $9,$f1\n"
                   "mul.s $f0,$f0,$f1\nmfc1 $2,$f0\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9)
                   : "memory");
  return r2;
}
static u32 surveys_sub(u32 a, u32 b) {
  register u32 r8 __asm__("$8") = a;
  register u32 r9 __asm__("$9") = b;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\nmtc1 $9,$f1\n"
                   "sub.s $f0,$f0,$f1\nmfc1 $2,$f0\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9)
                   : "memory");
  return r2;
}
static u32 surveys_add(u32 a, u32 b) {
  register u32 r8 __asm__("$8") = a;
  register u32 r9 __asm__("$9") = b;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\nmtc1 $9,$f1\n"
                   "add.s $f0,$f0,$f1\nmfc1 $2,$f0\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9)
                   : "memory");
  return r2;
}
static u32 surveys_div(u32 a, u32 b) {
  register u32 r8 __asm__("$8") = a;
  register u32 r9 __asm__("$9") = b;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\nmtc1 $9,$f1\n"
                   "div.s $f0,$f0,$f1\nmfc1 $2,$f0\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9)
                   : "memory");
  return r2;
}
/* A whole number as a float. */
static u32 surveys_float(s32 a) {
  register s32 r8 __asm__("$8") = a;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\n"
                   "cvt.s.w $f0,$f0\nmfc1 $2,$f0\n.set pop"
                   : "=r"(r2)
                   : "r"(r8)
                   : "memory");
  return r2;
}
/* a < b, as the FPU compares. */
static int surveys_lt(u32 a, u32 b) {
  register u32 r8 __asm__("$8") = a;
  register u32 r9 __asm__("$9") = b;
  register u32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\nmtc1 $9,$f1\n"
                   "li $2,0\nc.lt.s $f0,$f1\nnop\nbc1t 1f\nnop\nb 2f\nnop\n1: li $2,1\n2:\n.set pop"
                   : "=r"(r2)
                   : "r"(r8), "r"(r9)
                   : "memory");
  return (int)r2;
}
static s32 surveys_int(u32 a) {
  register u32 r8 __asm__("$8") = a;
  register s32 r2 __asm__("$2");
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $8,$f0\n"
                   "trunc.w.s $f0,$f0\nmfc1 $2,$f0\n.set pop"
                   : "=r"(r2)
                   : "r"(r8)
                   : "memory");
  return r2;
}

/* An area Survey, by its gate's CT_AREA_* milestone and its name. */
static int surveys_area(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_AREA_FOREST &&
         g->what <= CT_AREA_GREAT_FOREST && ends_with(perks[p].name, " Survey");
}
/* Whether an owned Survey covers this quest map. */
static int surveys_owned_map(u32 map) {
  for (u32 p = 1; p < PERKS; p++) {
    if (!surveys_area(p) || !owned(p)) continue;
    const u8 *ids = surveys_maps[perks[p].gate[0].what - CT_AREA_FOREST];
    if (ids[0] == map || ids[1] == map || ids[2] == map) return 1;
  }
  return 0;
}
/* Whether an owned area Chart shows this map (so the minimap is drawn). */
static int surveys_chart(u32 map) {
  if ((u32)rf_perks_charts != 1) return 0;
  for (u32 p = 1; p < PERKS; p++) {
    const gate_t *g = &perks[p].gate[0];
    if (!owned(p) || g->kind != G_MILESTONE || g->what < CT_AREA_FOREST ||
        g->what > CT_AREA_GREAT_FOREST || !ends_with(perks[p].name, " Chart")) {
      continue;
    }
    const u8 *ids = surveys_maps[g->what - CT_AREA_FOREST];
    if (ids[0] == map || ids[1] == map || ids[2] == map) return 1;
  }
  return 0;
}
/* The game's own Map skill/item check, or 0 when its code wasn't found. */
static int surveys_map_known(u8 *hud, u8 *hunter) {
  if (!(u32)rf_perks_surveys_has_map) return 0;
  return ((u32 (*)(u8 *, u8 *))(void *)rf_perks_surveys_has_map)(hud, hunter) != 0;
}

/* A point's mark: its kind's colour, dim once it has no gathers left. */
static void surveys_mark(u8 *hud, s32 x, s32 y, u32 kind, u32 dim) {
  u32 r, g, b;
  if (kind == NODE_HAND) r = 60, g = 220, b = 90;
  else if (kind == NODE_MINE) r = 255, g = 140, b = 30;
  else if (kind == NODE_BUG) r = 250, g = 220, b = 40;
  else return;
  rf_call9(rf_fill, (u32)hud, (u32)(x - 1), (u32)(y - 1), MARK_SIZE, MARK_SIZE, r, g, b,
           dim ? DIM_ALPHA : MARK_ALPHA);
}

/* A local coordinate's place on the 150-pixel map frame, as the zoomed view works it out. */
static u32 surveys_frame(u32 local, u32 scale, u32 half) {
  return surveys_mul(F32_150, surveys_add(half, surveys_mul(local, scale)));
}
/* The zoomed view's window corner on one axis, from the hunter's place. */
static u32 surveys_window(u32 hunter) {
  if (surveys_lt(hunter, F32_HALF_WINDOW)) return 0;
  if (surveys_lt(hunter, surveys_sub(F32_150, F32_HALF_WINDOW)))
    return surveys_sub(hunter, F32_HALF_WINDOW);
  return surveys_sub(F32_150, F32_WINDOW);
}
/* Where a map-frame place `p` lands in the zoomed view, or -1 outside its window. */
static s32 surveys_zoomed(u32 p, s32 corner, s32 origin) {
  const u32 d = surveys_sub(p, surveys_float(corner));
  if (surveys_lt(d, 0) || surveys_lt(F32_WINDOW, d)) return -1;
  return origin + surveys_int(surveys_div(surveys_mul(F32_152, surveys_mul(F32_5, d)), F32_150));
}

/*
 * The views' float scale. They draw everything that far from their corner,
 * the map and the marks over it.
 */
static u32 surveys_scale(void) {
  const u32 lui = (u32)rf_perks_surveys_scale ? *rf_perks_surveys_scale : 0;
  return lui >> 16 == LUI_V0 ? lui << 16 : F32_ONE;
}
static s32 surveys_scaled(s32 from, s32 p, u32 scale) {
  return from + surveys_int(surveys_mul(surveys_float(p - from), scale));
}

/*
 * The minimap view has drawn: mark the current area's points with the
 * transform it used for the monsters, each point moved by its area's
 * origin. The normal view: x0 + world * 152 * scale; the zoomed one: its
 * window round the hunter.
 */
static void surveys_draw(u8 *hud, u32 ax, u32 ay, int zoomed) {
  if (!(u32)rf_perks_surveys_save || !(u32)rf_perks_surveys_zooms) return;
  u8 *save = *rf_perks_surveys_save;
  u8 *quest = (u32)rf_perks_surveys_quest ? *rf_perks_surveys_quest : 0;
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (!save || !quest || !hunter || !(u32)rf_perks_surveys_nodes) return;
  if (!(u32)rf_perks_surveys_origins) return;
  const u32 map = save[SAVE_MAP];
  if (map >= 32 || !surveys_owned_map(map)) return;
  if (!surveys_chart(map) && !surveys_map_known(hud, hunter)) return;

  const u32 stage = *(u16 *)(hunter + UNIT_AREA);
  u8 *node = ((u8 * (*)(u8 *, u32)) rf_perks_surveys_nodes)(quest, stage);
  if (!node) return;
  /* The area's origin, which puts its points where the map has the hunter and the monsters. */
  const u8 *origin = rf_perks_surveys_origins + stage * ORIGIN_BYTES;
  const u32 origin_x = *(const u32 *)(origin + ORIGIN_X), origin_z = *(const u32 *)(origin + ORIGIN_Z);
  const u32 zoom = ((const u32 *)rf_perks_surveys_zooms)[map];
  const u32 scale = surveys_scale();
  if (zoomed) {
    const u32 half = surveys_mul(F32_HALF, surveys_sub(F32_ONE, zoom));
    const u32 scale_x = *(u32 *)(hud + HUD_SCALE_X), scale_z = *(u32 *)(hud + HUD_SCALE_Z);
    const u32 wx = surveys_window(surveys_frame(*(u32 *)(hunter + HUNTER_X), scale_x, half));
    const u32 wz = surveys_window(surveys_frame(*(u32 *)(hunter + HUNTER_Z), scale_z, half));
    s32 cx = (s16)surveys_int(wx);
    const s32 cz = (s16)surveys_int(wz);
    if (hud[HUD_EVEN]) cx &= ~1;
    const s32 ox = (s32)ax - (s16)surveys_int(surveys_mul(F32_5, surveys_sub(wx, surveys_float(cx))));
    const s32 oy = (s32)ay - (s16)surveys_int(surveys_mul(F32_5, surveys_sub(wz, surveys_float(cz))));
    for (; *(u32 *)node != NODE_END; node += NODE_BYTES) {
      const u32 nx = surveys_add(*(u32 *)(node + NODE_X), origin_x);
      const u32 nz = surveys_add(*(u32 *)(node + NODE_Z), origin_z);
      const s32 px = surveys_zoomed(surveys_frame(nx, scale_x, half), cx, ox);
      const s32 py = surveys_zoomed(surveys_frame(nz, scale_z, half), cz, oy);
      if (px < 0 || py < 0) continue;
      surveys_mark(hud, surveys_scaled(ax, px, scale), surveys_scaled(ay, py, scale),
                   *(u16 *)(node + NODE_KIND), *(u16 *)(node + NODE_COUNT) == 0);
    }
    return;
  }
  const s32 off = surveys_int(surveys_mul(F32_76, surveys_sub(F32_ONE, zoom)));
  const s32 ox = (s32)((ax + (u32)off) & 0xffff);
  const s32 oy = (s32)((ay + (u32)off) & 0xffff);
  const u32 sx = surveys_mul(F32_152, *(u32 *)(hud + HUD_SCALE_X));
  const u32 sz = surveys_mul(F32_152, *(u32 *)(hud + HUD_SCALE_Z));
  for (; *(u32 *)node != NODE_END; node += NODE_BYTES) {
    const s32 px = ox + surveys_int(surveys_mul(surveys_add(*(u32 *)(node + NODE_X), origin_x), sx));
    const s32 py = oy + surveys_int(surveys_mul(surveys_add(*(u32 *)(node + NODE_Z), origin_z), sz));
    if (px < (s32)ax || px >= (s32)ax + MINIMAP_SIZE) continue;
    if (py < (s32)ay || py >= (s32)ay + MINIMAP_SIZE) continue;
    surveys_mark(hud, surveys_scaled(ax, px, scale), surveys_scaled(ay, py, scale),
                 *(u16 *)(node + NODE_KIND), *(u16 *)(node + NODE_COUNT) == 0);
  }
}

/* The game's view with its float scale, which the hook would lose. */
static void surveys_view(const struct rf_menu *m, u32 a0, u32 scale) {
  register u32 r4 __asm__("$4") = a0;
  register u32 r5 __asm__("$5") = m->args[1];
  register u32 r6 __asm__("$6") = m->args[2];
  register u32 r7 __asm__("$7") = m->args[3];
  register u32 r8 __asm__("$8") = m->more[0];
  register u32 r9 __asm__("$9") = m->more[1];
  register u32 r10 __asm__("$10") = m->more[2];
  register u32 r11 __asm__("$11") = m->more[3];
  register u32 r24 __asm__("$24") = scale;
  register u32 r25 __asm__("$25") = (u32)m->game;
  /* As rf_call8 (blob/rf.h), with the scale in $f12: the callee may change every caller-saved register. */
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $24,$f12\njalr $25\nnop\n"
                   ".set pop"
                   : "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r9), "+r"(r10),
                     "+r"(r11), "+r"(r24), "+r"(r25)
                   :
                   : "$1", "$2", "$3", "$12", "$13", "$14", "$15", "$31", "hi", "lo", "memory");
}

/* The minimap views' calls (the normal one, then the zoomed one): run the
 * view, then draw the marks over its map. */
#define SURVEYS_CALLS 2
static int surveys_call(struct rf_menu *m) {
  if ((u32)rf_perks_surveys != 1) return 0;
  const u32 site = (u32)rf_perks_surveys_site;
  if (site == 0xffff || m->site < site || m->site - site >= SURVEYS_CALLS) return 0;
  u8 *hud = (u8 *)m->args[0];
  surveys_view(m, (u32)hud, surveys_scale());
  if (hud) surveys_draw(hud, m->args[1], m->args[2], m->site != site);
  m->handled = 1;
  m->result = 0;
  return 1;
}

/* The area Surveys, while this disc's map code was found. */
static int surveys_built(u32 p) { return (u32)rf_perks_surveys == 1 && surveys_area(p); }
