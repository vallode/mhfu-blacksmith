/*
 * Emergency quests: once a High or G Rank hunt is over and its hunter goes on
 * to the rewards, the quest-giver may hold them back and offer a second,
 * harder hunt on the same map. The first hunt's rewards are the stake: won,
 * they're paid twice over (a pact's items and equipment once) with the second
 * hunt's own on top; lost, the hunter goes home as from any failed quest, with nothing.
 *
 * The offer comes to 5% of such hunts, 3 points more for each one since the
 * last, and to every tenth (`rolls_due`). It's offline only: the party's games
 * all have to go on together. What comes is settled as the hunt is departed
 * on (emergency-kinds.c, included below); emergency-window.c is the window,
 * which stops the game as the Hunter's Pact's does.
 *
 * The end of a quest (src/patches/quest-end.ts has the game's own steps) is
 * held at the last frame of its wait. The rewards are rolled there, once, by
 * the game's own roll and every feature's rewards callback, as the clear they
 * are (endless.c holds and pays them, as they can be past the box's 32); the box they come in is the supply box until then, so it's put back.
 *
 * Going on (`reopen`): the game keeps "the hunt is over" in four places, all
 * of which have to go back for its clock, faints and goals to run again: the
 * quest's state and step, its byte +6, its script's step (-1 once it's over)
 * and the save's phase (2 the hunt, 3 cleared, 5 failed). The values are the
 * ones the hunt last ran with. The monster comes as a later wave of track 0,
 * as an endless hunt's does: its models and sounds are the quest's own.
 *
 * At the real end the game rolls the quest's rewards again: that's the second
 * hunt's. The pacts sealed on the first hunt stay in force (rf_pact_again).
 * Turned down, that roll is thrown away and the box gets what was
 * held. The other features' callbacks don't run for it either way
 * (rf_emergency_rewards, asked by runtime.c): they've counted this clear.
 */
#include "rf.h"
#include "rf-util.h"
#include "monsters.h"
#include "captured.h"
#include "pad-lock.h"
#include "chef-duel-data.h"

void rf_hook4(u8 *arg); /* runtime.c: the rewards callbacks */
u32 sceKernelGetSystemTimeLow(void);

/* endless.ts': weak, as a disc may go without them, and then nothing is offered. */
__attribute__((weak)) extern u8 *const rf_endless_net[];       /* the global holding the network state */
__attribute__((weak)) extern const u8 rf_endless_net_online[]; /* its online word's offset, a number */
__attribute__((weak)) extern const u8 rf_endless_prices[];     /* item 0's price, then every 24 bytes */

extern const u8 rf_emergency_roll[];     /* roll(quest): the quest's rewards into the reward box */
extern const u8 rf_emergency_cleared[];  /* set_cleared(save, id) */
extern u8 *const rf_emergency_stages[];  /* the global holding the stage manager */
extern const u8 rf_emergency_monsters[]; /* data: a monster's {u32 name, u8 u, v, has} by emID (request-data.ts) */

#define Q_SCRIPT 0x1c  /* s16: its script's step, -1 once it's over */
#define Q_PLAYED 0x24  /* u32: the time played, set as it's over */
#define SAVE_PHASE 0x2e
#define HUNTING 2
#define CLEARED 3 /* SAVE_PHASE's, and QUEST_FAILED's */


#define MINUTES 20
#define MINUTE_TICKS (60 * 30)
#define BODY_FRAMES 90 /* the longest the first monster's body is waited for */

/* The odds, in percent. */
#define CHANCE 5
#define CHANCE_MORE 3 /* for each hunt cleared since the last offer */
#define SURE_AFTER 9  /* that many, and the next has one */

/* How much tougher the second monster is than its quest's own, in percent. */
#define MORE_HP 30
#define MORE_ATTACK 20

enum { NONE, OFFER, CLEARING, HUNT, WON, DECLINED };
enum { ASKING, GO, HOME };
static struct {
  u8 phase, asked, frames;
  u8 first, em; /* the first hunt's last monster, and the second's */
  u8 minutes;
  u8 stopped;    /* the game is, by this file */
  u8 noting;     /* the zenny left is still to be read as the hunt ends */
  u8 out;        /* the second monster has been seen */
  u8 unpaid;     /* the stake is out: nothing is paid until it's won */
  u8 script_end; /* what QUEST_FAILED was in the hunt */
  u8 kinds;      /* the rewards held, */
  u8 rank;       /* 0 low, 1 high, 2 G */
  u8 faints;     /* faints left */
  s16 script;
  u16 part;   /* the rare part a win adds */
  u32 ready;
  s32 spent;
  s32 bare, penalty; /* the zenny left as the first hunt was last under way, and a faint's cut */
  u32 zenny, points; /* what the first hunt pays, with the features' bonuses */
  u32 lucky;  /* bit k: held[k] was made rarer by Poogie's luck */
  u8 *q;
} em;
static rf_reward held[RF_PILE];
static u8 held_cat[RF_PILE];
static u32 shown[(RF_PILE + 31) / 32]; /* bit k: held[k] is revealed */
static u8 choice;                      /* the offer's answer */
/* The hunt kit sets this, to be offered one after any hunt that can have it. */
static volatile u8 always;
static u8 holding; /* the rewards are being rolled to be held */
static u8 *save;
static u32 seed;

/*
 * The quest file's pay as it was loaded: elites add to it, and
 * the second hunt is paid without the first's.
 */
#define MAX_CHANCES 64
#define CHANCE_BYTES 6
static struct {
  const u8 *header;
  u8 *main;
  u32 zenny, points;
  u16 chances[MAX_CHANCES];
  u8 draws, n;
} pay;

/* What the first hunt captured and broke, which the game's roll reads and the save's records count. */
static u16 was_caught[EM_SPECIES];
static u8 broken[EM_SPECIES], given[EM_SPECIES];
static u8 aside;
u32 rf_emergency_aside(u32 k) { return aside && k < EM_SPECIES ? was_caught[k] | (u32)broken[k] << 16 : 0; }

static u32 rnd(u32 n) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed % n;
}

static rf_reward *reward_box(void) { return (rf_reward *)(save + SAVE_REWARDS); }

static const u8 *header_of(const u8 *q) {
  const u8 *header = *(u8 *const *)(q + QUEST_HEADER);
  return rf_in_ram_words(header) ? header : 0;
}
static s32 *file_limit(u8 *q) {
  const u8 *header = header_of(q);
  return header ? (s32 *)(header + QFILE_TIME) : 0;
}

static u16 *chance_at(const u8 *header, u32 k) {
  return (u16 *)(header + *(const u32 *)(pay.main + REWARDS_ITEMS) + k * CHANCE_BYTES);
}

/* On the quest's first frame: its elites come later in this hook (inits.h). */
static void note_pay(u8 *q) {
  if (rf_perks_fortune_again) rf_perks_fortune_again(); /* on it still from a quest left, where it wasn't read again */
  const u8 *header = pay.header = header_of(q);
  pay.main = header ? rf_main_rewards(q) : 0;
  pay.n = 0;
  if (!header) return;
  pay.zenny = *(const u32 *)(header + QFILE_REWARD);
  pay.points = *(const u32 *)(header + QFILE_POINTS);
  if (!pay.main) return;
  pay.draws = pay.main[REWARDS_DRAWS];
  while (pay.n < MAX_CHANCES && *chance_at(header, pay.n) != 0xffff) {
    pay.chances[pay.n] = *chance_at(header, pay.n);
    pay.n++;
  }
}

static void put_back_pay(u8 *q) {
  if (rf_perks_fortune_again) rf_perks_fortune_again();
  u8 *header = (u8 *)header_of(q);
  if (!header || header != pay.header) return;
  *(u32 *)(header + QFILE_REWARD) = pay.zenny;
  *(u32 *)(header + QFILE_POINTS) = pay.points;
  if (!pay.main) return;
  pay.main[REWARDS_DRAWS] = pay.draws;
  for (u32 k = 0; k < pay.n; k++) *chance_at(header, k) = pay.chances[k];
  if (rf_reward_elite_draws) rf_reward_elite_draws(0);
}

/* The first hunt's captures and breaks out of the way of the second's rewards, and back for the records. */
static void set_records_aside(u8 *q) {
  u16 *caught = (u16 *)(q + QUEST_CAPTURED);
  for (u32 k = 0; k < EM_SPECIES; k++) {
    was_caught[k] = caught[k], broken[k] = q[QUEST_BROKEN + k], given[k] = q[Q_GIVEN + k];
    caught[k] = 0, q[QUEST_BROKEN + k] = q[Q_GIVEN + k] = 0;
  }
  aside = 1;
}
static void put_back_records(u8 *q) {
  u16 *caught = (u16 *)(q + QUEST_CAPTURED);
  for (u32 k = 0; k < EM_SPECIES; k++) {
    caught[k] = (u16)(caught[k] + was_caught[k]);
    q[QUEST_BROKEN + k] |= broken[k];
    q[Q_GIVEN + k] |= given[k];
  }
  aside = 0;
}

#include "emergency-kinds.c"

/* Cleared, not timed out or failed: the quest's state is QUEST_OVER for all of them. */
static int cleared(const u8 *q) { return save[SAVE_PHASE] == CLEARED && q[QUEST_FAILED] == CLEARED; }

static int is_online(void) {
  const u8 *net = *rf_endless_net;
  return rf_in_ram_words(net) && (*(const u32 *)(net + (u32)rf_endless_net_online) & 1);
}

/* A High or G Rank hunt cleared alone, whose last monster came on track 0, with room for one more there. */
static int could_offer(const u8 *header) {
  if (header[QFILE_RANK] != RANK_HIGH && header[QFILE_RANK] != RANK_G) return 0;
  return !*(const u32 *)(header + QFILE_ARENA) && (*(const u32 *)(header + QFILE_GOAL) & GOAL_HUNT);
}
static int fainting(const u8 *q) {
  const u8 *hunter = *(u8 *const *)(q - HUD_QUEST + HUD_HUNTER);
  return rf_in_ram_words(hunter) && *(const s16 *)(hunter + UNIT_HP) <= 0;
}
static int eligible(const u8 *q) {
  if (!rf_endless_hold || !rf_endless_pay || !(u32)rf_endless_net || !(u32)rf_endless_prices) return 0;
  const u8 *header = header_of(q);
  if (!header || !cleared(q) || is_online() || (rf_endless_on && rf_endless_on())) return 0;
  /* What comes was settled as it was departed on, and its wave put by where it needs one. */
  if (!next.kind || next.in_file != next.by || !could_offer(header)) return 0;
  /* A faint still going on would be the second hunt's. */
  if (fainting(q)) return 0;
  /* The next faint would end a quest with no zenny left. */
  if (*(const s32 *)(q + QUEST_REWARD) <= 0 || em.bare <= 0 || em.penalty <= 0) return 0;
  const u32 goal = *(const u32 *)(q + QUEST_GOALS_SET);
  const u8 *t = q + QUEST_TRACK;
  if (!(goal & GOAL_SET) || !(goal & GOAL_HUNT) || !t[T_COUNT] || t[T_COUNT] >= WAVES) return 0;
  const u32 last = t[T_EM + t[T_COUNT] - 1];
  return *(const u16 *)(q + QUEST_GOALS_SET + 4) == last && last < EM_SPECIES && !rf_em_is_siege(last);
}

/* Whether a hunt being departed on ends with an offer. */
static int rolls_due(void) {
  const struct rf_save_data *d = rf_save_data();
  const u32 waits = d ? d->emergency_waits : 0;
  return always || waits >= SURE_AFTER || rnd(100) < CHANCE + CHANCE_MORE * waits;
}
/* It's cleared: whether it did, and the save counts those since the last. */
static int due(void) {
  struct rf_save_data *d = rf_save_data();
  const int is = next.due;
  if (d) d->emergency_waits = is ? 0 : (u8)(d->emergency_waits < SURE_AFTER ? d->emergency_waits + 1 : SURE_AFTER);
  return is;
}

/* A monster's four rarest parts at the quest's rank, 0 after the last. */
static const u16 *finds(u32 of) {
  for (u32 k = 0; k < DUEL_FIND_MONSTERS; k++) {
    if (duel_find_monsters[k] == of) return duel_find_rows[duel_finds[k][em.rank]];
  }
  return duel_find_rows[0];
}
/* The two rarest are what's worth a gold "?": all four are most of what some monsters give. */
#define RARE_PICKS 2
static int is_rare(u32 item) {
  const u16 *f = finds(em.first);
  for (u32 k = 0; k < RARE_PICKS && f[k]; k++) {
    if (f[k] == item) return 1;
  }
  return 0;
}

/* Two in seven of the rewards are revealed, one at least; never a rare one. */
static void reveal(void) {
  u8 plain[RF_PILE];
  u32 n = 0;
  for (u32 k = 0; k < sizeof shown / sizeof *shown; k++) shown[k] = 0;
  for (u32 k = 0; k < em.kinds; k++) {
    if (!is_rare(held[k].item)) plain[n++] = (u8)k;
  }
  u32 want = (em.kinds * 2u + 3) / 7;
  if (!want) want = 1;
  while (want-- && n) {
    const u32 at = rnd(n), k = plain[at];
    shown[k / 32] |= 1u << (k % 32);
    plain[at] = plain[--n];
  }
}

/* The rewards, rolled as the clear's and put aside; the supply box is as it was. */
static void hold_rewards(u8 *q) {
  rf_reward supplies[BOX_SLOTS];
  rf_reward *b = reward_box();
  for (u32 k = 0; k < BOX_SLOTS; k++) supplies[k] = b[k], b[k].item = 0, b[k].amount = 0;
  ((void (*)(u8 *))rf_emergency_roll)(q);
  holding = 1;
  rf_hook4(q);
  holding = 0;
  em.lucky = 0;
  for (u32 k = 0, n = 0; k < BOX_SLOTS; k++) {
    if (!b[k].item || b[k].amount <= 0) continue; /* as rf_endless_hold leaves them out */
    if (rf_reward_lucky && rf_reward_lucky(k)) em.lucky |= 1u << n;
    n++;
  }
  em.kinds = (u8)rf_endless_hold(held, held_cat);
  if (em.kinds > BOX_SLOTS) em.lucky = 0; /* sorted in a pile, and the box is two of it */
  for (u32 k = 0; k < BOX_SLOTS; k++) b[k] = supplies[k];
}

/* The offer, as the quest stands. */
static void offer(u8 *q) {
  const u8 *t = q + QUEST_TRACK;
  em.first = t[T_EM + t[T_COUNT] - 1];
  em.em = next.em;
  em.minutes = MINUTES;
  if (rf_pact_time_share) em.minutes = (u8)((MINUTES + rf_pact_time_share() - 1) / rf_pact_time_share());
  em.rank = header_of(q)[QFILE_RANK] == RANK_G ? 2 : 1;
  /* A faint takes its penalty off the zenny, and the one that leaves none fails the quest. */
  const s32 left = (em.bare + em.penalty - 1) / em.penalty;
  em.faints = (u8)(left > 9 ? 9 : left);
  hold_rewards(q);
  em.zenny = *(u32 *)(q + QUEST_REWARD);
  em.points = *(const u32 *)(header_of(q) + QFILE_POINTS);
  const u16 *f = finds(em.em);
  u32 n = 0;
  while (n < DUEL_FIND_PICKS && f[n]) n++;
  em.part = n ? f[rnd(n)] : 0;
  reveal();
  em.phase = OFFER;
  choice = ASKING;
}

/* The hunted monster's: with health left, only as a captured one. */
static u8 *body(u32 kind) {
  u8 *m = *rf_monsters;
  if (!rf_in_ram_words(m)) return 0;
  u8 **slots = (u8 **)(m + MANAGER_MONSTERS);
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    if (!rf_in_ram_words(slots[k]) || slots[k][UNIT_TYPE] != kind) continue;
    if (*(const s16 *)(slots[k] + UNIT_HP) <= 0 || captured(slots[k])) return slots[k];
  }
  return 0;
}

static void reopen(u8 *q) {
  const s32 ticks = em.minutes * MINUTE_TICKS;
  /* The game marks the quest cleared on the way home from a win alone: a loss mustn't take this one back. */
  ((void (*)(u8 *, u32))rf_emergency_cleared)(save, *(const u16 *)(header_of(q) + QFILE_ID));
  u8 *t = q + QUEST_TRACK;
  const u32 last = t[T_COUNT] - 1u, wave = last + 1;
  /* One of the quest's own again, not a copy: a kill is counted on a record its load list has. */
  *(u8 **)(t + T_RECORD + wave * 4) = next_record(*(u8 **)(t + T_RECORD + last * 4));
  t[T_EM + wave] = em.em;
  t[T_QUANTITY + wave] = 1;
  t[T_COUNT] = (u8)(wave + 1);
  t[T_CURRENT] = (u8)wave;
  t[T_REQUESTED + wave] = 0;
  out = 0;
  em.out = 0;
  em.unpaid = 1;
  tries = 0;
  elder_goal = 0;
  /* Quest Info has the goal's monster, not the first one's. */
  u32 *flags = (u32 *)(q + QUEST_FLAGS);
  *flags &= ~(QUEST_ONE | QUEST_EACH);
  quest_info(q, LAYOUT_HUNT, 0);
  if (next.kind == ELDER) *flags = (*flags & ~QUEST_HUNT) | QUEST_SLAY | QUEST_ELDER;
  for (u32 g = 0; g < 4; g++) {
    u8 *goal = q + QUEST_GOALS + g * 8; /* a pack's are counted as they come */
    *(u32 *)goal = g & 1 ? 0 : GOAL_SET | GOAL_HUNT;
    *(u16 *)(goal + 4) = g & 1 ? 0 : em.em;
    *(s16 *)(goal + 6) = g & 1 ? 0 : 1;
  }
  q[QUEST_GOALS_NEEDED] = 1;
  set_records_aside(q);
  put_back_pay(q);
  *(u16 *)(q + RF_QUEST_LOADED_FILE) = 0xffff; /* its clock is changed below: the next load reads it again */
  s32 *file = file_limit(q);
  em.spent = file ? *file - *(s32 *)(q + QUEST_TIME) : 0;
  if (file) *file = ticks;
  *(s32 *)(q + QUEST_TIME) = ticks;
  *(s32 *)(q + QUEST_REWARD) = em.bare; /* the faints left are counted by it */
  *(s32 *)(q + QUEST_PENALTY) = em.penalty;
  q[Q_WARNINGS] = rf_warnings_left(ticks);
  q[QUEST_FAILED] = em.script_end;
  *(s16 *)(q + Q_SCRIPT) = em.script;
  *(u32 *)(q + Q_PLAYED) = 0;
  *(u32 *)(q + Q_READY) = em.ready;
  q[QUEST_STEP] = 0;
  q[QUEST_STATE] = 0;
  save[SAVE_PHASE] = HUNTING;
  if (rf_pact_again) rf_pact_again(q - HUD_QUEST, em.em, next.count);
}

#include "emergency-window.c"

static u32 stake(void) { return 2 * em.zenny > ZENNY_MAX ? ZENNY_MAX : 2 * em.zenny; }

static void lose_stake(void) {
  if (rf_pact_owed) rf_pact_owed(0);
  em.phase = NONE;
  em.asked = 1;
}

static void note_zenny(const u8 *q) {
  em.bare = *(const s32 *)(q + QUEST_REWARD);
  em.penalty = *(const s32 *)(q + QUEST_PENALTY);
}

static void quest_frame(u8 *hud) {
  u8 *q = hud + HUD_QUEST;
  const u8 state = q[QUEST_STATE];
  if (q != em.q) {
    em.q = q, em.phase = NONE, em.asked = em.noting = 0;
    note_pay(q);
  } else if (!pay.header && em.phase == NONE) {
    note_pay(q); /* the file wasn't there yet */
  }
  put_by(q);
  /* The second hunt is lost: at once, as the game counts the records on the way home. */
  if (em.phase == HUNT && save[SAVE_PHASE] != HUNTING && !cleared(q)) {
    put_back_records(q);
    lose_stake();
  }
  if (state == 0) {
    if (em.phase == NONE && save[SAVE_PHASE] == HUNTING) {
      em.script_end = q[QUEST_FAILED];
      em.script = *(s16 *)(q + Q_SCRIPT);
      em.ready = *(u32 *)(q + Q_READY);
      note_zenny(q);
      em.noting = 1;
      em.asked = 0;
    }
    if (em.phase == HUNT && rf_played(save)) {
      if (!em.out && rf_perks_second_hunt) rf_perks_second_hunt();
      if (living(em.em)) em.out = 1;
      if (next.kind == PACK) let_pack_out(q);
      if (next.kind == ELDER) want_elder(q);
    }
    return;
  }
  if (state != QUEST_OVER) return;
  /* What the pact and the elites did to it in the hunt's last frame came after this. */
  if (em.phase == NONE && em.noting) note_zenny(q);
  em.noting = 0;
  if (em.phase == HUNT) {
    /* What the game measures from the file's limit is both hunts' time. */
    s32 *file = file_limit(q);
    if (file) *file += em.spent;
    /* The first hunt's twice over, as its items are. */
    const u32 zenny = *(u32 *)(q + QUEST_REWARD) + stake();
    *(u32 *)(q + QUEST_REWARD) = zenny > ZENNY_MAX ? ZENNY_MAX : zenny;
    if (file) *(u32 *)(header_of(q) + QFILE_POINTS) += 2 * em.points;
    em.phase = WON;
    em.unpaid = 0;
    return;
  }
  if (unseen < NO_HUD) unseen++;
  s32 *countdown = (s32 *)(q + QUEST_COUNTDOWN);
  if (em.phase == NONE) {
    if (em.asked || q[QUEST_STEP] != QUEST_WAIT || *countdown > 1) return;
    /* Not over the START menu, nor as an area loads: once that's done. */
    if (next.due && (hud[HUD_MENU_OPEN] || (unseen > HUD_BACK && unseen < NO_HUD)) && eligible(q)) {
      *countdown = 2;
      return;
    }
    em.asked = 1;
    if (!eligible(q) || !due()) return;
    offer(q);
    open_window();
    stop();
  }
  if (em.phase == OFFER) {
    if (choice == ASKING) draw(hud); /* stopped, the game skips the HUD's hook, and the HUD */
    else go_on();
    if (choice == HOME) {
      em.phase = DECLINED;
      return;
    }
    if (choice == GO) em.phase = CLEARING, em.frames = 0;
    *countdown = 2;
    return;
  }
  if (em.phase == CLEARING) {
    *countdown = 2;
    /* Down before it's begun: that faint would be its first, so it's off, and the rewards are kept. */
    if (fainting(q)) {
      em.phase = DECLINED;
      return;
    }
    u8 *u = body(em.first);
    if (u && em.frames < BODY_FRAMES) {
      em.frames++;
      u[U_LIFE] = UNIT_GONE;
      return;
    }
    reopen(q);
    em.phase = HUNT;
  }
}

/* The rewards the quest really ends with: 1 where they're this file's to settle. */
u32 rf_emergency_rewards(u8 *q) {
  if (q != em.q || (em.phase != WON && em.phase != DECLINED)) return 0;
  if (em.phase == DECLINED) {
    /* As they were rolled, stack by stack, where the box has the room. */
    const int fits = em.kinds <= BOX_SLOTS;
    rf_reward *b = reward_box();
    for (u32 k = 0; k < BOX_SLOTS; k++) {
      const int has = fits && k < em.kinds;
      b[k].item = has ? held[k].item : 0;
      b[k].amount = has ? held[k].amount : 0;
      if (!has || !rf_reward_tag_pick) continue;
      if (rf_reward_picked) rf_reward_picked(0, held[k].item, em.lucky >> k & 1);
      rf_reward_tag_pick(k, held_cat[k]);
    }
    if (!fits) rf_endless_pay(held, held_cat, em.kinds, 1);
  } else {
    if (rf_perks_second_rewards) rf_perks_second_rewards(q, em.em, 0);
    rf_endless_pay(held, held_cat, em.kinds, 2);
    const u16 part[2] = {em.part, 1};
    if (em.part) rf_endless_add_rewards(part, 1, RF_REWARD_BONUS);
    if (rf_perks_second_rewards) rf_perks_second_rewards(q, em.em, 1);
    /* Poogie's luck shows on the first hunt's rewards where they're in the box. */
    const rf_reward *b = reward_box();
    u16 *pile;
    const int boxed = !rf_endless_pile || !rf_endless_pile(&pile);
    for (u32 s = 0; s < BOX_SLOTS && boxed && rf_reward_category && rf_reward_tag_pick && rf_reward_picked; s++) {
      for (u32 k = 0; k < em.kinds && k < 32; k++) {
        if (!(em.lucky >> k & 1) || held[k].item != b[s].item || held_cat[k] != rf_reward_category(s)) continue;
        rf_reward_picked(0, b[s].item, 1);
        rf_reward_tag_pick(s, held_cat[k]);
      }
    }
    put_back_records(q);
  }
  if (rf_pact_owed) rf_pact_owed(1);
  if (rf_perks_village_points) rf_perks_village_points(q);
  if (rf_perks_fortune_again) rf_perks_fortune_again(); /* the file as it was, for the next quest that has it */
  em.phase = NONE;
  em.q = 0;
  return 1;
}

u32 rf_emergency_on(void) { return em.phase == HUNT || em.phase == WON; }
u32 rf_emergency_second(void) { return rf_emergency_on() ? em.em : 0; }
u32 rf_emergency_beside(void) { return next.in_file; }

u32 rf_emergency_unpaid(void) { return em.unpaid; }
u32 rf_emergency_stake(void) { return em.phase == WON ? stake() : 0; }
u32 rf_emergency_holding(void) { return holding; }
u32 rf_emergency_elite(const u8 *m) { return em.phase == HUNT && next.kind == ELITE && m[UNIT_TYPE] == em.em; }

static void boost(u8 *m, u32 slot, rf_boost *b) {
  (void)slot;
  if (em.phase != HUNT || m[UNIT_TYPE] != em.em) return;
  if (next.kind == ELITE) return; /* it has an elite's own, which is more */
  if (next.kind != PACK && next.kind != ELDER) rf_boost_by(&b->hp, MORE_HP);
  rf_boost_by(&b->attack, MORE_ATTACK);
}

/* Another quest: what the last one left, a lost second hunt's stake with it, is gone. */
static void quest_load(u8 *arg) {
  struct rf_load *l = (struct rf_load *)arg;
  if (l->phase != RF_LOAD_AFTER && !l->quest[RF_QUEST_LOADER_STEP]) {
    go_on();
    lose_stake();
    em.unpaid = 0;
    aside = 0;
    em.q = 0;
  }
  plan(l);
}

/* After the Hunter's Pact's, which may add a monster to the file's tables first. */
void rf_emergency_plan_init(u32 reason, u8 *s) {
  (void)reason;
  (void)s;
  rf_on(RF_HOOK_QUEST_LOAD, quest_load);
}

void rf_emergency_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  em.phase = NONE;
  em.q = 0;
  holding = aside = 0;
  next.kind = NO_KIND;
  next.due = next.pending = next.in_file = next.by = 0;
  em.stopped = em.unpaid = 0;
  pad_locked = swallow = unseen = 0;
  rf_on(RF_HOOK_QUEST_FRAME, quest_frame);
  rf_on(RF_HOOK_HUD, seen);
  rf_on(RF_HOOK_PAD, pad);
  rf_add_booster(boost);
}
