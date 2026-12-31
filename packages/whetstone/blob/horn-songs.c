/*
 * Horn songs (hud.hornSongs): in a quest with a Hunting Horn, holding L lists
 * the songs the horn can play in a window at the bottom left, each as the notes
 * to play, then the song. The notes are drawn as the HUD's staff draws them, or
 * as numbers in their colours, 1, 2 and 3 in the horn's order (1 is its white
 * or purple note), as the player chooses.
 *
 * What the game has (src/patches/horn-songs.ts finds it on every disc):
 * - The hunter's horn class is 8 at unit +0x1E8 (the HUD's note staff tests it).
 * - Its note set at +0x5F5 indexes the EBOOT's note sets, three colours each
 *   (1 white, 2 purple, 3 blue, 4 yellow, 5 red, 6 green, 7 aqua): a note
 *   played adds `sets[set * 3 + k]`, note k, to the notes at +0x1103.
 * - game_task's songs: four bytes each, the notes last played first and zero
 *   padded, until an all-zero entry, then an effect ID a song. A note with
 *   0x80 set may be played once more, which the song doesn't need: the list
 *   leaves it out, as the site does (mhfu-extract tables/horn.ts).
 * - The HUD's staff draws a note as a sprite, white and tinted with the
 *   note's colour from a table of r, g, b, a by colour, through the tinted
 *   sprite routine, which src/patches/hud-text.ts finds as rf_hud_sprite_rgba.
 *   It's rf_horn_note_draw here: the externs are shared, and the Guild perks
 *   leave rf_hud_sprite_rgba out on purpose where its sheet isn't theirs.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/horn-songs.ts). */
extern const u8 rf_horn_songs[];      /* game_task's songs */
extern const u8 rf_horn_song_count[]; /* a constant: how many songs */
extern const u8 rf_horn_note_sets[];  /* the EBOOT's note sets */
/* The HUD staff's note: its colours (r, g, b, a by colour) and its sprite. */
extern const u8 rf_horn_note_colours[];
extern const u8 rf_horn_note_sprite[]; /* a constant: the sprite's number */
/* The tinted sprite routine: sprite(hud, x, y, w, h, r, g, b, [sp] alpha, [sp] sprite). */
extern const u8 rf_horn_note_draw[];
/* A constant, not an address: off 0, notes 1 or numbers 2, + 1. */
extern const u8 rf_horn_songs_mode[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
__attribute__((weak)) int rf_show_items_middle(void); /* hud-show.c */

#define NOTE_SET 0x5f5 /* u8: the horn's note set */
#define NOTE_SETS 20
#define NOTES 3
#define SONG_BYTES 4
#define EXTRA_NOTE 0x80
#define COLOURS 8 /* note colours 1 to 7 */
#define MODES 3
#define OFF 0
#define NOTES_DRAWN 1
#define NUMBERS 2
#define HUD_HIDDEN 2 /* in HUD_FLAGS */

/* L held this many pad frames (a third of a second) before the list shows: a tap turns the camera. */
#define HOLD 10

static const u8 *save;
static u32 held; /* frames L has been held */
static u8 listed_now;
/* Whether the list is on screen: the wishlist's notice, in the same corner, waits for it to go. */
int rf_horn_songs_open(void) { return listed_now; }

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->horn_songs : 0;
  return c && c <= MODES ? c - 1u : (u32)rf_horn_songs_mode - 1u;
}

/* The songs' effects, by the game's effect ID. */
static const char *const effects[] = {
    "Movement Speed Up",
    "Attack Up [Lo]",
    "Attack Up [Hi]",
    "Defense Up [Lo]",
    "Defense Up [Hi]",
    "Health Inc [Lo]",
    "Health Inc [Mid]",
    "Health Inc [Hi]",
    "Wind Reduce",
    "Wind Cancel",
    "Wind All Cancel",
    "No Stamina Loss [Lo]",
    "No Stamina Loss [Hi]",
    "Clairvoyance",
    "Health Rec [Lo]",
    "Health Rec [Mid]",
    "Health Rec [Hi]",
    "Rec [Mid]+Deodorant",
    "Rec [Lo]+Antidote",
    "Rec [Mid]+Antidote",
    "Recover Spd Up [Lo]",
    "Recover Spd Up [Hi]",
    "Heavenly Protection",
    "No Cold",
    "No Heat",
    "Hear Protect [Lo]",
    "Hear Protect [Hi]",
    "No Faint",
    "No Paralysis",
    "No Quakes",
    "Element Attack Up",
    "Fire Res Up [Lo]",
    "Fire Res Up [Hi]",
    "Water Res Up [Lo]",
    "Water Res Up [Hi]",
    "Thunder Res Up [Lo]",
    "Thunder Res Up [Hi]",
    "Ice Res Up [Lo]",
    "Ice Res Up [Hi]",
    "Dragon Res Up [Lo]",
    "Dragon Res Up [Hi]",
    "High-Frequency",
};
#define EFFECTS (sizeof effects / sizeof effects[0])

/* Each note colour's text colour: white, magenta, light blue, bright yellow, red, bright green, cyan. */
static const char *const tints[COLOURS] = {"~C00", "~C00", "~C16", "~C22",
                                           "~C18", "~C19", "~C20", "~C04"};

/*
 * The window: at the bottom left, a title, then a song a row, its bottom edge
 * level with the item bar's. L opens the item bar too, and one in the middle
 * (hud-show.c) keeps the middle: a list that would reach it is drawn tighter,
 * with narrower letters, until it ends before it.
 */
#define GLYPH 12
#define COLUMN 6
#define COLUMN_LEAST 4
#define LINE 14
#define PAD 8
#define PAD_TIGHT 4
#define ROOM 148 /* from LEFT to an item bar in the middle, at 160, less a gap */
#define FULL_SIZE 0x10000 /* rf_ratio_size's: smaller, the list and the bar don't meet */
#define TITLE_Y 7
#define ROWS_Y (TITLE_Y + LINE + 2)
#define LEFT 8
#define BOTTOM 264
#define ALPHA 0xc0
#define MAX_ROWS 12
#define ROW_BYTES 96
/* A note sprite in a row: the staff's 12x16, at three quarters, two columns a note, or side by side where it's tight. */
#define NOTE_W 9
#define NOTE_H 12
#define NOTE_SPACE 3 /* from the notes to the effect, where it's tight */
#define NOTE_ALPHA 0xff

static const char *const title = "~C05Songs~C00";

/* The note's number on this horn, 1 to 3, or 0 if it doesn't have it. */
static u32 number(const u8 *set, u32 colour) {
  for (u32 k = 0; k < NOTES; k++)
    if (set[k] == colour) return k + 1;
  return 0;
}

/* A song as it's listed: its notes in playing order, the extra one left out, and its effect. */
struct listing {
  u8 notes[SONG_BYTES];
  u8 count;
  u8 effect;
};

/* The song's notes into `out` in playing order, how many; 0 if the horn can't play it. */
static u32 playable(const u8 *song, const u8 *set, u8 *out) {
  u32 n = 0, count = 0;
  while (n < SONG_BYTES && song[n]) n++;
  for (u32 k = n; k--;) {
    if (song[k] & EXTRA_NOTE) continue;
    if (!number(set, song[k])) return 0;
    out[count++] = song[k];
  }
  return count;
}

/*
 * A song's row in `out`: its notes, numbered (or blank, where the sprites go),
 * the effect at column `at`. Its width in columns.
 */
static u32 row(char *out, const struct listing *l, const u8 *set, u32 at, u32 numbers) {
  char *p = out;
  u32 columns = 0;
  for (u32 k = 0; k < l->count; k++, columns += 2) {
    if (numbers) {
      p = rf_copy(p, tints[l->notes[k]]);
      *p++ = (char)('0' + number(set, l->notes[k]));
    } else {
      *p++ = ' ';
    }
    *p++ = ' ';
  }
  for (; columns < at; columns++) *p++ = ' ';
  const char *name = l->effect < EFFECTS ? effects[l->effect] : "?";
  *rf_copy(rf_copy(p, "~C00"), name) = 0;
  return columns + rf_columns(name);
}

/* A song's notes as the staff's sprites, from (x, y), `step` apart. */
static void notes(u8 *hud, const struct listing *l, u32 x, u32 y, u32 step) {
  for (u32 k = 0; k < l->count; k++, x += step) {
    const u8 *c = rf_horn_note_colours + l->notes[k] * 4;
    rf_call10(rf_horn_note_draw, (u32)hud, x, y, NOTE_W, NOTE_H, c[0], c[1], c[2], NOTE_ALPHA,
              (u32)rf_horn_note_sprite);
  }
}

static void draw(u8 *hud) {
  const u32 mode = chosen();
  listed_now = 0;
  if (mode == OFF || held < HOLD || !*rf_printer) return;
  if ((*(const u32 *)(hud + HUD_FLAGS) & HUD_HIDDEN) || hud[HUD_MENU_OPEN] || rf_paused(save)) return;
  const u8 *hunter = *(u8 *const *)(hud + HUD_HUNTER);
  if (!rf_in_ram_words(hunter) || hunter[UNIT_TYPE] != HH) return;
  const u32 which = hunter[NOTE_SET];
  if (which >= NOTE_SETS) return;
  const u8 *set = rf_horn_note_sets + which * NOTES;

  const u32 songs = (u32)rf_horn_song_count;
  const u8 *ids = rf_horn_songs + (songs + 1) * SONG_BYTES;
  static struct listing listed[MAX_ROWS];
  /* The effects line up after the longest song's notes (each note has its space). */
  u32 count = 0, longest = 0;
  for (u32 s = 0; s < songs && count < MAX_ROWS; s++) {
    struct listing *l = &listed[count];
    l->count = (u8)playable(rf_horn_songs + s * SONG_BYTES, set, l->notes);
    if (!l->count) continue;
    l->effect = ids[s];
    if (l->count > longest) longest = l->count;
    count++;
  }
  if (!count) return;
  listed_now = 1;

  /* Placed and sized as the item bar in the other corner is, so that they stay level. */
  if (rf_ratio_corner) rf_ratio_corner();
  const int tight = rf_show_items_middle && rf_show_items_middle() &&
                    (!rf_ratio_size || rf_ratio_size() == FULL_SIZE);
  static char rows[MAX_ROWS][ROW_BYTES];
  u32 column = COLUMN, side = PAD, step = 2 * COLUMN, width;
  for (;; column--, side = PAD_TIGHT, step = NOTE_W) {
    u32 at = longest * 2;
    /* A sprite fills its two columns: a space before the effect. */
    if (mode == NOTES_DRAWN)
      at = column == COLUMN ? at + 1 : (longest * NOTE_W + NOTE_SPACE + column - 1) / column;
    u32 widest = rf_columns(title);
    for (u32 k = 0; k < count; k++) {
      const u32 columns = row(rows[k], &listed[k], set, at, mode == NUMBERS);
      if (columns > widest) widest = columns;
    }
    width = widest * column + 2 * side;
    if (!tight || width <= ROOM || column == COLUMN_LEAST) break;
  }

  rf_rect r;
  r.w = (u16)width;
  r.h = (u16)(ROWS_Y + count * LINE + PAD / 2);
  r.x = LEFT;
  r.y = (u16)(BOTTOM - r.h);
  r.glyph_w = (u8)(2 * column), r.glyph_h = GLYPH;
  r.colour = 0, r.style = 0;
  r.text_x = (s16)(r.x + side), r.text_y = (s16)(r.y + TITLE_Y);
  r.line_height = LINE;
  r.pad[0] = r.pad[1] = r.pad[2] = 0;
  rf_draw_window(hud, &r, title, ALPHA);
  for (u32 k = 0; k < count; k++) {
    const u32 y = r.y + ROWS_Y + k * LINE;
    if (mode == NOTES_DRAWN) notes(hud, &listed[k], r.x + side, y, step);
    rf_call8(rf_print, (u32)*rf_printer, (u32)(r.x + side), y, (u32) "%s", (u32)rows[k], 0, 0, 0);
  }
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

static void pad(u8 *ctrl) {
  const u32 buttons = *(const u32 *)(ctrl + CTRL_BUTTONS);
  if (!(buttons & RF_BUTTON_L)) held = 0;
  else if (held < HOLD) held++;
}

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->horn_songs = (u8)(choice + 1);
}

static const char *const names[MODES] = {"OFF", "NOTES", "NUMBERS"};
static const struct rf_setting setting = {
    "Horn songs",
    "Hold L in a quest with a\nHunting Horn to list its\nsongs. NUMBERS writes a\nnote as its number on\nthe horn: 1 its white or\npurple note.",
    names,
    MODES,
    chosen,
    set,
    RF_GROUP_HUD,
};

void rf_horn_songs_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  held = listed_now = 0;
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_HUD, draw);
  rf_on(RF_HOOK_PAD, pad);
}
