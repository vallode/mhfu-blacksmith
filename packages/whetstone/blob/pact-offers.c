/*
 * The offers (included by pact.c): drawing each card's penalty and reward from
 * the pool, the jackpots, and redrawing a card (Gambler).
 */
/* The zenny an offer adds: a percent of the rank's pay for the quest's stars. */
static u32 bonus(u8 *q, const rf_offer *o) {
  (void)q; /* its reward as the window opened (`pays`): sealing adds to it, and the window stays a moment */
  if (o->hosts) return o->zenny;
  const u32 g = penalty[o->penalty].weight < JACKPOT_WEIGHT ? grade(o->penalty) : 0;
  const u32 base = pays > 0 ? (u32)pays : 0;
  const int big = o->reward == R_JACKPOT;
  const u32 percent = big ? jackpots[o->penalty - FIRST_JACKPOT].percent : bonus_percent[g] * twice(o->penalty);
  /* A quest of no rank's is a share of its own pay (a training quest's pays little, and is quick to play again). */
  const u32 of = star_pay ? star_pay : base > 1000000 ? 0 : base;
  u32 b = of * percent / 100;
  /* The island's head: a quarter more, but not a jackpot's, which pays plenty already. */
  if (HAS(RF_PACT_HEAD) && !big) b += b / 4;
  /* A jackpot's would pass six digits on a quest that pays well: as much as fits. */
  if (big && base + b > ZENNY_MAX) return base < ZENNY_MAX ? ZENNY_MAX - base : 0;
  return b;
}

/* Whether an offer gives an item or piece from the pool (its icon, the rewards hook). */
static int gives_entry(const rf_offer *o) {
  return o->reward == R_ITEM || o->reward == R_EQUIPMENT ||
         (o->reward == R_JACKPOT && o->value != NO_ITEM);
}

static u8 afresh; /* offer k is to give something else: what it gives now counts as offered (terms) */
/* Whether one of the first `k` offers, or the jackpot, already gives this pool entry's item or piece. */
static int offered(u32 k, u32 value) {
  const rf_entry e_at = entry(value), *e = &e_at;
  for (u32 j = 0; j < OFFERS; j++) {
    /* The others drawn: before offer k, the jackpot (drawn first), or the rest (a card drawn again). */
    if (j == k ? !afresh : !((drawn_mask >> j) & 1)) continue;
    if (!gives_entry(&offer[j])) continue;
    const rf_entry f_at = entry(offer[j].value), *f = &f_at;
    if (f->id == e->id && f->type == e->type) return 1;
  }
  return 0;
}

/* Whether a piece of equipment's rarity fits the quest's stars, and is under the rank's top rarity unless top_too. */
static int fits_level(u32 rarity) {
  u32 least = level & 15, most = level >> 4;
  if (!top_too) {
    /* The rank's last star level pays its top (pactLevels). */
    const u32 under = (rf_pact_levels[band * LEVEL_STARS + LEVEL_STARS - 1] >> 4) - 1;
    if (least > under) least = under;
    if (most > under) most = under;
  }
  return rarity >= least && rarity <= most;
}

/*
 * Marks the rank's pieces the hunter already has: all are in the box, the
 * worn ones too. A full box is 1000 slots and a rank some 1,150 pieces, so
 * each slot's is searched for, in the order the pool has them (type, then ID).
 */
static void find_had(void) {
  for (u32 j = 0; j < RANK_PIECES / 32; j++) had[j] = 0;
  if (!save) return;
  const rf_span *s = span(band, EQUIPMENT_KIND);
  const u8 *first = piece_at(s->first), *box = save + SAVE_EQUIPMENT;
  for (u32 i = 0; i < EQUIPMENT_SLOTS; i++, box += EQUIPMENT_BYTES) {
    if (!box[0]) continue;
    const u32 want = (u32)box[1] << 16 | (u32)box[3] << 8 | box[2];
    u32 low = 0, high = s->count;
    while (low < high) {
      const u32 j = (low + high) / 2;
      const u8 *p = first + j * PIECE_BYTES;
      const u32 is = (u32)(p[2] & ~BOSS_PIECE) << 16 | (u32)(p[1] & 15) << 8 | p[0];
      if (is == want) {
        had[j >> 5] |= 1u << (j & 31);
        break;
      }
      if (is < want) low = j + 1;
      else high = j;
    }
  }
}

/*
 * Whether the rank's piece `j` is made from the quest's own materials: for a
 * gathering quest, what its points give and no monster's parts. FROM_PARTS:
 * from its hunted monsters' own parts (`own`), which a gathering quest has
 * none of; FROM_REST: from anything the quest gives, those too.
 */
static int is_related(u32 j, int how) {
  const u16 *first = (const u16 *)rf_pact_materials;
  for (const u16 *m = first + first[BANDS + first[band] + j];; m++) {
    const u32 id = *m & ~LAST_MATERIAL;
    if (how == FROM_PARTS) {
      if (id < TIED_ITEMS && (own[id >> 5] >> (id & 31)) & 1) return 1;
    } else if (gathering ? (id & GATHERED) && is_gathered(id & ~GATHERED) : is_tied(id)) return 1;
    if (*m & LAST_MATERIAL) return 0;
  }
}

/*
 * Whether piece `j` of the rank's can be offered: it fits the quest's stars,
 * is new or `had_too`, and isn't made from the parts of a boss the quest
 * gives none of (a White Fatalis bow from a Remobra slaying).
 */
static int piece_fits(u32 j) {
  /* Packed as it is, not by entry(): most of the rank's are turned down by their rarity. */
  const u8 *p = piece_at(span(band, EQUIPMENT_KIND)->first + j);
  if (!fits_level(p[1] >> 4) || (((p[2] & BOSS_PIECE) || only_gathered()) && !is_related(j, FROM_REST))) return 0;
  return had_too || !((had[j >> 5] >> (j & 31)) & 1);
}

/* The first free slot of the equipment box, or NO_SLOT. */
static u32 free_slot(void) {
  if (rf_pact_free_slot_fn[0]) return ((u32(*)(u8 *))rf_pact_free_slot_fn[0])(save);
  for (u32 s = 0; s < SAFE_SLOTS; s++) {
    if (!save[SAVE_EQUIPMENT + s * EQUIPMENT_BYTES]) return s;
  }
  return NO_SLOT;
}

/* Whether offer o pays a piece: a card's, or a jackpot's (jackpot_piece). */
static int pays_a_piece(const rf_offer *o) {
  if (o->reward == R_EQUIPMENT) return 1;
  return o->reward == R_JACKPOT && o->value != NO_ITEM && entry(o->value).type != ITEM;
}

/* Whether offer k can be a piece: no other offer is (one a window), and the box has room. */
static int piece_room(u32 k) {
  for (u32 j = 0; j < OFFERS; j++) {
    if (j != k && ((drawn_mask >> j) & 1) && pays_a_piece(&offer[j])) return 0;
  }
  return free_slot() != NO_SLOT;
}

#define NONE 0xffffffffu
/* Whether the rank's piece `n` is one of those a card wants `where` from. */
static int is_from(u32 n, int where) {
  if (where == FROM_ANY) return 1;
  return is_related(n, where) && (where == FROM_PARTS || !is_related(n, FROM_PARTS));
}

static u8 doubled; /* the card pays the grade below its penalty's weight, twice as many (items_of) */
/* Whether a reward can give more of an item than its entry does: its limit is past that (pactPool). */
static int has_more(const rf_entry *e) { return !e->extra || e->extra > e->amount; }
static u8 no_rare; /* the card's penalty isn't a hard one: nothing that seldom drops (items_of) */
/* Whether the card can pay the item entry `v`: the quest's, and one its penalty may (items_of). */
static int item_payable(u32 v) {
  const rf_entry e = entry(v);
  return item_fits(v) && (!doubled || has_more(&e)) && (!no_rare || !e.rare);
}

/* Whether offer k can give entry `n` of `s`: an item tied to this quest or a piece that fits, no other offer's. */
static int can_give(u32 k, const rf_span *s, u32 n, int where) {
  const u32 v = s->first + n;
  if (v >= pool_head()->entries) {
    if (!piece_fits(n) || !is_from(n, where)) return 0;
  } else if (!item_payable(v)) {
    return 0;
  }
  return !offered(k, v);
}

/* One of the entries of `s` offer k can give, each as likely, or NONE; a piece, one from `where`. */
static u32 draw_entry(u32 k, const rf_span *s, int where) {
  /* Those it can, a bit each, so the whole rank is asked once. A grade's items are each there once, so they fit too. */
  _Static_assert(RANK_PIECES >= TIED_ITEMS, "a bit for each entry of any span");
  static u32 can[RANK_PIECES / 32];
  u32 n = 0;
  for (u32 j = 0; j < RANK_PIECES / 32; j++) can[j] = 0;
  for (u32 j = 0; j < s->count; j++) {
    if (can_give(k, s, j, where)) can[j >> 5] |= 1u << (j & 31), n++;
  }
  if (!n) return NONE;
  n = random(n);
  for (u32 j = 0;; j++) {
    if ((can[j >> 5] >> (j & 31)) & 1 && !n--) return s->first + j;
  }
}

/*
 * A piece for offer k: from where the card wants it (`from`), or where the
 * quest's own parts or the rest of it has none, the other. NONE if there's
 * none: a card that wants the quest's own never pays any piece instead.
 */
static u32 choose_piece(u32 k) {
  const rf_span *s = span(band, EQUIPMENT_KIND);
  const u32 v = draw_entry(k, s, from);
  if (v != NONE || from == FROM_ANY) return v;
  return draw_entry(k, s, from == FROM_PARTS ? FROM_REST : FROM_PARTS);
}

/* Whether the quest has an item in `grade` that no other offer gives. */
static int items_fit(u32 k, u32 grade) {
  const rf_span *s = span(band, grade);
  for (u32 j = 0; j < s->count; j++) {
    const u32 v = s->first + j;
    if (item_payable(v) && !offered(k, v)) return 1;
  }
  return 0;
}

/*
 * The items offer k pays for penalty `p`: from its grade down, the first grade
 * the quest has one left in, to the one below the penalty's own weight. Below
 * that weight it pays more of them (item_amount), so none already at its limit:
 * a hard penalty never pays the one skull a middling one does. What seldom
 * drops is for the hard penalties (by weight) and the jackpots. All by weight,
 * so Master's Due, which only starts a grade higher, never costs a card its
 * item. 0 for none. Sets `doubled` and `no_rare`, for the draw from them (pay_as).
 */
static const rf_span *items_of(u32 k, u32 p) {
  const u32 own = penalty[p].weight - 1, least = own ? own - 1 : 0;
  no_rare = penalty[p].weight < 3;
  for (u32 g = grade(p); g-- > least;) {
    doubled = g < own;
    if (items_fit(k, g)) return span(band, g);
  }
  doubled = 0;
  return 0;
}

/*
 * Offer k's reward of `kind` for penalty `p`: zenny and draws if no other
 * offer pays that (`used`), an item tied to the quest (items_of) or a
 * piece no other offer gives; a reward of REWARDS when it can't be had.
 */
static rf_offer pay_as(u32 k, u32 p, u32 kind, u32 used) {
  rf_offer o = {(u8)p, REWARDS, 0};
  if (kind == R_ZENNY && !(used & (1u << R_ZENNY))) o.reward = R_ZENNY;
  /* Draws only where all of them fit, so the offer pays what it says. */
  if (kind == R_DRAWS && !(used & (1u << R_DRAWS)) && draws_of(p) <= room) {
    o.reward = R_DRAWS;
    o.value = (u16)draws_of(p);
  }
  u32 v = NONE;
  if (kind == R_ITEM) {
    const rf_span *s = items_of(k, p);
    if (s) v = draw_entry(k, s, FROM_ANY);
    doubled = no_rare = 0;
  }
  if (kind == R_EQUIPMENT && piece_room(k)) v = choose_piece(k);
  if (v != NONE) {
    o.reward = (u8)kind;
    o.value = (u16)v;
  }
  return o;
}

/* A reward for offer k's penalty `p`: a piece at its own odds (pays_piece), else an item as often as zenny and draws. */
static rf_offer pick(u32 k, u32 p, u32 *used) {
  if (pays_piece(p)) {
    const rf_offer o = pay_as(k, p, R_EQUIPMENT, *used);
    if (o.reward != REWARDS) return o;
  }
  u32 options[4], n = 0;
  if (!(*used & (1u << R_ZENNY))) options[n++] = R_ZENNY;
  if (draws_of(p) <= room && !(*used & (1u << R_DRAWS))) options[n++] = R_DRAWS;
  /* Things to get come up twice as often as bonuses. */
  if (items_of(k, p)) options[n++] = R_ITEM, options[n++] = R_ITEM;
  doubled = no_rare = 0;
  while (n) {
    const u32 kind = options[random(n)];
    const rf_offer o = pay_as(k, p, kind, *used);
    if (o.reward != REWARDS) {
      *used |= 1u << o.reward;
      return o;
    }
    /* None of that kind is left (all of them are offered): another kind, then. */
    u32 m = 0;
    for (u32 i = 0; i < n; i++) {
      if (options[i] != kind) options[m++] = options[i];
    }
    n = m;
  }
  return (rf_offer){(u8)p, REWARDS, 0};
}

/* Solo was sealed, and its Comrades go home once the game runs again (pad). */
static u8 home_due;

/* What the last quest's pact did ends with it. */
static void forget(void) {
  sealing = 0;
  closing = 0;
  taken = 0;
  for (u32 k = 0; k < OFFERS; k++) stamp_age[k] = flash_age[k] = 0xff;
  paying = paid = owed = vote_lost = 0;
  cursor = 0;
  card_left = 0;
  atk_up = frail = 0;
  hunted = 0;
  unseen = noticed = 0;
  cloak_forget();
  infest_forget();
  frenzy_needs = 0;
  frenzy_longer = 0;
  frenzied = frenzy_seen = 0;
  breaking = whole_for = 0;
  failed_spent = -1;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) apart[k] = 0, decided[k] = 0;
  rest = hunter_seen = rest_owed = 0;
  jackpot = jackpot_lost = jackpot_timed = 0;
  jackpot_zenny = soul_zenny = 0;
  soul_draws = 0;
  jackpot_penalty = jackpot_base = reward_seen = carts = 0;
  bleed = brawl_far = brawl_fight = 0;
  thirst = thirst_ticks = thirst_owed = 0;
  thirst_far = 0;
  hud_back();
  instinct = 0;
  meal_due = 0;
  thirst_clock = -1;
  capture_only = 0;
  seen_alive = spared = 0;
  edge_capped = brittle = 0;
  blade_due = 0;
  sealed = counted = 0;
  arena_draws = draws_added = 0;
  winded = down = 0;
  quota_on = quota_judged = fumble = no_combine = 0;
  jammed = jam_clip = no_shots = 0;
  if (rapid_at) *rapid_at = rapid_was; /* the game's table is its own again */
  rapid_at = 0;
  no_flash = no_traps = 0;
  for (u32 k = 0; k < FLASH_ITEMS + TRAP_ITEMS; k++) item_seen[k] = -1;
  no_pay_due = 0;
  dry = 0;
  dry_hunter = 0;
  glass_hunter = 0;
  curse = NO_CURSE;
  uncurse();
  gathers = 0;
  hp_seen = -1;
  soul_forget();
  fumble_wait = 0;
  toast_frames = tally_due = 0;
}

/*
 * A jackpot's piece: one or two rarities above the most the quest's stars
 * pay (level), as far as the rank's top, from where a card's piece comes
 * (roll_pieces, choose_piece). Where the quest's own have none that high
 * (High Rank Nargacuga's stop at 7, its 8 star hunts' jackpots want 8), the
 * best of its own there is, down to its stars'. NONE where there's none, or
 * no room for it.
 */
static u32 jackpot_piece(u32 k) {
  if (!piece_room(k)) return NONE;
  roll_pieces();
  const u8 was = level;
  const u32 top = rf_pact_levels[band * LEVEL_STARS + LEVEL_STARS - 1] >> 4;
  if (!top) return NONE; /* a rank with no rarities */
  u32 least = (u32)(level >> 4) + 1, most = least + 1;
  if (least > top) least = top;
  if (most > top) most = top;
  level = (u8)(least | most << 4);
  u32 v = choose_piece(k);
  for (u32 r = least - 1; v == NONE && from != FROM_ANY && r && r >= (u32)(was & 15); r--) {
    level = (u8)(r | r << 4);
    v = choose_piece(k);
  }
  level = was;
  return v;
}

/*
 * The jackpot `p`, offer `k` (the last): at its own odds a piece above the
 * quest's stars (jackpot_piece; never on a slaying of small monsters, too
 * easy for one: a Dark Spear for 20 Genprey), else a rare item no other
 * offer gives, from the rank's hardest grade (a gathering quest's own, from the one below
 * where it has none there); and many times the rank's pay for its stars (bonus()).
 */
static rf_offer draw_jackpot(u32 k, u32 p) {
  rf_offer o = {(u8)p, R_JACKPOT, NO_ITEM};
  if (training) {
    /* A training quest's: one of the tickets or pickaxes it gives, else zenny alone. */
    tokens = 1;
    const u32 v = draw_entry(k, span(band, 2), FROM_ANY);
    tokens = 0;
    if (v != NONE) o.value = (u16)v;
    return o;
  }
  if (!slaying && random(100) < jackpots[p - FIRST_JACKPOT].piece) {
    const u32 v = jackpot_piece(k);
    if (v != NONE) {
      o.value = (u16)v;
      return o;
    }
  }
  from = FROM_PARTS;
  piles = 0;
  u32 v = draw_entry(k, span(band, 2), FROM_ANY);
  if (v == NONE && gathering) v = draw_entry(k, span(band, 1), FROM_ANY);
  from = FROM_ANY;
  if (v == NONE) v = draw_entry(k, span(band, 2), FROM_ANY);
  piles = gathering;
  if (v != NONE) o.value = (u16)v;
  return o;
}

/* Whether the hunter has cleared the Guild's or the Village's first urgent quest. */
static int unlocked(void) {
  if ((u32)rf_pact_test == 2 || !rf_pact_cleared_fn[0] || !save) return 1;
  u32 (*cleared)(u8 *, u32) = (u32(*)(u8 *, u32))rf_pact_cleared_fn[0];
  return cleared(save, GATE_GUILD_URGENT) || cleared(save, GATE_VILLAGE_URGENT);
}

/* Whether the game is in an online Gathering Hall / multiplayer session. */
static int is_online(void) {
  if (!rf_in_ram_words((const void *)rf_pact_online_state[0])) return 0;
  u8 *net = *(u8 **)rf_pact_online_state[0];
  return rf_in_ram_words(net) && (*(u32 *)(net + rf_pact_online_state[1]) & 1) != 0;
}

/* In the cutscene object: the cutscene playing, 0 for none. The game draws no HUD meanwhile. */
#define CUTSCENE_PLAYING 0x88
static int in_cutscene(void) {
  if (!rf_in_ram_words((const void *)rf_pact_cutscenes[0])) return 0;
  const u8 *cutscenes = *(u8 **)rf_pact_cutscenes[0];
  return rf_in_ram_words(cutscenes) && *(u32 *)(cutscenes + CUTSCENE_PLAYING) != 0;
}

/*
 * Solo: a Comrade's unit is in the unit manager's slot 1, or 2 too with the
 * Second Comrade perk (slots 0 to 3 are the hunters', online). Once the game
 * runs again after the seal (below), the pact takes each out with the game's
 * own despawn, `despawn(units)` (EBOOT, EU 0x088DC8DC), the quest end's: it
 * takes slot 1's unit out of the unit
 * slots and the list the game updates and draws units from, runs its
 * destructor and frees it, the reverse of the quest load's spawn. A second
 * Comrade is moved to slot 1 for it. The save's roster is left as it is, so
 * the quest's end still counts the roster's Comrades (their awards and names:
 * its test reads the save, not the unit).
 *
 * The quest end then calls the despawn again, and it reads slot 1's unit with
 * no test that there is one: with the slot empty, that call is skipped (hook 8).
 *
 * Not while the game is paused, as it is behind the pact window: paused, it
 * goes on drawing the scene as its last running frame set it up, the
 * Comrade's model included, and drawing the freed unit crashed the game
 * (EBOOT EU 0x0886171C), which looked like a freeze. The seal sets `home_due`,
 * and the first pad read with the game running again (the window closed),
 * before the game's task runs, sends it home. Leaving the quest first clears
 * it (pad), so it is never sent into the village or the next quest.
 */
#define FIRST_COMRADE_SLOT 1 /* slot 2 is the Second Comrade perk's; 3 is free offline */
/* Slot `i` (from 1) if it holds a Comrade's unit, else 0. */
static u8 **comrade_slot(u32 i) {
  if (!rf_pact_units[0] || !rf_pact_despawn[0]) return 0;
  u8 *units = *(u8 **)rf_pact_units[0];
  if (!rf_in_ram_words(units)) return 0;
  u8 **slot = (u8 **)(units + UNITS_SLOTS) + i;
  return rf_in_ram_words(*slot) && (*slot)[UNIT_TYPE] == TYPE_COMRADE ? slot : 0;
}
static int comrade_along(void) {
  for (u32 i = FIRST_COMRADE_SLOT; i < FIRST_COMRADE_SLOT + COMRADE_SLOTS; i++) {
    if (comrade_slot(i)) return 1;
  }
  return 0;
}
static void send_home(void) {
  u8 **first = comrade_slot(FIRST_COMRADE_SLOT);
  if (!first) return;
  u8 *units = *(u8 **)rf_pact_units[0];
  void (*despawn)(u8 *) = (void (*)(u8 *))rf_pact_despawn[0];
  for (u32 i = FIRST_COMRADE_SLOT; i < FIRST_COMRADE_SLOT + COMRADE_SLOTS; i++) {
    u8 **slot = comrade_slot(i);
    if (!slot) continue;
    *first = *slot; /* the despawn takes slot 1's; it empties every slot holding the unit */
    despawn(units);
  }
}
/* The game's despawn (hook 8), the quest end's: skipped with slot 1 empty. */
static void skip_despawn(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled || !rf_pact_despawn[0] || c->game != (const void *)rf_pact_despawn[0]) return;
  u8 *units = (u8 *)c->args[0];
  if (rf_in_ram_words(units) && ((u8 **)(units + UNITS_SLOTS))[FIRST_COMRADE_SLOT]) return;
  c->handled = 1;
  c->result = 0;
}

/*
 * A delivery of what the supply box holds from the start (the gathering
 * quests' Paw Pass Ticket, Treasure Hunting's Limited Paw Pass): turned in at
 * once, it would pay a pact for nothing. Where the box comes later
 * (SupplyCond: the horde quests, whose ticket comes once enough of the
 * monsters are down), the ticket has to be earned, so the pact stays.
 */
static int has_ticket(u8 *header) {
  const u32 target = *(u16 *)(header + QFILE_TARGET);
  return *(u32 *)(header + QFILE_GOAL) == GOAL_DELIVERY_FILE && !header[H_SUPPLY_COND] && in_supplies(header, target);
}

static void draw_offers(u8 *hunter);

static s32 meal_health(u8 *hunter);

/* Whether the hunter ate, and the meal raised a stat Empty stomach would take, resistances aside. */
static int has_meal(u8 *hunter) {
  if (!save || !save[SAVE_EATEN]) return 0;
  return *(const s16 *)(save + SAVE_MEAL_STAMINA) > 0 || *(const s8 *)(save + SAVE_MEAL_ATTACK) > 0 ||
         *(const s8 *)(save + SAVE_MEAL_DEFENSE) > 0 || meal_health(hunter) > 0;
}

/* A faint takes the quest's whole reward, which fails it (the Training School's 21001 to 21023). */
static int one_faint(u8 *q) {
  const s32 reward = *(s32 *)(q + HUD_QUEST + QUEST_REWARD);
  return reward > 0 && *(s32 *)(q + HUD_QUEST + QUEST_PENALTY) >= reward;
}

static void new_quest(u8 *q, u8 *header) {
  added.seen = 1;
  /*
   * An endless hunt's pay is its own (endless.c). Online, the hunters on the
   * quest vote (pact-vote.c): one who can't have pacts says so, and then
   * nobody has them; a disc without the vote's code has none online.
   */
  const int eligible = unlocked() && !(rf_endless_on && rf_endless_on()) && !has_ticket(header);
  voted = is_online();
  if (voted ? !rf_vote_begin : !eligible) {
    voted = 0;
    state = SKIPPED;
    return;
  }
  seed = round_seed(*(u16 *)(header + QFILE_ID), 0);
  offer[OFFERS - 1].reward = REWARDS; /* no jackpot, until one's drawn */
  drawn_mask = 0;
  perked = rf_pact_perks ? rf_pact_perks() : 0;
  redraws = HAS(RF_PACT_LOOK);
  band = (u8)rank_band(header);
  time_limit = *(s32 *)(header + QFILE_TIME);
  const u32 id = *(u16 *)(header + QFILE_ID);
  training = id >= TRAINING_FIRST && id < TRAINING_END;
  const u32 stars = header[QFILE_STARS] < LEVEL_STARS ? header[QFILE_STARS] : LEVEL_STARS - 1;
  level = rf_pact_levels[band * LEVEL_STARS + stars];
  /* Of no rank: the Training School, Treasure Hunting (rank 3), Subjugation Training (4) and the Challenge quests. */
  const u32 rank = header[QFILE_RANK];
  const int unranked = training || rank == 3 || rank == 4 || (id >= CHALLENGE_FIRST && id < CHALLENGE_END);
  star_pay = unranked ? 0 : rank_pay[band][stars < PAY_STARS ? stars : PAY_STARS - 1];
  tie_quest(header);
  find_had();
  kinds = kinds_of(header);
  /* The Added monster picked as the quest loaded, still held on track 1. */
  if (added.phase == ADDED_HELD && added_track(q + HUD_QUEST)) kinds |= added.weight == 3 ? NEEDS_ADDED3 : NEEDS_ADDED2;
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  /* Not where the hunter can't be read yet: sealed, it would pay with the pouch kept. */
  keeps_shots = rf_in_ram_words(hunter) && bowgun(hunter);
  if (rf_in_ram_words(hunter) && save && lost_pouch_fits() && pouches_agree(hunter)) kinds |= NEEDS_POUCH;
  /*
   * No Flash and No Traps, where the pouch holds one to give up. They fail the quest by its clock, so
   * not where time over wins it. (Asked here, not in the penalty table: the discs of a party deal from it.)
   * No Traps not where a goal asks for a capture, which it would leave all but impossible.
   */
  if (save && (kinds & NEEDS_LARGE) && (kinds & NEEDS_CLOCK)) {
    if (held_of(flash_items, FLASH_ITEMS)) kinds |= NEEDS_FLASH;
    if (!capture_goal(header) && held_of(trap_items, TRAP_ITEMS)) kinds |= NEEDS_TRAPS;
  }
  if (rf_in_ram_words(hunter) && blade(hunter)) {
    const s32 max = *(s16 *)(hunter + HUNTER_SHARPNESS_MAX);
    const u32 best = colour(hunter, max);
    /* An all-red bar has nothing for a blade pact to take. */
    if (best) kinds |= NEEDS_BLADE;
    /* Clean cuts not for one with Mind's Eye, which keeps their hits from bouncing. */
    const u8 *list = skill_list(hunter);
    if (best && (!list || skill_slot(list, MINDS_EYE) < 0)) kinds |= NEEDS_BOUNCE;
    /* Dull blade only where the best colour is a fair share of the bar, so it costs something. */
    if (best && (max - top_below(hunter, best)) * DULL_SHARE >= max) kinds |= NEEDS_TOP;
  }
  /* A healing item in the pouch or the supplies, for Dry to bar, and the code that bars it. */
  if ((u32)rf_pact_dry && save && has_healing(header)) kinds |= NEEDS_BAG;
  if (rf_in_ram_words(hunter) && bowgun(hunter)) {
    if (hunter[CLIP] > 1) kinds |= NEEDS_CLIP;
    u32 halvable = 0, spread = 0;
    if (pouches_agree(hunter)) pouch_shots(&halvable, &spread);
    if (halvable) kinds |= NEEDS_AMMO;
    if (spread || rapid_flags(hunter)) kinds |= NEEDS_SHOTS;
  }
  if (find_break(q)) kinds |= NEEDS_BREAK;
  if (comrade_along()) kinds |= NEEDS_COMRADE;
  if (has_meal(hunter)) kinds |= NEEDS_MEAL;
  if (rf_menu_settings) kinds |= NEEDS_MENU;
  if (!one_faint(q)) kinds |= NEEDS_FAINTS;
  /* Lost pouch, Dry and Light pack put the pouch's items in the box: on a training quest, the School's loadout. */
  if (training) kinds &= ~(needs_t)(NEEDS_POUCH | NEEDS_BAG | NEEDS_AMMO);
  rewards_main = main_table(q);
  /* An arena quest's roll draws its main table ARENA_DRAWS times, whatever the table says (21016's says 0). */
  const u32 owed = rf_elite_owed ? rf_elite_owed() : 0; /* elites that add theirs once they're downed */
  const u32 draws = !rewards_main                    ? MAX_DRAWS
                    : *(u32 *)(header + QFILE_ARENA) ? ARENA_DRAWS
                                                     : rewards_main[REWARDS_DRAWS] + owed;
  /* None on a gathering quest, which pays for what was gathered. */
  room = !gathering && draws < MAX_DRAWS ? (u8)(MAX_DRAWS - draws) : 0;
  if (voted) {
    /*
     * The cards are the party's: no penalty that's about one hunter alone
     * (Hunted and Unseen's monsters after "you", a curse's skill drawn for
     * each, Solo's Comrade), and no redraw of a card the others see.
     */
    const u32 faint_fails = kinds & NEEDS_FAINTS ? 0 : VOTE_ONE_FAINT;
    kinds &= ~(needs_t)ONLINE_OUT;
    if (rf_soul_begin) kinds |= NEEDS_PARTY;
    redraws = 0;
    /* What's left fits the vote's 32 bits but for NEEDS_FAINTS, which goes as its opposite. */
    vote = rf_vote_begin(*(u16 *)(header + QFILE_ID), eligible ? RF_VOTE_ELIGIBLE : 0, (u32)kinds | faint_fails);
    deal_seen = deal_wait = deal_mine = 0;
    state = VOTING;
    return;
  }
  draw_offers(hunter);
  dealt();
  state = PENDING;
}

/*
 * The penalties' draw: from the party's seed online (`deal`, the same on
 * every disc), else from the hunter's own. The rewards are always drawn from
 * the hunter's own; online, a guest's then give way to the host's (pact-share.c).
 */
static u32 deal_random(u32 n) {
  if (!voted) return random(n);
  deal ^= deal << 13;
  deal ^= deal >> 17;
  deal ^= deal << 5;
  return deal % n;
}

/*
 * Break's part: online, from the party's seed, so every disc names the same
 * part; a stream of its own, so the penalties' draw is the same on every disc
 * whatever Break's search does. Offline, the hunter's own.
 */
static u32 break_deal;
static u32 break_random(u32 n) {
  if (!voted) return random(n);
  break_deal ^= break_deal << 13;
  break_deal ^= break_deal >> 17;
  break_deal ^= break_deal << 5;
  return break_deal % n;
}

/* Penalty p fits the quest: what it needs is there, and Winded's and Exhausted's stamina recovery was found. */
static int fits_quest(u32 p) {
  return (penalty[p].needs & kinds) == penalty[p].needs && ((p != WEARY && p != EXHAUSTED) || (u32)rf_pact_rest);
}

/* The three cards, from what new_quest read of the quest and the hunter (and online, the vote's). */
static void draw_offers(u8 *hunter) {
  /* Rarely, a jackpot that fits the quest: then nothing it holds already or overrides. */
  u32 rare = 0;
  penalties_t leaves_out = 0, fit = 0;
  /* The jackpot perks are one hunter's: online, the window's odds are everyone's. */
  if ((kinds & NEEDS_LARGE) && !deal_random(voted ? JACKPOT_ODDS : jackpot_odds())) {
    u8 fits[JACKPOTS];
    u32 m = 0;
    for (u32 p = FIRST_JACKPOT; p < PENALTIES; p++) {
      if (fits_quest(p)) fits[m++] = (u8)p;
    }
    const u32 p = fits[deal_random(m)]; /* Glass, at least: it needs only a large monster */
    leaves_out = jackpots[p - FIRST_JACKPOT].leaves_out;
    offer[OFFERS - 1] = draw_jackpot(0, p);
    drawn_mask = 1u << (OFFERS - 1);
    rare = 1;
  }
  /* The curses that fit the hunter, beside the jackpot. */
  if (!voted) kinds |= curse_kinds(hunter, OFFERS);
  /* Three penalties from different groups that fit the quest, each with its reward. */
  u8 can[PENALTIES];
  u32 n = 0, used = 0, groups = 0;
  for (u32 p = 0; p < FIRST_JACKPOT; p++) {
    if (leaves_out & PBIT(p)) continue;
    if (fits_quest(p)) can[n++] = (u8)p, fit |= PBIT(p);
  }
  for (u32 k = 0; k < OFFERS - rare; k++) {
    /* A penalty with nothing left to pay gives way to another; with none left, one no card has. */
    u32 p = 0;
    while (!n && p < WEARY && (!(fit & PBIT(p)) || (groups & bars(p)))) p++;
    rf_offer o = {(u8)p, REWARDS, 0};
    roll_pieces();
    while (n && o.reward == REWARDS) {
      const u32 j = deal_random(n);
      p = can[j];
      o = pick(k, p, &used);
      /* Online, every disc must draw the same penalties: this one pays zenny, below, rather than another being drawn. */
      if (o.reward == REWARDS && voted) break;
      if (o.reward == REWARDS) can[j] = can[--n];
    }
    /* Every penalty left has nothing to pay (an empty pool): zenny, if again. */
    if (o.reward == REWARDS) o = (rf_offer){(u8)p, R_ZENNY, 0};
    offer[k] = o;
    if (is_curse(o.penalty)) draw_curse(o.penalty, hunter, k);
    drawn_mask |= (u8)(1u << k);
    groups |= bars(p);
    u32 m = 0;
    for (u32 j = 0; j < n; j++) {
      if (!(bars(can[j]) & bars(p)) && curse_allows(can[j], hunter, OFFERS)) can[m++] = can[j];
    }
    n = m;
  }
}

/* The zenny and draws the other offers pay (pick()'s `used`), and their groups and jackpot. */
static u32 others(u32 k, u32 *groups, penalties_t *leaves_out, u32 *jack) {
  u32 used = 0;
  *groups = *jack = 0;
  *leaves_out = 0;
  for (u32 j = 0; j < OFFERS; j++) {
    if (j == k || !((drawn_mask >> j) & 1)) continue;
    const rf_offer *o = &offer[j];
    if (o->reward == R_ZENNY || o->reward == R_DRAWS) used |= 1u << o->reward;
    *groups |= bars(o->penalty);
    if (o->reward == R_JACKPOT) {
      *jack = 1;
      *leaves_out |= jackpots[o->penalty - FIRST_JACKPOT].leaves_out;
    }
  }
  return used;
}

static int terms(u32 k);

/*
 * Second Look: offer k drawn again, another penalty from a group
 * no other offer has and its reward; where no other penalty fits (a gunner's
 * gathering quest has three in all), its own with another reward. With
 * Gambler's Eye, at the window's jackpot odds (and no jackpot in it yet), a
 * jackpot that fits the quest and the other offers. Untaken. Returns 0,
 * leaving it, when nothing fits.
 */
static int redraw(u32 k) {
  const rf_offer old = offer[k];
  u32 groups, jack;
  penalties_t leaves_out;
  u32 used = others(k, &groups, &leaves_out, &jack);
  drawn_mask &= (u8) ~(1u << k);
  u8 *hunter = quest_seen ? *(u8 **)(quest_seen + HUD_HUNTER) : 0;
  if (HAS(RF_PACT_GAMBLER) && !jack && (kinds & NEEDS_LARGE) && !random(jackpot_odds())) {
    u8 fits[JACKPOTS];
    u32 m = 0;
    for (u32 p = FIRST_JACKPOT; p < PENALTIES; p++) {
      if (p == old.penalty || !fits_quest(p)) continue;
      penalties_t clash = 0;
      for (u32 j = 0; j < OFFERS; j++) {
        if (j != k && ((drawn_mask >> j) & 1)) clash |= jackpots[p - FIRST_JACKPOT].leaves_out & PBIT(offer[j].penalty);
        /* A curse of Recovery Speed means nothing beside Glass or Bleeding. */
        if (j != k && ((drawn_mask >> j) & 1) && is_curse(offer[j].penalty) && curse != NO_CURSE &&
            curses[curse].skill == RECOVERY_DOWN && (p == GLASS || p == BLEEDING))
          clash = 1;
      }
      if (!clash) fits[m++] = (u8)p;
    }
    if (m) {
      offer[k] = draw_jackpot(k, fits[random(m)]);
      drawn_mask |= (u8)(1u << k);
      taken &= (u8) ~(1u << k);
      return 1;
    }
  }
  u8 can[PENALTIES];
  u32 n = 0;
  for (u32 p = 0; p < FIRST_JACKPOT; p++) {
    if (p == old.penalty || (leaves_out & PBIT(p)) || (groups & bars(p))) continue;
    if (fits_quest(p) && curse_allows(p, hunter, k)) can[n++] = (u8)p;
  }
  roll_pieces();
  while (n) {
    const u32 j = random(n);
    const rf_offer o = pick(k, can[j], &used);
    if (o.reward != REWARDS) {
      if (is_curse(o.penalty)) draw_curse(o.penalty, hunter, k); /* one fits: curse_allows */
      offer[k] = o;
      drawn_mask |= (u8)(1u << k);
      taken &= (u8) ~(1u << k);
      return 1;
    }
    can[j] = can[--n];
  }
  drawn_mask |= (u8)(1u << k);
  if (!terms(k)) return 0;
  taken &= (u8) ~(1u << k);
  return 1;
}

/*
 * Your Terms: offer k pays the next kind of reward it could (zenny, more
 * quest rewards, an item, round again), drawn fresh; the penalty stays.
 * Never a piece, which only comes at its odds, and not a jackpot's. Returns
 * 0 when nothing else fits.
 */
static int terms(u32 k) {
  if (offer[k].reward >= R_JACKPOT) return 0;
  u32 groups, jack;
  penalties_t leaves_out;
  const u32 used = others(k, &groups, &leaves_out, &jack);
  roll_pieces();
  afresh = 1;
  for (u32 i = 1; i <= R_JACKPOT && afresh; i++) {
    const u32 kind = (offer[k].reward + i) % R_JACKPOT;
    if (kind == R_EQUIPMENT) continue;
    const rf_offer o = pay_as(k, offer[k].penalty, kind, used);
    /* Its own kind last: another item, if there is one; zenny and draws would be the same again. */
    if (o.reward != REWARDS && (o.reward != offer[k].reward || o.reward == R_ITEM)) {
      offer[k] = o;
      afresh = 0;
    }
  }
  const int changed = !afresh;
  afresh = 0;
  return changed;
}
