/*
 * What many of the blob's features share: the game routines and globals they
 * call (found per disc by src/patches/, each by the patch that links the
 * feature, hud-text.ts for the HUD's text), and small helpers. The helpers are
 * static inline and cost nothing in a file that doesn't call them.
 *
 * A file that needs one of these externs weak redeclares it so:
 * `__attribute__((weak)) extern const u8 rf_window[];`.
 */
#ifndef RF_UTIL_H
#define RF_UTIL_H

#include "rf.h"

/*
 * The monster goal `k` (of GOALS) of a quest file names, if its clear needs that goal; else 0. An
 * elder dragon's goal is met by enough damage (it's driven off), and a siege's by the fort standing,
 * so a cleared quest needn't have slain it. A quest cleared by either goal needs neither: Sinking
 * Feeling's Tigrex may never have been met.
 */
static inline u32 rf_needed_monster(const u8 *header, u32 k) {
  const u32 needed = header[QFILE_GOALS_NEEDED];
  if (needed > GOALS || k >= needed) return 0;
  const u8 *goal = header + QFILE_GOAL + k * 8;
  const u32 flags = *(const u32 *)goal, em = *(const u16 *)(goal + 4);
  return flags && !(flags & GOAL_DELIVERY_FILE) && em < EM_SPECIES ? em : 0;
}

/*
 * a * b / c rounded up, without the product passing 32 bits: what a faint
 * costs as the quest's reward goes from c to b. The quest fails once the reward
 * is 0, and three thirds rounded down would leave a zenny of it.
 */
static inline u32 rf_scale_up(u32 a, u32 b, u32 c) {
  while (b && a > 0xFFFFFFFFu / b) {
    a = (a >> 1) + (a & 1);
    c >>= 1;
  }
  if (!c) return 0;
  const u32 product = a * b;
  return product / c + (product % c != 0);
}

/* The HUD's text and windows (src/patches/hud-text.ts). */
extern u8 *const rf_printer[]; /* the global holding the text printer */
extern const u8 rf_print[];    /* print(printer, x, y, format, ...): reads ~C and ~B codes */
extern const u8 rf_window[];   /* window(hud, rect, text, alpha): a framed box */
extern const u8 rf_box[];      /* box(hud, list, title, cursor, alpha, names): a list window */
extern const u8 rf_fill[];     /* fill(hud, x, y, w, h, r, g, b, [sp] alpha) */
/* item_icon(hud, item, x, y, w, h, marks, alpha): the item's icon in its colour, as the pouch's */
extern const u8 rf_item_icon[];
/* equipment_icon(hud, type, id, x, y, w, h, alpha, [sp] dim): a piece's icon in its rarity's colour */
extern const u8 rf_equipment_icon[];
extern u8 *const rf_town_hud[]; /* the global holding the HUD the town's message box draws with */

/*
 * What window() reads: where the box goes, its glyph size and
 * text colour, and where its text starts and how far apart its lines are.
 * Style 0 is the item card's frame (and help's and the zenny box's).
 */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u8 line_height, pad[3];
} rf_rect;

/*
 * rf_draw_window(u8 *hud, const rf_rect *rect, const char *text, u32 alpha):
 * window()'s box, with `text` in it, or 0 for none. A macro, as some files
 * redeclare rf_window weak: a function here would use it before that, and
 * clang then takes their tests of it for true and drops them.
 */
#define rf_draw_window ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)

/*
 * What box() reads: window()'s rect, then its rows and their names, and
 * where its title and cursor bar go (EU 0x0882FA24 makes one from a
 * template; colour 5 is the title's, style 3 the START menu's frame).
 * rf_list_window (runtime.c) fills one in.
 */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} rf_list;

/* The menus' sounds: sound(object, 0, id, 0, 0, 0, 0, 0, [sp] 0). */
extern const u8 rf_sound[];
extern u8 *const rf_sound_object[];

/* The pad, and the buttons that choose and go back on this disc. */
extern u8 *const rf_pad[];           /* the global holding the game's pad object */
extern const u8 rf_reward_confirm[]; /* the reward screen's: × EU, ○ JP */
/* The START menu's (src/patches/menu.ts; weak: EU's × and ○). */
__attribute__((weak)) extern const u8 rf_menu_confirm[];
__attribute__((weak)) extern const u8 rf_menu_back[];

/* The Item Box. */
extern const u8 rf_add_to_box[]; /* add_to_box(save, item, amount, slot): what doesn't fit */
extern const u8 rf_can_store[];  /* can_store(object, item): 0 for an item the box can't take */
extern u8 *const rf_can_store_object[];

/* Quests. */
extern const u8 rf_game_task[];   /* game_task.ovl's load address */
extern u8 *const rf_monsters[];   /* the global holding the monster manager */
extern u8 *const rf_camera[];     /* the global holding the renderer: its view and projection */

/* The game's carve test (src/patches/carve.ts), weak: 0 where it wasn't found. */
__attribute__((weak)) extern const u8 rf_carve_kind[]; /* carve_kind(spots, hunter): 0xFFFF for none */
__attribute__((weak)) extern u8 *const rf_carve_spots[]; /* the global holding the carve spots */

/* Whether the game's ○ would carve: a carve spot in reach, with the hunter free to carve. 0 where
 * the test wasn't found. */
static inline int rf_carve_in_reach(const u8 *hunter) {
  if (!(u32)rf_carve_kind || !(u32)rf_carve_spots) return 0;
  if (*(const u32 *)(hunter + HUNTER_STATE) & HUNTER_NO_GATHER) return 0;
  const u32 kind = rf_call8(rf_carve_kind, (u32)*rf_carve_spots, (u32)hunter, 0, 0, 0, 0, 0, 0);
  return (kind & 0xffff) != 0xffff;
}

/* Whether game_task.ovl is loaded: in a quest, its name is at its load address + 0x20. */
static inline int rf_game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

/*
 * A pointer into the PSP's user memory (0x08800000 to 0x0a000000), where the
 * game's data is; _words also aligned for its words.
 */
static inline int rf_in_ram(const void *p) {
  const u32 a = (u32)p;
  return a >= 0x08800000 && a < 0x0a000000;
}
static inline int rf_in_ram_words(const void *p) {
  const u32 a = (u32)p;
  return a >= 0x08800000 && a < 0x0a000000 && !(a & 3);
}

/* How many joints a monster has (48 a Rathalos, 16 a Velocidrome), and where; 0 if they can't be read. */
#define RF_MAX_JOINTS 96
static inline u32 rf_monster_joints(const u8 *monster, const u8 **joints) {
  const u32 count = *(const u32 *)(monster + UNIT_JOINT_COUNT);
  *joints = *(const u8 *const *)(monster + UNIT_JOINTS);
  return rf_in_ram_words(*joints) && count <= RF_MAX_JOINTS ? count : 0;
}

/*
 * Sends a monster's AI to its state 2 after this move, where it decides what
 * to do: engaged and with area time left, it fights; else it sets off for
 * another area. Not over a reaction, which is waited out: 0 then.
 */
#define MONSTER_DECIDE 2
#define MONSTER_REACTING 0x30 /* MONSTER_RESUME_FLAGS: a reaction's script is running */
static inline int rf_monster_decide(u8 *m) {
  const u32 root = *(const u32 *)(m + MONSTER_AI_ROOT);
  if ((m[MONSTER_RESUME_FLAGS] & MONSTER_REACTING) || !rf_in_ram((const void *)root) ||
      !rf_in_ram(*(const void *const *)root))
    return 0;
  const u32 script = (*(const u32 *const *)root)[MONSTER_DECIDE];
  if (!rf_in_ram((const void *)script)) return 0;
  *(u16 *)(m + MONSTER_AI_STATE) = MONSTER_DECIDE;
  *(u32 *)(m + MONSTER_RESUME) = script;
  m[MONSTER_RESUME_FLAGS] = 0;
  return 1;
}

/*
 * The quest's map: the stage manager's (the one the global `manager_global`
 * holds), or 0 while it isn't up.
 */
static inline u32 rf_quest_map(u8 *const *manager_global) {
  const u8 *manager = *manager_global;
  return rf_in_ram_words(manager) ? *(const u32 *)(manager + STAGE_MAP) : 0;
}

/*
 * A map's stages, from game_sub's stage-list table ({u32 count, u16 *stages}
 * per map, `lists` at the first map's pointer, as the map draw reads it): how
 * many there are, and in *camp the first, the Base Camp. 0 for a map the
 * table has no list for: the game's map IDs are 1 to 31, a list has 1 to 32
 * stages.
 */
#define RF_MAPS 64
#define RF_MAP_STAGES 32
static inline u32 rf_map_stages(u32 map, const u8 *lists, u16 *camp) {
  if (!map || map >= RF_MAPS) return 0;
  const u8 *list = lists + map * 8;
  const u32 n = *(const u32 *)(list - 4);
  const u16 *stages = *(const u16 *const *)list;
  if (!n || n > RF_MAP_STAGES || !rf_in_ram(stages) || ((u32)stages & 1)) return 0;
  *camp = stages[0];
  return n;
}

/* The quest's main reward table, or 0. */
static inline u8 *rf_main_rewards(const u8 *quest) {
  u8 *table = *(u8 *const *)(quest + QUEST_REWARDS);
  for (; table && *(u16 *)table != REWARDS_END; table += REWARDS_BYTES) {
    if (*(u16 *)table == REWARDS_MAIN) return table;
  }
  return 0;
}

/* Plays the game's menu sound `id`. */
static inline void rf_play_sound(u32 id) {
  rf_call9(rf_sound, (u32)*rf_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
}

/* The START menu's confirm on this disc, × where the disc has none: for choosing its icon. */
static inline u32 rf_disc_confirm(void) {
  return rf_menu_confirm ? (u32)rf_menu_confirm : RF_BUTTON_CROSS;
}
/* Whether the disc confirms on ×: ~B01 is confirm's icon, ~B00 back's (swapped or not). */
static inline int rf_confirm_is_cross(void) { return rf_disc_confirm() == RF_BUTTON_CROSS; }

/* The START menu's confirm and back buttons, as pressed (rf_swap_mask). */
static inline u32 rf_confirm_button(void) { return rf_swap_mask(rf_disc_confirm()); }
static inline u32 rf_back_button(void) {
  return rf_swap_mask(rf_menu_back ? (u32)rf_menu_back : RF_BUTTON_CIRCLE);
}

/* The text code that draws the face button `mask` (○ or ×) as it is, past the swap's icons. */
static inline const char *rf_face_glyph(u32 mask) {
  return rf_swap_mask(mask) == RF_BUTTON_CIRCLE ? "~B00" : "~B01";
}

/* Whether `a` and `b` are the same `n` bytes. */
static inline int rf_same(const u8 *a, const u8 *b, u32 n) {
  u32 k = 0;
  while (k < n && a[k] == b[k]) k++;
  return k == n;
}

static inline void rf_zero(void *at, u32 bytes) {
  for (u8 *b = at; bytes--; b++) *b = 0;
}

/* Text: a string's byte length; UTF-8 display columns; and writing `s` or `n` at `p`. */
static inline u32 rf_length(const char *s) {
  u32 n = 0;
  while (s[n]) n++;
  return n;
}
/* Bytes in the UTF-8 sequence starting at `s` (at least 1). */
static inline u32 rf_utf8_step(const char *s) {
  const u8 c = (u8)*s;
  if (c < 0x80) return 1;
  if ((c & 0xe0) == 0xc0 && s[1]) return 2;
  if ((c & 0xf0) == 0xe0 && s[1] && s[2]) return 3;
  if ((c & 0xf8) == 0xf0 && s[1] && s[2] && s[3]) return 4;
  return 1;
}
/* Display columns of the glyph starting at `s`: ASCII and Latin-1 letters take 1, symbols/CJK 2. */
static inline u32 rf_utf8_col(const char *s) {
  const u8 c = (u8)*s;
  if (c < 0x80) return 1;
  if (c == 0xc3 && ((u8)s[1] == 0x97 || (u8)s[1] == 0xb7)) return 2; /* ×, ÷ */
  if ((c & 0xe0) == 0xc0) return 1; /* Latin-1 Supplement (á, é, í, ó, ú, ñ, ü, ¡, ¿, …) */
  return 2;
}
/* Display columns `s` takes, skipping ~Cxx colour codes and counting ~Bxx/~Ixx icons as 2. Once an object, as rf_copy. */
static inline __attribute__((noinline)) u32 rf_columns(const char *s) {
  u32 cols = 0;
  while (*s) {
    if (s[0] == '~' && s[1] && s[2] && s[3]) {
      if (s[1] == 'C') {
        s += 4;
        continue;
      }
      if (s[1] == 'B' || s[1] == 'I') {
        cols += 2;
        s += 4;
        continue;
      }
    }
    cols += rf_utf8_col(s);
    s += rf_utf8_step(s);
  }
  return cols;
}
/* The text from `s` to `end`, cut to `columns` with ".." when it's wider; its new end. */
static inline __attribute__((noinline)) char *rf_fit(char *s, char *end, u32 columns) {
  *end = 0;
  if (rf_columns(s) <= columns) return end;
  for (u32 cols = 0; (cols += rf_utf8_col(s)) <= columns - 2;) s += rf_utf8_step(s);
  *s++ = '.', *s++ = '.';
  *s = 0;
  return s;
}
/* One loop an object, not one a call: the blob and the town bank are short of room. */
static inline __attribute__((noinline)) char *rf_copy(char *p, const char *s) {
  while (*s) *p++ = *s++;
  return p;
}
/* At most `chars` of `name` (UTF-16, a 0 ends it) onto `p` as UTF-8, which rf_print takes. */
static inline __attribute__((noinline)) char *rf_put_utf8(char *p, const u16 *name, u32 chars) {
  for (; chars-- && *name; name++) {
    const u32 c = *name;
    if (c < 0x80) {
      *p++ = (char)c;
    } else if (c < 0x800) {
      *p++ = (char)(0xc0 | c >> 6);
      *p++ = (char)(0x80 | (c & 0x3f));
    } else {
      *p++ = (char)(0xe0 | c >> 12);
      *p++ = (char)(0x80 | (c >> 6 & 0x3f));
      *p++ = (char)(0x80 | (c & 0x3f));
    }
  }
  return p;
}
/*
 * As rf_copy, for a window's own text on the Item Box's screens: ~B01 is its
 * confirm button and ~B00 its back one, swapped here where the disc confirms
 * on `confirm`, ○. A literal stays as it is, so it can be translated.
 */
static inline char *rf_copy_buttons(char *p, const char *s, u32 confirm) {
  char *end = rf_copy(p, s);
  *end = 0;
  if (confirm != RF_BUTTON_CIRCLE) return end;
  for (; *p; p++) {
    if (p[0] == '~' && p[1] == 'B' && p[2] == '0' && (p[3] == '0' || p[3] == '1')) p[3] ^= 1;
  }
  return end;
}
static inline __attribute__((noinline)) char *rf_number(char *p, u32 n) {
  char digits[10];
  u32 k = 0;
  do digits[k++] = '0' + n % 10;
  while (n /= 10);
  while (k) *p++ = digits[--k];
  return p;
}

/*
 * Whose a hit (hook 7) is: its attacker, or, for an attack the game gives
 * none (+0x0E 0xFF, so the hit function's $s4 is 0), whoever set it (+0x10).
 * A barrel bomb's blast is one: the bomb spawner (EU 0x09B82110) keeps the
 * hunter (or Comrade) who placed it at +0x10, and its blast hits with no
 * attacker. 0 if neither.
 */
#define RF_ATTACK_NO_ATTACKER 0x0e /* u8: 0xFF when the attack has none */
#define RF_ATTACK_OWNER 0x10       /* u8 *: who set it */
static inline u8 *rf_hit_by(const struct rf_hit *h) {
  if (h->hunter) return h->hunter;
  if (h->attack[RF_ATTACK_NO_ATTACKER] != 0xff) return 0;
  u8 *owner = *(u8 *const *)(h->attack + RF_ATTACK_OWNER);
  return rf_in_ram_words(owner) ? owner : 0;
}

/*
 * How a hit (hook 7) landed, as the damage numbers colour it and the hunt
 * statistics count it. A Comrade's is none of these but fixed.
 */
#define RF_HIT_FIXED 1    /* a shell's or bomb's: no affinity and no hitzone */
#define RF_HIT_CRIT 2
#define RF_HIT_NEGATIVE 4
#define RF_HIT_WEAK 8     /* on a weak point */
static inline u32 rf_hit_look(const struct rf_hit *h, u32 comrade) {
  /* A hit with no attacker is a barrel bomb's blast (rf_hit_by): fixed too. */
  if (h->attack[0x1f] == 0x0b || !h->hunter) return RF_HIT_FIXED;
  if (comrade) return 0;
  const u32 quality = h->attack[RF_ATTACK_QUALITY], roll = h->attack[0x2b]; /* affinity's */
  const u32 look = roll & 0x80 ? RF_HIT_CRIT : roll & 0x40 ? RF_HIT_NEGATIVE : 0;
  /* Only a Gunner's shot goes by the hitzone's shot value (+3), not a Blademaster's bounce. */
  const u32 melee = h->hunter[HUNTER_WEAPON_KIND] == EQUIPMENT_MELEE;
  return look | (quality >= 2 || (!quality && !melee && h->zone[3] >= 45) ? RF_HIT_WEAK : 0);
}

/* The glow on a hunter or Comrade an item or a song helps: its kinds, and its size as the game gives it, 4.0. */
enum { FX_HEAL, FX_CURE, FX_ATTACK, FX_DEFENSE, FX_COOL = 5, FX_HOT, FX_IMMUNIZER };
#define FX_SIZE 0x40800000

/* `effect(unit, 0, kind, 10, 0)`, the game's. Its float goes in $f12, set just before the call. */
static inline void rf_sparkle(const void *effect, u8 *unit, u32 kind) {
  register u32 r4 __asm__("$4") = (u32)unit;
  register u32 r5 __asm__("$5") = 0;
  register u32 r6 __asm__("$6") = kind;
  register u32 r7 __asm__("$7") = 10;
  register u32 r8 __asm__("$8") = 0;
  register u32 r24 __asm__("$24") = FX_SIZE;
  register u32 r25 __asm__("$25") = (u32)effect;
  __asm__ volatile(".set push\n.set hardfloat\n.set noreorder\nmtc1 $24,$f12\njalr $25\nnop\n"
                   ".set pop"
                   : "+r"(r4), "+r"(r5), "+r"(r6), "+r"(r7), "+r"(r8), "+r"(r24), "+r"(r25)
                   :
                   : "$1", "$2", "$3", "$9", "$10", "$11", "$12", "$13", "$14", "$15", "$31",
                     "hi", "lo", "memory" RF_CALL_FPU_CLOBBERS);
}

#endif
