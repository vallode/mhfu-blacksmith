/*
 * Photo mode's controls and its panel (photo.c's header says what each page
 * does). Included by photo.c, whose state it reads and writes.
 */

/* The rows, on their pages. */
enum {
  FOCAL,
  ROLL,
  SPEED,
  ANCHOR,
  RESET,
  TIME,
  STEP,
  HUNTER,
  GESTURE,
  FILTER,
  EXPOSURE,
  CONTRAST,
  HIGHLIGHTS,
  VIGNETTE,
  GRAIN,
  FRAME,
  CARD,
  BORDER,
  ROWS
};
#define PAGE_ROWS 6 /* with the help under them the screen has room for nine */
/* By what a row changes: the camera, what's before it, the picture's look, what's laid over it. */
static const char *const page_titles[PAGES] = {"Camera", "Scene", "Effect", "Layout"};
static const u8 page_rows[PAGES][PAGE_ROWS + 1] = {
    {FOCAL, ROLL, SPEED, ANCHOR, RESET, ROWS},
    {TIME, STEP, HUNTER, GESTURE, ROWS},
    {FILTER, EXPOSURE, CONTRAST, HIGHLIGHTS, VIGNETTE, GRAIN, ROWS},
    {FRAME, CARD, BORDER, ROWS},
};
static const char *const row_names[ROWS] = {
    "Focal length", "Roll", "Camera speed", "Anchor", "Reset camera", "Time", "Next frame", "Hunter", "Gesture",
    "Filter", "Exposure", "Contrast", "Highlights", "Vignette", "Grain", "Frame", "Gear card", "Card border",
};
static const char *const speed_names[3] = {"SLOW", "NORMAL", "FAST"};
static const float speed_scale[3] = {0.35f, 1.0f, 2.5f};
static const char *const rate_names[5] = {"STOPPED", "1/8", "1/4", "1/2", "NORMAL"};
static const u8 rate_period[5] = {0, 8, 4, 2, 1};
static const char *const filter_names[FILTERS] = {"NORMAL", "WARM", "GOLDEN", "COOL", "MOONLIT",
                                                  "CINEMA", "FADED", "VINTAGE", "MONO", "SEPIA",
                                                  "NOIR", "INK", "CYAN", "BLOOD"};
static const char *const bar_names[BARS] = {"OFF", "2.39:1", "2:1", "4:3", "1:1"};
enum { CARD_OFF, CARD_LEFT, CARD_RIGHT, CARDS };
static const char *const card_names[CARDS] = {"OFF", "LEFT", "RIGHT"};
#define BORDERS 10
/* The HUD's windows' borders, then the Guild Card's designs, but its first, which is Orange too. */
static const char *const border_names[BORDERS] = {"ORANGE", "STRIPED", "BLUE", "GREEN", "BRONZE",
                                                  "NAVY", "STEEL", "GOLD", "SCALES", "GLASS"};
#define MAX_ROLL 45
#define LEVELS 5 /* exposure, contrast, highlights: -5 to 5; vignette and grain: 0 to 5 */

/* Whether the looks can be drawn: the scene's draw comes through hook 8 and the frame is known. */
static int looks_ready(void) { return scene_seen && (u32)rf_photo_lists > 1; }

/* Whether the disc has what a row needs. */
static int has_row(u32 row) {
  switch (row) {
    case HUNTER: return scene_seen != 0;
    case GESTURE: return has_gestures();
    case CARD: return has_card();
    case BORDER: return has_card() && borders() > 1;
    default: return row < FILTER || looks_ready();
  }
}

/* The page's rows, into `out`; how many. */
static u32 rows_of(u32 page, u8 *out) {
  u32 n = 0;
  for (const u8 *r = page_rows[page]; *r != ROWS; r++)
    if (has_row(*r)) out[n++] = *r;
  return n;
}

/* How many of the pages before `end` have a row: the others aren't there. */
static u32 pages(u32 end) {
  u8 rows[PAGE_ROWS];
  u32 n = 0;
  for (u32 p = 0; p < end; p++) n += rows_of(p, rows) != 0;
  return n;
}

/* The page's rows; the first page's, which always has some, if this one has none. */
static u32 tab_rows(u8 *out) {
  u32 n = rows_of(tab, out);
  if (!n) n = rows_of(tab = 0, out);
  if (row_at[tab] >= n) row_at[tab] = 0;
  return n;
}

static s8 step_in(s8 v, s32 by, s32 lo, s32 hi) {
  s32 n = v + by;
  return (s8)(n < lo ? lo : n > hi ? hi : n);
}

/* Left (-1) or right (1) on a row. */
static void change(u32 row, s32 by) {
  switch (row) {
    case FOCAL: fov = next_stop(by); break;
    case ROLL: roll = step_in(roll, by, -MAX_ROLL, MAX_ROLL); break;
    case SPEED: speed = (u8)step_in((s8)speed, by, 0, 2); break;
    case ANCHOR: {
      const u32 at = anchor_at(), to = (u32)step_in((s8)at, by, 0, (s32)anchor_count() - 1);
      if (to != at) anchor_on(to);
      break;
    }
    case HUNTER: looks.hunter_hidden = !looks.hunter_hidden; break;
    case GESTURE: choose_gesture(by); break;
    case CARD: looks.card = step_in(looks.card, by, 0, CARDS - 1); break;
    case BORDER:
      /* With the card off, the first press shows it, in the border it has. */
      if (!looks.card) looks.card = CARD_LEFT;
      else looks.border = step_in(looks.border, by, 0, (s32)borders() - 1);
      break;
    case RESET:
      to_start();
      roll = 0;
      break;
    case TIME: rate = (u8)step_in((s8)rate, by, 0, 4); break;
    case STEP:
      if (by > 0) step_wanted = 1;
      break;
    case FILTER: looks.filter = (s8)((looks.filter + FILTERS + by) % FILTERS); break; /* round from the last to Normal */
    case EXPOSURE: looks.exposure = step_in(looks.exposure, by, -LEVELS, LEVELS); break;
    case CONTRAST: looks.contrast = step_in(looks.contrast, by, -LEVELS, LEVELS); break;
    case HIGHLIGHTS: looks.highlights = step_in(looks.highlights, by, -LEVELS, LEVELS); break;
    case VIGNETTE: looks.vignette = step_in(looks.vignette, by, 0, LEVELS); break;
    case GRAIN: looks.grain = step_in(looks.grain, by, 0, LEVELS); break;
    case FRAME: looks.bars = step_in(looks.bars, by, 0, BARS - 1); break;
  }
}

/* Rows a held direction repeats on (the actions and choices don't). */
static int repeats(u32 row) {
  return row == ROLL || row == EXPOSURE || row == CONTRAST || row == HIGHLIGHTS || row == STEP;
}

#define REPEAT_AFTER 12
#define REPEAT_EVERY 3

/* The panel's buttons: the D-pad's rows and values, L and R its pages. */
static void panel_buttons(u32 b, u32 pressed) {
  u8 rows[PAGE_ROWS];
  if (pressed & RF_BUTTON_L) do tab = tab ? tab - 1 : PAGES - 1; while (!rows_of(tab, rows));
  if (pressed & RF_BUTTON_R) do tab = tab + 1 < PAGES ? tab + 1 : 0; while (!rows_of(tab, rows));
  const u32 n = tab_rows(rows);
  const u32 dir = b & (RF_BUTTON_UP | RF_BUTTON_DOWN | RF_BUTTON_LEFT | RF_BUTTON_RIGHT);
  held = dir ? held + 1 : 0;
  const int again = held > REPEAT_AFTER && (held - REPEAT_AFTER) % REPEAT_EVERY == 0;
  const u32 go = (pressed & dir) | (again ? dir : 0);
  if (go & RF_BUTTON_UP) row_at[tab] = row_at[tab] ? row_at[tab] - 1 : (u8)(n - 1);
  if (go & RF_BUTTON_DOWN) row_at[tab] = row_at[tab] + 1 < n ? row_at[tab] + 1 : 0;
  const u32 row = rows[row_at[tab]];
  const u32 sides = RF_BUTTON_LEFT | RF_BUTTON_RIGHT;
  const u32 sideways = (pressed & sides) | (again && repeats(row) ? dir & sides : 0);
  if (sideways & RF_BUTTON_RIGHT) change(row, 1);
  if (sideways & RF_BUTTON_LEFT) change(row, -1);
}

static void fly(u8 *ctrl, u32 buttons) {
  ignored &= buttons;
  const u32 b = buttons & ~ignored, pressed = b & ~last;
  last = b;
  if (pressed & RF_BUTTON_SELECT) {
    if (has_panel()) {
      panel = !panel;
    } else {
      /* No panel on this disc: SELECT puts the camera back. */
      to_start();
    }
  }
  if (panel) panel_buttons(b, pressed);
  else held = 0; /* the D-pad's hold counts only while the panel has it */
  const float fast = speed_scale[speed];

  /* Hidden, the D-pad turns the camera round what it looks at: across, then up and down. So does
   * the stick, as far as it's pushed, while that's Anchor's. */
  const u32 pad_b = panel ? 0 : b;
  float tx = (pad_b & RF_BUTTON_RIGHT ? 1.0f : 0.0f) - (pad_b & RF_BUTTON_LEFT ? 1.0f : 0.0f);
  float ty = (pad_b & RF_BUTTON_DOWN ? 1.0f : 0.0f) - (pad_b & RF_BUTTON_UP ? 1.0f : 0.0f);
  if (anchored) tx += axis(ctrl[CTRL_STICK_X]), ty += axis(ctrl[CTRL_STICK_Y]);
  if (tx != 0.0f) turn(&offset[0], &offset[2], tx * TURN * fast);
  float d = length(offset);
  float h = root(offset[0] * offset[0] + offset[2] * offset[2]);
  if (ty != 0.0f && h > 0.001f) {
    float nh = h, ny = offset[1];
    turn(&nh, &ny, ty * TURN * fast);
    if (nh > 0.0f && ny <= d * MAX_UP && ny >= -d * MAX_UP) {
      offset[0] *= nh / h;
      offset[2] *= nh / h;
      offset[1] = ny;
      h = nh;
    }
  }

  /* □ and ○ bring it nearer and take it further. */
  float scale = 1.0f;
  if (b & RF_BUTTON_SQUARE) scale /= NEAR_FAR;
  if (b & RF_BUTTON_CIRCLE) scale *= NEAR_FAR;
  if (d * scale < MIN_DISTANCE) scale = MIN_DISTANCE / d;
  if (d * scale > MAX_DISTANCE) scale = MAX_DISTANCE / d;
  for (u32 k = 0; k < 3; k++) offset[k] *= scale;
  d *= scale;
  h *= scale;

  /* The stick moves it along the ground as it faces, as far as it's pushed; △ and × up and down, off
   * the target's middle if it has one. */
  const float step = (MOVE_MIN + d * MOVE) * fast;
  if (!anchored && h > 0.001f) {
    const float fx = -offset[0] / h, fz = -offset[2] / h;
    const float ahead = -axis(ctrl[CTRL_STICK_Y]) * step, across = axis(ctrl[CTRL_STICK_X]) * step;
    focus[0] += fx * ahead - fz * across;
    focus[2] += fz * ahead + fx * across;
  }
  const float rise = (b & RF_BUTTON_TRIANGLE ? step : 0.0f) - (b & RF_BUTTON_CROSS ? step : 0.0f);
  focus[1] += rise;
  raised += rise;

  /* Hidden, L narrows the view and R widens it. */
  if (!panel) {
    if (b & RF_BUTTON_L) fov /= ZOOM;
    if (b & RF_BUTTON_R) fov *= ZOOM;
  }
  if (fov < MIN_FOV) fov = MIN_FOV;
  if (fov > MAX_FOV) fov = MAX_FOV;
}

/* Time: whether the game runs this frame, and if so, let it. */
static void play(u8 *r) {
  (void)r;
  ticks++;
  const u32 period = rate_period[rate];
  if (!step_wanted && !(period && ticks % period == 0)) return;
  /* The game's frame with the hunter as it has them; the gesture's comes after it. */
  gesture_aside();
  step_wanted = 0;
  running = 1;
  let_run = frames;
  played_frames++;
  if (!in_town) save[PAUSE] = 0; /* game_task's frame runs; hook 0 stops it again */
}

/* --- The panel, its rows drawn as Whetstone's settings (menu.c, rows.h). --- */

#define GLYPH 14
#define LINE (GLYPH + 2)
#define LIST_X 232
#define LIST_Y 8
#define ADVANCE 7
#define NAME_ROOM 16
#define LABEL_ROOM (1 + 4 + NAME_ROOM + 4) /* the cursor's column and its row's colour, too */
#define HELP_LINES 3

static char row_text[PAGE_ROWS][(LABEL_ROOM + 3) & ~3] __attribute__((aligned(4)));
static const char *name_list[PAGE_ROWS];
static char value[24];
static const char value_format[] = "~C05%s~C00";
static const char text_format[] = "%s";
static const char no_title[] = "~C00"; /* the names after it are white */
static const char button_l[] = "~B04", button_r[] = "~B05";
static const char tab_format[] = "~C05%s~C00  %d/%d"; /* as the settings' tabs */
#define TAB_EXTRA 5 /* the columns after the name */
/* The HUD draws 10 button icons a frame, the title's two among them: the help keeps to 8. */
static const char *const help = "~B09 Choose        ~B08 Move\n~B02~B01 Height    ~B03~B00 Distance\n~B07 Hide panel    ~B06 End";
/* The same while Swap × and ○ is on: the buttons stay, and ~B00 and ~B01 draw each other. */
static const char *const help_swapped =
    "~B09 Choose        ~B08 Move\n~B02~B00 Height    ~B03~B01 Distance\n~B07 Hide panel    ~B06 End";

/* And while the camera is anchored, when the stick turns it round its target. */
static const char *const help_anchored =
    "~B09 Choose        ~B08 Rotate\n~B02~B01 Height    ~B03~B00 Distance\n~B07 Hide panel    ~B06 End";
static const char *const help_anchored_swapped =
    "~B09 Choose        ~B08 Rotate\n~B02~B00 Height    ~B03~B01 Distance\n~B07 Hide panel    ~B06 End";

/* `n` as text, with its sign if `sign`. */
static const char *number(s32 n, int sign) {
  char *p = value;
  if (n < 0) *p++ = '-', n = -n;
  else if (sign && n > 0) *p++ = '+';
  p = rf_number(p, (u32)n);
  *p = 0;
  return value;
}

static const char *value_of(u32 row) {
  switch (row) {
    case FOCAL: {
      char *p = rf_number(value, focal_mm(fov));
      p = rf_copy(p, " mm");
      *p = 0;
      return value;
    }
    case ROLL: return number(roll, 1);
    case SPEED: return speed_names[speed];
    case ANCHOR: {
      const u32 at = anchor_at();
      if (at < ANCHOR_MONSTER) return at == ANCHOR_HUNTER ? "HUNTER" : "OFF";
      char *p = rf_copy(value, "TARGET");
      *p++ = ' ';
      p = rf_number(p, at - ANCHOR_MONSTER + 1);
      *p = 0;
      return value;
    }
    case HUNTER: return looks.hunter_hidden ? "HIDDEN" : "SHOWN";
    case GESTURE: return gestures[gesture].name;
    case CARD: return card_names[looks.card];
    case BORDER: return border_names[looks.border];
    case RESET: return "RESET";
    case TIME: return rate_names[rate];
    case STEP: return "STEP";
    case FILTER: return filter_names[looks.filter];
    case EXPOSURE: return number(looks.exposure, 1);
    case CONTRAST: return number(looks.contrast, 1);
    case HIGHLIGHTS: return number(looks.highlights, 1);
    case VIGNETTE: return looks.vignette ? number(looks.vignette, 0) : "OFF";
    case GRAIN: return looks.grain ? number(looks.grain, 0) : "OFF";
    default: return bar_names[looks.bars];
  }
}

/* How many named values a row picks from and which it's on; 0 for a number, a switch and an action. */
static u32 choices_of(u32 row, u32 *at) {
  switch (row) {
    case SPEED: return *at = speed, 3;
    case ANCHOR: return *at = anchor_at(), anchor_count();
    case GESTURE: return *at = gesture, gesture_count();
    case CARD: return *at = (u32)looks.card, CARDS;
    case BORDER: return *at = (u32)looks.border, borders();
    case TIME: return *at = rate, 5;
    case FILTER: return *at = (u32)looks.filter, FILTERS;
    case FRAME: return *at = (u32)looks.bars, BARS;
    default: return 0;
  }
}

static void draw_panel(u8 *q) {
  u8 *printer = *rf_printer;
  if (!rf_box || !rf_arrows || !rf_in_ram_words(printer) || !rf_in_ram_words(q)) return;
  u8 rows[PAGE_ROWS];
  const u32 n = tab_rows(rows);
  /* The window keeps its height from page to page. */
  u32 tall = 0;
  for (u32 p = 0; p < PAGES; p++) {
    u8 others[PAGE_ROWS];
    const u32 m = rows_of(p, others);
    if (m > tall) tall = m;
  }
  for (u32 k = 0; k < n; k++) {
    const char *from = row_names[rows[k]];
    char *to = row_text[k];
    *to++ = ' ';
    if (k == row_at[tab]) to = rf_copy(to, "~C05");
    for (u32 c = 0; from[c] && c < NAME_ROOM - 1; c++) *to++ = from[c];
    if (k == row_at[tab]) to = rf_copy(to, "~C00");
    *to = 0;
    name_list[k] = row_text[k];
  }

  if (rf_ratio_middle) rf_ratio_middle();
  const u8 hud_layer = q[HUD_LAYER], text_layer = printer[PRINTER_LAYER];
  q[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;

  const struct {
    u32 x, y, w, h, text_x, text_y, title_y;
  } l = {LIST_X,     LIST_Y,        RF_LIST_WIDTH(RF_ROW_COLUMNS), LINE * (tall + 1) + 0x10,
         LIST_X + 8, LIST_Y + 0x19, LIST_Y + RF_LIST_TITLE_Y};
  rf_list_window(q, l.x, l.y, l.w, tall, n, name_list, no_title, (u32)-1);
  /* L, the page's name in the middle and which it is, R. */
  rf_call8(rf_print, (u32)printer, l.x + 8, l.title_y, (u32)text_format, (u32)button_l, 0, 0, 0);
  rf_call8(rf_print, (u32)printer, l.x + l.w / 2 - (rf_columns(page_titles[tab]) + TAB_EXTRA) * ADVANCE / 2,
           l.title_y, (u32)tab_format, (u32)page_titles[tab], pages(tab + 1), pages(PAGES), 0);
  rf_call8(rf_print, (u32)printer, l.x + l.w - 8 - GLYPH, l.title_y, (u32)text_format, (u32)button_r, 0, 0, 0);
  for (u32 k = 0; k < n; k++) {
    const char *v = value_of(rows[k]);
    const u32 y = l.text_y + k * LINE, wide = rf_columns(v) * ADVANCE, here = k == row_at[tab];
    const int tick = rows[k] == HUNTER, off = tick && looks.hunter_hidden;
    u32 x = l.x + RF_ROW_VALUE_X - wide / 2, at;
    /* A long one ends where the box starts. */
    if (tick && x + wide > l.x + RF_ROW_BUTTON_X) x = l.x + RF_ROW_BUTTON_X - wide;
    if (tick) row_tick(q, l.x + RF_ROW_TICK_X, y, !off);
    const u32 choices = here ? choices_of(rows[k], &at) : 0;
    if (choices > 2) row_pips(q, l.x + RF_ROW_VALUE_X, y, choices, at);
    rf_call8(rf_print, (u32)printer, x, y, (u32)(off ? text_format : value_format), (u32)v, 0, 0, 0);
  }
  const u32 row_y = l.text_y + row_at[tab] * LINE;
  row_cursor(q, l.text_x, row_y);
  if (rows[row_at[tab]] != HUNTER) {
    rf_call8(rf_arrows, (u32)q, l.text_x + RF_ROW_ARROWS_X, row_y, RF_ROW_ARROWS_W, RF_ROW_ARROWS_ALPHA, 0, 0, 0);
  }

  const rf_rect help_rect = {LIST_X, (u16)(l.y + l.h + 4), l.w, (u16)(HELP_LINES * LINE + 18), GLYPH, GLYPH,
                             0, 0, (s16)(LIST_X + 8), (s16)(l.y + l.h + 4 + 9), LINE, {0}};
  const int swapped = rf_swap_mask(RF_BUTTON_CROSS) != RF_BUTTON_CROSS;
  const char *text = anchored ? (swapped ? help_anchored_swapped : help_anchored) : swapped ? help_swapped : help;
  rf_draw_window(q, &help_rect, text, 0xff);

  q[HUD_LAYER] = hud_layer;
  printer[PRINTER_LAYER] = text_layer;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}
