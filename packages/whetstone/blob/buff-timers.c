/*
 * Buff timers (hud.buffTimers): by the hunter's name in a quest, the active
 * statuses and horn songs take turns in one spot, each icon darkening from the
 * top down as its time runs out, and flashing in its last seconds. Holding L
 * unfurls them all into a row, side by side, until it's let go. The game
 * itself has them take turns in two spots there, with no hint of how long each
 * has left; other hunters' and Comrades' plates keep that.
 *
 * What the game has (src/patches/buff-timers.ts finds it on every disc):
 * - The name plate, draw(hud, unit, x, y), draws one of the unit's statuses
 *   (a bit each in unit +0x424) at x + 108 (100 on the Japanese disc and
 *   FUComplete) with cap(hud, x, y, sprite), then
 *   calls songs(hud, unit, x, y), which draws one of its horn songs (a bit
 *   each in +0x6CC) 12 further on. Both calls come here (hook 8, by their
 *   sites). The hunter's own plate is the first, at y 56.
 * - The status and song sprites are tables of u16 by bit. The songs' last
 *   five share one sprite, tinted by element.
 * - The timers are the hunter's, in quest frames (30 a second), below.
 * - A timer doesn't say how long it was at first, and one used again, longer
 *   or shorter, takes its place: an icon is full at what its timer last rose to.
 */
#include "rf.h"
#include "game.h"

/* Found per disc. */
extern const u8 rf_buff_status_site[]; /* hook 8's site for the plate's status icon */
extern const u8 rf_buff_songs_site[];  /* ... and for its call to songs */
extern const u16 rf_buff_row_x[]; /* from the plate's x: where the game's first icon is */
extern const u16 rf_buff_status_sprites[];
extern const u16 rf_buff_song_sprites[];
extern const s8 rf_buff_tint_index[]; /* the tinted songs' colours, by song from TINTED_FROM */
extern const u8 rf_buff_tints[];      /* r, g, b and one more, by that */
extern const u8 rf_buff_sprite[];     /* sprite(hud, x, y, w, h, r, g, b, [sp] alpha, [sp] sprite) */
extern const u8 rf_buff_sprites[];    /* the table it indexes, SPRITE_BYTES each */
/* A constant, not an address: off 0 + 1 or on 1 + 1. */
extern const u8 rf_buff_mode[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define STATUS_BITS 13
#define SONG_BITS 19
#define SONG_TIMERS 0x6a0 /* s16 by effect: a bit's effect is its own up to 4, then two on */
#define SONGS_IN_STEP 5
#define TINTED_FROM 14
#define CLASS_LONG_SWORD 7
#define OWN_PLATE_Y 56

#define STEP 14
#define ICON_W 12
#define ICON_H 16
#define TURN 21     /* frames an icon has the spot, as the game's own turns */
#define ROW_MAX 12  /* unfurled, more than that take turns, a row of them at a time */
#define ROW_TURN 60 /* frames each row of them shows: 2 s */
#define HOLD 10     /* pad frames L is held before they unfurl, as horn-songs.c's: a tap turns the camera */
#define UNFURL 6    /* frames that takes, and folding back */
#define DIM 82 /* of 255: how bright the drained part is */
#define LAST 300  /* frames left when it starts to flash: 10 s */
#define FLASH 3   /* flashes on and off every 1 << 3 frames: under 2 a second, which is safe */
#define SPRITE_BYTES 12

/* The statuses' timers: attack has two, the seeds' and flutes', and the Long Sword's spirit glow. */
struct timer {
  u8 bit;
  u8 class; /* only for this weapon class, or 0 */
  u16 at;
  u8 wide; /* u16, as the game reads it (a perk's longer drink passes 32767); the others are s16 */
};
static const struct timer timers[] = {
    {4, 0, PERSON_ATTACK_TIME, 1},   /* attack up */
    {4, CLASS_LONG_SWORD, 0x610, 0}, /* the spirit gauge's glow, which shows as attack up */
    {5, 0, PERSON_DEFENSE_TIME, 1},  /* defense up */
    {7, 0, HUNTER_COOL_TIME, 1},
    {8, 0, HUNTER_HOT_TIME, 1},
    {9, 0, 0x10fa, 0},
    {10, 0, HUNTER_IMMUNIZER_TIME, 1},
    {11, 0, HUNTER_DEFENSE_DOWN, 0},
    {12, 0, 0x1112, 0},
};
#define TIMERS (sizeof timers / sizeof timers[0])

/* What each timer last rose to, and what it was at the last plate: the statuses', then the songs'. */
static u16 full[TIMERS + SONG_BITS], last[TIMERS + SONG_BITS];
/* The statuses' bits, then the songs', in one u32: the icon in the spot, and the frames it has left there. */
static u32 shown, wait;
static u32 held;   /* pad frames L has been held, up to HOLD */
static u32 open;   /* how far they've unfurled, up to UNFURL */
static u32 turn;   /* frames unfurled, for the rows' turns */

static u32 chosen(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 c = d ? d->buff_timers : 0;
  return c && c <= 2 ? c - 1u : (u32)rf_buff_mode - 1u;
}

/* The timer at `at`, what it's full at kept in full[k]. */
static u32 read(const u8 *unit, u32 at, u32 wide, u32 k) {
  const u32 t = *(const u16 *)(unit + at);
  const u32 left = wide || t < 0x8000 ? t : 0;
  if (!left || left > last[k]) full[k] = (u16)left;
  last[k] = (u16)left;
  return left;
}

/* An icon's rows from `top` down, at (x, y), `tint` scaled by `bright` of 255. */
static void part(u32 hud, u32 x, u32 y, u32 sprite, u32 top, const u8 *tint, u32 bright) {
  /* A cut-down copy of the sprite's record, u, v, w, h, texture, set; the routine reads it as it's called. */
  static u16 cut[SPRITE_BYTES / 2] __attribute__((aligned(4)));
  const u16 *whole = (const u16 *)(rf_buff_sprites + sprite * SPRITE_BYTES);
  for (u32 k = 0; k < SPRITE_BYTES / 2; k++) cut[k] = whole[k];
  cut[1] = (u16)(cut[1] + top);
  cut[3] = (u16)(ICON_H - top);
  /* The index that the routine's table + index * 12 wraps to `cut` (* 0xAAAAAAAB is / 3), as monster-gauge.h's. */
  const u32 index = (((u32)cut - (u32)rf_buff_sprites) >> 2) * 0xaaaaaaabu;
  rf_call10(rf_buff_sprite, hud, x, y + top, ICON_W, ICON_H - top, tint[0] * bright / 255,
            tint[1] * bright / 255, tint[2] * bright / 255, 0xff, index);
}

/* An icon with `left` of `most` to go; most 0 for one that has no timer. */
static void icon(u32 hud, u32 x, u32 y, u32 sprite, const u8 *tint, u32 left, u32 most) {
  u32 top = 0;
  if (left && left < most) top = ICON_H - (ICON_H * left + most - 1) / most;
  if (left && left <= LAST && (left >> FLASH & 1)) top = 0;
  if (top) part(hud, x, y, sprite, 0, tint, DIM);
  part(hud, x, y, sprite, top, tint, 255);
}

static u32 count(u32 bits) {
  u32 n = 0;
  for (; bits; bits &= bits - 1) n++;
  return n;
}

/* What an icon is drawn with. */
struct buff {
  u32 sprite;
  const u8 *tint;
  u32 left, most;
};
static struct buff buffs[STATUS_BITS + SONG_BITS];
_Static_assert(STATUS_BITS + SONG_BITS <= 32, "a buff is a bit of a u32");

/* Every active buff into `buffs`, by its bit; the bits. Reads every timer, active or not, to know when it rises. */
static u32 gather(const u8 *unit) {
  static const u8 white[3] = {255, 255, 255};
  const u32 statuses = *(const u16 *)(unit + UNIT_STATUSES) & ((1u << STATUS_BITS) - 1);
  const u32 songs = *(const u32 *)(unit + UNIT_SONGS) & ((1u << SONG_BITS) - 1);
  for (u32 b = 0; b < STATUS_BITS; b++)
    buffs[b] = (struct buff){rf_buff_status_sprites[b], white, 0, 0};
  for (u32 k = 0; k < TIMERS; k++) {
    if (timers[k].class && unit[UNIT_TYPE] != timers[k].class) continue;
    const u32 left = read(unit, timers[k].at, timers[k].wide, k);
    /* Of two timers, the one that ends last. */
    struct buff *b = &buffs[timers[k].bit];
    if (left > b->left) b->left = left, b->most = full[k];
  }
  for (u32 b = 0; b < SONG_BITS; b++) {
    const u32 effect = b < SONGS_IN_STEP ? b : b + 2;
    const u32 left = read(unit, SONG_TIMERS + effect * 2, 0, TIMERS + b);
    const u8 *tint = b < TINTED_FROM ? white : rf_buff_tints + rf_buff_tint_index[b - TINTED_FROM] * 4;
    buffs[STATUS_BITS + b] = (struct buff){rf_buff_song_sprites[b], tint, left, full[TIMERS + b]};
  }
  return statuses | songs << STATUS_BITS;
}

static u32 ending; /* whether one of them is in its last seconds, as last drawn */

int rf_buffs_ending(void) { return chosen() && ending; }

static void show(u32 hud, u32 x, u32 y, u32 bit) {
  const struct buff *b = &buffs[bit];
  icon(hud, x, y, b->sprite, b->tint, b->left, b->most);
}

/* The hunter's buffs from (x, y): one of them, or as far as they've unfurled. */
static void draw(u32 hud, const u8 *unit, u32 x, u32 y) {
  const u32 all = gather(unit);
  ending = 0;
  for (u32 b = 0; b < STATUS_BITS + SONG_BITS; b++) {
    if ((all >> b & 1) && buffs[b].left && buffs[b].left <= LAST) ending = 1;
  }
  if (held >= HOLD) open += open < UNFURL;
  else open -= open > 0;
  if (!all) return;
  /* The next one's turn: when this one's is up, or it ran out. */
  if (!(all >> shown & 1) || (!open && !wait)) {
    do shown = (shown + 1) & 31;
    while (!(all >> shown & 1));
    wait = TURN;
  }
  if (!open) {
    turn = 0;
    wait--;
    show(hud, x, y, shown);
    return;
  }
  const u32 rows = (count(all) + ROW_MAX - 1) / ROW_MAX;
  const u32 first = turn++ / ROW_TURN % rows * ROW_MAX;
  /* Quick off the mark, then slowing: 0 to UNFURL squared. */
  const u32 out = UNFURL * UNFURL - (UNFURL - open) * (UNFURL - open);
  /* The one in the spot goes last, over the others as they come out from under it. */
  u32 top = 32, top_x = 0;
  for (u32 b = 0, n = 0; b < 32; b++) {
    if (!(all >> b & 1)) continue;
    const u32 place = n++ - first;
    if (place >= ROW_MAX) continue; /* before `first` too, unsigned */
    const u32 at = x + STEP * place * out / (UNFURL * UNFURL);
    if (b == shown) top = b, top_x = at;
    else show(hud, at, y, b);
  }
  if (top < 32) show(hud, top_x, y, top);
}

static void pad(u8 *ctrl) {
  if (!(*(const u32 *)(ctrl + CTRL_BUTTONS) & RF_BUTTON_L)) held = 0;
  else if (held < HOLD) held++;
}

static void plate(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || !chosen()) return;
  if (m->site == (u32)rf_buff_status_site) {
    /* cap(hud, x, y, sprite): this icon is among those drawn at the next call. */
    if ((m->args[2] & 0xffff) != OWN_PLATE_Y) return;
  } else if (m->site == (u32)rf_buff_songs_site) {
    /* songs(hud, unit, x, y), which the plate calls whether there are any or not. */
    if ((m->args[3] & 0xffff) != OWN_PLATE_Y) return;
    draw(m->args[0], (const u8 *)m->args[1], (m->args[2] & 0xffff) + rf_buff_row_x[0], OWN_PLATE_Y);
  } else {
    return;
  }
  m->handled = 1;
  m->result = 0;
}

static void set(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->buff_timers = (u8)(choice + 1);
}

static const char *const names[2] = {"OFF", "ON"};
static const struct rf_setting setting = {
    "Buff timers",
    "By your name in a quest,\na buff's icon drains as\nits time runs out, then\nflashes. Hold L to see\nevery buff at once.",
    names,
    2,
    chosen,
    set,
    RF_GROUP_HUD,
    .kind = RF_ROW_SWITCH,
};

void rf_buff_timers_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 k = 0; k < TIMERS + SONG_BITS; k++) full[k] = last[k] = 0;
  shown = 31, wait = held = open = turn = ending = 0;
  if (rf_add_setting) rf_add_setting(&setting);
  rf_on(RF_HOOK_MENU, plate);
  rf_on(RF_HOOK_PAD, pad);
}
