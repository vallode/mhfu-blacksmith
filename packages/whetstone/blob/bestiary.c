/*
 * The Bestiary (setting monsterList.bestiary): the game's Monster List
 * (START, Reference, Monster List), gutted and made a monster book, in a
 * quest as in the village. It's drawn full screen over the menu: the
 * families and their monsters in MHFU's notched window frame on the left
 * (falling back to a leather panel if rf_window isn't linked), and on the
 * right a Guild Hall folio page on native 0x8001 quest parchment (falling
 * back to a flat stack of pages if HUD sprites aren't linked):
 *
 * - Overview: its name and family, the game's own description, its large
 *   stylized monster icon (36x36 cell of texture 0x8002 set 11 framed on
 *   0x8001 dark hide), how many the hunter slew and captured (the save's
 *   counts) beside the Guild Card's crowns for its group (the HUD's gold
 *   and silver crowns, with the gold one smaller for a mini), what it's weak
 *   to (native 0x8001 gold stars), and its weak spot.
 * - Hitzones: a cutaway of the monster seen side on, each part coloured by
 *   how well the chosen kind of damage goes in (cut, impact, shot or an
 *   element), and the table of every part's values.
 * - Status: its poison, paralysis, sleep and KO tolerances with native
 *   0x8001 status icons and visual tolerance bars, and base HP.
 *
 * Up and down pick a monster, left and right jump a family, L and R turn the
 * page, △ and □ change the kind of damage the cutaway shows. ○ goes back to
 * Reference and START closes the menu: the game's Reference does both
 * before it runs the list, as it did for its own.
 *
 * It runs on hook 8's calls of the list's run and draw (rf_bestiary_site:
 * Reference's `run(menu, buttons)` and `draw(menu)` of it), in place of the
 * game's. The table (rf_bestiary) is built per disc by
 * src/patches/bestiary.ts: hitzones and tolerances from the disc's
 * game_task (only in memory during a quest), names, descriptions and
 * stylized monster icon UVs from the disc, and the cutaways from
 * src/bestiary-art.ts. The list is in memory; each monster's page stays on
 * the disc and is read as it's shown (disc-page.h). Cut, impact and shot show as icons
 * (bestiary-icons.h). The HUD's draw list takes about 3,600 fills a frame;
 * this stays well below 2,500 on every page.
 */
/* @small: a screen of its own */
#include "rf.h"
#include "book.h"
#include "bestiary-icons.h"
#include "disc-page.h"

/* Found per disc (src/patches/menu.ts, src/patches/bestiary.ts). */
/* Weak: left out on a disc whose crown code isn't found (src/patches/monster-hp.ts), and then no crowns show. */
__attribute__((weak)) extern const u8 rf_crowns[];              /* the Guild Card's crown table */
__attribute__((weak)) extern const u8 *const rf_crown_groups[]; /* by emID: its group's emIDs */
/* Built per disc (src/patches/bestiary.ts). */
extern const u8 rf_bestiary[];       /* the list */
extern const u8 rf_bestiary_pages[]; /* where the monsters' pages start in the blob's file (disc-page.h) */
/* Hook 8's site for the list's run call; its draw call's follows. */
extern const u8 rf_bestiary_site[];

/* --- The table: monster, entry, part and header must match src/patches/bestiary.ts. --- */
#define FAMILIES 8
#define ZONE_ROWS 8
#define MAX_PARTS 8
#define COLUMNS 9 /* cut, impact, shot, fire, water, ice, thunder, dragon, KO */
struct part {
  u32 name;
  u8 row, table, values[COLUMNS], pad;
};
/* A monster in the index, which is in memory: what the list needs, and where its page is. */
struct monster {
  u32 name;        /* from the table's start */
  u32 page, check; /* `page` from rf_bestiary_pages */
  u16 bytes;
  u8 family;
  u8 book[2]; /* the Info books that unlock it: item ID - 830 (Lynian Info is 1), 0 for none; either opens it */
  u8 pad[3];
};
/* Its page, read from the disc as it's shown: this, then its text and cutaway. */
struct entry {
  u32 desc, art; /* offsets from the page's start, as a part's name; desc 0 for none */
  u8 em, parts, rows, pad;
  u16 hp;
  u16 status[4][3]; /* poison, paralysis, sleep, KO: initial, increase, duration (poison: damage) */
  u8 zone[ZONE_ROWS][COLUMNS];
  u8 icon_u, icon_v, icon_has, pad2[3]; /* stylized 36x36 monster icon cell on texture 0x8002 set 11 */
  struct part part[MAX_PARTS];
};
_Static_assert(sizeof(struct part) == 16, "part");
_Static_assert(sizeof(struct monster) == 20, "monster");
_Static_assert(sizeof(struct entry) == 244, "entry");
struct header {
  u16 count, families;
  u32 family_name[FAMILIES];
};
#define ART_W 104
#define ART_H 44
#define ART_BODY 15
#define ART_EDGE 0x10
#define IMMUNE 0xffff

/*
 * The save's item flags: a bit per item ID (u32s from here), set when the
 * game's shops hand over an Info book (831 to 859), as the Info items' own
 * bookshelf pages read it (lobby_task.ovl).
 */
#define SAVE_ITEM_FLAGS 0x6ac54
#define BOOK_FIRST 830

static u8 *save;
static const struct header *table(void) { return (const struct header *)rf_bestiary; }
static const struct monster *monster(u32 k) {
  return (const struct monster *)(rf_bestiary + sizeof(struct header)) + k;
}
static const char *str(u32 offset) { return (const char *)rf_bestiary + offset; }
static const char *in_page(const struct entry *e, u32 offset) { return (const char *)e + offset; }

/* --- The book's state. --- */
#define MAX_MONSTERS 96
static u8 order[MAX_MONSTERS]; /* entries by family, in the table's order within one */
static u8 family_start[FAMILIES + 1];
static u32 total;
static u32 cursor; /* into order */
static u32 page;   /* PAGE_* */
static u32 kind;   /* the damage the cutaway shows: into KINDS */
static u32 top;    /* the list's first row shown */
#define PAGE_OVERVIEW 0
#define PAGE_HITZONES 1
#define PAGE_STATUS 2
#define PAGES 3

/* The kinds the cutaway shows, by their column, in the game's order of elements. */
static const u8 kinds[] = {0, 1, 2, 3, 4, 6, 5, 7};
static const char *const kind_names[] = {"Cut", "Impact", "Shot", "Fire", "Water", "Thunder", "Ice", "Dragon"};
#define KINDS 8

/* Whether the hunter has bought a book for entry `k`; a monster without one is always known. */
static u32 known(u32 k) {
  const struct monster *e = monster(k);
  if (!e->book[0] && !e->book[1]) return 1;
  for (u32 i = 0; i < 2; i++) {
    const u32 id = e->book[i] + BOOK_FIRST;
    if (e->book[i] && ((*(const u32 *)(save + SAVE_ITEM_FLAGS + (id >> 5) * 4) >> (id & 31)) & 1)) return 1;
  }
  return 0;
}
static u32 visible(u32 at) { return known(order[at]); }

static void sort(void) {
  const struct header *h = table();
  const u32 count = h->count < MAX_MONSTERS ? h->count : MAX_MONSTERS;
  total = 0;
  for (u32 f = 0; f < FAMILIES; f++) {
    family_start[f] = (u8)total;
    for (u32 k = 0; k < count; k++) {
      if (monster(k)->family == f) order[total++] = (u8)k;
    }
  }
  family_start[FAMILIES] = (u8)total;
}
static u32 family_of(u32 at) {
  u32 f = 0;
  while (f + 1 < FAMILIES && at >= family_start[f + 1]) f++;
  return f;
}

/* The cursor moves to the nearest monster that's known, `dir` steps at a time (wrapping), or stays if none is. */
static void step(s32 dir) {
  u32 at = cursor;
  for (u32 n = 0; n < total; n++) {
    at = dir > 0 ? (at + 1 < total ? at + 1 : 0) : (at ? at - 1 : total - 1);
    if (visible(at)) {
      cursor = at;
      return;
    }
  }
}
/* Keeps the cursor on a known monster (the save changes between visits). */
static void settle(void) {
  if (total && !visible(cursor)) step(1);
}

static void run(u32 b) {
  if (!total) return;
  settle();
  if (b & RF_BUTTON_UP) step(-1);
  if (b & RF_BUTTON_DOWN) step(1);
  if (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    /* The next (or previous) family with a known monster, at its first. */
    u32 f = family_of(cursor);
    for (u32 n = 0; n < FAMILIES; n++) {
      f = (b & RF_BUTTON_RIGHT) ? (f + 1) % FAMILIES : (f + FAMILIES - 1) % FAMILIES;
      u32 first = family_start[f];
      while (first < family_start[f + 1] && !visible(first)) first++;
      if (first < family_start[f + 1]) {
        cursor = first;
        break;
      }
    }
  }
  if (b & RF_BUTTON_L) page = (page + PAGES - 1) % PAGES;
  if (b & RF_BUTTON_R) page = (page + 1) % PAGES;
  if (b & RF_BUTTON_TRIANGLE) kind = (kind + 1) % KINDS;
  if (b & RF_BUTTON_SQUARE) kind = (kind + KINDS - 1) % KINDS;
}

/* --- Drawing. --- */
/* A colour times n/8. */
static u32 shade(u32 rgb, u32 n) {
  return ((((rgb >> 16) & 0xff) * n / 8) << 16) | ((((rgb >> 8) & 0xff) * n / 8) << 8) |
         ((rgb & 0xff) * n / 8);
}
/* n right-aligned in `width` columns. */
static void number_in(u32 n, u32 width) {
  u32 digits = 1;
  for (u32 v = n; v >= 10; v /= 10) digits++;
  while (digits++ < width) put(" ");
  number(n);
}

/* The icon of a physical damage column (cut, impact, shot), its top left at (x, y). */
static void icon(u32 column, s32 x, s32 y, u32 alpha) {
  for (u32 k = icon_starts[column]; k < icon_starts[column + 1]; k++) {
    const struct icon_rect *q = &icon_rects[k];
    fill(x + q->x, y + q->y, q->w, q->h, q->rgb, alpha);
  }
}

#define MON_ICON_TEX 0x8002
static const rf_sprite spr_poison __attribute__((aligned(4))) = {216, 37, 12, 13, HUD_TEX, 0};
static const rf_sprite spr_para __attribute__((aligned(4))) = {204, 20, 12, 15, HUD_TEX, 0};
static const rf_sprite spr_sleep __attribute__((aligned(4))) = {192, 20, 12, 15, HUD_TEX, 0};
static const rf_sprite spr_ko __attribute__((aligned(4))) = {228, 37, 12, 14, HUD_TEX, 0};
static rf_sprite spr_monster __attribute__((aligned(4))) = {0, 0, 36, 36, MON_ICON_TEX, 11};

/*
 * A crown not yet won: its silhouette in dark ink, w×h (16×12 for the big
 * crown, 12×9 for the mini): three points over a body and a band.
 */
static void crown_shadow(s32 x, s32 y, s32 w, s32 h) {
  static const u8 parts[][4] = {
      /* x, y, w, h on a 16×12 crown */
      {1, 1, 3, 4}, {7, 0, 2, 5}, {12, 1, 3, 4}, {2, 4, 12, 4}, {1, 8, 14, 3},
  };
  for (u32 k = 0; k < sizeof parts / sizeof parts[0]; k++) {
    const u8 *p = parts[k];
    const s32 px = x + p[0] * w / 16, py = y + p[1] * h / 12;
    const s32 pw = (p[0] + p[2]) * w / 16 - p[0] * w / 16, ph = (p[1] + p[3]) * h / 12 - p[1] * h / 12;
    fill(px, py, pw, ph, 0x3b2c1e, 0xb0);
  }
}

/*
 * The Guild Card's crowns for em's group, as the card gives them: its
 * largest record across the group against the gold and silver thresholds,
 * its smallest against the mini one. *big is GOLD_CROWN_SPRITE,
 * SILVER_CROWN_SPRITE or 0, *mini 1 for a mini crown. Returns 0 if the group
 * has no crowns (or the table isn't linked).
 */
static u32 crowns(u32 em, u32 *big, u32 *mini) {
  *big = *mini = 0;
  if (!rf_crowns || !rf_crown_groups || !save) return 0;
  for (u32 i = 0; i < CROWN_ENTRIES; i++) {
    const u8 *c = rf_crowns + i * CROWN_BYTES;
    const s32 silver = *(const s16 *)(c + CROWN_SILVER), gold = *(const s16 *)(c + CROWN_GOLD),
              small = *(const s16 *)(c + CROWN_MINI);
    if (!silver && !gold && !small) continue;
    const u8 *group = rf_crown_groups[c[CROWN_GROUP]];
    if (!group) continue;
    u32 member = 0;
    for (u32 k = 0; k < EM_SPECIES && group[k] != CROWN_GROUP_END; k++) member |= group[k] == em;
    if (!member) continue;
    s32 largest = 0, smallest = 0;
    for (u32 k = 0; k < EM_SPECIES && group[k] != CROWN_GROUP_END; k++) {
      const s32 l = *(const u16 *)(save + SAVE_LARGEST + group[k] * 2);
      const s32 s = *(const u16 *)(save + SAVE_SMALLEST + group[k] * 2);
      if (l > largest) largest = l;
      if (s && (!smallest || s < smallest)) smallest = s;
    }
    if (largest && largest >= gold) *big = GOLD_CROWN_SPRITE;
    else if (largest && largest >= silver) *big = SILVER_CROWN_SPRITE;
    *mini = smallest && smallest <= small;
    return 1;
  }
  return 0;
}

/* --- The list: MHFU's notched rf_window frame (fallback to leather without rf_window). --- */
static void draw_list(void) {
  draw_panel("Bestiary");

  /* Rows: each family's name, and the cursor's family's monsters under it. */
  const u32 open = family_of(cursor);
  u32 rows = 0, at = 0;
  for (u32 f = 0; f < FAMILIES; f++) {
    if (family_start[f + 1] == family_start[f]) continue;
    rows++;
    if (f == open) {
      at = rows + (cursor - family_start[f]);
      rows += family_start[f + 1] - family_start[f];
    }
  }
  /* Scroll so the cursor's row shows, with its family's name above it when it can. */
  if (at < top + 1) top = at > 1 ? at - 1 : 0;
  if (at >= top + LIST_ROWS) top = at - LIST_ROWS + 1;
  if (rows <= LIST_ROWS) top = 0;
  u32 row = 0;
  for (u32 f = 0; f < FAMILIES; f++) {
    if (family_start[f + 1] == family_start[f]) continue;
    if (row >= top && row < top + LIST_ROWS) {
      const s32 y = LIST_TOP + (s32)(row - top) * LIST_ROW;
      put(f == open ? "- " : "+ ");
      put(str(table()->family_name[f]));
      print(LIST_X + 10, y, f == open ? PEACH : TAUPE);
    }
    row++;
    if (f != open) continue;
    for (u32 k = family_start[f]; k < family_start[f + 1]; k++, row++) {
      if (row < top || row >= top + LIST_ROWS) continue;
      const s32 y = LIST_TOP + (s32)(row - top) * LIST_ROW;
      if (k == cursor) {
        draw_chosen(y);
      }
      if (visible(k)) {
        put(str(monster(order[k])->name));
        print(LIST_X + 20, y, k == cursor ? YELLOW : WHITE);
      } else {
        put("???");
        print(LIST_X + 20, y, k == cursor ? WHITE : GREY); /* grey can't be read on the bar */
      }
    }
  }
  draw_more(LIST_TOP, LIST_ROWS, top > 0, top + LIST_ROWS < rows);
}

static const char *const page_names[PAGES] = {"Overview", "Hitzones", "Status"};
/* How well damage of a column goes in at value v: 0 (barely) to 4 (a weak spot). */
static u32 tier(u32 column, u32 v) {
  static const u8 physical[4] = {20, 30, 40, 50}, element[4] = {10, 15, 20, 30};
  const u8 *t = column < 3 ? physical : element;
  u32 n = 0;
  while (n < 4 && v >= t[n]) n++;
  return n;
}
static const u32 tiers[5] = {0x6c7078, 0xa8a088, 0xe0b440, 0xe07020, 0xc02418};
#define BODY_COLOUR 0x8c7c64

/* The cutaway: the monster's cells, each its row's tier for the kind of damage chosen. */
#define CELL 2
static void cutaway(const struct entry *e, s32 x0, s32 y0) {
  const u8 *art = (const u8 *)e + e->art;
  const u32 column = kinds[kind];
  for (u32 y = 0; y < ART_H; y++) {
    const u32 runs = *art++;
    for (u32 k = 0; k < runs; k++, art += 3) {
      const u32 cell = art[2], row = cell & 15;
      u32 rgb = row < e->rows && row < ZONE_ROWS ? tiers[tier(column, e->zone[row][column])]
                                                 : BODY_COLOUR;
      if (cell & ART_EDGE) rgb = shade(rgb, 5);
      box(x0 + art[0] * CELL, y0 + (s32)y * CELL, art[1] * CELL, CELL, rgb);
    }
  }
}

/*
 * A star per tier above 1, for the overview's weaknesses: the named part that
 * takes it best. Not every zone row: the Hermitaurs' and Ceanataurs' tables
 * end in a row of 100s that no part is, which gave every element 3 stars.
 */
static u32 stars(const struct entry *e, u32 column) {
  u32 best = 0;
  for (u32 p = 0; p < e->parts && p < MAX_PARTS; p++) {
    if (e->part[p].values[column] > best) best = e->part[p].values[column];
  }
  const u32 t = tier(column, best);
  return t > 1 ? t - 1 : 0;
}

static void draw_overview(const struct monster *m, const struct entry *e) {
  const int spr = has_sprites();
  const u32 title_c = spr ? YELLOW : CRIMSON;
  const u32 body_c = spr ? WHITE : INK;
  const u32 label_c = spr ? PEACH : TAUPE;
  const u32 dim_c = spr ? TAUPE : GREY;
  const char *c_body = spr ? C_WHITE : C_INK;
  const char *c_label = spr ? C_PEACH : C_TAUPE;

  s32 y = PAGE_Y + 24;
  put(str(m->name));
  print_shadow_in(PAGE_IN, y, title_c, LARGE);
  const char *family = str(table()->family_name[m->family]);
  put(family);
  print_shadow(PAGE_X + PAGE_W - 10 - (s32)rf_columns(family) * COL, y + 2, label_c);
  y += 20;
  /* The game's description, a line at a time. */
  if (e->desc) {
    const char *s = in_page(e, e->desc);
    while (*s) {
      while (*s && *s != '\n' && used < sizeof line - 1) line[used++] = *s++;
      line[used] = 0;
      if (*s == '\n') s++;
      print_shadow(PAGE_IN, y, body_c);
      y += 14;
    }
  } else {
    put("The Guild has no notes on it.");
    print_shadow(PAGE_IN, y, dim_c);
    y += 14;
  }

  /* Large stylized monster sprite (0x8002 set 11) framed on MHFU's dark hide plaque. */
  const s32 stats_y = PAGE_Y + PAGE_H - 72;
  const s32 avail = stats_y - 6 - y;
  if (spr && e->icon_has && avail >= 40) {
    const s32 sz = avail >= 66 ? 54 : avail >= 56 ? 48 : avail - 10;
    const s32 pw = sz + 26, ph = sz + 10;
    const s32 px = PAGE_X + (PAGE_W - pw) / 2;
    const s32 py = y + (avail - ph) / 2;
    hud_sprite(px, py, pw, ph, &spr_hide);
    frame(px, py, pw, ph, 1, 0x3b2c1e);
    spr_monster.u = (s16)e->icon_u;
    spr_monster.v = (s16)e->icon_v;
    hud_sprite(px + (pw - sz) / 2, py + (ph - sz) / 2, sz, sz, &spr_monster);
  }

  y = stats_y;
  fill(PAGE_IN, y - 4, PAGE_W - 20, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
  /* Hunts: the save's counts for this monster. */
  const u32 slain = save ? *(const u16 *)(save + SAVE_SLAIN + e->em * 2) : 0;
  const u32 captured = save ? *(const u16 *)(save + SAVE_CAPTURED + e->em * 2) : 0;
  put("Slain ");
  put(c_body);
  number(slain);
  put(c_label);
  put("   Captured ");
  put(c_body);
  number(captured);
  print_shadow(PAGE_IN, y, label_c);
  /*
   * At the line's end, its crowns: gold or silver for the largest, the gold
   * one smaller for the mini; a dark silhouette for each not yet won.
   */
  u32 big, mini;
  if (spr && crowns(e->em, &big, &mini)) {
    const s32 mx = PAGE_X + PAGE_W - 10 - 12, bx = mx - 4 - 16;
    if (big) hud_sprite_at(bx, y - 1, 16, 12, big);
    else crown_shadow(bx, y - 1, 16, 12);
    if (mini) hud_sprite_at(mx, y + 1, 12, 9, GOLD_CROWN_SPRITE);
    else crown_shadow(mx, y + 1, 12, 9);
  }
  /* Weak to: the elements' stars, from the part each goes in best. */
  y += 16;
  put("Weak to");
  print_shadow(PAGE_IN, y, label_c);
  static const char *const short_names[5] = {"Fire", "Water", "Thunder", "Ice", "Dragon"};
  for (u32 k = 0; k < 5; k++) {
    const u32 column = kinds[3 + k], n = stars(e, column);
    const s32 x = PAGE_IN + 56 + (s32)(k % 3) * 76, sy = y + (s32)(k / 3) * 14;
    put(short_names[k]);
    print_shadow(x, sy, n ? body_c : dim_c);
    const s32 sx = x + (s32)rf_columns(short_names[k]) * COL + 4;
    for (u32 j = 0; j < 3; j++) {
      if (spr) {
        if (j < n) hud_sprite(sx + (s32)j * 9, sy + 1, 8, 9, &spr_star);
        else fill(sx + (s32)j * 9 + 2, sy + 4, 4, 4, 0x3b2c1e, 0x60);
      } else {
        const u32 rgb = j < n ? 0xc02418 : 0xc8b490;
        box(sx + (s32)j * 7 + 1, sy + 2, 2, 8, rgb);
        box(sx + (s32)j * 7, sy + 4, 4, 4, rgb);
      }
    }
  }
  /* Its weak spot: the part cut goes in best. */
  y += 28;
  u32 best = 0;
  for (u32 p = 1; p < e->parts; p++) {
    if (e->part[p].values[0] > e->part[best].values[0]) best = p;
  }
  if (e->parts) {
    const char *weak_label = "Weak spot ";
    put(weak_label);
    put(c_body);
    put(in_page(e, e->part[best].name));
    print_shadow(PAGE_IN, y, label_c);
    /* After the name, the cut icon and the value. */
    const s32 x = PAGE_IN + ((s32)rf_columns(weak_label) + (s32)rf_columns(in_page(e, e->part[best].name))) * COL + 6;
    icon(0, x, y - 2, 0xff);
    number(e->part[best].values[0]);
    print_shadow(x + ICON_SIZE + 4, y, spr ? YELLOW : INK);
  }
}

/* The table's columns left to right: physical, the elements in the game's order, KO. */
static const u8 shown[COLUMNS] = {0, 1, 2, 3, 4, 6, 5, 7, 8};
static const char *const column_heads[COLUMNS] = {"", "", "", " Fir", " Wtr",
                                                  " Ice", " Thn", " Drg", "  KO"};
#define PHYSICAL 3 /* cut, impact and shot: the first columns, headed by icons */
#define NAME_COLUMNS 11
static void draw_hitzones(const struct entry *e) {
  const int spr = has_sprites();
  const u32 column = kinds[kind];
  /* The cutaway, framed, centred under the tabs. */
  const s32 ax = PAGE_X + (PAGE_W - ART_W * CELL) / 2, ay = PAGE_Y + 25;
  if (spr) {
    fill(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, 0x1c1610, 0x88);
    frame(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, 1, 0x4a3824);
  } else {
    box(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, BAND);
    frame(ax - 4, ay - 3, ART_W * CELL + 8, ART_H * CELL + 6, 1, 0xc4ac80);
  }
  cutaway(e, ax, ay);
  /* Under it, the kind of damage shown (△ changes it) and the key, tough to weak. */
  const s32 ky = ay + ART_H * CELL + 4;
  const u32 kind_c = spr ? YELLOW : CRIMSON;
  const u32 label_c = spr ? PEACH : TAUPE;
  put("~B02");
  print(PAGE_IN, ky, kind_c);
  if (column < PHYSICAL) {
    icon(column, PAGE_IN + 16, ky - 2, 0xff);
    put(kind_names[kind]);
    print_shadow(PAGE_IN + 35, ky, kind_c);
  } else {
    put(kind_names[kind]);
    print_shadow(PAGE_IN + 16, ky, kind_c);
  }
  put("Tough");
  print_shadow(PAGE_IN + 96, ky, label_c);
  for (u32 t = 0; t < 5; t++) box(PAGE_IN + 130 + (s32)t * 13, ky + 2, 11, 8, tiers[t]);
  put("Weak");
  print_shadow(PAGE_IN + 198, ky, label_c);

  /*
   * The table: a part a row, one line each, its values in columns of 4, the chosen kind's in
   * yellow/crimson (its head) and coloured by tier (its values).
   */
  s32 y = ky + 14;
  put("Part       ");
  for (u32 c = 0; c < COLUMNS; c++) {
    if (c < PHYSICAL) {
      put("    ");
      continue;
    }
    if (shown[c] == column) put(spr ? C_YELLOW : C_CRIMSON);
    put(column_heads[shown[c]]);
    if (shown[c] == column) put(spr ? C_PEACH : C_TAUPE);
  }
  print_shadow(PAGE_IN, y + 2, label_c);
  for (u32 c = 0; c < PHYSICAL; c++) {
    /* Over its values' right end; the chosen kind's on a tab. */
    const s32 x = PAGE_IN + (NAME_COLUMNS + 4 * (s32)c + 4) * COL - ICON_SIZE;
    if (shown[c] == column) {
      fill(x - 2, y - 1, ICON_SIZE + 4, ICON_SIZE + 1, spr ? 0x261a10 : TAB, spr ? 0xa0 : 0xff);
      box(x - 2, y + ICON_SIZE - 1, ICON_SIZE + 4, 1, spr ? 0xf0d040 : 0xc02418);
    }
    icon(shown[c], x, y - 1, 0xff);
  }
  y += 16;
  for (u32 p = 0; p < e->parts; p++, y += 13) {
    if (p & 1) fill(PAGE_IN - 2, y - 1, PAGE_W - 16, 13, spr ? 0x18120c : BAND, spr ? 0x48 : 0xff);
    const struct part *part = &e->part[p];
    const char *name = in_page(e, part->name);
    u32 cols = 0;
    while (*name) {
      u32 step = rf_utf8_step(name);
      const u32 w = rf_utf8_col(name);
      if (cols + w > NAME_COLUMNS) break;
      while (step--) line[used++] = *name++;
      cols += w;
    }
    while (cols++ < NAME_COLUMNS) line[used++] = ' ';
    line[used] = 0;
    for (u32 c = 0; c < COLUMNS; c++) {
      const u32 col = shown[c], v = part->values[col];
      if (col == column) {
        const u32 t = tier(col, v);
        if (spr) put(t >= 4 ? C_RED : t >= 3 ? C_YELLOW : t >= 2 ? C_WHITE : C_TAUPE);
        else put(t >= 4 ? C_RED : t >= 3 ? C_CRIMSON : t >= 2 ? C_INK : C_TAUPE);
        number_in(v, 4);
        if (c + 1 < COLUMNS) put(spr ? C_WHITE : C_INK);
      } else {
        number_in(v, 4);
      }
    }
    print_shadow(PAGE_IN, y, spr ? WHITE : INK);
  }
}

static void seconds(u32 frames) {
  number(frames / 30);
  if (frames % 30) {
    put(".");
    number(frames % 30 * 10 / 30);
  }
  put("s");
}

static void draw_status(const struct entry *e) {
  const int spr = has_sprites();
  const u32 body_c = spr ? WHITE : INK;
  const u32 label_c = spr ? PEACH : TAUPE;
  const u32 head_c = spr ? YELLOW : CRIMSON;
  const u32 dim_c = spr ? TAUPE : GREY;
  static const char *const names[4] = {"Poison", "Paralysis", "Sleep", "KO"};
  static const rf_sprite *const status_spr[4] = {&spr_poison, &spr_para, &spr_sleep, &spr_ko};
  s32 y = PAGE_Y + 26;
  put("The build-up that sets each one off, and\nhow much more it takes each time after.");
  print_shadow(PAGE_IN, y, body_c);
  y += 34;
  const s32 col_off = spr ? 20 : 0;
  put("            First   More  Lasts");
  print_shadow(PAGE_IN + col_off, y, label_c);
  y += 15;
  const s32 row_h = spr ? 25 : 17;
  for (u32 k = 0; k < 4; k++, y += row_h) {
    if (k & 1) fill(PAGE_IN - 2, y - 2, PAGE_W - 16, row_h - 1, spr ? 0x18120c : BAND, spr ? 0x48 : 0xff);
    const u16 *s = e->status[k];
    if (spr) hud_sprite(PAGE_IN + 2, y, status_spr[k]->w, status_spr[k]->h, status_spr[k]);
    put(names[k]);
    print_shadow(PAGE_IN + col_off, y, head_c);
    if (s[0] == IMMUNE) {
      put("Immune");
      print_shadow(PAGE_IN + col_off + 12 * COL, y, dim_c);
      continue;
    }
    number_in(s[0], 5);
    put("    +");
    number(s[1]);
    while (used < 14) put(" ");
    if (k == 0) {
      number(s[2]);
      put(" dmg");
    } else {
      seconds(s[2]);
    }
    print_shadow(PAGE_IN + col_off + 12 * COL, y, body_c);
    /* Visual vulnerability bar: shorter initial threshold = easier to trigger = longer bar. */
    if (spr) {
      const s32 bx = PAGE_IN + col_off + 12 * COL, by = y + 14, bw = 120;
      fill(bx, by, bw, 4, 0x1a140e, 0x90);
      u32 w = s[0] <= 100 ? (u32)bw : s[0] >= 400 ? 18 : (u32)((400 - s[0]) * (bw - 18) / 300 + 18);
      const u32 bar_rgb = s[0] <= 150 ? 0x58c850 : s[0] <= 220 ? 0xe8b438 : 0xd84838;
      fill(bx + 1, by + 1, (s32)w - 2, 2, bar_rgb, 0xf0);
    }
  }
  y += 6;
  fill(PAGE_IN, y, PAGE_W - 20, 1, spr ? 0x3b2c1e : PAPER_EDGE, spr ? 0x90 : 0xff);
  y += 8;
  put("Base HP ");
  put(spr ? C_WHITE : C_INK);
  number(e->hp);
  print_shadow(PAGE_IN, y, label_c);
}

static void draw(u8 *q) {
  if (!book_open(q)) return;
  draw_list();
  draw_stack();
  draw_tabs(page_names, PAGES, page, PAGE_X + 34, 22);
  settle();
  if (total && !visible(cursor)) {
    const u32 note_c = has_sprites() ? WHITE : GREY;
    put("Buy monster Info books in the village");
    print_shadow(PAGE_IN, 40, note_c);
    put("to fill the Bestiary.");
    print_shadow(PAGE_IN, 54, note_c);
  } else if (total) {
    const struct monster *m = monster(order[cursor]);
    const struct entry *e =
        (const struct entry *)rf_disc_page((u32)rf_bestiary_pages + m->page, m->bytes, m->check);
    if (!e) {
      put("Can't read this page from the disc. If you\npatched it again, restart the game.");
      print_shadow(PAGE_IN, 40, has_sprites() ? WHITE : GREY);
    } else if (page == PAGE_OVERVIEW) draw_overview(m, e);
    else if (page == PAGE_HITZONES) draw_hitzones(e);
    else draw_status(e);
  }
  book_close();
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 site = (u32)rf_bestiary_site;
  if (m->handled || (m->site != site && m->site != site + 1)) return;
  if (m->site == site) run(m->args[1] & 0xffff);
  else draw((u8 *)m->args[0]);
  m->result = 0;
  m->handled = 1;
}

void rf_bestiary_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  sort();
  if (cursor >= total) cursor = 0;
  rf_on(RF_HOOK_MENU, menu);
}
