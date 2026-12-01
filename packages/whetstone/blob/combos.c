/*
 * Monster combos (monsterAi.combos): Tigrex's new AI scripts, put in when
 * its overlay is, and the two things they need at run time. src/patches/
 * combos.ts builds rf_combo_data from the disc's scripts and says what the
 * game does; this, on the shared monster boosts (monsters.h), for each
 * active Tigrex:
 *
 * - Scripts: if the overlay holding Tigrex's root is in (the root's op 81
 *   table pointer is the disc's, and its entries are the disc's or ours),
 *   points the table's combat entries at our copies and op 82 group 5 at
 *   the combos' table. The overlay is loaded anew for each quest, so this
 *   checks every frame and writes again when the words are the disc's.
 * - Cancels: while its AI is in a combo (the place it goes on from after
 *   this move is in the combos' bytes), and its motion is past the frame
 *   the table gives, sets the "think now" flag, so the combo's next move
 *   starts there. Once per move: the place changes when the next one starts.
 * - Wind-ups: up to an attack's first hit its animation runs faster, combo
 *   or not (rf_boost_haste).
 */
#include "monsters.h"

extern const u8 rf_combo_data[];

/* The header's u32s (combos.ts, FIELDS). Offsets are from rf_combo_data. */
enum {
  H_ROOT,       /* Tigrex's AI root */
  H_CALLS,      /* its op 81 table, the word at root +4 */
  H_ENRAGED,    /* the table's entry 3 on the disc: the enraged combat script */
  H_NORMAL,     /* entry 4: the normal one */
  H_GROUP5,     /* the word at root +0x50 on the disc (op 82 group 5, unused) */
  H_ENRAGED_AT, /* our enraged combat script */
  H_NORMAL_AT,
  H_COMBOS_AT, /* the combos' bytes, to H_COMBOS_END */
  H_COMBOS_END,
  H_TABLE_AT,   /* u16 count, then u16 offsets of combo 1, 2, ... */
  H_CANCELS_AT, /* u8 count, then (motion record, frame) bytes */
  H_WINDUPS_AT, /* likewise: (record, frame of its first hit) */
  H_SPECIES,
  H_HASTE, /* percent faster through a wind-up */
};
#define HEADER(k) (((const u32 *)rf_combo_data)[k])
#define AT(k) ((u32)rf_combo_data + HEADER(k))

#define CALLS 4
#define GROUP5 0x50
#define ENRAGED 3
#define NORMAL 4
#define COMBOS 24

#define SLOTS 20
#define EM_ID 0x1e8
#define HP 0x2e4
#define ACTION_GROUP 0x298
#define MOTION 0x324 /* u16: motion record + 1000 */
#define MOTION_FRAME 0x90
#define THINK 0x4b5
/* Where the AI goes on from after the move: by the flags, as the game keeps it. */
#define RESUME_FLAGS 0x4c1
#define RESUME 0x4cc

/* Op 82 group 5's table: entry k is distance band k's picker of combos. */
static u32 table[COMBOS + 1];
/* The place its AI goes on from when its move was last ended early. */
static u32 cancelled[SLOTS];

/* Whether Tigrex's overlay is in with our scripts, putting them in if it's the disc's. */
static int install(void) {
  u32 *root = (u32 *)HEADER(H_ROOT);
  if (root[CALLS / 4] != HEADER(H_CALLS)) return 0;
  u32 *calls = (u32 *)HEADER(H_CALLS);
  u32 enraged = AT(H_ENRAGED_AT), normal = AT(H_NORMAL_AT), group = (u32)table;
  if (calls[ENRAGED] == enraged && calls[NORMAL] == normal && root[GROUP5 / 4] == group) return 1;
  if ((calls[ENRAGED] != HEADER(H_ENRAGED) && calls[ENRAGED] != enraged) ||
      (calls[NORMAL] != HEADER(H_NORMAL) && calls[NORMAL] != normal) ||
      (root[GROUP5 / 4] != HEADER(H_GROUP5) && root[GROUP5 / 4] != group))
    return 0;
  const u16 *list = (const u16 *)AT(H_TABLE_AT);
  table[0] = 0;
  for (u32 k = 1; k <= COMBOS; k++) table[k] = k <= list[0] ? (u32)rf_combo_data + list[k] : 0;
  root[GROUP5 / 4] = group;
  calls[ENRAGED] = enraged;
  calls[NORMAL] = normal;
  return 1;
}

/* A non-negative float's whole part, without an FPU. */
static u32 whole(u32 f) {
  s32 e = (s32)((f >> 23) & 0xff) - 127;
  if ((f >> 31) || e < 0) return 0;
  if (e > 23) return 0xffffff;
  return ((f & 0x7fffff) | 0x800000) >> (23 - e);
}

/* The frame a (record, frame) list gives `record`, 0 if none. */
static u32 lookup(u32 at, u32 record) {
  const u8 *list = (const u8 *)at;
  for (u32 k = 0; k < list[0]; k++) {
    if (list[1 + k * 2] == record) return list[2 + k * 2];
  }
  return 0;
}

static u32 resume(const u8 *m) {
  u8 flags = m[RESUME_FLAGS];
  u32 field = flags & 0x20 ? 0x4d0 : flags & 0x10 ? 0x4d4 : flags & 1 ? 0x4d8 : RESUME;
  return *(const u32 *)(m + field);
}

static void booster(u8 *m, u32 slot, rf_boost *b) {
  if (rf_monster_is_new(slot)) cancelled[slot] = 0;
  if (m[EM_ID] != HEADER(H_SPECIES) || *(s16 *)(m + HP) <= 0 || !install()) return;
  if (m[ACTION_GROUP] > 3) return; /* flinching, trapped and the like */
  u32 record = *(const u16 *)(m + MOTION) - 1000u;
  u32 frame = whole(*(const u32 *)(m + MOTION_FRAME));
  u32 hit = lookup(AT(H_WINDUPS_AT), record);
  if (hit && frame < hit) rf_boost_haste(b, HEADER(H_HASTE));
  u32 pc = resume(m);
  if (pc < AT(H_COMBOS_AT) || pc >= AT(H_COMBOS_END) || pc == cancelled[slot]) return;
  u32 end = lookup(AT(H_CANCELS_AT), record);
  if (end && frame >= end) {
    m[THINK] = 1;
    cancelled[slot] = pc;
  }
}

void rf_combos_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  for (u32 k = 0; k < SLOTS; k++) cancelled[k] = 0;
  rf_add_booster(booster);
}
