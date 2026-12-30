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


struct foe {
  const u8 *body;
  u8 em;    /* 0: no large monster in the slot */
  u8 left;  /* HUNT_LEFT_*: 0 until this disc reads it or hears it */
  u8 dead;  /* this disc's copy was slain or captured */
  u8 mine;  /* this disc runs it, so says its health */
  u8 counted; /* in beaten[] */
  u8 elite;   /* RF_ELITE_* */
  u8 fell;    /* frames since it was beaten in which it can't be up again: what says so is late */
  u16 tally;  /* the quest's count of its species beaten, as it was last known to be up */
};

/* What a disc says of the slots it runs: 0 in `left` for the others. */
struct foes_said {
  u32 since, nth; /* as struct credits' */
  u8 em[MANAGER_SLOTS];
  u8 left[MANAGER_SLOTS];
};

static struct {
  struct foe slot[MANAGER_SLOTS];
  /* Those that left their slot unbeaten, since one of the species last came into any. */
  struct {
    u8 ours;   /* the least left of those this disc ran; 0 none */
    u8 others; /* how many it didn't, which may have been beaten since they were last heard of */
    u8 heard;  /* and the least heard of them; 0 none */
    u8 elites, others_elites; /* how many of each were elites */
  } gone[EM_SPECIES];
  u8 beaten[EM_SPECIES]; /* how many were slain or captured */
  u8 elite_beaten[EM_SPECIES]; /* one that was, an elite */
  u32 elites; /* and of every species, how many */
  u16 tally[EM_SPECIES]; /* the quest's counts: they know of one beaten that this disc never saw or heard fall */
  struct {
    u32 since, past, nth;
  } heard[COLUMNS];
  u8 say; /* one this disc runs has just been beaten */
} foes;
static u8 foes_left[EM_SPECIES]; /* what's handed over */

#define FELL 60 /* 2 s: a carcass lies for longer before the next is up in its body */

static void foe_beaten(struct foe *f) {
  if (f->counted) return;
  f->fell = FELL;
  f->counted = 1;
  if (foes.beaten[f->em] < 0xff) foes.beaten[f->em]++;
  if (f->elite == RF_ELITE_YES) foes.elite_beaten[f->em] = 1, foes.elites++;
}

/* It has health: if it was beaten, this is the next, in the same body. */
static void foe_up(struct foe *f, u32 left) {
  if (f->fell) return;
  f->tally = foes.tally[f->em];
  if (f->counted) f->counted = 0, f->elite = RF_ELITE_UNKNOWN;
  f->left = (u8)left;
}

/* The slot's monster has left it. */
static void foe_retire(struct foe *f) {
  if (f->em && !f->dead && f->left != HUNT_LEFT_BEATEN) {
    if (f->elite == RF_ELITE_YES) ++*(f->mine ? &foes.gone[f->em].elites : &foes.gone[f->em].others_elites);
    u8 *least = f->mine ? &foes.gone[f->em].ours : &foes.gone[f->em].heard;
    if (!f->mine) foes.gone[f->em].others++;
    if (f->left && (!*least || f->left < *least)) *least = f->left;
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
 * `large` gets a bit for each species seen, as one unbeaten is in none of the quest's counts,
 * `killed` and `caught`.
 */
static void foes_read(u32 online, u32 *large, const u16 *killed, const u16 *caught) {
  const u8 *manager = *rf_monsters;
  for (u32 em = 1; em < EM_SPECIES; em++) foes.tally[em] = (u16)(killed[em] + caught[em]);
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
      f->body = m, f->em = (u8)em, f->tally = foes.tally[em];
      large[em >> 5] |= 1u << (em & 31);
      rf_zero(&foes.gone[em], sizeof foes.gone[em]);
    }
    if (f->fell) f->fell--;
    const u32 runs = !online || ((m[UNIT_FLAGS] & 1) && m[MONSTER_CONTROLLED] == 1);
    if (dead) {
      if (runs) f->mine = 1; /* or it was, as it died */
      if (!f->dead && f->mine) foes.say = 1;
      f->dead = 1;
      f->left = HUNT_LEFT_BEATEN;
      foe_beaten(f);
    } else {
      f->mine = (u8)runs;
      if (runs) foe_up(f, foe_health((u32)hp, (u32)most));
      if (rf_elite_is && f->elite != RF_ELITE_YES) f->elite = (u8)rf_elite_is(m, f->elite == RF_ELITE_UNKNOWN);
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
    if (left == HUNT_LEFT_BEATEN) f->left = HUNT_LEFT_BEATEN, foe_beaten(f);
    else foe_up(f, left);
  }
}

/* One of the species in a slot, not known to be beaten; and whether the quest's counts may say it was. */
static u32 foe_unbeaten(const struct foe *f, u32 em) {
  return f->em == em && !f->dead && f->left != HUNT_LEFT_BEATEN;
}
static u32 foe_open(const struct foe *f, u32 em) {
  return foe_unbeaten(f, em) && !f->mine && foes.tally[em] > f->tally;
}

/*
 * By species, as hunt_extra's: the least of those still up, or else of those that left unbeaten
 * (unless one came after them: it may be the same one, back), or else beaten.
 *
 * The quest's counts may have more beaten than this disc saw or heard fall. Those can only be ones
 * it didn't run, gone or still up on its own copy, that weren't known to be up since the count
 * rose. If the counts cover every one of these, all fell; if not, nobody can tell which did, and
 * they stay as last heard. Once a quest: it adds the elites among them to foes.elites.
 */
static const u8 *foes_result(const u8 *goals) {
  rf_zero(foes_left, sizeof foes_left);
  for (u32 em = 1; em < EM_SPECIES; em++) {
    const u32 counted = foes.tally[em], seen = foes.beaten[em];
    u32 open = foes.gone[em].others, open_elites = foes.gone[em].others_elites;
    for (u32 k = 0; k < MANAGER_SLOTS; k++) {
      const struct foe *f = &foes.slot[k];
      if (!foe_open(f, em)) continue;
      open++;
      open_elites += f->elite == RF_ELITE_YES;
    }
    const u32 fell = counted >= seen + open;
    u32 elites = foes.gone[em].elites, up = 0, unknown = 0, least = 0; /* of the unbeaten */
    for (u32 k = 0; k < MANAGER_SLOTS; k++) {
      const struct foe *f = &foes.slot[k];
      const u32 may = foe_open(f, em);
      if (!foe_unbeaten(f, em) || (may && fell)) continue;
      up++;
      if (!may) elites += f->elite == RF_ELITE_YES;
      if (!f->left) unknown = 1;
      else if (!least || f->left < least) least = f->left;
    }
    if (!fell) {
      elites += open_elites;
    } else if (open_elites) {
      foes.elite_beaten[em] = 1;
      foes.elites += open_elites;
    }
    const u32 ours = foes.gone[em].ours, others = !fell && foes.gone[em].others, heard = foes.gone[em].heard;
    u32 left = 0;
    if (up) {
      left = unknown ? HUNT_LEFT_UNKNOWN : least;
    } else if (ours || others) {
      left = others && heard && (!ours || heard < ours) ? heard : ours;
    } else if (counted || seen) {
      left = HUNT_LEFT_BEATEN;
    } else {
      for (u32 k = 0; k < GOALS; k++) {
        if (goals[k] == em) left = HUNT_LEFT_UNMET;
      }
    }
    if (up || ours || others) left |= HUNT_FOE_THERE;
    if (foes.elite_beaten[em]) left |= HUNT_ELITE_BEATEN;
    if (elites) left |= HUNT_ELITE_UNBEATEN;
    foes_left[em] = (u8)left;
  }
  return foes_left;
}

#endif
