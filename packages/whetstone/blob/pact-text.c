/*
 * The pacts' text (included by pact.c): the cards' names and rewards, and the
 * sealed pact listed in the quest's details.
 */
/*
 * Text: a small string builder. `line` is printed with the game's "%s"
 * (~Cnn colours, ~Bnn button icons); `listed` is the sealed pact, for the
 * quest's text.
 */
static char line[96];
static u32 at;
/* Whole characters: half of one freezes the game's printer (docs/localization.md, "The font"). */
static void put(const char *s) {
  for (u32 n; *s && at + (n = rf_utf8_step(s)) < sizeof line;)
    while (n--) line[at++] = *s++;
  line[at] = 0;
}
/* The `n`th of the strings at `offset` in the pool. */
static const char *pool_string(u32 offset, u32 n) {
  const char *s = (const char *)rf_pact_pool + offset;
  while (n) n -= !*s++;
  return s;
}
/* A pool entry's name, its bytes from 0x80 written out from the dictionary. */
static void put_name(const rf_entry *e) {
  /*
   * The last two pieces' names, kept: a card writes its own every frame, and it's
   * up to 3,300 names in (the items' few come first). A window has one piece at
   * most; two where this hunter's own card stays beside the host's (take_hosts).
   */
  static const char *kept[2];
  static u16 kept_name[2];
  static u8 oldest;
  const char *name = 0;
  for (u32 i = 0; i < 2; i++) {
    if (e->type != ITEM && kept[i] && kept_name[i] == e->name) name = kept[i];
  }
  if (!name) {
    name = pool_string(pool_head()->names, e->name);
    if (e->type != ITEM) kept[oldest] = name, kept_name[oldest] = e->name, oldest ^= 1;
  }
  for (const u8 *s = (const u8 *)name; *s; s++) {
    const char one[2] = {(char)*s, 0};
    put(*s & 0x80 ? pool_string(pool_head()->dictionary, *s & 0x7f) : one);
  }
}
static void put_number(u32 n) {
  char digits[10];
  int k = 0;
  do digits[k++] = (char)('0' + n % 10);
  while ((n /= 10) && k < 10);
  while (k && at < sizeof line - 1) line[at++] = digits[--k];
  line[at] = 0;
}

/* A penalty's name: Quota's with its number. */
static void put_penalty(u32 p) {
  if (is_curse(p) && curse != NO_CURSE) {
    put("Cursed: ");
    put(curses[curse].name);
    return;
  }
  if (p == ADDED || p == ADDED2) {
    put("Added monster: ");
    put(added_name());
    return;
  }
  if (p == LOST_POUCH && keeps_shots) {
    put("Lost pouch: all but your shots");
    return;
  }
  if (p == THIRD_TIME || p == FIFTH_TIME) {
    const u32 by = p == THIRD_TIME ? 3 : 5;
    const u32 minutes = time_limit > 0 ? (u32)time_limit / by / 1800 : 0;
    put("Time limit: ");
    put_number(minutes);
    put(minutes == 1 ? " minute" : " minutes");
    return;
  }
  if (p != QUOTA) {
    put(penalty_name(p));
    return;
  }
  put("Quota: ");
  put_number(quota);
  put(" gathers, or no pay");
}

/* `n` of an item, no more than its limit (pactPool: its share of what the recipes need), nor less than its entry's own. */
static u32 within_share(u32 n, const rf_entry *e) {
  const u32 most = e->extra;
  return !most || n <= most ? n : most > e->amount ? most : e->amount;
}
/* How many of its item a jackpot gives. */
static u32 jackpot_amount(const rf_offer *o, const rf_entry *e) {
  if (o->hosts) return o->amount;
  const u32 n = within_share(e->amount * jackpots[o->penalty - FIRST_JACKPOT].amount, e) + HAS(RF_PACT_HAUL);
  return n > STACK ? STACK : n;
}
/*
 * How many of its item an item pact gives: twice with Master's Due on a hard
 * pact, and twice where the quest had none of its grade and it's one
 * below's (items_of), within its limit; one more with Heavy Haul. Master's Due doesn't double
 * what seldom drops: a Heavenly Scale is a 4% drop at best.
 */
static u32 item_amount(const rf_offer *o, const rf_entry *e) {
  if (o->hosts) return o->amount;
  u32 n = e->rare ? e->amount : e->amount * twice(o->penalty);
  if (o->value < span(band, grade(o->penalty) - 1)->first) n *= 2;
  n = within_share(n, e) + HAS(RF_PACT_HAUL);
  return n > STACK ? STACK : n;
}

/*
 * The damage a part's break takes: its flinches, each the counter's worth
 * (refills can be bigger, which BREAK_HP_SHARE allows for). 0 if unknown.
 */
static u32 break_damage(const u8 *m, const u8 *b) {
  const u32 parts = *(const u16 *)(b + 4), all = b[3];
  u32 need = 0;
  for (u32 p = 0; p < PARTS; p++) {
    if (!((parts >> p) & 1)) continue;
    const s32 c = *(const s16 *)(m + MONSTER_FLINCH + p * 8);
    if (c <= 0) {
      if (all) return 0;
      continue;
    }
    const u32 d = (u32)c * b[2];
    if (all) need += d;
    else if (!need || d < need) need = d;
  }
  return need;
}

/*
 * Break: on a hunt of one monster with a goal to spare, one of its parts at
 * random, of those its health leaves ample room for as it spawned. Sets the
 * part, the health taken off and the penalty's name; 0 if there's none.
 * One the party has already is that: the counters here may have been fought down since.
 */
static int find_break(u8 *q) {
  const u32 told = break_told;
  break_told = 0;
  const u32 flags = *(u32 *)(q + HUD_QUEST + QUEST_GOALS);
  if ((flags & (GOAL_USED | 3)) != (GOAL_USED | GOAL_HUNT) || *(s16 *)(q + HUD_QUEST + QUEST_GOALS + 6) != 1) return 0;
  if (*(u32 *)(q + HUD_QUEST + QUEST_GOALS + 8) || q[Q_GOAL_COUNT] != 1) return 0;
  const u32 em = *(u16 *)(q + HUD_QUEST + QUEST_GOALS + 4);
  u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return 0;
  const u8 *m = 0;
  for (u32 s = 0; s < MANAGER_SLOTS && !m; s++) {
    const u8 *e = *(u8 **)(manager + MANAGER_MONSTERS + s * 4);
    if (rf_in_ram_words(e) && (e[UNIT_FLAGS] & 1) && e[UNIT_TYPE] == em && *(const s16 *)(e + UNIT_HP) > 0) m = e;
  }
  if (!told && (!m || rf_monster_is_siege(m))) return 0;
  const u32 hp = m ? (u32) * (const s16 *)(m + UNIT_HP_MAX) : 0;
  const u8 *pick = 0;
  u32 found = 0, less = 0;
  for (const u8 *b = rf_pact_breaks; b[0]; b += 8) {
    if (b[0] != em) continue;
    if (told) {
      if (b[1] != told - 1) continue;
      pick = b;
      less = less_told;
      break;
    }
    const u32 need = break_damage(m, b);
    if (!need || need * BREAK_HP_SHARE > hp || break_random(++found)) continue;
    pick = b;
    const u32 floor = (need * BREAK_HP_SHARE * 100 + hp - 1) / hp; /* percent of health it must keep */
    less = 100 - floor < BREAK_LESS ? 100 - floor : BREAK_LESS;
  }
  if (!pick) return 0;
  break_em = (u8)em;
  break_bit = pick[1];
  break_less = (u8)less;
  at = 0;
  put("Break ");
  put((const char *)rf_pact_breaks + *(const u16 *)(pick + 6));
  put(" or fail");
  if (less) {
    put(", -");
    put_number(less);
    put("% HP");
  }
  u32 n = 0;
  _Static_assert(sizeof break_name >= sizeof line, "the line whole");
  while (n < at) break_name[n] = line[n], n++;
  break_name[n] = 0;
  at = 0;
  line[0] = 0;
  return 1;
}

static const char *penalty_name(u32 p) { return p == BREAK ? break_name : penalty[p].name; }

static void put_reward(u8 *q, const rf_offer *o) {
  switch (o->reward) {
  case R_ZENNY:
    put("Zenny +");
    put_number(bonus(q, o));
    put("z");
    break;
  case R_DRAWS:
    put("Quest rewards +");
    put_number(o->value);
    break;
  case R_JACKPOT:
    if (o->value != NO_ITEM) {
      const rf_entry e_at = entry(o->value), *e = &e_at;
      put_name(e);
      if (e->type == ITEM) {
        put(" x");
        put_number(jackpot_amount(o, e));
      }
      put(" +");
    } else {
      put("Zenny +");
    }
    put_number(bonus(q, o));
    put("z");
    break;
  default: {
    const rf_entry e_at = entry(o->value), *e = &e_at;
    put_name(e);
    if (e->type == ITEM) {
      put(" x");
      put_number(item_amount(o, e));
    }
  }
  }
}

/* A symbol the game's font has (packages/randomfu/src/hints/style.ts). */
#define STAR "\xe2\x98\x85" /* ★ */

static char listed[OFFERS * 2 * sizeof line];
static u32 listed_at;
static void list_line(void) {
  for (u32 k = 0; k < at && listed_at < sizeof listed - 1; k++) listed[listed_at++] = line[k];
  if (listed_at < sizeof listed - 1) listed[listed_at++] = '\n';
  listed[listed_at] = 0;
  at = 0;
}

/*
 * The offer, as lines of `listed`: its penalty, then its reward after a
 * star (the window draws its icon there; text can't).
 * Before seal() pays it: bonus() reads what the quest pays.
 */
static void list_offer(u8 *q, const rf_offer *o) {
  put_penalty(o->penalty);
  list_line();
  put(STAR " ");
  put_reward(q, o);
  list_line();
}

/*
 * The quest's details (page 4 of its info, "Quest Details:", about seven
 * lines) list the sealed pact in place of the description, in every
 * language: the quest's text is its file's, which the game reads by offset
 * from the file's start each time it shows it, so each block's details
 * offset is pointed at `listed` (the sum wraps). The fail conditions (page
 * 3) have one spare line, too few. The file is read again for the next
 * quest (seal() clears the loader's cache).
 */
static void list_in_text(u8 *header) {
  const u32 table = *(u32 *)(header + QFILE_STRINGS);
  if (!in_file(table) || (table & 3) || !listed_at) return;
  listed[--listed_at] = 0; /* the last line's break */
  for (u32 lang = 0; lang < LANGUAGES; lang++) {
    const u32 block = *(u32 *)(header + table + lang * 4);
    if (in_file(block) && !(block & 3)) {
      *(u32 *)(header + block + S_DETAILS) = (u32)listed - (u32)header;
    }
  }
}
