/*
 * Whetstone's entry in the START menus, the quest's and the village's: each
 * menu's last entry, a greyed placeholder, becomes "Whetstone", which opens a window
 * of the settings features add with rf_add_setting (damage numbers, so
 * far), with Whetstone's version on its title bar. Up and down pick a setting, left, right and × change it, or × opens its window; ○ goes
 * back to the menu and START closes it, as the game's Options do. A setting
 * can open a panel over the window (rf_menu_panel): it then gets every button
 * and is drawn alone until it closes. Settings
 * are grouped in tabs by their group (RF_GROUP_*): the tab's row under the
 * title bar names the one shown, and L and R turn them. A tab with more
 * settings than the window's rows goes on to further pages, which up and down
 * run on into, and the title bar counts them. A row's look says what it takes
 * (RF_ROW_*): a tick box is on or off, arrows are a choice of several, with a pip each, and a
 * button's icon opens a window. The cursor is a small arrow, its row's name in
 * yellow, as on the list of halls. On the entry, the menu's help
 * bar says what it is. A setting keeps its choice in Whetstone's save data,
 * through its own get and set. See ../docs/code-loader.md (hook 8) and src/patches/menu.ts, which
 * finds the game's addresses below on each disc.
 *
 * Hooks: the menu hook (RF_HOOK_MENU) has each menu's label, choose, run
 * and layer draw calls. It gives the entry's label, takes the entry when
 * it's chosen, gets the buttons while it runs, and draws the window after
 * the menu's layer, above the rest of the HUD, while the menu has the entry
 * open. Every other call goes on to the game's.
 */
/* @small: windows of the START menus */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/menu.ts). */
extern const u8 rf_arrows[];   /* arrows(hud, x, y, w, alpha): the pulsing ◀ ▶ of a choice */
extern const u8 rf_quest_menu_id[];   /* the quest placeholder's label ID */
extern const u8 rf_village_menu_id[]; /* where the village placeholder's ID is */
extern const char rf_version[];       /* data: Whetstone's version, "2026.12.01" */
/* The menus' cursor moves and their lists' box() (src/patches/menu-pages.ts; weak: without them, no added entries). */
__attribute__((weak)) extern const u8 rf_nav_quest_site[];
__attribute__((weak)) extern const u8 rf_nav_village_site[];
__attribute__((weak)) extern const u8 rf_list_quest_site[];
__attribute__((weak)) extern const u8 rf_list_village_site[];
__attribute__((weak)) extern rf_rect rf_help_rect[]; /* the help bar's window rect: the game's own */
__attribute__((weak)) extern const u8 rf_menu_sound[];       /* sound(object, 0, id, ...) */
__attribute__((weak)) extern u8 *const rf_menu_sound_object[]; /* the global holding its object */

/* The HUD object: each menu's open flag, state (0 the list, 1 an entry running) and cursor. */
static const struct {
  u16 open, state, cursor;
  u8 entry; /* the last entry, the placeholder */
  u8 page;  /* the game's rows on a page: two pages of them are its entries */
  u8 rows;  /* the rows a page has room for (ROWS in src/patches/menu-pages.ts) */
} menus[2] = {
    {0x52d, 0x57c, 0x57d, 11, 6, 10},    /* RF_MENU_QUEST: 12 entries, and the map hint under the list */
    {0x111d, 0x1118, 0x111c, 13, 7, 12}, /* RF_MENU_VILLAGE: 14 */
};
#define SOUND_PAGE 0x11
#define MAX_ENTRIES 8 /* the quest's two pages have room for this many past the game's */

/* test/blob-link.test.ts checks the features' settings fit. */
#define MAX_SETTINGS 56
#define PAGE_ROWS 11 /* the window fits the tab's row and 11 more above the screen's bottom */
static const struct rf_setting *settings[MAX_SETTINGS];
static u32 count;
static u8 *hud; /* while the window is open */
static u32 which; /* its menu */
static u8 tab;  /* the group shown: kept while the game runs */
static u8 row;  /* in the tab; its page is the one shown */
static const struct rf_setting *shown_tab[MAX_SETTINGS]; /* the tab's settings */
static const char *const tab_names[RF_GROUPS] = {"HUD",      "HUD display", "Numbers",
                                                 "Camera",   "Graphics",    "Hunter",
                                                 "Sound",    "Accessibility", "Online"};
static u8 helped; /* the help bar's bit when the window opened */
static const struct rf_panel *panel; /* open over the window: it has the buttons */

void rf_add_setting(const struct rf_setting *setting) {
  if (count < MAX_SETTINGS && setting && setting->count) settings[count++] = setting;
}

/* How many settings the window has: none, and the menu has no Whetstone entry (intro.c). */
u32 rf_menu_settings(void) { return count; }

void rf_menu_panel(const struct rf_panel *p) {
  if (hud) panel = p;
}

static const char *const label = "Whetstone";

/* Whether the menu still has the entry open (the game can close it under us). */
static int showing(const u8 *q) {
  return q && q[menus[which].open] && q[menus[which].state] == 1 &&
         q[menus[which].cursor] == menus[which].entry;
}

static void draw(u8 *q);
static void describe(const u8 *q, u32 menu);

static u32 group_of(const struct rf_setting *s) { return s->group < RF_GROUPS ? s->group : 0; }

/* Group `g`'s settings, in the order they were added, into `out` (if given): how many. */
static u32 in_group(u32 g, const struct rf_setting **out) {
  u32 n = 0;
  for (u32 k = 0; k < count; k++) {
    if (group_of(settings[k]) != g) continue;
    if (out) out[n] = settings[k];
    n++;
  }
  return n;
}

/* To the tab `by` on that has settings, round, on the same line or its last. */
static void turn(s32 by) {
  u32 g = tab;
  for (u32 k = 0; k < RF_GROUPS; k++) {
    g = (g + RF_GROUPS + (u32)by) % RF_GROUPS;
    if (in_group(g, 0)) break;
  }
  tab = (u8)g;
  const u32 n = in_group(g, 0);
  if (row >= n) row = (u8)(n - 1);
}

/* The tab's settings into shown_tab, moving off a tab with none: how many. */
static u32 current(void) {
  if (!in_group(tab, 0)) row = 0, turn(1);
  return in_group(tab, shown_tab);
}

static void step(const struct rf_setting *s, s32 by) {
  u32 now = s->get();
  if (now >= s->count) now = 0;
  s->set((now + s->count + (u32)by) % s->count);
}

/* --- The entries features add, under the game's on each page: the first page's, then the second's. --- */

static const struct rf_entry *entries[2][MAX_ENTRIES];
static u32 entry_count[2];

/*
 * The list being drawn, from its box() to the end of the menu's draw: its
 * page, and the label calls so far, which is the row.
 */
static u8 listing, listed_page;
static u32 labelled;
/* The cursor, while the game draws with one of its own page's in its place; else -1. */
static s32 kept = -1;

void rf_add_entry(u32 menu, const struct rf_entry *entry) {
  if (menu < 2 && entry && entry_count[menu] < MAX_ENTRIES) {
    entries[menu][entry_count[menu]++] = entry;
  }
}

/*
 * The menu's cursor is the game's for its own entries, and past them (two
 * pages' worth) an added entry's place in the order they were added.
 */

/* The added entry the cursor is on, or -1. */
static s32 added(u32 menu, u32 cursor) {
  const u32 first = 2u * menus[menu].page;
  return cursor < first ? -1 : (s32)(cursor - first);
}

/* How many of the added entries are on the first page. */
static u32 on_first(u32 menu) {
  const u32 room = menus[menu].rows - menus[menu].page;
  return entry_count[menu] < room ? entry_count[menu] : room;
}

static u32 rows_on(u32 menu, u32 page) {
  return menus[menu].page + (page ? entry_count[menu] - on_first(menu) : on_first(menu));
}

static u32 page_of(u32 menu, u32 cursor) {
  const s32 k = added(menu, cursor);
  return k < 0 ? cursor / menus[menu].page : (u32)k >= on_first(menu);
}

static u32 row_of(u32 menu, u32 cursor) {
  const u32 size = menus[menu].page;
  const s32 k = added(menu, cursor);
  if (k < 0) return cursor % size;
  return size + (u32)k - ((u32)k >= on_first(menu) ? on_first(menu) : 0);
}

/* The cursor for a row of a page. */
static u32 cursor_at(u32 menu, u32 page, u32 row) {
  const u32 size = menus[menu].page;
  if (row < size) return page * size + row;
  return 2 * size + (page ? on_first(menu) : 0) + row - size;
}

static void sound(u32 id) {
  if (rf_menu_sound && rf_menu_sound_object) {
    rf_call9(rf_menu_sound, (u32)*rf_menu_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
  }
}

/*
 * The menu's cursor move, `nav(list, &cursor, buttons, entries)`: the game's
 * goes round its own rows, so with entries added it's ours: left and right
 * turn the two pages, and up and down go round the page's rows.
 */
static void navigate(struct rf_menu *m, u32 menu) {
  u8 *cursor = (u8 *)m->args[1];
  const u32 buttons = m->args[2] & 0xffff;
  if (!entry_count[menu]) return;
  const u32 page = page_of(menu, *cursor), row = row_of(menu, *cursor);
  if (buttons & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    const u32 rows = rows_on(menu, !page);
    *cursor = (u8)cursor_at(menu, !page, row < rows ? row : rows - 1);
    sound(SOUND_PAGE);
  } else if (buttons & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    const u32 rows = rows_on(menu, page);
    const u32 to = (buttons & RF_BUTTON_UP) ? (row ? row - 1 : rows - 1) : (row + 1 < rows ? row + 1 : 0);
    *cursor = (u8)cursor_at(menu, page, to);
    sound(SOUND_MENU_MOVE);
  }
  m->result = 0;
  m->handled = 1;
}

/*
 * The START menu's windows are a row higher than the game's (UP in
 * src/patches/menu-pages.ts), clear of a phone's navigation bar, which covers
 * the screen's bottom.
 */
#define MENU_UP 16
/* The help bar's place while the list shows: in the bottom left corner, as the list runs down the right. */
#define HELP_X 8
#define HELP_TEXT_X (HELP_X + 8)
static u16 help_x; /* the game's own, while it's moved; else 0 */
static u16 help_y;
static s16 help_text_x, help_text_y;

static void help_left(void) {
  if (!rf_help_rect || help_x) return;
  help_x = rf_help_rect->x;
  help_y = rf_help_rect->y;
  help_text_x = rf_help_rect->text_x;
  help_text_y = rf_help_rect->text_y;
  rf_help_rect->x = HELP_X;
  rf_help_rect->y = (u16)(help_y - MENU_UP);
  rf_help_rect->text_x = HELP_TEXT_X;
  rf_help_rect->text_y = (s16)(help_text_y - MENU_UP);
}

/* Back, for the screens that show the bar without the list. */
static void help_back(void) {
  if (!help_x) return;
  rf_help_rect->x = help_x;
  rf_help_rect->y = help_y;
  rf_help_rect->text_x = help_text_x;
  rf_help_rect->text_y = help_text_y;
  help_x = 0;
}

/*
 * The list's box(hud, list, title, row, alpha, names), before its labels: as
 * tall as a page has room for, with this page's rows. Its place and frame are
 * the game's. The list is also drawn, dimmed, behind some of its entries' screens.
 */
static void list_box(struct rf_menu *m, u32 menu) {
  const u8 *q = (const u8 *)m->args[0];
  rf_list *l = (rf_list *)m->args[1];
  const u32 cursor = kept >= 0 ? (u32)kept : q[menus[menu].cursor];
  listed_page = (u8)page_of(menu, cursor);
  listing = 1;
  labelled = 0;
  l->h = (u16)(l->line_height * (menus[menu].rows + 1) + 0x10);
  l->rows = (u16)rows_on(menu, listed_page);
  help_left();
  m->result = (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], row_of(menu, cursor));
  m->handled = 1;
}

/* A row under the game's: its entry's name, or none. Whether it is one. */
static int added_label(struct rf_menu *m, u32 menu) {
  if (!listing) return 0;
  const u32 row = labelled++;
  if (row < menus[menu].page) return 0;
  *m->s0 = 0; /* not greyed */
  m->result = (s32)(row < rows_on(menu, listed_page)
                        ? entries[menu][added(menu, cursor_at(menu, listed_page, row))]->name
                        : "");
  m->handled = 1;
  return 1;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (rf_nav_quest_site && m->site == (u32)rf_nav_quest_site) return navigate(m, RF_MENU_QUEST);
  if (rf_nav_village_site && m->site == (u32)rf_nav_village_site) {
    return navigate(m, RF_MENU_VILLAGE);
  }
  if (rf_list_quest_site && m->site == (u32)rf_list_quest_site) return list_box(m, RF_MENU_QUEST);
  if (rf_list_village_site && m->site == (u32)rf_list_village_site) {
    return list_box(m, RF_MENU_VILLAGE);
  }
  const u32 menu = m->site >> 2, call = m->site & 3;
  if (menu > RF_MENU_VILLAGE) return;
  /* The loader's list has a full page of rows whatever is added. */
  if (call == RF_MENU_LABEL && added_label(m, menu)) return;
  /* With nothing to set or run, the placeholder stays the game's. */
  if (!count && !entry_count[menu] && call != RF_MENU_DRAW) return;
  if (call == RF_MENU_LABEL) {
    const int ours = count && (menu == RF_MENU_QUEST ? m->args[1] == (u32)rf_quest_menu_id
                                                     : m->s2 == (u32)rf_village_menu_id);
    if (!ours) return;
    *m->s0 = 0; /* not greyed */
    m->result = (s32)label;
  } else if (call == RF_MENU_DRAW) {
    u8 *q = (u8 *)m->args[0];
    /* Unless a callback before this one made the game's call (send-all.c). */
    if (!m->handled) {
      /*
       * On an added entry, the game draws its page's first instead (list_box
       * puts the cursor's bar right), and its help bar the placeholder's
       * message, which is empty. Only in the open list: chosen, that cursor
       * would draw the first entry's screen, and with the menu closed (a
       * quest draws this layer all the same) the message is another screen's.
       */
      const u32 cursor = q ? q[menus[menu].cursor] : 0;
      if (q && q[menus[menu].open] && !q[menus[menu].state] && added(menu, cursor) >= 0) {
        *(u16 *)(q + HUD_HELP_MESSAGE) = menus[menu].entry;
        kept = (s32)cursor;
        q[menus[menu].cursor] = (u8)cursor_at(menu, page_of(menu, cursor), 0);
      }
      m->result =
          (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
      if (kept >= 0) q[menus[menu].cursor] = (u8)kept;
      kept = -1;
    }
    describe(q, menu);
    listing = 0;
    help_back();
    if (menu == which) draw(q);
  } else if (entry_count[menu] && (m->args[1] & 0xff) >= 2u * menus[menu].page) {
    /* Choosing an added entry opens it (0), and it runs once and closes the menu (8). */
    const u32 k = (m->args[1] & 0xff) - 2u * menus[menu].page;
    if (call == RF_MENU_SELECT) {
      m->result = k < entry_count[menu] ? 0 : 1;
      /* It has no screen: the bar goes with the list, for the frame until it runs. */
      if (!m->result) ((u8 *)m->args[0])[HUD_HELP] &= (u8)~HELP_BAR;
    } else {
      if (k < entry_count[menu]) entries[menu][k]->run();
      m->result = RF_BUTTON_START;
    }
  } else {
    if (!count || (m->args[1] & 0xff) != menus[menu].entry) return;
    if (call == RF_MENU_SELECT) {
      hud = (u8 *)m->args[0];
      which = menu;
      row = 0;
      panel = 0;
      helped = hud[HUD_HELP] & HELP_BAR;
      hud[HUD_HELP] &= (u8)~HELP_BAR; /* the entry's description, under the list */
      m->result = 0;
    } else {
      /* The game's HUD, not `hud`: draw() may have dropped the window with the entry still running. */
      hud = (u8 *)m->args[0];
      which = menu;
      const u32 b = m->args[2];
      const u32 back = rf_back_button();
      const u32 confirm = rf_confirm_button();
      m->result = panel ? 0 : (s32)(b & (back | RF_BUTTON_START));
      if (panel) {
        if (panel->buttons(b)) panel = 0;
      } else if (m->result) {
        /* Back to the list, its help bar as it was; START closes the menu. */
        if (!(b & RF_BUTTON_START)) hud[HUD_HELP] |= helped;
        hud = 0;
      } else {
        u32 n = current();
        if (b & RF_BUTTON_UP) row = row ? row - 1 : (u8)(n - 1);
        if (b & RF_BUTTON_DOWN) row = row + 1 < n ? row + 1 : 0;
        if (b & (RF_BUTTON_L | RF_BUTTON_R)) {
          turn((b & RF_BUTTON_R) ? 1 : -1);
          n = current();
        }
        const struct rf_setting *s = shown_tab[row];
        if (s->kind == RF_ROW_OPENS) {
          if (b & confirm) step(s, 1);
        } else {
          if (b & (RF_BUTTON_RIGHT | confirm)) step(s, 1);
          if (b & RF_BUTTON_LEFT) step(s, -1);
        }
      }
    }
  }
  m->handled = 1;
}

/* --- Drawing (after the menu's own layer draw), as the game's Options. --- */

/* The list: the village's Options' place and width, a row up (rf_list_window, runtime.c). */
#define ALPHA 0xff
#define LIST_X 232
#define LIST_Y (40 - MENU_UP)
#define LIST_COLUMNS 32
#define GLYPH 14
#define VALUE_X 191   /* values centre at the list's x + this */
#define ARROWS_X 141  /* from its text's x: 5 left of the game's, as the values are */
#define ARROWS_W 0x46
#define ARROWS_ALPHA 0xf0
/* A switch's box and a button's icon, right of the longest value, both centred under R's: the list's x + these. */
#define TICK_X (VALUE_X + 30)
#define BUTTON_X (VALUE_X + 27)
#define TICK 9
#define CURSOR_W 6 /* the arrow, in the column before the names */
#define GLYPH_ADVANCE 7 /* half the glyph: the game's centring */

/*
 * The help, in the frame of the game's help bar (Options' is EU 0x0893B180,
 * under the list), here left of the list so the list can run down the
 * screen: 28 columns, 6 lines.
 */
static const rf_rect help_rect = {8, LIST_Y, 216, 112, GLYPH, GLYPH, 0, 0, 16, LIST_Y + 9, 16, {0}};

#define BUTTON_W 14 /* a ~B button icon's width */
#define NAME_ROOM 36 /* the arrow's column, and the codes of a grey one or the cursor's, too */
#define NAME_BYTES 23
/* Names copied 4-aligned: box() stops at a u16 0xFFFF in the pointer array. */
static char names[PAGE_ROWS + 1][NAME_ROOM] __attribute__((aligned(4)));
static const char *name_list[PAGE_ROWS + 1];
static const char *const title = " Whetstone~C00";
static const char value_format[] = "~C05%s~C00";
#define GREY "~C10"
#define YELLOW "~C05"
static const char grey_format[] = GREY "%s~C00";
static const char version_format[] = "%s"; /* and the tab row's buttons */
static const char tab_format[] = "~C05%s~C00  %d/%d"; /* the tab's name, and which of how many */
#define TAB_EXTRA 5 /* the columns after the name: "  3/6" */
#define PAGE_GAP 2 /* columns between a long tab's page count and the version */
static char page_text[8]; /* that count, "2/2" */
static const char button_l[] = "~B04";
static const char button_r[] = "~B05";
static const char button_circle[] = "~B00";
static const char button_cross[] = "~B01";

/* The entry's help, in the START menu's bar (the game's rect is EU 0x0893B16C), where the game's own goes. */
#define ENTRY_HELP_X 224 /* without the rect */
#define ENTRY_HELP_Y 209
#define ENTRY_HELP_LINE 16
static const char *const entry_help[] = {"Change Whetstone's settings:",
                                         "the HUD, the camera and more."};
static const char help_format[] = "%s";

/* While the list's cursor is on the entry (the game's help for it is empty). */
static void describe(const u8 *q, u32 menu) {
  if (!q || !q[menus[menu].open] || q[menus[menu].state] || !(q[HUD_HELP] & HELP_BAR)) return;
  const u32 cursor = q[menus[menu].cursor];
  const s32 k = added(menu, cursor);
  if (cursor != menus[menu].entry && !(k >= 0 && (u32)k < entry_count[menu])) return;
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u32 x = rf_help_rect ? (u32)rf_help_rect->text_x : ENTRY_HELP_X;
  const u32 y = rf_help_rect ? (u32)rf_help_rect->text_y : ENTRY_HELP_Y;
  if (k < 0) {
    for (u32 j = 0; j < sizeof entry_help / sizeof *entry_help; j++) {
      rf_call8(rf_print, (u32)printer, x, y + j * ENTRY_HELP_LINE,
               (u32)help_format, (u32)entry_help[j], 0, 0, 0);
    }
    return;
  }
  /* The entry's two lines, each printed on its own. */
  char line[48];
  const char *from = entries[menu][k]->help;
  for (u32 j = 0; from && *from && j < 2; j++) {
    u32 n = 0;
    while (*from && *from != '\n' && n < sizeof line - 1) line[n++] = *from++;
    line[n] = 0;
    if (*from == '\n') from++;
    rf_call8(rf_print, (u32)printer, x, y + j * ENTRY_HELP_LINE,
             (u32)help_format, (u32)line, 0, 0, 0);
  }
}

static void fill(u8 *q, u32 x, u32 y, u32 w, u32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)q, x, y, w, h, rgb >> 16, rgb >> 8 & 0xff, rgb & 0xff, ALPHA);
}

/* A switch's box. */
static void tick_box(u8 *q, u32 x, u32 y, u32 on) {
  fill(q, x, y, TICK, TICK, 0xc8c8b4);
  fill(q, x + 1, y + 1, TICK - 2, TICK - 2, 0x1c2010);
  if (on) fill(q, x + 2, y + 2, TICK - 4, TICK - 4, 0xffff50);
}

/*
 * A pip for each of a choice's values, centred under the value, the one it's on
 * brighter. The letters end at y + 10 and the row's line is at y + 14: a pip a
 * pixel tall is clear of both, with the value level with its name.
 */
#define PIP_W 3
#define PIP_STEP 5
#define PIP_Y 12 /* from the row's text */
static void pips(u8 *q, u32 middle, u32 y, u32 n, u32 at) {
  u32 x = middle - (n * PIP_STEP - (PIP_STEP - PIP_W)) / 2;
  for (u32 k = 0; k < n; k++, x += PIP_STEP) {
    fill(q, x, y, PIP_W, 1, k == at ? 0xffff50 : 0x808478);
  }
}

/* Two need no counting, and a percentage or a volume's digit says where it is itself. */
static int has_pips(const struct rf_setting *s) {
  if (s->kind != RF_ROW_CHOICE || s->count < 3) return 0;
  const char *last = s->choices[s->count - 1];
  const u32 n = rf_length(last);
  return n > 1 && last[n - 1] != '%';
}

static void draw(u8 *q) {
  if (!hud) return;
  if (q != hud || !showing(q)) {
    hud = 0;
    panel = 0;
    return;
  }
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;

  /* A panel alone: the layer's text is printed over all its boxes, so the settings would show through. */
  if (panel) {
    panel->draw(q, printer);
    q[HUD_LAYER] = hud_layer;
    printer[PRINTER_LAYER] = text_layer;
    return;
  }

  /* The window keeps its height from tab to tab and page to page: the tallest tab's. */
  const u32 n = current();
  u32 tall = 0, tabs = 0, place = 0;
  for (u32 g = 0; g < RF_GROUPS; g++) {
    const u32 k = in_group(g, 0);
    if (!k) continue;
    if (k > tall) tall = k;
    tabs++;
    if (g == tab) place = tabs;
  }
  if (tall > PAGE_ROWS) tall = PAGE_ROWS;
  const u32 top = row - row % PAGE_ROWS;
  const u32 shown = n - top > PAGE_ROWS ? PAGE_ROWS : n - top;
  /* Row 0 is the tab's, printed over an empty name. */
  names[0][0] = 0;
  name_list[0] = names[0];
  for (u32 k = 0; k < shown; k++) {
    const struct rf_setting *s = shown_tab[top + k];
    const int grey = s->grey && s->grey();
    char *to = names[k + 1];
    const int coloured = grey || top + k == row;
    *to++ = ' ';
    if (coloured) to = rf_copy(to, top + k == row ? YELLOW : GREY);
    for (u32 c = 0; s->name[c] && c < NAME_BYTES; c++) *to++ = s->name[c];
    /* The colour would go on to what's printed next. */
    if (coloured) to = rf_copy(to, "~C00");
    *to = 0; /* rf_copy leaves it to us, and another tab's longer name may be there */
    name_list[k + 1] = names[k + 1];
  }
  const u32 width = RF_LIST_WIDTH(LIST_COLUMNS);
  /* On a wider screen with HUD width (ratio.c): the list goes right and its help left. */
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_RIGHT);
  rf_list_window(q, LIST_X, LIST_Y, width, tall + 1, shown + 1, name_list, title, (u32)-1);
  /* The disc's version at the title bar's right end. */
  const u16 line = GLYPH + 2;
  /* Where the window put what's drawn over it. */
  const struct {
    u32 x, w, text_x, text_y, title_y;
  } l = {LIST_X, width, LIST_X + 8, LIST_Y + 0x19, LIST_Y + RF_LIST_TITLE_Y};
  const u32 right = l.x + l.w - 8;
  rf_call8(rf_print, (u32)printer, right - rf_length(rf_version) * GLYPH_ADVANCE,
           l.title_y, (u32)version_format, (u32)rf_version, 0, 0, 0);

  /* A long tab's page, left of the version. */
  if (n > PAGE_ROWS) {
    char *p = page_text;
    p = rf_number(p, top / PAGE_ROWS + 1);
    *p++ = '/';
    p = rf_number(p, (n + PAGE_ROWS - 1) / PAGE_ROWS);
    *p = 0;
    rf_call8(rf_print, (u32)printer,
             right - (rf_length(rf_version) + PAGE_GAP + rf_length(page_text)) * GLYPH_ADVANCE,
             l.title_y, (u32)version_format, (u32)page_text, 0, 0, 0);
  }

  /* The tab's row: L, its name in the middle and which it is, R. */
  if (tabs > 1) {
    rf_call8(rf_print, (u32)printer, (u32)l.text_x, (u32)l.text_y, (u32)version_format,
             (u32)button_l, 0, 0, 0);
    rf_call8(rf_print, (u32)printer, right - BUTTON_W, (u32)l.text_y, (u32)version_format,
             (u32)button_r, 0, 0, 0);
  }
  const char *tab_name = tab_names[tab];
  const u32 tab_x =
      l.x + l.w / 2 - (rf_columns(tab_name) + (tabs > 1 ? TAB_EXTRA : 0)) * GLYPH_ADVANCE / 2;
  rf_call8(rf_print, (u32)printer, tab_x, (u32)l.text_y,
           (u32)(tabs > 1 ? tab_format : value_format), (u32)tab_name, place, tabs, 0);

  for (u32 k = 0; k < shown; k++) {
    const struct rf_setting *s = shown_tab[top + k];
    u32 choice = s->get();
    if (choice >= s->count) choice = 0;
    const char *value = s->choices[choice];
    const u32 wide = rf_columns(value) * GLYPH_ADVANCE, y = l.text_y + (k + 1) * line;
    u32 x = l.x + VALUE_X - wide / 2;
    /* A long one ends where a box or an icon starts. */
    if (s->kind != RF_ROW_CHOICE && x + wide > l.x + BUTTON_X) x = l.x + BUTTON_X - wide;
    if (s->kind == RF_ROW_SWITCH) tick_box(q, l.x + TICK_X, y + 2, choice);
    if (top + k == row && has_pips(s)) pips(q, l.x + VALUE_X, y + PIP_Y, s->count, choice);
    const int grey = s->grey && s->grey();
    /* Grey, it opens nothing: no button to press. */
    if (s->kind == RF_ROW_OPENS && !grey) {
      rf_call8(rf_print, (u32)printer, l.x + BUTTON_X, y, (u32)version_format,
               (u32)(rf_confirm_is_cross() ? button_cross : button_circle), 0, 0, 0);
    }
    const char *format = value_format;
    if (grey) format = grey_format;
    else if (s->kind == RF_ROW_SWITCH && !choice) format = version_format; /* OFF is white, ON yellow */
    rf_call8(rf_print, (u32)printer, x, y, (u32)format, (u32)value, 0, 0, 0);
  }
  /* The cursor, drawn: a "▶" is tiny in FUComplete's font. */
  for (u32 k = 0; k < CURSOR_W; k++) {
    fill(q, l.text_x - 1 + k, l.text_y + (row - top + 1) * line + 1 + k, 1, 2 * (CURSOR_W - k) - 1, 0xffff50);
  }
  if (shown_tab[row]->kind == RF_ROW_CHOICE) {
    rf_call8(rf_arrows, (u32)q, (u32)(l.text_x + ARROWS_X),
             (u32)(l.text_y + (row - top + 1) * line), ARROWS_W, ARROWS_ALPHA, 0, 0, 0);
  }
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_LEFT);
  if (shown_tab[row]->help) {
    rf_draw_window(q, &help_rect, shown_tab[row]->help, ALPHA);
  }
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_AUTO);

  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
}

void rf_menu_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  count = 0;
  tab = 0;
  row = 0;
  hud = 0;
  panel = 0;
  entry_count[0] = entry_count[1] = 0;
  listing = 0;
  kept = -1;
  rf_on(RF_HOOK_MENU, menu);
}
