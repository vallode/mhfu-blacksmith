/*
 * The health left on each large monster, for a hunt's record (hunt_extra's foes), included by
 * hunt-stats.c. A slot of the monster manager at a time: its monster's last reading, and when
 * it leaves the slot, or another takes it, what stays of it for its species. Online one disc runs
 * each monster and the others' copy lags, with maybe another maximum: that disc says its reading
 * to the others (struct foes_said), and theirs is used for what they don't run.
 */
#ifndef RF_HUNT_FOES_H
#define RF_HUNT_FOES_H
#include "captured.h"

#define GONE_UNKNOWN 0xff /* one left unbeaten, its health never known */

struct foe {
  const u8 *body;
  u8 em;    /* 0: no large monster in the slot */
  u8 left;  /* HUNT_LEFT_*: 0 until this disc reads it or hears it */
  u8 dead;  /* this disc's copy was slain or captured */
  u8 mine;  /* this disc runs it, so says its health */
  u8 counted; /* in beaten[] */
};

/* What a disc says of the slots it runs: 0 in `left` for the others. */
struct foes_said {
  u32 since, nth; /* as struct credits' */
  u8 em[MANAGER_SLOTS];
  u8 left[MANAGER_SLOTS];
};

static struct {
  struct foe slot[MANAGER_SLOTS];
  u8 gone[EM_SPECIES];   /* the least left of those that left their slot unbeaten, or GONE_UNKNOWN; 0 none */
  u8 beaten[EM_SPECIES]; /* how many were slain or captured */
  struct {
    u32 since, past, nth;
  } heard[COLUMNS];
  u8 say; /* one this disc runs has just been beaten */
} foes;
static u8 foes_left[EM_SPECIES]; /* what's handed over */

static void foe_beaten(struct foe *f) {
  if (f->counted) return;
  f->counted = 1;
  if (foes.beaten[f->em] < 0xff) foes.beaten[f->em]++;
}

/* The slot's monster has left it. */
static void foe_retire(struct foe *f) {
  if (f->em && !f->dead && f->left != HUNT_LEFT_BEATEN) {
    u8 *gone = &foes.gone[f->em];
    const u8 left = f->left ? f->left : GONE_UNKNOWN;
    if (!*gone || left < *gone) *gone = left;
  }
  rf_zero(f, sizeof *f);
}

/* 1% to 100%, rounded up, then HUNT_LEFT_LEAST to FULL. */
static u8 foe_health(u32 hp, u32 most) {
  u32 percent = (hp * 100 + most - 1) / most;
  if (percent > 100) percent = 100;
  return (u8)(HUNT_LEFT_LEAST - 1 + (percent * (HUNT_LEFT_FULL - HUNT_LEFT_LEAST + 1) + 99) / 100);
}

/*
 * Each quest frame. Online, only the monsters this disc runs (running()'s) are read from its own
 * copy. Every slot's is read, in the hunter's area or not: one that leaves it stays in the manager.
 */
static void foes_read(u32 online) {
  const u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = *(u8 *const *)(manager + MANAGER_MONSTERS + k * 4);
    struct foe *f = &foes.slot[k];
    if (!rf_in_ram_words(m) || !rf_em_is_large(rf_em_chunks, m[UNIT_TYPE])) {
      if (f->em) foe_retire(f);
      continue;
    }
    const u32 em = m[UNIT_TYPE];
    const s32 hp = *(const s16 *)(m + UNIT_HP), most = *(const s16 *)(m + UNIT_HP_MAX);
    if (most <= 0) continue; /* not set up yet */
    const u32 dead = hp <= 0 || captured(m);
    if (!dead && m[U_LIFE] == UNIT_GONE) { /* taken away unbeaten */
      if (f->em) foe_retire(f);
      continue;
    }
    /* Another monster: a repeat or endless hunt's is in the same body. */
    if (f->body != m || f->em != em || (f->dead && !dead)) {
      foe_retire(f);
      f->body = m, f->em = (u8)em;
      foes.gone[em] = 0;
    }
    const u32 runs = !online || ((m[UNIT_FLAGS] & 1) && m[MONSTER_CONTROLLED] == 1);
    if (dead) {
      if (runs) f->mine = 1; /* or it was, as it died */
      if (!f->dead && f->mine) foes.say = 1;
      f->dead = 1;
      f->left = HUNT_LEFT_BEATEN;
      foe_beaten(f);
    } else {
      f->mine = (u8)runs;
      if (runs) f->left = foe_health((u32)hp, (u32)most), f->counted = 0;
    }
  }
}

/* What to say: 0 if this disc runs none. */
static int foes_say(struct foes_said *out) {
  int any = 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    const struct foe *f = &foes.slot[k];
    out->em[k] = f->em;
    out->left[k] = f->mine ? f->left : 0;
    any |= out->left[k];
  }
  return any != 0;
}

/* What the hunter in column `n` says. */
static void foes_hear(u32 n, const struct foes_said *in) {
  if (in->since != foes.heard[n].since) {
    if (in->since == foes.heard[n].past) return; /* late, from before it started over */
    foes.heard[n].past = foes.heard[n].since, foes.heard[n].since = in->since;
  } else if (in->nth <= foes.heard[n].nth) {
    return; /* late, or a copy */
  }
  foes.heard[n].nth = in->nth;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    struct foe *f = &foes.slot[k];
    const u32 left = in->left[k];
    if (!f->em || in->em[k] != f->em || f->mine || f->dead) continue;
    if (left < HUNT_LEFT_BEATEN || left > HUNT_LEFT_FULL) continue;
    f->left = (u8)left;
    if (left == HUNT_LEFT_BEATEN) foe_beaten(f);
    else f->counted = 0;
  }
}

/*
 * By species, as hunt_extra's: the least of those still up, or else of those that left unbeaten,
 * or else beaten. `killed` and `caught` are the quest's counts, which know of one slain or
 * captured that this disc didn't run or hear of.
 */
static const u8 *foes_result(const u8 *goals, const u16 *killed, const u16 *caught) {
  rf_zero(foes_left, sizeof foes_left);
  for (u32 em = 1; em < EM_SPECIES; em++) {
    u32 up = 0, mine = 0, unknown = 0, least = 0;
    for (u32 k = 0; k < MANAGER_SLOTS; k++) {
      const struct foe *f = &foes.slot[k];
      if (f->em != em || f->dead || f->left == HUNT_LEFT_BEATEN) continue;
      up++;
      mine |= f->mine;
      if (!f->left) unknown = 1;
      else if (!least || f->left < least) least = f->left;
    }
    const u32 counted = (u32)killed[em] + caught[em];
    const u32 more = counted > foes.beaten[em] ? counted - foes.beaten[em] : 0;
    u32 left = 0;
    if (up) {
      left = !mine && more >= up ? HUNT_LEFT_BEATEN : unknown ? HUNT_LEFT_UNKNOWN : least;
    } else if (foes.gone[em]) {
      left = foes.gone[em] != GONE_UNKNOWN ? foes.gone[em] : more ? HUNT_LEFT_BEATEN : HUNT_LEFT_UNKNOWN;
    } else if (counted || foes.beaten[em]) {
      left = HUNT_LEFT_BEATEN;
    } else {
      for (u32 k = 0; k < GOALS; k++) {
        if (goals[k] == em) left = HUNT_LEFT_UNMET;
      }
    }
    if (up || foes.gone[em]) left |= HUNT_FOE_THERE;
    const u32 elites = rf_elites_of ? rf_elites_of(em) : 0;
    if (elites & 0xffff) left |= HUNT_ELITE_BEATEN;
    if (elites >> 16) left |= HUNT_ELITE_UNBEATEN;
    foes_left[em] = (u8)left;
  }
  return foes_left;
}

#endif
