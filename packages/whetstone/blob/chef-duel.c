/* @fpu: it places actors and the camera */
/*
 * Chef cook-off (house.chefDuel): a Cook-off row on the Felyne Kitchen's board,
 * above BBQ Service, once the Village's 3-star urgent quest is cleared. The
 * player picks one of their chefs, a rival chef comes to the kitchen's big
 * stove, and the two trade dishes on its top while the hunter stands by, arms
 * folded, and the camera cuts between them. The player's chef earns
 * experience, more for a win, and a win now and then finds a monster's part in
 * the dish ("What's this?"), one of the recent hunts', for the Item Box. See src/patches/chef-duel.ts, which finds the
 * game's addresses on each disc, and docs/chef-cook-off.md.
 *
 * The rules: three whisks each, and the loser of a turn drops one. Each turn
 * the rival serves a dish of two ingredients with a power. A real one is any
 * pair the kitchen's tier makes a meal without a drawback of; a bluff is one
 * of its bad pairs, at 3 or 4 more power than it's worth, served with a shifty
 * look and a grumble. The player answers with a card, an ingredient whose
 * power is its own (1, plus its tier) plus the chef's speciality in its
 * category (0 to 3): it has to beat the dish, and has ORDER_UP more when it
 * makes an Attack or Defense meal with either of the dish's ingredients
 * ("Order up!"). Or the player calls the dish a bad recipe ("Nya-bjection!"),
 * which costs no card, but two whisks if it's a real one. A card served is
 * gone, and another drawn: the hand is always five. The screen never says a
 * dish is a bluff: the recipe and the rival's tell do.
 *
 * Hooks, all calls of hook 8 (rf_menu): the Kitchen Board's cursor move,
 * list box, row names, help and buzz (the Cook-off row is the board's row 6,
 * out of its open table's range; on screen it's the fourth), the town HUD's
 * layer-11 draw (every other frame while the town's HUD draws: the duel runs
 * and draws there, as intro.c's window does), the camera update's call of
 * look(renderer) (the duel's camera goes into the renderer just before), the
 * chefs' check (where the chefs' actors are found), and the HUD's name
 * plates and the names over the chefs' heads (both hidden during a duel).
 * The pad hook reads the buttons and keeps them from the game.
 */
/* @small: the kitchen only */
#include "rf.h"
#include "pad-lock.h"
#include "rf-util.h"
#include "town-felyne.h"
#include "chef-duel-data.h"
#include "duel-pan.h"
#include "hunt-log.h"

/* Found per disc (src/patches/chef-duel.ts). */
extern u8 *const rf_duel_kitchen[];   /* the global holding the Felyne Kitchen */
extern const u8 rf_duel_xp[];         /* xp(k, chef, xp): a chef's XP; 1 on a level up */
extern u8 *const rf_duel_save[];      /* the global holding the save */
extern u8 *const rf_duel_hud[];       /* the global holding the HUD the message box draws with */
extern const u8 rf_duel_box_open[];   /* the HUD's byte set while a message is up (s8) */
extern const u8 rf_duel_check[];      /* a chef's check(town, npc, bubble) */
extern const u8 rf_duel_layer[];      /* the town HUD's layer-11 draw(hud) */
extern const u8 rf_duel_look[];       /* look(renderer): eases the view to the camera, builds it */
extern const u8 rf_duel_names[];      /* names(hud, 0): the town HUD's name plates */
extern const u8 rf_duel_filter[];    /* filter(hud, linear): the HUD's texture filter, 0 nearest */
extern const u8 rf_duel_labels[];     /* labels(hud): the names over the chefs' and Comrades' heads */
extern const u8 rf_duel_sound_at[];   /* soundAt(object, bank, id, 0, volume, 0, &position, 2, [sp] 0, 0, 0) */
extern const u8 rf_duel_story[];      /* story(town, step): whether the story is that far */
extern u32 *const rf_duel_town[];     /* the global story() takes */
extern const u8 rf_duel_title[];      /* its value: the board's title ID, the Cook-off row's in the table */
/* The board's calls, by their sites: nav(menus, row, rows), box(hud, rect, title, row, 0xff, 0),
   text(menus, id) for a row and print(printer, x, y, colour, text) its text, help(board, row, 0), text(menus, id) in help(), sound(menus, 7). */
extern const u8 rf_duel_nav_site[];
extern const u8 rf_duel_cursor_site[];
extern const u8 rf_duel_row_site[];
extern const u8 rf_duel_row_print_site[]; /* print(printer, x, y, colour, text): the row's text */
extern const u8 rf_duel_help_site[];
extern const u8 rf_duel_help_text_site[];
extern const u8 rf_duel_buzz_site[];
/* Its value: 0 in what players get; for testing, 1 opens the row from the start and every win finds a
   part, 2 also starts a cook-off on entering the kitchen. Weak, or its tests for 0 are dropped. */
extern const u8 rf_duel_test[] __attribute__((weak));
/* The music (channel 0 the town's, 1 the kitchen's own): the kitchen's calls of it. */
extern u8 *const rf_duel_music[];      /* the global holding the music object */
extern const u8 rf_duel_music_play[];  /* play(music, channel, track, 0x7f): at the music's own volume */
extern const u8 rf_duel_music_fade[];  /* fade(music, channel, frames): down to silence */
extern const u8 rf_duel_music_pause[]; /* pause(music, channel, on) */
extern const u8 rf_duel_music_back[];  /* back(music, channel, frames): up to its own volume */
extern const u8 rf_duel_music_playing[]; /* playing(music, channel): whether its track still plays */
extern const u8 rf_duel_cooking[];     /* its value: the track the chefs cook a meal to */
extern u8 *const rf_duel_tracks[];     /* the global holding the tracks' object: their files in memory */
/*
 * The Item Box for a part found in the dish, besides rf-util.h's (src/patches/chef-duel.ts): all of
 * them and rf_add_to_box found, or all 0 and no parts found.
 */
extern const u8 rf_item_seen[]; /* item_seen(save, item), as the game after a send */
extern const u8 rf_item_name[]; /* name(save, item): its name, in the game's text */
extern const u8 rf_box_count[]; /* count(0, item): how many the box holds */
/* Weak here so its test for 0 stands: rf-util.h's declaration would let the compiler drop it. */
extern const u8 rf_add_to_box[] __attribute__((weak));
/* The hunts kept, with Hunt Statistics (hunt-log.c); none without it. */
extern const struct hunt_record *rf_hunts_recent(u32 back) __attribute__((weak));
extern const struct hunt_extra *rf_hunts_extra(const struct hunt_record *r) __attribute__((weak));

/* The Kitchen Board: its state (2 closes it), whether a row is open, its step, the row. */
#define BOARD_STATE 0
#define BOARD_OPEN 1
#define BOARD_STEP 2
#define BOARD_ROW 5
#define BOARD_CLOSING 2
#define BOARD_ROWS 7
#define COOK_OFF_ROW 6   /* the board's number for it */
#define COOK_OFF_SHOWN 3 /* where it shows: before BBQ Service */
#define SOUND_BOARD_OPEN 0
/* The story's step for the Village's 3-star urgent quest. */
#define STORY_STEP 3

/* An actor (the hunter, a chef): position (three copies), facing, motion. */
#define PERSON_COMRADE 32 /* a Felyne Comrade at home */
#define BUBBLE 0x484     /* u8: the speech bubble over them; while clear, each frame asks check(…, 1) */
#define BUSY 0x482       /* s8: 1, and the hunter facing them can't talk to them: no red marker. Cleared each frame */
/* The hunter's town action: category, sub-action and step (set() in lobby_task writes them). */
/* Sub-action 8 at step 1 waits on its motion, leaving it be: the hunter holds a pose there. */
#define HOLD 8
#define M_ARMS_FOLDED 660

/* The renderer: the camera's eye and target, and the view's, eased towards them before look(). */
#define EYE 0x20
#define TARGET 0x30
#define VIEW_EYE 0xb40
#define VIEW_TARGET 0xb50

#define VILLAGE_OPEN 0x111d
#define STICK_CENTRE 128

#define SCREEN_W 480
#define SCREEN_H 272
#define GLYPH 14
#define COLUMN 7
#define ROW 16

/*
 * The chefs' motions, by what they're for: record + 1000 in the Felynes' own pack. To give a moment
 * another, change it here. Never 1019 or 1020 (a pumpkin, which freezes the game) nor 1086 (crashes
 * PPSSPP); 1018, 1068, 1077, 1078 and 1089 carry a prop too, and 1098 runs off the stove.
 */
enum {
  MO_STAND,  /* at rest; as a line's, none */
  MO_ENTER,  /* the rival's boast as it lands */
  MO_ANSWER, /* the player's chef, ready to cook */
  MO_SERVE,  /* the rival, sure of its dish */
  MO_SHIFTY, /* the rival, bluffing: nothing else plays this one */
  MO_PLAY,   /* a card that beats the dish */
  MO_ACCUSE, /* Nya-bjection! */
  MO_PANIC,  /* the rival, caught */
  MO_BOAST,  /* the rival, its dish unbeaten */
  MO_SULK,   /* a whisk dropped, the cook-off lost */
  MO_DANCE,  /* the winner */
  MOTIONS
};
static const u16 motions[MOTIONS] = {
    [MO_STAND] = 1001,
    [MO_ENTER] = 1087,  /* arms folded, its head thrown back */
    [MO_ANSWER] = 1091, /* a leap, a paw in the air */
    [MO_SERVE] = 1052,  /* a paw held out to the dish */
    [MO_SHIFTY] = 1004, /* a look over each shoulder */
    [MO_PLAY] = 1075,   /* both paws thrown out */
    [MO_ACCUSE] = 1082, /* an arm pointed, and held */
    [MO_PANIC] = 1083,  /* its paws to its head, then cowering */
    [MO_BOAST] = 1045,  /* a wave of both arms */
    [MO_SULK] = 1031,   /* reels, and falls flat */
    [MO_DANCE] = 1093,  /* struts and poses, a paw in the air */
};
/*
 * What a motion does once it's played through: the stand, itself again, or it stays. None of their
 * last poses is their first, so each goes round with a blend, where the game's own loop jumps.
 */
enum { END_STAND, END_AGAIN, END_STAY };
static const u8 ends[MOTIONS] = {
    [MO_SHIFTY] = END_AGAIN, /* a bluff's look goes on while its line is up */
    [MO_SULK] = END_STAY,
    [MO_DANCE] = END_AGAIN,
};
#define LIVELY 50      /* hook calls (two frames each) a motion other than the stand plays, at least */
#define LIVELY_MAX 300 /* and at most, its line still up */

/*
 * The set: the kitchen's big stone stove, its pots along the back of its top and the shelves
 * behind it. The two chefs stand on its top, before the pots, and the hunter behind it between
 * them; the camera looks straight at it. The other Felynes wait out of shot, behind the camera.
 */
#define SET_X 5000.0f
#define SET_Z 4960.0f    /* on the stove's top, before its pots */
#define COUNTER 90.0f    /* the stove top's height */
#define APART 90.0f      /* each chef from the middle */
#define HUNTER_X 5000.0f /* the hunter: behind the stove, between the two */
#define HUNTER_Y 0.0f
#define HUNTER_Z 4850.0f
#define OFFSTAGE_Z 5950.0f /* the other Felynes, behind the camera */
/* The chefs face each other, turned 30 degrees to the camera (0 faces it, 0x4000 is +x). */
#define FACING_LEFT 0x2aab
#define FACING_RIGHT 0xd555
#define FACING_HUNTER 0x0000

#define CALM 4 /* hook calls of calm (no message, no menu) before it starts */
#define FADE 6 /* hook calls to black, and out of it */
#define WHISKS 3
#define HAND 5
#define XP_WIN 50
#define XP_LOSE 20
#define ORDER_UP 3         /* what a meal pair adds to a card */
#define PAIRED 1           /* a dish's second ingredient, on top of the stronger's power */
#define FALSE_CALL 2       /* the whisks calling out a real dish costs; a turn lost any other way, one */
#define BLUFF 33           /* the chance, in 100, that a dish is a bluff */
#define BLUFF_CORNERED 50  /* and with the rival on its last whisk */
#define BLUFF_MORE 3       /* a bluff's power over its worth: this, or one more */
#define FIND_CHANCE 8      /* one win in this many looks for a part in the dish */
#define FIND_HUNTS 5       /* the recent hunts it can be one of */
#define FILL_TO 2          /* a part is found only while the Item Box holds fewer than this */

typedef struct {
  u8 cat, ingredient;
} card_t;

/* A chef's jump: hook calls it takes are in hop_calls. */
enum { HOP_NONE, HOP_DROP, HOP_UP, HOP_FORWARD, HOP_RECOIL, HOPS };

typedef struct {
  u8 record;  /* the player's chef: its save record */
  u8 name;    /* its name byte */
  u8 type;
  u8 *actor;
  u8 whisks;
  u8 motion;  /* MO_* */
  u8 started;
  u8 hold;    /* a lively motion lasts while the line it came with is up */
  u16 time;   /* hook calls it has played */
  u8 hop, hop_time;
} chef_t;

/* What the presenter shows, a line at a time; the duel's logic queues them. */
#define ME 0
#define RIVAL 1
#define KITCHEN 2 /* the speaker that's neither chef */
enum { SHOT_WIDE, SHOT_LEFT, SHOT_RIGHT, SHOT_PICK };
#define LINE_BYTES 256 /* three full lines of Japanese; src/locale-limits.ts has it too */
#define QUEUE 4
typedef struct {
  u8 speaker;
  u8 delay;        /* hook calls before its slam, its box and its sounds */
  u8 shake, flash; /* hook calls the slam shakes the camera; whether the screen flashes */
  u8 motion[2];    /* each chef's, MO_STAND for none new */
  u8 hop;          /* the speaker's */
  u8 sound;        /* a menu sound, 0 for none */
  u8 voice, volume; /* the speaker's voice, 0 for none */
  const char *shout;
  char text[LINE_BYTES];
} line_t;

/* PICKING: the chef list over the board; PENDING: waiting for the board to close. */
enum { IDLE, PICKING, PENDING, RUNNING };
/* The logic's steps, each run once the lines of the one before are read. */
enum { S_START, S_RIVAL_SERVE, S_PICK, S_CLASH, S_WHISK_DROP, S_RESULT, S_DONE };

static u8 state;
static u8 step;
static u32 frames, last_drawn, calm;
static u16 held, pressed;
static u8 swallow, tested;
/*
 * One cook-off until a quest ends or the hunter sleeps. Not in the save: the bed saves before it
 * tells us, so a save made there would load with the cook-off still spent.
 */
static u8 cooked;
static u32 seed;

static u8 *chef_actors[CHEF_COUNT];
#define COMRADES 4
static u8 *comrade_actors[COMRADES];
static chef_t chefs[2]; /* the player's (left), the rival (right) */
static u8 choices[CHEF_COUNT]; /* the player's chefs to choose from: save records */
static u8 choice_n, choice;
static u8 rules_up; /* the rules over the chef list */
static u8 picked;   /* the chef picked on the board: its save record */
static u8 mute;     /* the board's list gave up: the game gets no buttons until they're let go */

static card_t hand[HAND]; /* the player's */
static u8 cursor;
static card_t dish[2];        /* the rival's dish */
static u8 dish_power, bluffing;
static char boast[LINE_BYTES]; /* what the rival said of it */
static u8 tier;
static u8 called;             /* the player's answer: the dish called out, else the card at `cursor` */
static u8 loser;              /* who lost the turn */
static u8 dropped;            /* the whisks they dropped by it */
static u32 drop_time;         /* hook calls since `loser`'s whisk fell; past DROP_CALLS at rest */
static u32 pick_time;         /* hook calls the pick has been up */

static u32 last_confirm;      /* the frame of the last confirm press: two quick ones skip a line */
static u8 music;              /* the cooking track is on */
static s8 victor = -1;        /* the chef that won, dancing; -1 before the result */
static u32 party;             /* hook calls since it won */
static u32 pending;           /* hook calls the board has taken to close */
static u8 fade_in;            /* the duel's first calls, out of black */
static u32 music_frames;

static line_t queue[QUEUE];
static u8 queued, shown;     /* lines queued, the one showing */
static u32 line_frames;      /* hook calls the line has shown */
static u32 revealed;         /* its characters shown so far */
static char shown_text[LINE_BYTES];
static u8 shot = SHOT_WIDE;
#define NO_SHOT 0xff
static u8 seen_shot = NO_SHOT; /* the shot the camera is at: none outside a duel */
static u8 shaking, flashing;

/* Where someone was, and the motion they played. */
typedef struct {
  u8 *actor;
  float at[3];
  u16 facing, motion;
} spot_t;
static spot_t home;                           /* the hunter's */
static spot_t homes[CHEF_COUNT + COMRADES]; /* the Felynes', put back after: a chef's by its record, then the Comrades' */

/* The Kitchen Board, as its list last drew; whether its help is the Cook-off row's. */
static u8 *board;
static u8 help_cook_off;

/* ---- small helpers ---- */

/*
 * Out of line: the drawing helpers, whose many calls would each be a copy of them (4 KB of the
 * blob), and what hook() leads to, so a call of hook 8 that isn't the cook-off's costs little.
 */
#define NOINLINE __attribute__((noinline))

static int valid(const void *p) { return rf_in_ram_words(p); }

/* Zeroes a struct: bytes written one by one, as there's no memset to call. */
static void clear(void *p, u32 bytes) {
  volatile u8 *b = p;
  while (bytes--) *b++ = 0;
}

static u32 rnd(u32 n) {
  seed = seed * 1103515245u + 12345u;
  return n ? (seed >> 16) % n : 0;
}

static u8 *save(void) { return *rf_duel_save; }
static u8 *record(u32 i) { return save() + SAVE_CHEFS + i * FELYNE_BYTES; }

static const char *chef_name(const chef_t *c) {
  return c->name < DUEL_CHEF_NAMES ? duel_chef_names_text + duel_chef_names[c->name] : "Chef";
}
static const char *ingredient_name(u32 i) {
  return i < DUEL_INGREDIENTS ? duel_ingredient_names_text + duel_ingredient_names[i] : "?";
}
/* Each category's icon, an item's, as hall-meals.c draws the menu's. */
static const u16 category_icons[] = {43, 163, 239, 196, 187, 21, 18};

#define SOUND_SLAM 25

/*
 * The music: the town's on channel 0, the kitchen's own (its menu, its cooking) on 1. As a meal
 * does: the town's faded out and paused, the cooking track on 1; after, the town's back.
 */
#define TOWN_MUSIC 0
#define KITCHEN_MUSIC 1
#define MUSIC_FADE 8   /* frames */
#define MUSIC_PAUSE 16 /* hook calls after the fade starts, the town's paused */
static void music_call(const u8 *fn, u32 channel, u32 a, u32 b) {
  u8 *m = *rf_duel_music;
  if (valid(m)) rf_call8(fn, (u32)m, channel, a, b, 0, 0, 0, 0);
}

/*
 * The cooking track (the same file on all four discs, sound/stream/others/SD_KAIKO.at3) builds
 * to a crescendo and ends; the duel loops its first two bars instead. The track is an ATRAC3
 * file in memory, with no loop: the duel gives it one while the cook-off plays it, written over
 * its header and first frame (a smpl chunk with a loop doesn't fit in the header, and the first
 * frame is the encoder's delay), and puts both back after. The music's tracks: a table in the
 * object rf_duel_tracks holds, {clip, size, size, id} each.
 */
#define TRACKS 21
#define TRACK_FIRST 0x30
#define TRACK_BYTES 16
#define TRACK_ID 0xc
#define CLIP_FMT 0x0c
#define CLIP_FACT 0x34
#define CLIP_SMPL 0x44
#define CLIP_FRAME 0x180  /* bytes a frame */
#define CLIP_DATA 0x44    /* its data chunk, before */
#define CLIP_KEEP (CLIP_DATA + 8 + CLIP_FRAME) /* the bytes the loop goes over */
#define CLIP_SAMPLES 308992 /* the track's, in its fact chunk */
#define CLIP_DELAY 0x400
#define CLIP_FRAME_SAMPLES 1024
/* The loop, in the smpl chunk's samples (the frame the header took gone): 0.167 s to 3.599 s of the
   track, two bars (3.432 s), ending just before the crescendo's first beat. Its end is the last
   sample of a frame, so a player that decodes whole frames (PPSSPP) loops on the same beat. */
#define LOOP_START 6276
#define LOOP_END 157626
static u8 clip_kept[CLIP_KEEP];
static u8 *clip_looped;
static u32 get32(const u8 *p) { return p[0] | p[1] << 8 | p[2] << 16 | (u32)p[3] << 24; }
static void set32(u8 *p, u32 v) { p[0] = (u8)v, p[1] = (u8)(v >> 8), p[2] = (u8)(v >> 16), p[3] = (u8)(v >> 24); }
/* Characters, not a string: strings are what a translation swaps (docs/localization.md). */
static int tag(const u8 *p, char a, char b, char c, char d) {
  return p[0] == a && p[1] == b && p[2] == c && p[3] == d;
}
static u8 *cooking_clip(void) {
  u8 *t = *rf_duel_tracks;
  if (!valid(t)) return 0;
  for (u32 i = 0; i < TRACKS; i++) {
    u8 *e = t + TRACK_FIRST + i * TRACK_BYTES;
    if (*(u16 *)(e + TRACK_ID) == (u32)rf_duel_cooking) {
      u8 *clip = *(u8 **)e;
      return valid(clip) ? clip : 0;
    }
  }
  return 0;
}
static void loop_cooking(void) {
  u8 *c = cooking_clip();
  /* Only the track as it's known: its header, its frames, its length. */
  if (!c || !tag(c, 'R', 'I', 'F', 'F') || !tag(c + CLIP_FMT, 'f', 'm', 't', ' ') || get32(c + CLIP_FMT + 4) != 0x20 ||
      *(u16 *)(c + CLIP_FMT + 8 + 12) != CLIP_FRAME || !tag(c + CLIP_FACT, 'f', 'a', 'c', 't') ||
      get32(c + CLIP_FACT + 4) != 8 || get32(c + CLIP_FACT + 8) != CLIP_SAMPLES ||
      get32(c + CLIP_FACT + 12) != CLIP_DELAY || !tag(c + CLIP_DATA, 'd', 'a', 't', 'a'))
    return;
  for (u32 k = 0; k < CLIP_KEEP; k++) clip_kept[k] = c[k];
  set32(c + CLIP_FACT + 8, CLIP_SAMPLES - CLIP_FRAME_SAMPLES);
  /* The smpl chunk runs to the data's new start: its own, then one loop, then nothing. */
  u8 *s = c + CLIP_SMPL;
  const u32 size = CLIP_KEEP - 8 - CLIP_SMPL - 8;
  for (u32 k = 0; k < 8 + size; k++) s[k] = 0;
  s[0] = 's', s[1] = 'm', s[2] = 'p', s[3] = 'l';
  set32(s + 4, size);
  set32(s + 8 + 8, 1000000000u / 44100); /* its sample period, in ns */
  set32(s + 8 + 12, 60);                 /* middle C */
  set32(s + 8 + 28, 1);                  /* one loop */
  set32(s + 8 + 32, size - 36 - 24);     /* the rest, sampler data */
  set32(s + 8 + 36 + 8, LOOP_START);
  set32(s + 8 + 36 + 12, LOOP_END);
  u8 *d = s + 8 + size;
  d[0] = 'd', d[1] = 'a', d[2] = 't', d[3] = 'a';
  set32(d + 4, get32(clip_kept + CLIP_DATA + 4) - CLIP_FRAME);
  clip_looped = c;
}
static void unloop_cooking(void) {
  u8 *c = clip_looped;
  clip_looped = 0;
  /* Put back only if it's still the looped track (leaving the kitchen frees it). */
  if (!c || !valid(c) || !tag(c + CLIP_SMPL, 's', 'm', 'p', 'l')) return;
  for (u32 k = 0; k < CLIP_KEEP; k++) c[k] = clip_kept[k];
}

static void music_on(void) {
  loop_cooking();
  music_call(rf_duel_music_fade, TOWN_MUSIC, MUSIC_FADE, 0);
  music_call(rf_duel_music_play, KITCHEN_MUSIC, (u32)rf_duel_cooking, 0x7f);
  music = 1;
  music_frames = 0;
}
/* The town's paused once faded; the cooking track, a short piece, again whenever it ends. */
static void music_tick(void) {
  u8 *m = *rf_duel_music;
  if (!music || !valid(m)) return;
  if (music == 1 && ++music_frames >= MUSIC_PAUSE) {
    music_call(rf_duel_music_pause, TOWN_MUSIC, 1, 0);
    music = 2;
  }
  if (!(rf_call8(rf_duel_music_playing, (u32)m, KITCHEN_MUSIC, 0, 0, 0, 0, 0, 0) & 0xff)) {
    music_call(rf_duel_music_play, KITCHEN_MUSIC, (u32)rf_duel_cooking, 0x7f);
  }
}
/*
 * A chef's voice: the Felyne Kitchen's own sound bank (the kitchen's third, snd_ailuk), played at
 * the chef as the town plays a Felyne's: three words on the stack, all 0.
 */
#define KITCHEN_BANK 3
#define VOICE_VOLUME 192
#define QUIET_VOLUME 112 /* the bluff's tell */
#define MEOW 22   /* a happy meow */
#define GRUMBLE 2 /* a grumbly, annoyed one */
static void voice(u32 id, u32 volume, const u8 *actor) {
  u8 *o = *rf_sound_object;
  if (!valid(o) || !valid(actor)) return;
  register u32 r4 __asm__("$4") = (u32)o;
  register u32 r5 __asm__("$5") = KITCHEN_BANK;
  register u32 r6 __asm__("$6") = id;
  register u32 r7 __asm__("$7") = 0;
  register u32 r8 __asm__("$8") = volume;
  register u32 r9 __asm__("$9") = 0;
  register u32 r10 __asm__("$10") = (u32)(actor + UNIT_POSITION);
  register u32 r11 __asm__("$11") = 2;
  register u32 r25 __asm__("$25") = (u32)rf_duel_sound_at;
  __asm__ volatile(".set push\n.set noreorder\naddiu $sp, $sp, -16\nsw $0, 0($sp)\nsw $0, 4($sp)\n"
                   "sw $0, 8($sp)\njalr $25\nnop\naddiu $sp, $sp, 16\n.set pop"
                   : "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r9),
                     "+r"(r10), "+r"(r11), "+r"(r25)
                   :
                   : "$1", "$2", "$3", "$12", "$13", "$14", "$15", "$24", "$31", "hi", "lo",
                     "memory" RF_CALL_FPU_CLOBBERS);
}
static void music_off(void) {
  if (!music) return;
  music_call(rf_duel_music_fade, KITCHEN_MUSIC, MUSIC_FADE, 0);
  music_call(rf_duel_music_pause, TOWN_MUSIC, 0, 0);
  music_call(rf_duel_music_back, TOWN_MUSIC, MUSIC_FADE, 0);
  unloop_cooking();
  music = 0;
}

static const char *confirm_icon(void) { return rf_confirm_is_cross() ? "~B01" : "~B00"; }

/*
 * Text: a buffer appended to, whole characters: half of one (a translation's "¡" is two bytes)
 * freezes the game, whose printer finds it 0 bytes long and never gets past it.
 */
static NOINLINE char *put(char *p, const char *end, const char *s) {
  for (u32 n; *s && p + (n = rf_utf8_step(s)) < end;)
    while (n--) *p++ = *s++;
  *p = 0;
  return p;
}
static char *put_number(char *p, const char *end, u32 n) {
  char digits[11];
  *rf_number(digits, n) = 0;
  return put(p, end, digits);
}

/* Text at its own size, whatever the last window left the printer's at. */
static NOINLINE void print(s32 x, s32 y, const char *s) {
  u8 *printer = *rf_printer;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = GLYPH;
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)"%s", (u32)s, 0, 0, 0);
}

/* A category's item icon, sampled nearest: a window before it leaves the HUD's filter linear. */
static NOINLINE void icon(u8 *hud, u32 cat, s32 x, s32 y, u32 size) {
  ((void (*)(u8 *, u32))rf_duel_filter)(hud, 0);
  rf_call8(rf_item_icon, (u32)hud, category_icons[cat], (u32)x, (u32)y, size, size, 0, 0xff);
}

static NOINLINE void fill(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb, u32 alpha) {
  if (w <= 0 || h <= 0) return;
  rf_call9(rf_fill, (u32)hud, (u32)x & 0xffff, (u32)y & 0xffff, (u32)w, (u32)h, rgb >> 16,
           (rgb >> 8) & 0xff, rgb & 0xff, alpha);
}

/*
 * window()'s frames (its rect's style; 5 and up draw nothing): the lines' box, the
 * chefs' plates and the chef list.
 */
enum {
  FRAME_CARD = 0, /* green, an orange dotted edge: "… received." */
  FRAME_PANEL = 1, /* slate, striped bars above and below */
  FRAME_MENU = 3, /* slate, striped bars and corners: the menus' box */
  FRAME_NONE = 5, /* no frame: the text alone */
};

static NOINLINE void window(u8 *hud, s32 x, s32 y, s32 w, s32 h, u8 style) {
  rf_rect r = {(u16)x, (u16)y, (u16)w, (u16)h, GLYPH, GLYPH, 0, style, 0, 0, ROW, {0}};
  rf_draw_window(hud, &r, 0, 0xff);
}

/* A box's edge, a pixel thick. */
static void frame(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb) {
  fill(hud, x, y, w, 1, rgb, 0xff);
  fill(hud, x, y + h - 1, w, 1, rgb, 0xff);
  fill(hud, x, y + 1, 1, h - 2, rgb, 0xff);
  fill(hud, x + w - 1, y + 1, 1, h - 2, rgb, 0xff);
}

/*
 * The cook-off's drawing goes over everything, between these two: the top layers, unstretched, and
 * the printer's glyph size as it was after. False, and nothing to undo, without a printer.
 */
static u8 under[4];
static int top_begin(u8 *hud) {
  u8 *printer = *rf_printer;
  if (!valid(printer)) return 0;
  if (rf_ratio_middle) rf_ratio_middle();
  under[0] = hud[HUD_LAYER], under[1] = printer[PRINTER_LAYER];
  under[2] = printer[PRINTER_GLYPH_W], under[3] = printer[PRINTER_GLYPH_H];
  hud[HUD_LAYER] = TOP_LAYER;
  printer[PRINTER_LAYER] = TOP_TEXT_LAYER;
  return 1;
}
static void top_end(u8 *hud) {
  u8 *printer = *rf_printer;
  hud[HUD_LAYER] = under[0], printer[PRINTER_LAYER] = under[1];
  printer[PRINTER_GLYPH_W] = under[2], printer[PRINTER_GLYPH_H] = under[3];
  if (rf_ratio_middle_done) rf_ratio_middle_done();
}

/* ---- the rules ---- */

static u32 pair(u32 a, u32 b) {
  if (a > b) {
    const u32 t = a;
    a = b;
    b = t;
  }
  return a * DUEL_CATEGORIES - a * (a - 1) / 2 + (b - a);
}
/* The meal two categories make at the kitchen's tier, a MEAL_*. */
static u32 meal(u32 a, u32 b) { return duel_meals[tier][pair(a, b)]; }
static u32 speciality(const chef_t *c, u32 cat) {
  return c->type < DUEL_CHEF_TYPES ? duel_affinity[c->type][cat] : 0;
}
/* An ingredient's power in a chef's paws: 1, its tier (the chefs it needs, less one), the speciality. */
static u32 raw(const chef_t *c, const card_t *k) {
  return 1 + k->ingredient / 16u + speciality(c, k->cat);
}
/* The dish's ingredient a card makes an Attack or Defense meal with, 1 or 2, or 0 for neither. */
static u32 pairing(const card_t *k) {
  return meal(k->cat, dish[0].cat) == MEAL_STAT ? 1 : meal(k->cat, dish[1].cat) == MEAL_STAT ? 2 : 0;
}
/* What a card of the player's has against the dish. */
static u32 power(const card_t *k) {
  return raw(&chefs[ME], k) + (pairing(k) ? ORDER_UP : 0);
}

/* One of a category's ingredients the kitchen's tier can cook. */
static card_t ingredient_of(u32 cat) {
  card_t k = {(u8)cat, 0};
  u8 options[DUEL_INGREDIENTS];
  u32 n = 0;
  for (u32 i = 0; i < DUEL_INGREDIENTS; i++)
    if (duel_ingredient_category[i] == cat && i / 16 <= tier) options[n++] = (u8)i;
  k.ingredient = n ? options[rnd(n)] : 0;
  return k;
}
static card_t draw_card(void) { return ingredient_of(rnd(DUEL_CATEGORIES)); }
/* A card served: gone from the hand, and another drawn. */
static void spend(u32 k) {
  for (; k < HAND - 1; k++) hand[k] = hand[k + 1];
  hand[HAND - 1] = draw_card();
}

/*
 * The rival's dish: two ingredients, a pair that's bad at the kitchen's tier for a bluff and any
 * other for a real one. Its power is the stronger ingredient's, and one for the other; a bluff
 * says it has 3 or 4 more.
 */
static void cook(void) {
  const chef_t *r = &chefs[RIVAL];
  bluffing = rnd(100) < (r->whisks == 1 ? BLUFF_CORNERED : BLUFF);
  u8 pairs[DUEL_PAIRS][2];
  u32 n = 0;
  for (u32 a = 0; a < DUEL_CATEGORIES; a++) {
    for (u32 b = a; b < DUEL_CATEGORIES; b++) {
      if ((meal(a, b) == MEAL_BAD) != bluffing) continue;
      pairs[n][0] = (u8)a, pairs[n++][1] = (u8)b;
    }
  }
  const u32 k = rnd(n), first = rnd(2);
  dish[0] = ingredient_of(pairs[k][first]);
  /* Two of one category aren't the same ingredient twice, where it has another. */
  for (u32 tries = 0; tries < 8; tries++) {
    dish[1] = ingredient_of(pairs[k][first ^ 1]);
    if (dish[1].ingredient != dish[0].ingredient) break;
  }
  const u32 a = raw(r, &dish[0]), b = raw(r, &dish[1]);
  dish_power = (u8)((a > b ? a : b) + PAIRED + (bluffing ? BLUFF_MORE + rnd(2) : 0));
}

/* ---- the presenter's queue ---- */

static line_t *line(u32 speaker, const char *shout) {
  line_t *l = &queue[queued < QUEUE ? queued++ : QUEUE - 1];
  clear(l, __builtin_offsetof(line_t, text) + 1);
  l->speaker = (u8)speaker;
  l->shout = shout;
  if (shout) l->shake = 10;
  return l;
}
/* A shout that hits hard: a flash and a longer shake. */
static void hard(line_t *l) {
  l->flash = 1;
  l->shake = 16;
}
/* Text added to a line's. */
static void add(line_t *l, const char *s) { put(l->text + rf_length(l->text), l->text + LINE_BYTES, s); }
static void add_number(line_t *l, u32 n) { put_number(l->text + rf_length(l->text), l->text + LINE_BYTES, n); }
/* Text in the game's highlight yellow, the cook-off's gold. */
static char *put_gold(char *p, const char *end, const char *s) {
  p = put(p, end, "~C05");
  p = put(p, end, s);
  return put(p, end, "~C00");
}
/*
 * The dish, as the rival names it: each ingredient after its category's icon, then its power. Two
 * codes of the box's own (draw_box): ~I and the category's number, an icon; ~P00, the power.
 */
static char *put_dish(char *p, const char *end) {
  for (u32 k = 0; k < 2; k++) {
    const char code[] = {'~', 'I', '0', (char)('0' + dish[k].cat), 0};
    p = put(p, end, k ? " + " : "");
    p = put(p, end, code);
    p = put_gold(p, end, ingredient_name(dish[k].ingredient));
  }
  return put(p, end, "  ~P00");
}

/* The entrances, and the quick tip before a save's first cook-off. */
static void start(void) {
  line_t *l = line(RIVAL, "COOK-OFF!");
  l->delay = 8; /* as it lands */
  l->flash = 1;
  l->hop = HOP_DROP;
  l->motion[RIVAL] = MO_ENTER;
  l->voice = GRUMBLE, l->volume = VOICE_VOLUME;
  add(l, "So this is Pokke's famous kitchen?\nI've tasted better at a hot spring stall!");
  l = line(ME, 0);
  l->hop = HOP_UP;
  l->motion[ME] = MO_ANSWER;
  l->sound = SOUND_CHOOSE;
  add(l, "Leave it to me, nya! Let's cook!");
  struct rf_save_data *data = rf_save_data();
  if (!data->cook_off_tip) {
    data->cook_off_tip = 1;
    l = line(KITCHEN, 0);
    add(l, "Beat their dish, or hit ~B03 to call out a bad recipe!\n"
             "Three whisks each, and a false call costs two.\nFirst to zero loses!");
  }
  step = S_RIVAL_SERVE;
}

/* The rival's dish, and the tell of a bluff: the look, and a grumble where a real one chimes. */
static void serve(void) {
  cook();
  char *t = put(boast, boast + LINE_BYTES, "Try beating my dish!\n");
  put_dish(t, boast + LINE_BYTES);
  line_t *l = line(RIVAL, 0);
  l->motion[RIVAL] = bluffing ? MO_SHIFTY : MO_SERVE;
  if (bluffing) l->voice = GRUMBLE, l->volume = QUIET_VOLUME;
  else l->sound = SOUND_CHOOSE;
  add(l, boast);
  cursor = 0;
  step = S_PICK;
}

/* The player's answer to the dish. */
static void clash(void) {
  line_t *l;
  if (called && bluffing) {
    loser = RIVAL;
    l = line(ME, "NYA-BJECTION!");
    hard(l);
    l->motion[ME] = MO_ACCUSE;
    add(l, "~C05");
    add(l, ingredient_name(dish[0].ingredient));
    add(l, " & ");
    add(l, ingredient_name(dish[1].ingredient));
    add(l, "?!~C00\nThat's a bad combo, nya!");
    l = line(RIVAL, 0);
    l->motion[RIVAL] = MO_PANIC;
    l->hop = HOP_RECOIL;
    l->voice = GRUMBLE, l->volume = VOICE_VOLUME;
    add(l, "N-nya?! You noticed?!");
  } else if (called) {
    loser = ME;
    l = line(KITCHEN, "HOLD IT!");
    l->motion[ME] = MO_SULK;
    l->sound = SOUND_BACK;
    add(l, "That's a real recipe!\nA false call costs two whisks!");
  } else {
    const card_t card = hand[cursor];
    const u32 p = power(&card), with = pairing(&card);
    spend(cursor);
    if (p > dish_power) {
      loser = RIVAL;
      l = line(ME, with ? "ORDER UP!" : "TASTE THIS!");
      l->motion[ME] = MO_PLAY;
      l->hop = HOP_FORWARD;
      if (with) {
        hard(l);
        l->voice = MEOW, l->volume = VOICE_VOLUME;
        add(l, "~C05ORDER UP!~C00 ~C02");
        add(l, ingredient_name(card.ingredient));
        add(l, " + ");
        add(l, ingredient_name(dish[with - 1].ingredient));
        add(l, "~C00,\na perfect pair, nya!");
      } else {
        add(l, "My ~C02");
        add(l, ingredient_name(card.ingredient));
        add(l, "~C00 tops that, nya!");
      }
    } else {
      loser = ME;
      l = line(RIVAL, "NO GOOD!");
      l->motion[RIVAL] = MO_BOAST;
      l->sound = SOUND_BACK;
      add(l, "Ha! That won't touch my dish!");
    }
  }
  step = S_WHISK_DROP;
}

/* The turn's end: a whisk dropped. */
static void whisk_drop(void) {
  chef_t *c = &chefs[loser];
  dropped = called && !bluffing ? FALSE_CALL : 1;
  if (dropped > c->whisks) dropped = c->whisks;
  c->whisks -= dropped;
  drop_time = 0;
  line_t *l = line(KITCHEN, 0);
  l->motion[loser] = MO_SULK;
  add(l, "~C05"), add(l, chef_name(c)), add(l, "~C00");
  add(l, dropped > 1 ? " drops two whisks! " : " drops a whisk! ");
  add_number(l, c->whisks);
  add(l, " left!");
  step = c->whisks ? S_RIVAL_SERVE : S_RESULT;
}

/* ---- What's this? A part in the winning dish ---- */

/* The parts a monster's dish can hold at a rank (0 low to 2 G), rarest first; none for most. */
static const u16 *finds_of(u32 em, u32 rank) {
  for (u32 k = 0; k < DUEL_FIND_MONSTERS; k++) {
    if (duel_find_monsters[k] == em) return duel_find_rows[duel_finds[k][rank]];
  }
  return duel_find_rows[0];
}

static u32 storable(u32 item) {
  return ((u32(*)(u8 *, u32))rf_can_store)(*rf_can_store_object, item) & 0xff;
}
static u32 boxed(u32 item) { return ((u32(*)(u32, u32))rf_box_count)(0, item) & 0xffff; }

/* One of a monster's parts, each as likely, if the box holds fewer than FILL_TO of it; else 0. */
static u32 lacking(const u16 *f) {
  u32 n = 0;
  while (n < DUEL_FIND_PICKS && f[n]) n++;
  const u32 part = n ? f[rnd(n)] : 0;
  return part && boxed(part) < FILL_TO && storable(part) ? part : 0;
}

/*
 * The part, filling in rather than farming: a large monster beaten on one of the last FIND_HUNTS hunts,
 * at that quest's rank, none a win has used before, and one of its parts, drawn before the box is
 * looked at: a part that's always lacked is no likelier for it. Sent to the box; 0 if none was: the
 * parts drawn held, the box full or the hunts with no part (or no rank: those kept by older versions).
 */
static u32 find_part(void) {
  if (!rf_hunts_recent || !(u32)rf_add_to_box) return 0;
  const struct hunt_record *last = rf_hunts_recent(0);
  u32 used = rf_save_data()->cook_off_hunt;
  /* The hunts kept were lost (hunt-log.c's rf_hunts_load) and are numbered from 1 again. */
  if ((u32)rf_duel_test || (last && last->number < used)) used = 0;
  u32 part = 0, n = 0;
  for (u32 back = 0; back < FIND_HUNTS; back++) {
    const struct hunt_record *r = rf_hunts_recent(back);
    if (!r || r->number <= used) break;
    /* Lent gear's quests (the Arena's, the Training School's) and hunts kept with no rank have none. */
    const u32 rank = HUNT_RANK(r->flags);
    if (!rank || (r->flags & HUNT_LENT)) continue;
    const struct hunt_extra *more = rf_hunts_extra ? rf_hunts_extra(r) : 0;
    for (u32 k = 0; k < HUNT_MONSTERS && r->monsters[k].em; k++) {
      if (!rf_hunts_beaten(r, more, k)) continue;
      const u32 lacked = lacking(finds_of(r->monsters[k].em, rank - 1));
      if (lacked && !rnd(++n)) part = lacked; /* each with the same chance, picked as they come */
    }
  }
  if (!part || ((u32(*)(u8 *, u32, u32, u32))rf_add_to_box)(save(), part, 1, 0xffff) & 0xffff) return 0;
  ((void (*)(u8 *, u32))rf_item_seen)(save(), part);
  return part;
}

/*
 * A win's part, if it finds one. It uses up the hunts there are either way, so another cook-off
 * after a sleep (or loading a save made since) has none until the next hunt.
 */
static u32 won_part(void) {
  const u32 part = (u32)rf_duel_test || !rnd(FIND_CHANCE) ? find_part() : 0;
  const struct hunt_record *last = rf_hunts_recent ? rf_hunts_recent(0) : 0;
  if (last) rf_save_data()->cook_off_hunt = last->number;
  return part;
}

/* The part's name, gold. */
static void add_part(line_t *l, u32 part) {
  add(l, "~C05"), add(l, ((const char *(*)(u8 *, u32))rf_item_name)(save(), part)), add(l, "~C00");
}

static void result(void) {
  const u32 won = loser == RIVAL;
  const chef_t *me = &chefs[ME];
  u8 *k = *rf_duel_kitchen;
  const u32 xp = won ? XP_WIN : XP_LOSE;
  if (valid(k)) {
    typedef u32 (*xp_fn)(u8 *, s32, s32);
    ((xp_fn)rf_duel_xp)(k, me->record, (s32)xp);
  }
  victor = (s8)(loser ^ 1);
  party = 0;
  line_t *l = line((u32)victor, won ? "VICTORY!" : "DEFEATED!");
  hard(l);
  l->motion[loser] = MO_SULK;
  add(l, won ? "The kitchen has spoken, nya!" : "Nya-ha-ha! Come back when your whiskers grow!");
  l = line(KITCHEN, 0);
  l->motion[loser] = MO_SULK;
  add(l, won ? "Your chef wins the cook-off!\n" : "Rival takes the cook-off!\n");
  add(l, "~C05"), add(l, chef_name(me)), add(l, "~C00");
  add(l, " +");
  add_number(l, xp);
  add(l, " XP, Lv ");
  add_number(l, record(me->record)[CHEF_LEVEL]);
  add(l, "!");
  const u32 part = won ? won_part() : 0;
  if (part) {
    l = line(ME, "WHAT'S THIS?");
    l->voice = MEOW, l->volume = VOICE_VOLUME;
    add(l, "Something crunched in my dish, nya...\n");
    add_part(l, part);
    add(l, "? From one of your hunts!");
    l = line(KITCHEN, 0);
    add_part(l, part);
    add(l, " sent to the Item Box!");
  }
  step = S_DONE;
}

/* The duel's logic: the next step, once the lines it queued are all read. */
static void advance(void) {
  switch (step) {
  case S_START:
    start();
    break;
  case S_RIVAL_SERVE:
    serve();
    break;
  case S_CLASH:
    clash();
    break;
  case S_WHISK_DROP:
    whisk_drop();
    break;
  case S_RESULT:
    result();
    break;
  default:
    state = IDLE;
    break;
  }
}

/* The player's turn: a card served, or the dish called out. */
#define PICK_GUARD 6 /* hook calls before it takes either: a press meant for the rival's line isn't one */
static void pick(void) {
  if (pressed & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT)) {
    cursor = (u8)((cursor + (pressed & RF_BUTTON_LEFT ? HAND - 1 : 1)) % HAND);
    rf_play_sound(SOUND_MOVE);
  }
  if (++pick_time <= PICK_GUARD) return;
  if (pressed & (rf_confirm_button() | RF_BUTTON_SQUARE)) {
    called = !(pressed & rf_confirm_button());
    step = S_CLASH;
  }
}

/* ---- the stage: chefs, hunter, camera ---- */

#define BOUNCE 16         /* hook calls each of a winner's hops takes */
#define BOUNCE_HIGH 10.0f /* and how high */
#define MEOWING 3         /* the first hops meow */

static void place(u8 *a, float x, float y, float z, u16 facing) {
  static const u32 at[] = {POS_A, UNIT_POSITION, POS_C};
  for (u32 k = 0; k < 3; k++) {
    float *p = (float *)(a + at[k]);
    p[0] = x, p[1] = y, p[2] = z;
  }
  *(u16 *)(a + UNIT_FACING) = facing;
}

static void remember(spot_t *s, u8 *a) {
  const float *p = (const float *)(a + UNIT_POSITION);
  s->actor = a;
  s->at[0] = p[0], s->at[1] = p[1], s->at[2] = p[2];
  s->facing = *(u16 *)(a + UNIT_FACING);
  s->motion = *(u16 *)(a + UNIT_MOTION);
}
static void put_back(const spot_t *s) { place(s->actor, s->at[0], s->at[1], s->at[2], s->facing); }

#define BLEND 8       /* frames into a motion that comes with a line */
#define BLEND_SOFT 16 /* and where one ends or goes round: its last pose isn't its first */
static void act(u32 who, u32 motion) {
  if ((s8)who == victor) return;
  chef_t *c = &chefs[who];
  if (c->motion == motion && ends[motion] == END_STAY) {
    /* Already flat out: it stays so. */
    c->hold = 1;
    c->time = 0;
    return;
  }
  c->motion = (u8)motion;
  c->hold = 1;
  c->started = 0;
  c->time = 0;
}

/* 0 at either end of `calls`, 1 in the middle. */
static float arc(u32 t, u32 calls) { return 4.0f * (float)(t * (calls - t)) / (float)(calls * calls); }

/* A chef's jump, as it offsets its mark. `in` is towards the other chef, 1 or -1. */
#define DROP_LAND 8 /* the rival's drop: hook calls to the stove, then a wiggle */
static const u8 hop_calls[HOPS] = {0, 18, 8, 10, 10};
static void hop(chef_t *c, float in, float *x, float *y) {
  if (c->hop == HOP_NONE) return;
  const u32 t = c->hop_time;
  const float up = arc(t, hop_calls[c->hop]);
  switch (c->hop) {
  case HOP_DROP:
    if (t < DROP_LAND) *y += 36.0f * (1.0f - (float)(t * t) / (float)(DROP_LAND * DROP_LAND));
    else *x += (t & 2 ? 0.5f : -0.5f) * (float)(hop_calls[HOP_DROP] - t);
    break;
  case HOP_UP:
    *y += 14.0f * up;
    break;
  case HOP_FORWARD:
    *x += in * 12.0f * up, *y += 8.0f * up;
    break;
  default:
    *x -= in * 14.0f * up, *y += 12.0f * up;
    break;
  }
  if (++c->hop_time >= hop_calls[c->hop]) c->hop = HOP_NONE;
}

/*
 * Keeps a chef on its mark, in its motion: one that came with a line lasts while that's up, then
 * it stands. The game puts none of its own back while the chef's held.
 */
static void direct(chef_t *c, float x, float in, u16 facing) {
  u8 *a = c->actor;
  if (!valid(a)) return;
  float y = COUNTER;
  if (victor >= 0 && c == &chefs[(u32)victor]) {
    /* The winner hops, a meow at each take-off, dancing all the while. */
    const u32 t = party % BOUNCE;
    y += BOUNCE_HIGH * arc(t, BOUNCE);
    if (t == 0 && party / BOUNCE < MEOWING) voice(MEOW, VOICE_VOLUME, a);
    if (c->motion != MO_DANCE) c->started = 0;
    c->motion = MO_DANCE;
    c->time = 0;
  } else {
    hop(c, in, &x, &y);
  }
  place(a, x, y, SET_Z, facing);
  if (c->motion != MO_STAND && c->started && ++c->time > (c->hold ? LIVELY_MAX : LIVELY)) {
    c->motion = MO_STAND;
    c->started = 0;
  }
  u32 blend = c->motion == MO_STAND ? BLEND_SOFT : BLEND;
  if (c->started && ends[c->motion] < END_STAY && felyne_ending(a)) {
    if (ends[c->motion] == END_STAND) c->motion = MO_STAND;
    c->started = 0;
    blend = BLEND_SOFT;
  }
  if (*(u16 *)(a + UNIT_MOTION) != motions[c->motion] || !c->started) {
    felyne_play(a, motions[c->motion], blend);
    c->started = 1;
  }
  if (ends[c->motion] == END_STAY && felyne_ending(a)) *(float *)(a + RATE) = 0.0f;
}

/* The hunter's pose: held in the town action that leaves its motion be, the motion played again if it ends. */
static void pose(u8 *hunter) {
  hunter[UNIT_ACTION_GROUP] = 0;
  hunter[UNIT_ACTION] = HOLD;
  hunter[HUNTER_STEP] = 1;
  if (*(u16 *)(hunter + UNIT_MOTION) == M_ARMS_FOLDED && !felyne_ending(hunter)) return;
  rf_set_motion(hunter, M_ARMS_FOLDED, 0, BLEND_SOFT);
}

static u8 *actor_of(u32 i) {
  u8 *a = chef_actors[i];
  return valid(a) && a[PERSON] == PERSON_CHEF && *(u16 *)(a + WHICH_CHEF) == i ? a : 0;
}
static u8 *comrade(u32 k) {
  u8 *a = comrade_actors[k];
  return valid(a) && a[PERSON] == PERSON_COMRADE ? a : 0;
}

/*
 * The chefs' actors, by their save record: found from any one through the town's links, once a frame
 * (the game makes each chef's check in turn).
 */
static u32 walked; /* the frame of the last walk */
static void find_actors(u8 *npc) {
  if (walked == frames || !valid(npc) || npc[PERSON] != PERSON_CHEF) return;
  walked = frames;
  for (u32 dir = 0; dir < 2; dir++) {
    u8 *a = npc;
    for (u32 n = 0; n < 16 && valid(a); n++) {
      if (a[PERSON] == PERSON_CHEF) {
        const u16 i = *(u16 *)(a + WHICH_CHEF);
        if (i < CHEF_COUNT) chef_actors[i] = a;
      } else if (a[PERSON] == PERSON_COMRADE) {
        /* In the order met, each once: its own slot, else the first that's free. */
        u32 k = 0;
        while (k < COMRADES && comrade_actors[k] != a && comrade(k)) k++;
        if (k < COMRADES) comrade_actors[k] = a;
      }
      a = *(u8 **)(a + (dir ? PREV : NEXT));
    }
  }
}

/*
 * The rival's body: a chef the player isn't playing. (A Comrade's height is the floor's under it,
 * whatever it's given: on the counter, it stands behind it.)
 */
static u8 *rival_body(void) {
  for (u32 i = 0; i < CHEF_COUNT; i++)
    if (actor_of(i) && actor_of(i) != chefs[ME].actor) return actor_of(i);
  return 0;
}

static u8 *felyne(u32 k) { return k < CHEF_COUNT ? actor_of(k) : comrade(k - CHEF_COUNT); }

static void stage(u8 *hud) {
  chefs[ME].actor = actor_of(chefs[ME].record);
  u8 *body = rival_body();
  if (body != chefs[RIVAL].actor) {
    chefs[RIVAL].actor = body;
    chefs[RIVAL].started = 0;
  }
  /* Everyone else waits out of shot, in a row behind the camera. */
  u32 off = 0;
  for (u32 k = 0; k < CHEF_COUNT + COMRADES; k++) {
    u8 *a = felyne(k);
    if (!a) continue;
    if (homes[k].actor != a) remember(&homes[k], a);
    /* No speech bubbles in the cook-off: the game asks again once it's over. */
    a[BUBBLE] = 0;
    if (a == chefs[ME].actor || a == chefs[RIVAL].actor) continue;
    place(a, SET_X - 160.0f + 80.0f * (float)off++, 0.0f, OFFSTAGE_Z, 0x8000);
    if (*(u16 *)(a + UNIT_MOTION) != motions[MO_STAND]) felyne_play(a, motions[MO_STAND], BLEND);
  }
  direct(&chefs[ME], SET_X - APART, 1.0f, FACING_LEFT);
  direct(&chefs[RIVAL], SET_X + APART, -1.0f, FACING_RIGHT);
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (valid(hunter)) {
    place(hunter, HUNTER_X, HUNTER_Y, HUNTER_Z, FACING_HUNTER);
    pose(hunter);
  }
}

static void set3(float *v, float x, float y, float z) { v[0] = x, v[1] = y, v[2] = z; }

static void camera(u8 *renderer) {
  float eye[3], at[3];
  if (seen_shot != shot && rf_frames60_cut) rf_frames60_cut();
  seen_shot = shot;
  switch (shot) {
  case SHOT_LEFT: /* each chef from the front, a little above */
    set3(eye, SET_X - APART + 45.0f, COUNTER + 62.0f, SET_Z + 205.0f);
    set3(at, SET_X - APART, COUNTER + 37.0f, SET_Z);
    break;
  case SHOT_RIGHT:
    set3(eye, SET_X + APART - 45.0f, COUNTER + 62.0f, SET_Z + 205.0f);
    set3(at, SET_X + APART, COUNTER + 37.0f, SET_Z);
    break;
  case SHOT_PICK: /* the chefs high, over the cards */
    set3(eye, SET_X, COUNTER + 150.0f, SET_Z + 400.0f);
    set3(at, SET_X, COUNTER - 28.0f, SET_Z + 20.0f);
    break;
  default: /* straight at the stove */
    set3(eye, SET_X, COUNTER + 100.0f, SET_Z + 380.0f);
    set3(at, SET_X, COUNTER + 22.0f, SET_Z);
    break;
  }
  if (shaking) {
    const float s = (float)((s32)(shaking & 3) - 1) * (shaking > 10 ? 6.0f : 3.0f);
    eye[0] += s;
    eye[1] -= s;
    shaking--;
  }
  /* look() builds the view from the eased eye and target (the camera update eased them before
     the call) and only the up vector from the camera's own: both get the shot, so cuts are cuts. */
  set3((float *)(renderer + EYE), eye[0], eye[1], eye[2]);
  set3((float *)(renderer + TARGET), at[0], at[1], at[2]);
  set3((float *)(renderer + VIEW_EYE), eye[0], eye[1], eye[2]);
  set3((float *)(renderer + VIEW_TARGET), at[0], at[1], at[2]);
}

/* ---- starting and ending ---- */

static u32 hired(void) {
  u32 n = 0;
  for (u32 i = 0; i < CHEF_COUNT; i++) n += record(i)[CHEF_STATE] == CHEF_HIRED;
  return n;
}

/* The player's chefs on hand (hired, in the kitchen), into choices. */
static u32 cast(void) {
  choice_n = 0;
  for (u32 i = 0; i < CHEF_COUNT; i++)
    if (record(i)[CHEF_STATE] == CHEF_HIRED && actor_of(i)) choices[choice_n++] = (u8)i;
  return choice_n;
}

static int unlocked(void) {
  if ((u32)rf_duel_test) return 1;
  u32 *town = *rf_duel_town;
  return valid(town) && (rf_call8(rf_duel_story, (u32)town, STORY_STEP, 0, 0, 0, 0, 0, 0) & 0xff);
}
/* Two chefs in the kitchen: the player's, and one to play the rival. */
static int ready(void) { return save() && cast() >= 2; }

void rf_cook_off_rested(void) { cooked = 0; }

/* The player's chef: the one picked on the board, if it's still on hand. */
static void cast_mine(void) {
  chef_t *c = &chefs[ME];
  c->record = choices[0];
  for (u32 k = 0; k < choice_n; k++)
    if (choices[k] == picked) c->record = picked;
  c->name = record(c->record)[CHEF_NAME];
  c->type = record(c->record)[CHEF_TYPE];
}

/* A rival: a name none of the player's chefs has, a type at random. */
static void rival(void) {
  chef_t *c = &chefs[RIVAL];
  for (u32 tries = 0; tries < 32; tries++) {
    c->name = (u8)rnd(DUEL_CHEF_NAMES);
    u32 taken = 0;
    for (u32 i = 0; i < CHEF_COUNT; i++)
      taken |= record(i)[CHEF_STATE] == CHEF_HIRED && record(i)[CHEF_NAME] == c->name;
    if (!taken) break;
  }
  c->type = (u8)rnd(DUEL_CHEF_TYPES);
}

static void lock(int on) {
  u8 *p = *rf_pad;
  lock_pad(valid(p) ? p : 0, on);
}

static void begin(u8 *hud) {
  if (!ready()) {
    state = IDLE;
    return;
  }
  tier = (u8)(hired() - 1);
  seed += frames * 2654435761u + 1;
  clear(chefs, sizeof chefs);
  clear(&home, sizeof home);
  clear(homes, sizeof homes);
  chefs[ME].whisks = chefs[RIVAL].whisks = WHISKS;
  cast_mine();
  rival();
  for (u32 k = 0; k < HAND; k++) hand[k] = draw_card();
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (valid(hunter)) remember(&home, hunter);
  queued = shown = 0;
  line_frames = 0;
  step = S_START;
  shot = SHOT_WIDE;
  drop_time = ~0u;
  shaking = flashing = 0;
  last_confirm = 0;
  victor = -1;
  fade_in = FADE;
  cooked = 1;
  state = RUNNING;
  music_on();
  swallow = 1;
  lock(1);
}

static void end(u8 *hud) {
  u8 *hunter = *(u8 **)(hud + HUD_HUNTER);
  if (valid(hunter) && home.actor == hunter) {
    put_back(&home);
    /* Back to standing: sub-action 0, from its start. */
    hunter[UNIT_ACTION] = 0;
    hunter[HUNTER_STEP] = 0;
  }
  for (u32 k = 0; k < CHEF_COUNT + COMRADES; k++) {
    u8 *a = felyne(k);
    if (!a || homes[k].actor != a) continue;
    put_back(&homes[k]);
    felyne_play(a, homes[k].motion, BLEND);
  }
  music_off();
  victor = -1;
  state = IDLE;
  if (rf_frames60_cut) rf_frames60_cut(); /* everyone's home at once */
}

/* ---- drawing ---- */

/* The text of a line as far as it's revealed, in characters (each whole, and codes). */
static u32 reveal(const char *s, u32 n) {
  u32 seen = 0, k = 0;
  while (s[k] && k < LINE_BYTES - 1) {
    if (s[k] == '~' && s[k + 1] && s[k + 2] && s[k + 3]) {
      for (u32 j = 0; j < 4; j++) shown_text[k + j] = s[k + j];
      k += 4;
      continue;
    }
    if (seen == n) break;
    for (u32 j = rf_utf8_step(s + k); j--; k++) shown_text[k] = s[k];
    seen++;
  }
  shown_text[k] = 0;
  return s[k] == 0;
}

/* The screen's edges darkened, a band at a time, darkest at the edge: the cook-off's spotlight,
   tighter while a chef is down to its last whisk. */
#define VIGNETTE_BANDS 12
#define VIGNETTE_BAND 6
static void vignette(u8 *hud, int cornered) {
  for (s32 k = 0; k < VIGNETTE_BANDS; k++) {
    const s32 in = k * VIGNETTE_BAND, w = SCREEN_W - 2 * in, h = SCREEN_H - 2 * in;
    const u32 alpha = (u32)((cornered ? 0x98 : 0x60) - k * 8);
    fill(hud, in, in, w, VIGNETTE_BAND, 0x000000, alpha);
    fill(hud, in, SCREEN_H - in - VIGNETTE_BAND, w, VIGNETTE_BAND, 0x000000, alpha);
    fill(hud, in, in + VIGNETTE_BAND, VIGNETTE_BAND, h - 2 * VIGNETTE_BAND, 0x000000, alpha);
    fill(hud, SCREEN_W - in - VIGNETTE_BAND, in + VIGNETTE_BAND, VIGNETTE_BAND, h - 2 * VIGNETTE_BAND,
         0x000000, alpha);
  }
}

/* The choice's gold, breathing. */
static u32 gold(void) {
  const u32 p = frames & 15;
  const u32 k = 0xb8 + (p < 8 ? p : 15 - p) * 0x0a;
  return (0xff * k >> 8) << 16 | (0xd0 * k >> 8) << 8 | 0x40 * k >> 8;
}

/* A letter's columns as the printer draws it: "…", "×" and dashes are one, where rf_utf8_col has two. */
static u32 drawn_columns(const char *s) {
  const u8 c = (u8)*s;
  return c < 0xe0 || (c == 0xe2 && (u8)s[1] < 0x83) ? 1 : 2;
}

/*
 * Letters of any size, each its own frameless window, whose text is drawn at the rect's glyph
 * size, half as wide as tall: `lean` is how much higher each is than the one before.
 */
static void letters(u8 *hud, const char *s, s32 x, s32 y, s32 big, s32 lean, const char *colour) {
  for (; *s; y -= lean) {
    const s32 w = big / 2 * (s32)drawn_columns(s);
    const s32 at = x;
    char t[12] = {'~', 'C', colour[0], colour[1]};
    u32 n = 4;
    for (u32 j = rf_utf8_step(s); j--;) t[n++] = *s++; /* a whole character (put()) */
    t[n] = 0;
    x += w;
    if (t[4] == ' ') continue;
    rf_rect r = {(u16)at, (u16)y, (u16)(w + 8), (u16)(big + 8), (u8)big, (u8)big, 0, FRAME_NONE,
                 (s16)at, (s16)y, (u8)big, {0}};
    rf_draw_window(hud, &r, t, 0xff);
  }
}

/* A chef's plate at the top: its name and its whisks, gold while kept. A dropped one blinks and falls. */
#define PLATE_W 160
#define PLATE_H 34
#define DROP_BLINK 12
#define DROP_CALLS 24
static void plate(u8 *hud, u32 who, s32 x) {
  const chef_t *c = &chefs[who];
  const s32 y = 6;
  window(hud, x, y, PLATE_W, PLATE_H, FRAME_PANEL);
  print(x + 10, y + 10, chef_name(c));
  for (u32 k = 0; k < WHISKS; k++) {
    const s32 px = x + PLATE_W - 10 - 13 * (s32)(WHISKS - k), py = y + 12;
    fill(hud, px, py, 10, 10, 0x000000, 0xa0);
    frame(hud, px, py, 10, 10, 0x806030);
    if (k < c->whisks) {
      fill(hud, px + 2, py + 2, 6, 6, 0xf0c040, 0xff);
    } else if (who == loser && k < c->whisks + dropped && drop_time < DROP_CALLS) {
      const s32 fall = drop_time < DROP_BLINK ? 0 : (s32)(drop_time - DROP_BLINK);
      const u32 rgb = drop_time < DROP_BLINK && (drop_time & 2) ? 0xffffff : 0xf0c040;
      fill(hud, px + 2, py + 2 + fall * 2, 6, 6, rgb, 0xff - (u32)fall * 20);
    }
  }
}

/*
 * The player's cards: an ingredient's category and what it has against the dish, gold for one that
 * makes a meal pair with it. Whether it's enough is the player's to see: no card is marked or dimmed
 * for it. Each is served in a frying pan.
 */
#define CARD_W PAN_W
#define CARD_H PAN_H
#define CARD_GAP 6
#define CARD_Y 106
#define CARD_UP 6 /* the highlighted one */
#define CARD_ICON 32 /* twice its size in a menu */
#define CARD_ICON_X 28 /* the pan's middle */
#define CARD_ICON_Y 36
#define CARD_EDGE 3 /* the highlighted one's outline: its ink grown, in gold, under it */
static void pan(u8 *hud, s32 x, s32 y, s32 grow) {
  for (u32 k = 0; k < sizeof pan_rects / sizeof pan_rects[0]; k++) {
    if (grow && pan_rects[k].colour != PAN_INK) return;
    fill(hud, x + pan_rects[k].x * PAN_PIXEL - grow, y + pan_rects[k].y * PAN_PIXEL - grow,
         pan_rects[k].w * PAN_PIXEL + 2 * grow, pan_rects[k].h * PAN_PIXEL + 2 * grow,
         grow ? gold() : pan_colours[pan_rects[k].colour], 0xff);
  }
}
static void hand_cards(u8 *hud) {
  const s32 w = HAND * (CARD_W + CARD_GAP) - CARD_GAP;
  for (u32 k = 0; k < HAND; k++) {
    const card_t *card = &hand[k];
    const int chosen = cursor == k;
    const s32 x = (SCREEN_W - w) / 2 + (s32)k * (CARD_W + CARD_GAP);
    const s32 y = CARD_Y - (chosen ? CARD_UP : 0);
    const u32 p = power(card);
    char n[8];
    put_number(n, n + sizeof n, p);
    /* The number in the corner, on a dark tag. */
    const s32 nx = x + CARD_W - 2 - (p > 9 ? 24 : 12), ny = y + CARD_H - 24, tag = x + CARD_W - nx + 4;
    if (chosen) {
      fill(hud, nx - 4 - CARD_EDGE, ny - CARD_EDGE, tag + 2 * CARD_EDGE, 24 + 2 * CARD_EDGE, gold(), 0xff);
      pan(hud, x, y, CARD_EDGE);
    }
    pan(hud, x, y, 0);
    fill(hud, nx - 4, ny, tag, 24, pan_colours[PAN_INK], 0xff);
    icon(hud, card->cat, x + CARD_ICON_X - CARD_ICON / 2, y + CARD_ICON_Y - CARD_ICON / 2, CARD_ICON);
    letters(hud, n, nx, ny, 24, 0, pairing(card) ? "05" : "00");
  }
}

/* The lines' box, its speaker's name in the top right corner. */
#define BOX_X 4
#define BOX_Y 186
#define BOX_ICON 16
#define BOX_POWER 22 /* the dish's power, taller than the text */
static void draw_box(u8 *hud, const char *text, u32 speaker) {
  const s32 x = BOX_X, y = BOX_Y, w = SCREEN_W - 8, h = SCREEN_H - BOX_Y - 4;
  window(hud, x, y, w, h, FRAME_CARD);
  const char *name = speaker == KITCHEN ? "Kitchen" : chef_name(&chefs[speaker]);
  char buf[40];
  char *p = put(buf, buf + sizeof buf, speaker == KITCHEN ? "~C06" : "~C05");
  put(p, buf + sizeof buf, name);
  print(x + w - 14 - (s32)rf_columns(buf) * COLUMN, y + 12, buf);
  /* Up to three lines, split at '\n', in white: each starts in the colour the last ended in. */
  char row[LINE_BYTES + 4];
  char colour[2] = {'0', '0'};
  s32 rx = x + 14, ry = y + 12;
  const char *s = text;
  while (*s && ry < y + h - 10) {
    u32 n = 0;
    row[n++] = '~', row[n++] = 'C', row[n++] = colour[0], row[n++] = colour[1];
    while (*s && *s != '\n' && n < sizeof row - 1 && !(s[0] == '~' && (s[1] == 'I' || s[1] == 'P'))) {
      if (s[0] == '~' && s[1] == 'C' && s[2] && s[3]) colour[0] = s[2], colour[1] = s[3];
      row[n++] = *s++;
    }
    row[n] = 0;
    if (n > 4) print(rx, ry, row);
    rx += (s32)rf_columns(row) * COLUMN;
    if (*s == '~') {
      /* The rest of the row goes on after the icon, or the power. */
      if (s[1] == 'I') {
        icon(hud, (u32)(s[3] - '0'), rx, ry - 1, BOX_ICON);
        rx += BOX_ICON + 4;
      } else {
        char power_[8];
        put_number(power_, power_ + sizeof power_, dish_power);
        letters(hud, power_, rx, ry - 4, BOX_POWER, 0, "05");
        rx += (s32)rf_columns(power_) * BOX_POWER / 2;
      }
      s += 4;
      continue;
    }
    if (*s == '\n') s++;
    rx = x + 14;
    ry += ROW + 2;
  }
}

/* The pick: what the rival said of its dish, then the card up for serving and the buttons. */
static void pick_box(u8 *hud) {
  draw_box(hud, boast, RIVAL);
  const card_t *card = &hand[cursor];
  const s32 y = BOX_Y + 54;
  char t[64];
  char *p = put(t, t + sizeof t, pairing(card) ? "~C05" : "~C00");
  p = put(p, t + sizeof t, ingredient_name(card->ingredient));
  put(p, t + sizeof t, "~C00");
  print(BOX_X + 14, y, t);
  p = put(t, t + sizeof t, confirm_icon());
  put(p, t + sizeof t, " Serve   ~B03 NYA-BJECTION!");
  print(SCREEN_W - BOX_X - 14 - (s32)rf_columns(t) * COLUMN, y, t);
}

/*
 * The shout: huge letters across the middle, no frame, each a little higher than the last (a
 * lean), over a black drop shadow; slammed in, bigger for the first frames.
 */
#define SHOUT_W 470   /* the widest a shout spreads */
#define SHOUT_MAX 104 /* its tallest letters */
#define SHOUT_LEAN 5  /* each letter higher than the last */
#define SHOUT_SHADOW 5
static void banner(u8 *hud, const char *shout, u32 age) {
  s32 n = 0, count = 0; /* columns, letters */
  for (const char *s = shout; *s; s += rf_utf8_step(s), count++) n += (s32)drawn_columns(s);
  s32 big = 2 * SHOUT_W / n;
  if (big > SHOUT_MAX) big = SHOUT_MAX;
  if (age < 5) big += (s32)(5 - age) * 4;
  const s32 x = (SCREEN_W - n * (big / 2)) / 2, y = (SCREEN_H - big) / 2 + count / 2 * SHOUT_LEAN;
  letters(hud, shout, x + SHOUT_SHADOW, y + SHOUT_SHADOW, big, SHOUT_LEAN, "01");
  letters(hud, shout, x, y, big, SHOUT_LEAN, "19");
}

#define SHOUT_CALLS 18 /* hook calls a shout holds the line back: a slam, then the words */
#define CHARS_A_CALL 3
#define MASH 15        /* frames: a confirm this soon after the last skips the rest of the line */

static int cornered(void) { return chefs[ME].whisks == 1 || chefs[RIVAL].whisks == 1; }

/*
 * The winner's party: confetti falling over everything, sparkles around the winner on its
 * close-up. Each piece is worked out from its number and the time, nothing kept.
 */
#define CONFETTI 64
#define SPARKLES 10
#define SPARKLE_LIFE 18
static const u32 confetti_colours[] = {0xf04848, 0xf0c838, 0x48b8f0, 0x68e068, 0xf078d0, 0xffffff};
static u32 hash(u32 n) {
  n = (n + 1) * 2654435761u;
  return n ^ (n >> 15);
}
static s32 wave(u32 t, u32 period) { /* a triangle, 0 to period/2 and back */
  t %= period;
  return (s32)(t < period / 2 ? t : period - t);
}
static void celebrate(u8 *hud) {
  for (u32 i = 0; i < CONFETTI; i++) {
    const u32 h = hash(i);
    const s32 fall = (s32)(party * (2 + h % 3)) - (s32)((h >> 8) % 180);
    if (fall < 0) continue; /* not yet */
    const s32 y = fall % (SCREEN_H + 16) - 8;
    const s32 x = (s32)((h >> 12) % SCREEN_W) + wave(party + (h >> 4), 40) / 2 - 5;
    const int flat = ((party >> 2) + i) & 1; /* fluttering */
    fill(hud, x, y, flat ? 8 : 4, flat ? 4 : 8, confetti_colours[(h >> 20) % 6], 0xff);
  }
  if (shot == SHOT_WIDE) return;
  for (u32 i = 0; i < SPARKLES; i++) {
    const u32 h = hash(i + 100), t = (party + h % SPARKLE_LIFE) % SPARKLE_LIFE;
    const u32 round_ = (party + h % SPARKLE_LIFE) / SPARKLE_LIFE;
    const u32 k = hash(i * 31 + round_);
    const s32 cx = SCREEN_W / 2 - 110 + (s32)(k % 220), cy = 40 + (s32)((k >> 9) % 130);
    const s32 r = wave(t, SPARKLE_LIFE) + 1;
    fill(hud, cx - r * 2, cy, r * 4 + 1, 1, 0xfff0a0, 0xe0);
    fill(hud, cx, cy - r * 2, 1, r * 4 + 1, 0xfff0a0, 0xe0);
    fill(hud, cx - r / 2, cy - r / 2, r, r, 0xffffff, 0xff);
  }
}

/* ---- the presenter ---- */

/* Whether the screen may flash white: not in light sensitivity mode. */
static int flashes(void) { return !rf_light_sensitivity_on || !rf_light_sensitivity_on(); }

/* A line's hit: the shake, the flash, its sounds. */
static void slam(const line_t *l) {
  if (l->shake) shaking = l->shake;
  if (l->flash && flashes()) flashing = 10;
  if (l->shout) rf_play_sound(SOUND_SLAM);
  if (l->sound) rf_play_sound(l->sound);
  if (l->voice) voice(l->voice, l->volume, chefs[l->speaker].actor);
}

/* The shot of whoever's speaking: each chef's close-up, or the stove for the kitchen. */
static const u8 shots[] = {[ME] = SHOT_LEFT, [RIVAL] = SHOT_RIGHT, [KITCHEN] = SHOT_WIDE};

/* The line at `shown` starts: the cut, the motions. */
static void open_line(void) {
  const line_t *l = &queue[shown];
  shot = shots[l->speaker];
  line_frames = 0;
  revealed = 0;
  shown_text[0] = 0;
  for (u32 s = 0; s < 2; s++) {
    chefs[s].hold = 0;
    if (l->motion[s]) act(s, l->motion[s]);
  }
  if (l->hop) chefs[l->speaker].hop = l->hop, chefs[l->speaker].hop_time = 0;
}

/* Once every line is read, the logic goes on: to lines, the player's pick, or the end. */
static void refill(void) {
  if (shown < queued || (step == S_PICK && shot == SHOT_PICK)) return;
  queued = shown = 0;
  while (!queued && state == RUNNING && step != S_PICK) advance();
  if (state != RUNNING) return;
  if (queued) {
    open_line();
  } else {
    shot = SHOT_PICK;
    pick_time = 0;
  }
}

static void read_line(void) {
  const line_t *l = &queue[shown];
  if (line_frames == l->delay) slam(l);
  line_frames++;
  if (line_frames <= l->delay) return;
  /* The loser's grumble, as the result is read out (not at the line of a part found after it). */
  if (victor >= 0 && l->speaker == KITCHEN && l->motion[loser] && line_frames == 20) {
    voice(GRUMBLE, VOICE_VOLUME, chefs[loser].actor);
  }
  const u32 wait = l->delay + (l->shout ? SHOUT_CALLS : 0);
  int done = 0;
  if (line_frames > wait) {
    done = reveal(l->text, revealed);
    if (!done) {
      revealed += CHARS_A_CALL;
      /* The blips quicken while a chef is down to its last whisk. */
      if (line_frames % (cornered() ? 2 : 4) == 0) rf_play_sound(SOUND_MOVE);
    }
  }
  if (!(pressed & rf_confirm_button())) return;
  /* A press finishes the line; another, or two in quick succession, moves on. */
  const int mash = frames - last_confirm < MASH;
  last_confirm = frames;
  if (!mash && !done) {
    if (line_frames <= wait) line_frames = wait + 1;
    revealed = LINE_BYTES;
    reveal(l->text, revealed);
  } else if (++shown < queued) {
    open_line();
  } else {
    refill();
  }
}

static void draw(u8 *hud) {
  if (!top_begin(hud)) return;
  const line_t *l = shown < queued ? &queue[shown] : 0;
  vignette(hud, cornered());
  plate(hud, ME, 6);
  plate(hud, RIVAL, SCREEN_W - 6 - PLATE_W);
  if (victor >= 0) celebrate(hud);
  if (!l) {
    hand_cards(hud);
    pick_box(hud);
  } else if (line_frames > l->delay) {
    const u32 age = line_frames - l->delay;
    draw_box(hud, shown_text, l->speaker);
    if (l->shout && age <= SHOUT_CALLS + 10) banner(hud, l->shout, age);
    if (revealed && reveal(l->text, revealed) && (frames & 16)) {
      print(SCREEN_W - 30, SCREEN_H - 24, confirm_icon());
    }
  }
  if (flashing) {
    fill(hud, 0, 0, SCREEN_W, SCREEN_H, 0xffffff, flashing * 12);
    flashing--;
  }
  if (fade_in) {
    fill(hud, 0, 0, SCREEN_W, SCREEN_H, 0x000000, fade_in * 255u / FADE);
    fade_in--;
  }
  top_end(hud);
}

static void present(u8 *hud) {
  refill();
  if (victor >= 0) party++;
  if (drop_time < DROP_CALLS) drop_time++;
  if (shown < queued) {
    read_line();
  } else {
    pick();
    if (step != S_PICK) refill();
  }
  pressed = 0;
  if (state == RUNNING) draw(hud);
}

/* ---- the Kitchen Board's Cook-off row ---- */

/* Rows on screen and the board's own numbers: the Cook-off row shows fourth and is the board's 6. */
static u32 shown_row(u32 row) { return row < COOK_OFF_SHOWN ? row : row == COOK_OFF_ROW ? COOK_OFF_SHOWN : row + 1; }
static u32 board_row(u32 row) {
  return row < COOK_OFF_SHOWN ? row : row == COOK_OFF_SHOWN ? COOK_OFF_ROW : row - 1;
}

static const char *const label = "Cook-off";
#define GREY 10 /* the list's colour for a row that can't open */
static const char *const help_open = "Pit one of your Chefs against\na rival chef in a cook-off.\nYour Chef earns experience.";
static const char *const help_locked = "Opens once you clear the\nVillage's 3-star urgent quest.";
static const char *const help_chefs = "A cook-off needs two Chefs in\nthe kitchen: yours, and one to\nplay the rival.";
static const char *const help_cooked = "Your Chefs need a break. Sleep\nin your House or end a quest\nfor another cook-off.";
/* Why the Cook-off row is shut, its help then; 0 when it opens. */
static const char *shut(void) {
  return !unlocked() ? help_locked : !ready() ? help_chefs : cooked ? help_cooked : 0;
}

static NOINLINE int board_hook(struct rf_menu *m) {
  const u32 site = m->site;
  const u32 *a = m->args;
  if (site == (u32)rf_duel_nav_site) {
    const u32 row = rf_forward(m, a[0], shown_row(a[1] & 0xff), BOARD_ROWS, a[3]) & 0xff;
    m->result = (s32)board_row(row);
  } else if (site == (u32)rf_duel_cursor_site) {
    m->result = (s32)rf_forward(m, a[0], a[1], a[2], shown_row(a[3] & 0xff));
  } else if (site == (u32)rf_duel_row_site) {
    if ((a[1] & 0xffff) != (u32)rf_duel_title) return 0;
    m->result = (s32)label;
  } else if (site == (u32)rf_duel_row_print_site) {
    /* print(printer, x, y, colour, text) */
    if (m->more[0] != (u32)label) return 0;
    m->result = (s32)rf_forward(m, a[0], a[1], a[2], shut() ? GREY : a[3]);
  } else if (site == (u32)rf_duel_help_site) {
    board = (u8 *)a[0];
    help_cook_off = (a[1] & 0xff) == COOK_OFF_ROW;
    m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
    help_cook_off = 0;
  } else if (site == (u32)rf_duel_help_text_site) {
    if (!help_cook_off) return 0;
    const char *why = shut();
    m->result = (s32)(why ? why : help_open);
  } else if (site == (u32)rf_duel_buzz_site) {
    /* A row that didn't open: the Cook-off row, when it can, closes the board for a cook-off. */
    if (!valid(board) || board[BOARD_ROW] != COOK_OFF_ROW || board[BOARD_OPEN] || state != IDLE || shut()) {
      return 0;
    }
    m->result = (s32)rf_forward(m, a[0], SOUND_BOARD_OPEN, a[2], a[3]);
    state = PICKING;
    choice = 0;
    rules_up = 0;
    pressed = 0;
  } else {
    return 0;
  }
  m->handled = 1;
  return 1;
}

/* ---- the chef list, over the board ---- */

#define LIST_X 10 /* left of the board and its help */
#define LIST_Y 30
#define LIST_W 250
#define LIST_ROW 24

/* The rules, for whoever asks: a page over the list. */
#define RULES_W 460
#define RULES_H 186
static const char *const rules[] = {
    "~C05Cook-off rules~C00",
    "Three whisks each. Lose a turn, drop a whisk. None left,",
    "you lose. Answer the rival's dish one of two ways:",
    "",
    "~C05Serve~C00 a card stronger than the dish. One that makes an",
    "Attack or Defense meal with either ingredient has +3.",
    "",
    "~B03 ~C05Nya-bjection!~C00 if the recipe's bad. Right, no card is",
    "spent. Wrong, two whisks drop. A bluffing rival looks shifty.",
};
static void rules_page(u8 *hud) {
  const s32 x = (SCREEN_W - RULES_W) / 2, y = (SCREEN_H - RULES_H) / 2;
  fill(hud, 0, 0, SCREEN_W, SCREEN_H, 0x000000, 0xc0); /* the board under it, dimmed */
  window(hud, x, y, RULES_W, RULES_H, FRAME_CARD);
  for (u32 k = 0; k < sizeof rules / sizeof rules[0]; k++) print(x + 12, y + 12 + (s32)k * ROW, rules[k]);
}

/* The player's chefs, each with its level and specialities. */
static void chef_list(u8 *hud) {
  const s32 h = 34 + (s32)choice_n * LIST_ROW + 24;
  window(hud, LIST_X, LIST_Y, LIST_W, h, FRAME_MENU);
  print(LIST_X + 12, LIST_Y + 10, "~C05Which Chef cooks?~C00");
  for (u32 k = 0; k < choice_n; k++) {
    const s32 y = LIST_Y + 34 + (s32)k * LIST_ROW;
    chef_t c;
    c.record = choices[k];
    c.name = record(c.record)[CHEF_NAME];
    c.type = record(c.record)[CHEF_TYPE];
    if (k == choice) fill(hud, LIST_X + 6, y - 3, LIST_W - 12, LIST_ROW - 2, 0x109c42, 0xff); /* the game's bar */
    char buf[48];
    char *p = put(buf, buf + sizeof buf, k == choice ? "~C05" : "~C00");
    p = put(p, buf + sizeof buf, chef_name(&c));
    char *const level = p;
    p = put(p, buf + sizeof buf, "~C10 Lv");
    if (k == choice) level[2] = '0'; /* white: grey can't be read on the green */
    p = put_number(p, buf + sizeof buf, record(c.record)[CHEF_LEVEL]);
    put(p, buf + sizeof buf, "~C00");
    print(LIST_X + 14, y + 1, buf);
    s32 ix = LIST_X + 132;
    for (u32 cat = 0; cat < DUEL_CATEGORIES && ix < LIST_X + LIST_W - 30; cat++) {
      const u32 sp = speciality(&c, cat);
      if (!sp) continue;
      icon(hud, cat, ix, y - 1, 16);
      char n[8];
      char *q = put(n, n + sizeof n, "+");
      put_number(q, n + sizeof n, sp);
      print(ix + 17, y + 1, n);
      ix += 38;
    }
  }
  char hb[48];
  char *p = put(hb, hb + sizeof hb, confirm_icon());
  put(p, hb + sizeof hb, " Cook   ~B02 Rules");
  print(LIST_X + LIST_W - 12 - (s32)rf_columns(hb) * COLUMN, LIST_Y + h - 22, hb);
}

static void wait_for_board(void) {
  state = PENDING;
  calm = 0;
  pending = 0;
}

/* Which chef cooks: the list's buttons, then the list. The pick closes the board. */
static void picking(u8 *hud) {
  if (!ready()) {
    state = IDLE;
    return;
  }
  if (choice >= choice_n) choice = 0;
  if (rules_up) {
    /* Any of the list's buttons closes the page, and does only that. */
    if (pressed & (rf_confirm_button() | rf_back_button() | RF_BUTTON_TRIANGLE)) {
      rf_play_sound(SOUND_BACK);
      rules_up = 0;
    }
    pressed = 0;
  } else if (pressed & RF_BUTTON_TRIANGLE) {
    rf_play_sound(SOUND_CHOOSE);
    rules_up = 1;
    pressed = 0;
  }
  if (pressed & (RF_BUTTON_UP | RF_BUTTON_DOWN)) {
    choice = (u8)((choice + (pressed & RF_BUTTON_UP ? choice_n - 1 : 1)) % choice_n);
    rf_play_sound(SOUND_MOVE);
  }
  if (pressed & rf_confirm_button()) {
    picked = choices[choice];
    rf_play_sound(SOUND_CHOOSE);
    if (valid(board)) {
      board[BOARD_STATE] = BOARD_CLOSING;
      board[BOARD_STEP] = 0;
    }
    wait_for_board();
  } else if (pressed & rf_back_button()) {
    rf_play_sound(SOUND_BACK);
    state = IDLE;
    mute = 1;
  }
  pressed = 0;
  if (state != PICKING || !top_begin(hud)) return;
  /* All text is on one layer, over every window: the rules stand in for the list. */
  if (rules_up) rules_page(hud);
  else chef_list(hud);
  top_end(hud);
}

/* ---- hooks ---- */

#define PENDING_DARK 90 /* the longest the screen waits black for the board */
static void cover(u8 *hud, u32 alpha) {
  if (!top_begin(hud)) return;
  fill(hud, 0, 0, SCREEN_W, SCREEN_H, 0x000000, alpha);
  top_end(hud);
}

static int box_open(void) {
  u8 *hud = *rf_duel_hud;
  return valid(hud) && *(s8 *)(hud + (u32)rf_duel_box_open);
}

static NOINLINE void town(struct rf_menu *m) {
  if (!m->handled) {
    const u32 *a = m->args;
    m->result = (s32)rf_forward(m, a[0], a[1], a[2], a[3]);
    m->handled = 1;
  }
  u8 *hud = (u8 *)m->args[0];
  if (!valid(hud) || !save()) return;
  /* Testing: a cook-off as soon as the kitchen's chefs are known, once a load. */
  if ((u32)rf_duel_test == 2 && state == IDLE && !tested && actor_of(0)) {
    tested = 1;
    wait_for_board();
  }
  if (state == PICKING) {
    picking(hud);
    return;
  }
  if (state == PENDING) {
    const u8 *pad = *rf_pad;
    const int quiet = valid(pad) && !pad[PAD_LOCK] && !hud[VILLAGE_OPEN] && !box_open();
    calm = quiet && frames - last_drawn <= 2 ? calm + 1 : 0;
    last_drawn = frames;
    /* The board closing and the town coming back, behind black: the cook-off comes out of it. */
    if (++pending < PENDING_DARK) cover(hud, pending < FADE ? pending * 255u / FADE : 0xff);
    if (calm >= CALM) begin(hud);
    return;
  }
  last_drawn = frames;
  if (state != RUNNING) return;
  music_tick();
  present(hud);
  /* After the lines: everyone's where the shot they cut to wants them by the time it's drawn. */
  if (state == RUNNING) stage(hud);
  else end(hud);
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game == rf_duel_check) {
    find_actors((u8 *)m->args[1]);
    if (state == RUNNING && valid((u8 *)m->args[1])) ((u8 *)m->args[1])[BUSY] = 1;
    /* A bubble asked for (the third argument 1) waits out a cook-off. */
    if (state == RUNNING && m->args[2] == 1 && !m->handled) {
      m->handled = 1;
      m->result = 0;
    }
  } else if (m->game == rf_duel_layer) {
    town(m);
  } else if (m->game == rf_duel_look) {
    if (state == RUNNING && valid((void *)m->args[0])) camera((u8 *)m->args[0]);
    else seen_shot = NO_SHOT;
  } else if (m->game == rf_duel_names || m->game == rf_duel_labels) {
    if (state == RUNNING && !m->handled) {
      m->handled = 1;
      m->result = 0;
    }
  } else if (!m->handled) {
    board_hook(m);
  }
}

static void pad(u8 *ctrl) {
  frames++;
  /* Any quest, however it ends: there's no board to see it on before then. */
  if (rf_game_task_loaded()) cooked = 0;
  /* The town stopped drawing (a load) mid-duel: it's over. */
  if (state == RUNNING && frames - last_drawn > 2) {
    state = IDLE;
    music_off();
  }
  const u16 buttons = (u16) * (u32 *)(ctrl + CTRL_BUTTONS);
  /* The list's buttons, and while the board closes none: the game gets none, so nothing else
     opens meanwhile. */
  if (state == PICKING || state == RUNNING) pressed |= buttons & ~held;
  if (state == PICKING || state == PENDING || (mute && buttons)) *(u32 *)(ctrl + CTRL_BUTTONS) = 0;
  /* Nor the stick, so the hunter stays put while the board closes. */
  if (state == PICKING || state == PENDING) ctrl[CTRL_STICK_X] = ctrl[CTRL_STICK_Y] = STICK_CENTRE;
  if (!buttons) mute = 0;
  if (state == RUNNING) swallow = 1;
  held = buttons;
  if (swallow && !buttons && state != RUNNING) swallow = 0;
  lock(swallow);
}

void rf_chef_duel_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  state = IDLE;
  cooked = 0;
  music = 0;
  clip_looped = 0;
  pad_locked = swallow = 0;
  held = pressed = 0;
  board = 0;
  walked = ~0u;
  for (u32 i = 0; i < CHEF_COUNT; i++) chef_actors[i] = 0;
  for (u32 k = 0; k < COMRADES; k++) comrade_actors[k] = 0;
  seed ^= 0x5eed1234u;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
