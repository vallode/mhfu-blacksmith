/*
 * Whetstone's entry in the START menus, the quest's and the village's: each
 * menu's last entry, a greyed placeholder, becomes "Whetstone", which opens a window
 * of the settings features add with rf_add_setting (damage numbers, so
 * far), with Whetstone's version on its title bar. Up and down pick a setting; left, right and × change it; ○ goes
 * back to the menu and START closes it, as the game's Options do. A setting
 * can open a panel over the window (rf_menu_panel): it then gets every button
 * and is drawn alone until it closes. Settings
 * are grouped in tabs by their group (RF_GROUP_*): the tab's row under the
 * title bar names the one shown, and L and R turn them. A tab with more
 * settings than the window's rows goes on to further pages, which up and down
 * run on into, and the title bar counts them. On the entry, the menu's help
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
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/menu.ts). */
extern const u8 rf_arrows[];   /* arrows(hud, x, y, w, alpha): the pulsing ◀ ▶ of a choice */
extern const u8 rf_quest_menu_id[];   /* the quest placeholder's label ID */
extern const u8 rf_village_menu_id[]; /* where the village placeholder's ID is */
extern const char rf_version[];       /* data: Whetstone's version, "2026.12.01" */
/* The menus' cursor moves (src/patches/menu-pages.ts; weak: without them, two pages). */
__attribute__((weak)) extern const u8 rf_nav_quest_site[];
__attribute__((weak)) extern const u8 rf_nav_village_site[];
__attribute__((weak)) extern const u8 rf_menu_sound[];       /* sound(object, 0, id, ...) */
__attribute__((weak)) extern u8 *const rf_menu_sound_object[]; /* the global holding its object */

/* The HUD object: each menu's open flag, state (0 the list, 1 an entry running) and cursor. */
static const struct {
  u16 open, state, cursor;
  u8 entry; /* the last entry, the placeholder */
  u8 page;  /* the rows a page has: two pages of them are the game's entries */
} menus[2] = {
    {0x52d, 0x57c, 0x57d, 11, 6},   /* RF_MENU_QUEST: 12 entries */
    {0x111d, 0x1118, 0x111c, 13, 7}, /* RF_MENU_VILLAGE: 14 */
};
#define SOUND_PAGE 0x11
#define MAX_ENTRIES 7
#define HELP_BAR 4

/* test/blob-link.test.ts checks the features' settings fit. */
#define MAX_SETTINGS 36
#define PAGE_ROWS 11 /* the window fits the tab's row and 11 more above the screen's bottom */
static const struct rf_setting *settings[MAX_SETTINGS];
static u32 count;
static u8 *hud; /* while the window is open */
static u32 which; /* its menu */
static u8 tab;  /* the group shown: kept while the game runs */
static u8 row;  /* in the tab; its page is the one shown */
static const struct rf_setting *shown_tab[MAX_SETTINGS]; /* the tab's settings */
static const char *const tab_names[RF_GROUPS] = {"HUD",    "Numbers",       "Camera",
                                                 "Hunter", "Accessibility", "Online"};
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

static const char label[] = "Whetstone";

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

/* --- The third page: entries features add, past the game's two. --- */

static const struct rf_entry *entries[2][MAX_ENTRIES];
static u32 entry_count[2];
static u8 *listed;  /* the HUD whose list is being drawn */
static u32 labelled; /* label calls so far in this draw: the row */

void rf_add_entry(u32 menu, const struct rf_entry *entry) {
  if (menu < 2 && entry && entry_count[menu] < MAX_ENTRIES) {
    entries[menu][entry_count[menu]++] = entry;
  }
}

/* The cursor's place on the third page (a row of it), or -1. */
static s32 third(const u8 *q, u32 menu, u32 cursor) {
  (void)q;
  const u32 page = menus[menu].page, first = 2 * page;
  if (!entry_count[menu] || cursor < first) return -1;
  return (s32)(cursor - first);
}

static void sound(u32 id) {
  if (rf_menu_sound && rf_menu_sound_object) {
    rf_call9(rf_menu_sound, (u32)*rf_menu_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
  }
}

/*
 * The menu's cursor move, `nav(list, &cursor, buttons, entries)`: the game's
 * has two pages of half the entries, so the third's moves are ours: left
 * and right turn the three pages, and up and down go round the third's rows.
 */
static void navigate(struct rf_menu *m, u32 menu) {
  const u32 n = entry_count[menu], size = menus[menu].page;
  u8 *cursor = (u8 *)m->args[1];
  const u32 buttons = m->args[2] & 0xffff;
  if (!n) return;
  const u32 now = *cursor, page = now / size, row = now % size;
  if (buttons & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    const u32 to = (page + ((buttons & RF_BUTTON_RIGHT) ? 1 : 2)) % 3;
    const u32 rows = to == 2 ? n : size;
    *cursor = (u8)(to * size + (row < rows ? row : rows - 1));
    sound(SOUND_PAGE);
  } else if (page == 2) {
    u32 to = row;
    if (buttons & RF_BUTTON_UP) to = row ? row - 1 : n - 1;
    if (buttons & RF_BUTTON_DOWN) to = row + 1 < n ? row + 1 : 0;
    if (to >= n) to = n - 1;
    *cursor = (u8)(2 * size + to);
    if (to != row) sound(SOUND_MENU_MOVE);
  } else {
    return; /* the game's: up and down within its page */
  }
  m->result = 0;
  m->handled = 1;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (rf_nav_quest_site && m->site == (u32)rf_nav_quest_site) return navigate(m, RF_MENU_QUEST);
  if (rf_nav_village_site && m->site == (u32)rf_nav_village_site) {
    return navigate(m, RF_MENU_VILLAGE);
  }
  const u32 menu = m->site >> 2, call = m->site & 3;
  /* With nothing to set or run, the placeholder stays the game's. */
  if ((!count && !(menu <= RF_MENU_VILLAGE && entry_count[menu])) || menu > RF_MENU_VILLAGE) {
    return;
  }
  if (call == RF_MENU_LABEL) {
    const u32 row = listed ? labelled++ : 0;
    if (entry_count[menu] && listed &&
        third(listed, menu, listed[menus[menu].cursor]) >= 0) {
      /* A row of the third page: its entry's name, or none. */
      *m->s0 = 0;
      m->result = (s32)(row < entry_count[menu] ? entries[menu][row]->name : "");
      m->handled = 1;
      return;
    }
    const int ours = count && (menu == RF_MENU_QUEST ? m->args[1] == (u32)rf_quest_menu_id
                                                     : m->s2 == (u32)rf_village_menu_id);
    if (!ours) return;
    *m->s0 = 0; /* not greyed */
    m->result = (s32)label;
  } else if (call == RF_MENU_DRAW) {
    u8 *q = (u8 *)m->args[0];
    listed = q;
    labelled = 0;
    /* On the third page the help bar says nothing of its own (the placeholder's message). */
    if (q && entry_count[menu] && third(q, menu, q[menus[menu].cursor]) >= 0) {
      *(u16 *)(q + HUD_HELP_MESSAGE) = menus[menu].entry;
    }
    /* Unless a callback before this one made the game's call (send-all.c). */
    if (!m->handled) {
      m->result =
          (s32)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
    }
    describe((u8 *)m->args[0], menu);
    if (menu == which) draw((u8 *)m->args[0]);
  } else if (entry_count[menu] && (m->args[1] & 0xff) >= 2u * menus[menu].page) {
    /* Choosing a third-page entry opens it (0), and it runs once and closes the menu (8). */
    const u32 k = (m->args[1] & 0xff) - 2u * menus[menu].page;
    if (call == RF_MENU_SELECT) {
      m->result = k < entry_count[menu] ? 0 : 1;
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
        if (b & (RF_BUTTON_RIGHT | confirm)) step(shown_tab[row], 1);
        if (b & RF_BUTTON_LEFT) step(shown_tab[row], -1);
      }
    }
  }
  m->handled = 1;
}

/* --- Drawing (after the menu's own layer draw), as the game's Options. --- */

/* The rect window() reads (pact.c has the same): here, the help's. */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h; /* the printer's glyph size: 14 x 14 */
  u8 colour;           /* the printer's colour */
  u8 style;            /* the frame: 0 the item card's (and help's) */
  s16 text_x, text_y;  /* where window() prints its text */
  u8 line_height, pad[3];
} rf_rect;

/*
 * The list window box() reads: window()'s rect, then its rows and their
 * names, and where its title and cursor bar go (EU 0x0882FA24 makes one
 * from a template; the village's Options has x 232, 32 columns, title).
 */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style; /* colour is the title's; style 3 the START menu's */
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names; /* box()'s names 3: string pointers */
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} rf_list;

#define NAMES_STRINGS 3
#define ALPHA 0xff
#define LIST_X 232
#define LIST_Y 40
#define LIST_COLUMNS 32
#define GLYPH 14
#define VALUE_X 0xc4  /* values centre at the list's x + this */
#define ARROWS_X 0x92 /* from its text's x */
#define ARROWS_W 0x46
#define ARROWS_ALPHA 0xf0
#define GLYPH_ADVANCE 7 /* half the glyph: the game's centring */

/*
 * The help, in the frame of the game's help bar (Options' is EU 0x0893B180,
 * under the list), here left of the list so the list can run down the
 * screen: 28 columns, 6 lines.
 */
static const rf_rect help_rect = {8, LIST_Y, 216, 112, GLYPH, GLYPH, 0, 0, 16, LIST_Y + 9, 16, {0}};

#define BUTTON_W 14 /* a ~B button icon's width */
#define NAME_ROOM 24
/* Names copied 4-aligned: box() stops at a u16 0xFFFF in the pointer array. */
static char names[PAGE_ROWS + 1][NAME_ROOM] __attribute__((aligned(4)));
static const char *name_list[PAGE_ROWS + 1];
static const char title[] = " Whetstone~C00";
static const char value_format[] = "~C05%s~C00";
static const char version_format[] = "%s"; /* and the tab row's buttons */
static const char tab_format[] = "~C05%s~C00  %d/%d"; /* the tab's name, and which of how many */
#define TAB_EXTRA 5 /* the columns after the name: "  3/6" */
#define PAGE_GAP 2 /* columns between a long tab's page count and the version */
static char page_text[8]; /* that count, "2/2" */
static const char button_l[] = "~B04";
static const char button_r[] = "~B05";

/* The entry's help, in the bar under the START menu (its rect is EU 0x08938654). */
#define ENTRY_HELP_X 224
#define ENTRY_HELP_Y 213
#define ENTRY_HELP_LINE 16
static const char *const entry_help[] = {"Change Whetstone's settings:",
                                         "the HUD, the camera and more."};
static const char help_format[] = "%s";

/* While the list's cursor is on the entry (the game's help for it is empty). */
static void describe(const u8 *q, u32 menu) {
  if (!q || !q[menus[menu].open] || q[menus[menu].state] || !(q[HUD_HELP] & HELP_BAR)) return;
  const u32 cursor = q[menus[menu].cursor];
  const s32 k = third(q, menu, cursor);
  if (cursor != menus[menu].entry && !(k >= 0 && (u32)k < entry_count[menu])) return;
  u8 *printer = *rf_printer;
  if (!printer) return;
  if (k < 0) {
    for (u32 j = 0; j < sizeof entry_help / sizeof *entry_help; j++) {
      rf_call8(rf_print, (u32)printer, ENTRY_HELP_X, ENTRY_HELP_Y + j * ENTRY_HELP_LINE,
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
    rf_call8(rf_print, (u32)printer, ENTRY_HELP_X, ENTRY_HELP_Y + j * ENTRY_HELP_LINE,
             (u32)help_format, (u32)line, 0, 0, 0);
  }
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
    const char *from = shown_tab[top + k]->name;
    u32 c = 0;
    while (from[c] && c < NAME_ROOM - 1) names[k + 1][c] = from[c], c++;
    names[k + 1][c] = 0;
    name_list[k + 1] = names[k + 1];
  }
  rf_list l;
  const u16 line = GLYPH + 2;
  l.x = LIST_X, l.y = LIST_Y;
  l.glyph_w = l.glyph_h = GLYPH;
  l.colour = 5, l.style = 3;
  l.w = (u16)(((GLYPH * LIST_COLUMNS) / 2 + 0x17) & 0x7ff8);
  l.h = (u16)(line * (tall + 2) + 0x10);
  l.text_x = (s16)(l.x + 8), l.text_y = (s16)(l.y + 0x19);
  l.line_height = line, l.rows = (u16)(shown + 1);
  l.names = name_list;
  l.flags = 0x8000c040;
  l.bar_x = (u16)(l.x + 6), l.bar_y = (u16)(l.text_y - 2), l.bar_w = (u16)(l.w - 12);
  l.bar_h = (u16)(line + 1);
  l.title_x = (u16)(l.x + 8), l.title_y = (u16)(l.y + 7);
  /* On a wider screen with HUD width (ratio.c): the list goes right and its help left. */
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_RIGHT);
  rf_call8(rf_box, (u32)q, (u32)&l, (u32)title, (u32)-1, ALPHA, NAMES_STRINGS, 0, 0);
  /* The disc's version at the title bar's right end. */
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
      l.x + l.w / 2 - (rf_length(tab_name) + (tabs > 1 ? TAB_EXTRA : 0)) * GLYPH_ADVANCE / 2;
  rf_call8(rf_print, (u32)printer, tab_x, (u32)l.text_y,
           (u32)(tabs > 1 ? tab_format : value_format), (u32)tab_name, place, tabs, 0);

  for (u32 k = 0; k < shown; k++) {
    const struct rf_setting *s = shown_tab[top + k];
    u32 choice = s->get();
    if (choice >= s->count) choice = 0;
    const char *value = s->choices[choice];
    const u32 x = l.x + VALUE_X - rf_length(value) * GLYPH_ADVANCE / 2;
    rf_call8(rf_print, (u32)printer, x, (u32)(l.text_y + (k + 1) * line), (u32)value_format,
             (u32)value, 0, 0, 0);
  }
  rf_call8(rf_arrows, (u32)q, (u32)(l.text_x + ARROWS_X),
           (u32)(l.text_y + (row - top + 1) * line), ARROWS_W, ARROWS_ALPHA, 0, 0, 0);
  if (rf_ratio_side) rf_ratio_side(RF_RATIO_LEFT);
  if (shown_tab[row]->help) {
    ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(q, &help_rect,
                                                                    shown_tab[row]->help, ALPHA);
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
  listed = 0;
  rf_on(RF_HOOK_MENU, menu);
}
