/*
 * The offers (included by pact.c): drawing each card's penalty and reward from
 * the pool, the jackpots, and redrawing a card (Gambler).
 */
/* The zenny an offer adds: a percent of the quest's, at least the rank's floor. */
static u32 bonus(u8 *q, const rf_offer *o) {
  (void)q; /* its reward as the window opened (`pays`): sealing adds to it, and the window stays a moment */
  const u32 g = penalty[o->penalty].weight < JACKPOT_WEIGHT ? grade(o->penalty) : 0;
  const u32 base = pays > 0 ? (u32)pays : 0;
  const int big = o->reward == R_JACKPOT;
  const u32 percent = big ? jackpots[o->penalty - FIRST_JACKPOT].percent : bonus_percent[g] * twice(o->penalty);
  /* A training quest's is a share of its own pay: it pays little, and is quick to play again. */
  const u32 floor = training ? 0 : big ? zenny_floor[band][3] * percent / 1000 : zenny_floor[band][g - 1] * twice(o->penalty);
  const u32 n = base > 1000000 ? 0 : base * percent / 100;
  u32 b = n > floor ? n : floor;
  if (HAS(RF_PACT_HEAD)) b += b / 4; /* the island's head: a quarter more */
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

/*
 * The reward for offer `k`, whose penalty is `p`: zenny and draws of a kind
 * no other offer has (`used`), and no item or piece another offer gives;
 * a reward of REWARDS when nothing is left for it.
 */
/* Whether a piece of equipment fits the quest's stars. */
static int fits_level(rf_entry e) { return e.extra >= (level & 15) && e.extra <= (level >> 4); }

/* Marks the rank's pieces the hunter already has: all are in the box, the worn ones too. */
static void find_had(void) {
  for (u32 j = 0; j < RANK_PIECES / 32; j++) had[j] = 0;
  if (!save) return;
  const rf_span *s = span(band, EQUIPMENT_KIND);
  const u8 *box = save + SAVE_EQUIPMENT;
  for (u32 i = 0; i < EQUIPMENT_SLOTS; i++, box += EQUIPMENT_SLOT) {
    if (!box[0]) continue;
    const u32 id = box[2] | (u32)box[3] << 8;
    for (u32 j = 0; j < s->count; j++) {
      const rf_entry e_at = entry(s->first + j), *e = &e_at;
      if (e->id == id && e->type == box[1]) had[j >> 5] |= 1u << (j & 31);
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
  const u16 *m = first + BANDS + (first[band] + j) * PIECE_MATERIALS;
  for (u32 i = 0; i < PIECE_MATERIALS; i++) {
    if (how == FROM_PARTS) {
      if (m[i] < TIED_ITEMS && (own[m[i] >> 5] >> (m[i] & 31)) & 1) return 1;
    } else if (gathering ? (m[i] & GATHERED) && is_gathered(m[i] & ~GATHERED) : is_tied(m[i])) return 1;
  }
  return 0;
}

/* Whether piece `j` of the rank's can be offered: it fits the quest's stars, and is new or `had_too`. */
static int piece_fits(u32 j) {
  if (!fits_level(entry(span(band, EQUIPMENT_KIND)->first + j)) || (only_gathered() && !is_related(j, FROM_REST))) return 0;
  return had_too || !((had[j >> 5] >> (j & 31)) & 1);
}

/* The first free slot of the equipment box, or NO_SLOT. */
static u32 free_slot(void) {
  if (rf_pact_free_slot_fn[0]) return ((u32(*)(u8 *))rf_pact_free_slot_fn[0])(save);
  for (u32 s = 0; s < SAFE_SLOTS; s++) {
    if (!save[SAVE_EQUIPMENT + s * EQUIPMENT_SLOT]) return s;
  }
  return NO_SLOT;
}

/* Whether offer k can be a piece: no other offer is (one a window), and the box has room. */
static int piece_room(u32 k) {
  for (u32 j = 0; j < OFFERS; j++) {
    if (j != k && ((drawn_mask >> j) & 1) && offer[j].reward == R_EQUIPMENT) return 0;
  }
  return free_slot() != NO_SLOT;
}

#define NONE 0xffffffffu
/* Whether the rank's piece `n` is one of those a card wants `where` from. */
static int is_from(u32 n, int where) {
  if (where == FROM_ANY) return 1;
  return is_related(n, where) && (where == FROM_PARTS || !is_related(n, FROM_PARTS));
}

/* Whether offer k can give entry `n` of `s`: an item tied to this quest or a piece that fits, no other offer's. */
static int can_give(u32 k, const rf_span *s, u32 n, int where) {
  const rf_entry e_at = entry(s->first + n), *e = &e_at;
  if (e->type == ITEM ? !item_fits(s->first + n) : !piece_fits(n) || !is_from(n, where)) return 0;
  return !offered(k, s->first + n);
}

/* One of the entries of `s` offer k can give, each as likely, or NONE; a piece, one from `where`. */
static u32 draw_entry(u32 k, const rf_span *s, int where) {
  u32 n = 0;
  for (u32 j = 0; j < s->count; j++) n += can_give(k, s, j, where);
  if (!n) return NONE;
  n = random(n);
  for (u32 j = 0;; j++) {
    if (can_give(k, s, j, where) && !n--) return s->first + j;
  }
}

/*
 * A piece for offer k: from where the card wants it (`from`), or where
 * there's none, the quest's others, then any that fits. NONE if there's none.
 */
static u32 choose_piece(u32 k) {
  const rf_span *s = span(band, EQUIPMENT_KIND);
  u32 v = NONE;
  if (from != FROM_ANY) {
    v = draw_entry(k, s, from);
    if (v == NONE) v = draw_entry(k, s, from == FROM_PARTS ? FROM_REST : FROM_PARTS);
  }
  return v == NONE ? draw_entry(k, s, FROM_ANY) : v;
}

/* Whether the quest has an item in `grade` that no other offer gives. */
static int items_fit(u32 k, u32 grade) {
  const rf_span *s = span(band, grade);
  for (u32 j = 0; j < s->count; j++) {
    const u32 v = s->first + j;
    if (item_fits(v) && !offered(k, v)) return 1;
  }
  return 0;
}

/*
 * The items offer k pays for penalty `p`: its grade's, or where the quest has
 * none left, the grade below's, more of them (item_amount). 0 for none.
 */
static const rf_span *items_of(u32 k, u32 p) {
  const u32 g = grade(p) - 1;
  if (items_fit(k, g)) return span(band, g);
  return g && items_fit(k, g - 1) ? span(band, g - 1) : 0;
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

/* What the last quest's pact did ends with it. */
static void forget(void) {
  sealing = 0;
  closing = 0;
  taken = 0;
  for (u32 k = 0; k < OFFERS; k++) stamp_age[k] = flash_age[k] = 0xff;
  paying = 0;
  cursor = 0;
  card_left = 0;
  atk_up = frail = 0;
  hunted = 0;
  unseen = noticed = 0;
  cloak_forget();
  frenzy_needs = 0;
  frenzy_longer = 0;
  frenzied = frenzy_seen = 0;
  breaking = whole_for = 0;
  for (u32 k = 0; k < HUNT_SLOTS; k++) apart[k] = 0;
  weary = 0;
  jackpot = jackpot_lost = jackpot_timed = 0;
  jackpot_zenny = 0;
  jackpot_penalty = jackpot_base = reward_seen = carts = 0;
  bleed = 0;
  seen_alive = 0;
  edge_capped = brittle = 0;
  blade_due = 0;
  sealed = counted = 0;
  winded = down = 0;
  quota_on = quota_judged = fumble = no_combine = 0;
  jammed = jam_clip = no_shots = shots_bar = 0;
  if (rapid_at) *rapid_at = rapid_was; /* the game's table is its own again */
  rapid_at = 0;
  no_flash = no_traps = 0;
  for (u32 k = 0; k < FLASH_ITEMS + TRAP_ITEMS; k++) item_seen[k] = -1;
  dry = 0;
  dry_hunter = 0;
  curse = NO_CURSE;
  uncurse();
  for (u32 k = 0; k < COMRADE_SLOTS; k++) benched[k] = 0;
  gathers = 0;
  hp_seen = -1;
  fumble_wait = 0;
  toast_frames = tally_due = 0;
}

/*
 * The jackpot `p`, offer `k` (the last): a rare item no other offer gives,
 * from the rank's hardest grade (a gathering quest's own, from the one below
 * where it has none there), and many times the quest's zenny (bonus()).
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

/*
 * Solo: a Comrade's unit is in the unit manager's slot 1, or 2 too with the
 * Second Comrade perk (slots 0 to 3 are the hunters', online). The game
 * updates and draws its units from a list of its own, so emptying the slot
 * only hides the Comrade from the monsters' choice of target, and it goes on
 * following the hunter. So the units are kept far off the map, each frame
 * (home, where the quest can't reach), out of the slots too. Nothing else of
 * the quest changes, the Comrade's bit in the save included, so the quest's
 * end still counts the roster's Comrade (its award and name). The units go
 * with the quest.
 *
 * Far off, a Comrade still picks its moves, and its horns reach its hunter
 * wherever it stands (game.h, CM_SKILLS). So each frame, a benched Comrade's
 * horns are unlearned, and a horn it's playing is cut short before it lands:
 * its step is set to played, which only ends the move (each horn's handler, EU
 * 0x09A79B00, 0x09A79CD0 and 0x09A79E28, the same on US, JP and FUC). A horn
 * that landed before the seal keeps its buff: the Demon and Armor horns' can't
 * be told from the hunter's own flute's, and the window opens (pausing the
 * game) as the quest fades in, so a Comrade has had 20 frames at most.
 */
#define FIRST_COMRADE_SLOT 1 /* slot 2 is the Second Comrade perk's; 3 is free offline */
#define TYPE_COMRADE 12
#define HOME 30000.0f
static const u16 unit_positions[] = {0x40, 0x200, 0x210}; /* each an x, y, z of floats */
#define HORN_MOVES \
  (1u << CS_HEAL_HORN | 1u << CS_BIG_HEAL_HORN | 1u << CS_DEMON_HORN | 1u << CS_ARMOR_HORN)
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
static void bench(void) {
  for (u32 i = 0; i < COMRADE_SLOTS; i++) {
    u8 **slot = comrade_slot(FIRST_COMRADE_SLOT + i);
    if (!slot) continue;
    benched[i] = *slot;
    *slot = 0;
  }
}
/*
 * The game's despawn at the quest's end (hook 8): the benched units go back
 * in their slots, still far off, so it takes them out as it would have.
 */
static void unbench(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (!rf_pact_despawn[0] || c->game != (const void *)rf_pact_despawn[0]) return;
  u8 *units = rf_pact_units[0] ? *(u8 **)rf_pact_units[0] : 0;
  for (u32 i = 0; i < COMRADE_SLOTS; i++) {
    if (!rf_in_ram_words(benched[i])) continue;
    if (rf_in_ram_words(units)) {
      u8 **slot = (u8 **)(units + UNITS_SLOTS) + FIRST_COMRADE_SLOT + i;
      if (!*slot) *slot = benched[i];
    }
    benched[i] = 0;
  }
}
/* Each frame, while the quest lasts. */
static void keep_home(void) {
  for (u32 i = 0; i < COMRADE_SLOTS; i++) {
    if (!rf_in_ram_words(benched[i])) continue;
    u8 *unit = benched[i];
    *(u32 *)(unit + CM_SKILLS) &= ~HORN_MOVES;
    const u32 move = unit[UNIT_ACTION];
    if (move >= CM_HORN_FIRST && move <= CM_HORN_LAST) unit[CM_STEP] = 2;
    for (u32 k = 0; k < 3; k++) {
      float *at = (float *)(benched[i] + unit_positions[k]);
      at[0] = HOME;
      at[1] = -HOME;
      at[2] = HOME;
    }
  }
}

/*
 * A delivery of what the supply box holds (the gathering quests' Paw Pass
 * Ticket, Treasure Hunting's Limited Paw Pass): turned in at once, it would
 * pay a pact for nothing.
 */
static int has_ticket(u8 *header) {
  const u32 target = *(u16 *)(header + H_TARGET_ID);
  return *(u32 *)(header + H_GOALS) == GOAL_DELIVERY_FILE && in_supplies(header, target);
}

static void new_quest(u8 *q, u8 *header) {
  /* An endless hunt's pay is its own (endless.c), and multiplayer has no shared pacts yet. */
  if (!unlocked() || is_online() || (rf_endless_on && rf_endless_on()) || has_ticket(header)) {
    state = SKIPPED;
    return;
  }
  seed ^= now;
  state = PENDING;
  offer[OFFERS - 1].reward = REWARDS; /* no jackpot, until one's drawn */
  drawn_mask = 0;
  perked = rf_pact_perks ? rf_pact_perks() : 0;
  redraws = HAS(RF_PACT_LOOK);
  band = (u8)rank_band(header);
  const u32 id = *(u16 *)(header + H_QUEST_ID);
  training = id >= TRAINING_FIRST && id < TRAINING_END;
  const u32 stars = header[H_STARS] < LEVEL_STARS ? header[H_STARS] : LEVEL_STARS - 1;
  level = rf_pact_levels[band * LEVEL_STARS + stars];
  tie_quest(header);
  find_had();
  kinds = kinds_of(header);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  /* Not where the hunter can't be read yet: sealed, it would pay with the pouch kept. */
  if (rf_in_ram_words(hunter) && save && pouch_items() && live_pouch(hunter)) kinds |= NEEDS_POUCH;
  /* No Flash and No Traps watch the hunter's copy, so only where it's found, and holds one to give up. */
  if (rf_in_ram_words(hunter) && (kinds & NEEDS_LARGE) && live_pouch(hunter)) {
    if (held_of((const u16 *)(hunter + HUNTER_POUCH), flash_items, FLASH_ITEMS)) kinds |= NEEDS_FLASH;
    if (held_of((const u16 *)(hunter + HUNTER_POUCH), trap_items, TRAP_ITEMS)) kinds |= NEEDS_TRAPS;
  }
  if (rf_in_ram_words(hunter) && blade(hunter)) {
    const s32 max = *(s16 *)(hunter + HUNTER_SHARPNESS_MAX);
    const u32 best = colour(hunter, max);
    /* An all-red bar has nothing for a blade pact to take. */
    if (best) kinds |= NEEDS_BLADE;
    /* Dull blade only where the best colour is a fair share of the bar, so it costs something. */
    if (best && (max - top_below(hunter, best)) * DULL_SHARE >= max) kinds |= NEEDS_TOP;
  }
  /* A healing item in the pouch or the supplies, for Dry to bar, and the code that bars it. */
  if ((u32)rf_pact_dry && save && has_healing(header)) kinds |= NEEDS_BAG;
  if (rf_in_ram_words(hunter) && bowgun(hunter)) {
    if (hunter[CLIP] > 1) kinds |= NEEDS_CLIP;
    u32 halvable = 0, spread = 0;
    if (save && live_pouch(hunter)) pouch_shots(&halvable, &spread);
    if (halvable) kinds |= NEEDS_AMMO;
    if (spread || rapid_flags(hunter)) kinds |= NEEDS_SHOTS;
  }
  if (find_break(q)) kinds |= NEEDS_BREAK;
  if (comrade_along()) kinds |= NEEDS_COMRADE;
  if (rf_menu_settings) kinds |= NEEDS_MENU;
  /* Lost pouch, Dry and Light pack put the pouch's items in the box: on a training quest, the School's loadout. */
  if (training) kinds &= ~(NEEDS_POUCH | NEEDS_BAG | NEEDS_AMMO);
  rewards_main = main_table(q);
  const u32 draws = rewards_main ? rewards_main[TABLE_DRAWS] : MAX_DRAWS;
  /* None on a gathering quest, which pays for what was gathered. */
  room = !gathering && draws < MAX_DRAWS ? (u8)(MAX_DRAWS - draws) : 0;
  /* Rarely, a jackpot that fits the quest: then nothing it holds already or overrides. */
  u32 rare = 0, leaves_out = 0;
  if ((kinds & NEEDS_FIELD) && !random(jackpot_odds())) {
    u8 fits[JACKPOTS];
    u32 m = 0;
    for (u32 p = FIRST_JACKPOT; p < PENALTIES; p++) {
      if ((penalty[p].needs & kinds) == penalty[p].needs) fits[m++] = (u8)p;
    }
    const u32 p = fits[random(m)]; /* Glass, at least: it needs only a large monster or points */
    leaves_out = jackpots[p - FIRST_JACKPOT].leaves_out;
    offer[OFFERS - 1] = draw_jackpot(0, p);
    drawn_mask = 1u << (OFFERS - 1);
    rare = 1;
  }
  /* The curses that fit the hunter, beside the jackpot. */
  kinds |= curse_kinds(hunter, OFFERS);
  /* Three penalties from different groups that fit the quest, each with its reward. */
  u8 can[PENALTIES];
  u32 n = 0, used = 0, fit = 0, groups = 0;
  for (u32 p = 0; p < FIRST_JACKPOT; p++) {
    if (leaves_out & BIT(p)) continue;
    if ((penalty[p].needs & kinds) == penalty[p].needs) can[n++] = (u8)p, fit |= BIT(p);
  }
  for (u32 k = 0; k < OFFERS - rare; k++) {
    /* A penalty with nothing left to pay gives way to another; with none left, one no card has. */
    u32 p = 0;
    while (!n && p < WEARY && (!(fit & BIT(p)) || (groups & bars(p)))) p++;
    rf_offer o = {(u8)p, REWARDS, 0};
    roll_pieces();
    while (n && o.reward == REWARDS) {
      const u32 j = random(n);
      p = can[j];
      o = pick(k, p, &used);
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
static u32 others(u32 k, u32 *groups, u32 *leaves_out, u32 *jack) {
  u32 used = 0;
  *groups = *leaves_out = *jack = 0;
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
  u32 groups, leaves_out, jack;
  u32 used = others(k, &groups, &leaves_out, &jack);
  drawn_mask &= (u8) ~(1u << k);
  if (HAS(RF_PACT_GAMBLER) && !jack && (kinds & NEEDS_LARGE) && !random(jackpot_odds())) {
    u8 fits[JACKPOTS];
    u32 m = 0;
    for (u32 p = FIRST_JACKPOT; p < PENALTIES; p++) {
      if (p == old.penalty || (penalty[p].needs & kinds) != penalty[p].needs) continue;
      u32 clash = 0;
      for (u32 j = 0; j < OFFERS; j++) {
        if (j != k && ((drawn_mask >> j) & 1)) clash |= jackpots[p - FIRST_JACKPOT].leaves_out & BIT(offer[j].penalty);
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
  u8 *hunter = quest_seen ? *(u8 **)(quest_seen + HUD_HUNTER) : 0;
  for (u32 p = 0; p < FIRST_JACKPOT; p++) {
    if (p == old.penalty || (leaves_out & BIT(p)) || (groups & bars(p))) continue;
    if ((penalty[p].needs & kinds) == penalty[p].needs && curse_allows(p, hunter, k)) can[n++] = (u8)p;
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
  u32 groups, leaves_out, jack;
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
