/*
 * The Flute calls monsters (items.flute): a hunter who plays the plain Flute
 * draws every large monster in their area. Each turns on them, noticing them
 * if it hadn't yet, and keeps after them for FLUTE_HOLD frames, whoever hits
 * it; then the fight is the game's again. See src/patches/flute.ts, which
 * finds the game's addresses on each disc.
 *
 * The game's own Flute does nothing but play: its song's second note
 * (sound 0x1A5) is the one call its path makes before the break roll, made
 * once, on the frame the song sounds, for any hunter playing it.
 *
 * What a monster is made to do is Provoker's (perks-tactician-moves.c): its
 * target (+0x511), its engagement bit and timer, and its aggro at the
 * level that keeps it engaged; and the Hunted pact's noticing (pact.c,
 * pursue), for one that hadn't seen anyone yet. While it's held, each quest
 * frame writes them again, as Provoker does, so its own choice of target
 * doesn't take it off the hunter. A hold ends early when the monster or the
 * hunter leaves the area, or either goes down.
 *
 * Hooks: the menu hook's call of the second note's sound (rf_flute_site),
 * and the quest frame.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/flute.ts). */
extern const u8 rf_flute_site[]; /* its call's number: the plain Flute's second note */
extern const u8 rf_em_chunks[];  /* game_task's species table */

/* A monster, as Provoker and Hunted write it. */
#define TARGET 0x511       /* u8: the hunter index it goes for, 0xFF none */
#define AWARE_TIMER 0x4be  /* s16: frames it stays aware once it isn't engaged */
#define CHUNK_AWARE 0x148  /* s16: the species' aware time */
#define AGGRO_KEEP 9000    /* aggro at which it stays engaged */
#define GROUP_DOWN 3       /* UNIT_ACTION_GROUP: a hunter fainted */

/* Quest frames (30 a second) a monster stays after the hunter who played. */
#define FLUTE_HOLD 300

/* The monsters held, by manager slot: after whom, and for how long. */
static struct {
  u8 *monster;
  u8 *hunter;
  u16 left;
} held[MANAGER_SLOTS];
static u8 *save;

/* Whether `m` is a living large monster, not a siege's, in `h`'s area. */
static int callable(const u8 *m, const u8 *h) {
  if (!rf_in_ram_words(m) || !(m[UNIT_FLAGS] & 1)) return 0;
  const u32 em = m[UNIT_TYPE];
  if (!rf_em_is_large(rf_em_chunks, em) || em == 7 || em == 50 || em == 55) return 0;
  if (*(const s16 *)(m + UNIT_HP) <= 0) return 0;
  return *(const u16 *)(m + UNIT_AREA) == *(const u16 *)(h + UNIT_AREA);
}

/* Whether hunter `h` can still be gone for. */
static int standing(const u8 *h) {
  return rf_in_ram_words(h) && (h[UNIT_FLAGS] & 1) && h[UNIT_ACTION_GROUP] != GROUP_DOWN;
}

/* Monster `m` goes for hunter `h`. */
static void call_to(u8 *m, const u8 *h) {
  const u32 hi = *(const u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  const u8 *chunk = rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
  if (m[MONSTER_AWARE] != 1) {
    *(s16 *)(m + AWARE_TIMER) = *(const s16 *)(chunk + CHUNK_AWARE);
    m[MONSTER_AWARE] = 1;
    m[MONSTER_RESUME_FLAGS] &= 0xc0;
  }
  m[TARGET] = (u8)hi;
  m[MONSTER_ENGAGED] |= (u8)(1u << hi);
  *(s16 *)(m + MONSTER_ENGAGE_TIMER + hi * 2) = *(const s16 *)(chunk + EM_CHUNK_ENGAGE);
  s32 *aggro = (s32 *)(m + MONSTER_AGGRO + hi * 4);
  if (*aggro < AGGRO_KEEP) *aggro = AGGRO_KEEP;
}

/* Hunter `h` has played the Flute: every large monster in their area is called. */
static void played(u8 *h) {
  u8 *manager = *rf_monsters;
  if (!rf_game_task_loaded() || !rf_in_ram_words(manager) || !standing(h)) return;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + slot * 4);
    if (!callable(m, h)) continue;
    held[slot].monster = m;
    held[slot].hunter = h;
    held[slot].left = FLUTE_HOLD;
    call_to(m, h);
  }
}

static void menu(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->site != (u32)rf_flute_site || c->handled) return;
  u8 *h = (u8 *)c->args[0];
  c->handled = 1;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  played(h);
}

/* Each quest frame: the monsters held stay after their hunter, until their time is up. */
static void frame(u8 *hud) {
  (void)hud;
  u8 *manager = *rf_monsters;
  const int up = rf_game_task_loaded() && rf_in_ram_words(manager);
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    if (!held[slot].left) continue;
    u8 *m = up ? *(u8 **)(manager + MANAGER_MONSTERS + slot * 4) : 0;
    u8 *h = held[slot].hunter;
    if (!m || m != held[slot].monster || !standing(h) || !callable(m, h)) {
      held[slot].left = 0;
      continue;
    }
    if (!rf_played(save)) continue;
    held[slot].left--;
    call_to(m, h);
  }
}

void rf_flute_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) held[slot].left = 0;
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
}
