/*
 * Soullink (included by pact.c): one health, shared. Offline, by the hunter
 * and their Felyne Comrades (unit slots 1 to 3); online, by the hunters on
 * the quest, which the server keeps (pact-vote.c talks to it).
 *
 * The health is a share of a whole (SOUL_FULL), and each member shows it as
 * the same share of its own most health. Every frame, each member's change
 * since the last (a hit, poison, a Potion, a Comrade's horn) is taken as a
 * share of its own most and added to the whole, and each is set to the
 * whole's share again. So a hit that takes a third of a Comrade's health
 * takes a third of the hunter's, and a Potion heals the Comrades as well.
 * A hunter's loss takes their red health down with it, so the red that's
 * left is their own hits', and a heal brings it up with the health as the
 * game's own does.
 *
 * When the whole runs out, it's one faint: offline, the hunter's, whichever
 * member's change it was, and the Comrades not resting fall with them; online, the one
 * whose change it was (the server says whose), or whom the game fainted. The faint is the game's own:
 * the health at 0, then a hit waiting (UNIT_HIT), which the hunter's next
 * step answers with the faint, as for any hit at 0 health. That hit can be
 * lost (a monster's in the same frame takes its place, and is blocked), so a
 * hunter left standing at 0 is asked again. A Comrade at 0
 * health falls by itself. The whole is full again once the hunter is back
 * from the cart, and a Comrade that's been down comes back to the whole's
 * share.
 *
 * A Comrade that has burrowed away to rest is out of the link until it's
 * back: its rest heals it alone, and nothing of the others' reaches it. What it
 * lost in the frame it went under still counts.
 */

#define SOUL_FULL RF_SOUL_FULL
#define SOUL_MEMBERS (1 + COMRADE_SLOTS) /* the hunter, then the Comrades' slots */
#define SOUL_UNSEEN -1                   /* a member's health not yet set by the link */
/*
 * The hit's reaction: one of the two the game's block check (EU 0x09A6C868) never blocks. A
 * blocked hit skips the game's look at the health, so a hunter blocking as the whole ran out
 * was left standing at 0. In the air it's a fall like any other, and the faint is on landing.
 */
#define SOUL_REACTION 0xe
/* MONSTER_POSTURE, a hunter's too: thrown, then lying. The game's faint comes as they'd get up. */
#define SOUL_THROWN 2
#define SOUL_LYING 3
#define SOUL_AGAIN 3 /* frames standing at 0 health before the faint is asked for again */

/*
 * A Comrade's rest: action 0 (group 0) with CM_UNDERGROUND. It heals 1 to 3 at a time
 * and comes back at its most health. Above ground and idle, one at or under (100 - CM_BRAVE)% of
 * its most goes to rest again (game_task EU 0x09A767D4).
 */
#define CM_UNDERGROUND 0x400 /* PERSON_FLAGS */
#define CM_BRAVE 0x11ea /* s8 */
/* Short of its most: more than one heal gives. (A flute doesn't reach it: EU 0x09A86300.) */
#define SOUL_HELD 4

static s32 soul_pool;  /* offline: the whole, 0 to SOUL_FULL */
static u8 soul_down;   /* the hunter is down (fainting or carted): the link waits for them */
static u8 soul_fainted;  /* while down: the game's faint has been seen */
static u8 soul_standing; /* frames the hunter has stood at 0 health */
static u8 *soul_unit[SOUL_MEMBERS];
static s16 soul_left[SOUL_MEMBERS]; /* the health each was left at, last frame */
/* Online: this hunter's own changes so far, the server's word, and this hunter's faints. */
static struct rf_soul *soul_net;
static s32 soul_sum;
static u16 soul_faints; /* this hunter's, as far as this disc knows */
static u16 soul_deaf;   /* frames with no word from the server */

static void soul_forget(void) {
  if (soul_net && rf_soul_end) rf_soul_end();
  soul_net = 0;
  souled = soul_down = soul_fainted = soul_standing = 0;
  soul_pool = SOUL_FULL;
  soul_sum = 0;
  soul_faints = 0;
  soul_deaf = 0;
  for (u32 k = 0; k < SOUL_MEMBERS; k++) {
    soul_unit[k] = 0;
    soul_left[k] = SOUL_UNSEEN;
  }
}

/* Sealed: online, this hunter's part starts with the server, on the vote's seed. */
static void soul_seal(u32 p) {
  souled = (u8)p;
  if (p == SOULLINK2 && rf_soul_begin && vote) soul_net = rf_soul_begin(vote->seed);
}

/* A change of `d` health, of `most`, as a share of the whole. */
static s32 soul_share(s32 d, s32 most) { return d * SOUL_FULL / most; }

/* The whole's share of `most`, to the nearest: never 0 while any is left. */
static s16 soul_health(s32 pool, s32 most) {
  if (pool <= 0) return 0;
  const s32 v = (pool * most + SOUL_FULL / 2) / SOUL_FULL;
  return (s16)(v < 1 ? 1 : v > most ? most : v);
}

/* The unit's health set to `v`; a hunter's red health goes down with a loss, and up with a gain. */
static void soul_set(u8 *u, s16 v, int hunter) {
  s16 *hp = (s16 *)(u + UNIT_HP);
  if (hunter) {
    s16 *red = (s16 *)(u + UNIT_HP_RED);
    s32 r = *red;
    if (v < *hp) r -= *hp - v;
    if (r < v) r = v;
    if (r > *(s16 *)(u + UNIT_HP_MAX)) r = *(s16 *)(u + UNIT_HP_MAX);
    *red = (s16)r;
  }
  *hp = v;
}

/* The hit a hunter at 0 health answers with the game's own faint, on their next step. */
static void soul_hit(u8 *hunter) {
  hunter[UNIT_HIT] = 2;
  *(u8 **)(hunter + UNIT_HIT_BY) = hunter;
  *(u16 *)(hunter + UNIT_REACTION) = SOUL_REACTION;
}

/* A hunter's faint: no health, and the hit. */
static void soul_faint(u8 *hunter) {
  if (*(s16 *)(hunter + UNIT_HP) <= 0) return; /* the game's own faint, under way */
  *(s16 *)(hunter + UNIT_HP) = 0;
  *(s16 *)(hunter + UNIT_HP_RED) = 0;
  soul_hit(hunter);
}

/* Thrown, or lying: the game's faint comes by itself. */
static int soul_falling(const u8 *hunter) {
  return hunter[MONSTER_POSTURE] == SOUL_THROWN || hunter[MONSTER_POSTURE] == SOUL_LYING;
}

/*
 * Every frame of a hunter down: 1 once they're back from the cart, with health and no longer
 * fainted. Until the faint, a heal (a Potion's, a horn's) is taken back: it isn't the cart's. One
 * still standing lost the hit, and gets another.
 */
static int soul_back(u8 *hunter) {
  s16 *hp = (s16 *)(hunter + UNIT_HP);
  if (hunter[UNIT_ACTION_GROUP] == GROUP_DOWN) {
    soul_fainted = 1;
    soul_standing = 0;
    return 0;
  }
  /* (At 0 it hasn't left the faint: the game gives the health back in the frame it ends.) */
  if (*hp > 0) {
    if (soul_fainted) {
      soul_down = soul_fainted = soul_standing = 0;
      return 1;
    }
    *hp = 0;
    *(s16 *)(hunter + UNIT_HP_RED) = 0;
  }
  if (soul_falling(hunter)) {
    soul_standing = 0;
  } else if (++soul_standing >= SOUL_AGAIN) {
    soul_standing = 0;
    soul_hit(hunter);
  }
  return 0;
}

static int soul_resting(const u8 *c) {
  return c[UNIT_ACTION_GROUP] == 0 && c[UNIT_ACTION] == 0 && (*(const u32 *)(c + PERSON_FLAGS) & CM_UNDERGROUND);
}

/*
 * A resting Comrade, kept from coming back while the whole's share would send it straight off to
 * rest again: it's held just short of its most health. One already on its way back comes up all
 * the same: the game looks at its health only while it rests.
 */
static void soul_rest(u8 *c) {
  s16 *hp = (s16 *)(c + UNIT_HP);
  const s32 most = *(s16 *)(c + UNIT_HP_MAX);
  if (most <= SOUL_HELD || *hp <= most - SOUL_HELD) return;
  if (soul_health(soul_pool, most) <= most * (100 - *(s8 *)(c + CM_BRAVE)) / 100) *hp = (s16)(most - SOUL_HELD);
}

/* Offline: the hunter and their Comrades. */
static void soul_comrades(u8 *hunter) {
  u8 *who[SOUL_MEMBERS];
  who[0] = hunter;
  for (u32 i = 1; i < SOUL_MEMBERS; i++) {
    u8 **slot = comrade_slot(i);
    who[i] = slot ? *slot : 0;
  }
  if (soul_down) {
    if (!soul_back(hunter)) return;
    /* Back from the cart: the whole is full again, and everyone takes it up afresh. */
    soul_pool = SOUL_FULL;
    for (u32 k = 0; k < SOUL_MEMBERS; k++) soul_left[k] = SOUL_UNSEEN;
  }
  s32 change = 0;
  int out = 0;
  for (u32 k = 0; k < SOUL_MEMBERS; k++) {
    u8 *u = who[k];
    if (u != soul_unit[k]) soul_unit[k] = u, soul_left[k] = SOUL_UNSEEN;
    if (!u) continue;
    const s32 hp = *(s16 *)(u + UNIT_HP), most = *(s16 *)(u + UNIT_HP_MAX);
    if (k && soul_resting(u) && hp >= soul_left[k]) {
      soul_left[k] = SOUL_UNSEEN;
      continue;
    }
    if (most <= 0) {
      soul_left[k] = SOUL_UNSEEN; /* not a health to share (yet) */
      continue;
    }
    if (hp <= 0) {
      /* Taken to 0 since last frame: the whole has run out. One already down waits to come back. */
      if (soul_left[k] > 0) out = 1;
      soul_left[k] = SOUL_UNSEEN;
      continue;
    }
    if (soul_left[k] != SOUL_UNSEEN) change += soul_share(hp - soul_left[k], most);
  }
  soul_pool += change;
  if (soul_pool > SOUL_FULL) soul_pool = SOUL_FULL;
  if (out || soul_pool <= 0) {
    /* One faint, the hunter's; the Comrades fall with them. */
    soul_faint(hunter);
    for (u32 k = 1; k < SOUL_MEMBERS; k++) {
      if (who[k] && !soul_resting(who[k])) *(s16 *)(who[k] + UNIT_HP) = 0;
    }
    soul_down = 1;
    soul_pool = 0;
    return;
  }
  for (u32 k = 0; k < SOUL_MEMBERS; k++) {
    u8 *u = who[k];
    if (!u) continue;
    if (k && soul_resting(u)) {
      soul_rest(u);
      soul_left[k] = SOUL_UNSEEN;
      continue;
    }
    if (*(s16 *)(u + UNIT_HP) <= 0) continue; /* down: it comes back to the share */
    const s32 most = *(s16 *)(u + UNIT_HP_MAX);
    if (most <= 0) continue;
    const s16 v = soul_health(soul_pool, most);
    soul_set(u, v, k == 0);
    soul_left[k] = v;
  }
}

/*
 * Online: this hunter's changes go to the server as a running sum, and the
 * health is the server's whole, with what it hasn't counted yet of the sum.
 * Faints are counted on both sides: the server's count goes up when the
 * whole runs out on this hunter's change (theirs is the faint), this disc's
 * when the game fainted the hunter by itself (a hit that took more than the
 * health shown), which the server takes as the whole run out. Whichever
 * count is ahead, the other catches up to it, so one faint is never two.
 * Running out on another's change, the whole is full again for everyone.
 *
 * With no word from the server for SOUL_DEAF frames, the pact isn't held:
 * its reward and marks aren't paid, and the health is each hunter's own.
 */
#define SOUL_DEAF 600 /* 20 s */

/* Whether the server's faints are ahead of this disc's: its faint, not yet the hunter's. */
static int soul_ahead(void) { return (s16)(soul_net->faints - soul_faints) > 0; }

/* Soullink no longer holds: unlinked, unpaid. */
static void soul_void(void) {
  for (u32 k = 0; k < OFFERS; k++) {
    if (offer[k].penalty != SOULLINK2) continue;
    sealed &= (u8) ~(1u << k);
    paying &= (u8) ~(1u << k);
  }
  if (quest_seen) soul_unpay(quest_seen);
  soul_forget();
}

static void soul_party(u8 *hunter) {
  if (!soul_net) {
    soul_void(); /* no link to the server to begin with */
    return;
  }
  const s32 hp = *(s16 *)(hunter + UNIT_HP), most = *(s16 *)(hunter + UNIT_HP_MAX);
  if (most <= 0) return;
  /* A faint is seen through first, the server heard or not. */
  if (soul_down) {
    if (!soul_back(hunter)) return;
    /* Back from the cart: its refill isn't a heal. */
    soul_left[0] = SOUL_UNSEEN;
  }
  if (!soul_net->heard && ++soul_deaf >= SOUL_DEAF) {
    soul_void();
    return;
  }
  if (soul_net->heard) soul_deaf = 0;
  if (hp <= 0) {
    /* The game's own faint: one more, which the server takes as the whole run out. */
    if (!soul_net->heard || !soul_ahead()) soul_faints++;
    else soul_faints = soul_net->faints; /* the server's said it already */
    rf_soul_post(soul_sum, soul_faints);
    soul_down = 1;
    return;
  }
  if (soul_left[0] != SOUL_UNSEEN) soul_sum += soul_share(hp - soul_left[0], most);
  rf_soul_post(soul_sum, soul_faints);
  if (!soul_net->heard || (s16)(soul_faints - soul_net->faints) > 0) {
    /* No word from the server lately, or none since this hunter's faint: their health is their own. */
    soul_left[0] = (s16)hp;
    return;
  }
  if (soul_ahead()) {
    soul_faints = soul_net->faints;
    soul_faint(hunter);
    soul_down = 1;
    return;
  }
  /* Until the server says whose faint it is, the whole stays at the least. */
  s32 pool = soul_net->pool + (soul_sum - soul_net->counted);
  if (pool > SOUL_FULL) pool = SOUL_FULL;
  const s16 v = soul_health(pool > 0 ? pool : 1, most);
  soul_set(hunter, v, 1);
  soul_left[0] = v;
}

/* The quest over with the faint's hit lost: no faint now, and nobody's left standing at 0. */
static void soul_over(u8 *hunter) {
  if (!soul_down || soul_fainted || hunter[UNIT_HIT] || soul_falling(hunter)) return;
  if (hunter[UNIT_ACTION_GROUP] != GROUP_DOWN && *(s16 *)(hunter + UNIT_HP) <= 0) soul_set(hunter, 1, 1);
}

/*
 * An emergency's second hunt (offline). The link didn't run between the two, so what happened then
 * is nobody's hit: the whole is what the hunter has now, and everyone takes it up afresh. A faint
 * the first hunt's end cut short is over.
 */
static void soul_again(const u8 *hunter) {
  const s32 hp = *(const s16 *)(hunter + UNIT_HP), most = *(const s16 *)(hunter + UNIT_HP_MAX);
  soul_down = soul_fainted = soul_standing = 0;
  if (hp > 0 && most > 0) soul_pool = soul_share(hp, most);
  for (u32 k = 0; k < SOUL_MEMBERS; k++) soul_left[k] = SOUL_UNSEEN;
}

/* The sealed Soullink, every quest frame while the quest is under way. */
static void soul_frame(u8 *hunter) {
  if (souled == SOULLINK) soul_comrades(hunter);
  else if (souled == SOULLINK2) soul_party(hunter);
}
