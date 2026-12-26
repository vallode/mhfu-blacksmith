/*
 * The monsters (included by pact.c): Hunted and Unseen, Break, Capture or
 * nothing, and the pact's share of the monster boosts.
 */

/*
 * Hunted: the monster always knows where the hunter is. It's kept aware and
 * engaged, as the game leaves one that has seen them; in another area, its
 * area time is run out so it leaves, and where its script then names an area
 * to walk to (route mode 3) the hunter's is named (as elite.c's chase does); once
 * with them, its area time is held up so it stays. The game's calls to move
 * on (MONSTER_MOVE_CALL) are held off all the while, or a monster in an area its
 * species doesn't fight in (Bulldrome, out of its three), or limping, walks
 * off as soon as it arrives, is sent back, and walks off again. Base Camp is
 * safe: no monster is sent there. One that hasn't got to them in
 * HUNT_GIVE_UP frames (an area its species can't enter) is left to itself
 * until they move. Returns 0 where the calls to move on are to be given
 * back.
 */
static int pursue(u8 *m, u32 slot) {
  if (slot >= MANAGER_SLOTS) return 0;
  /* A new monster in the slot starts afresh, not with the last one's time apart. */
  if (rf_monster_is_new(slot)) {
    sought[slot] = 0xffff;
    apart[slot] = 0;
  }
  u8 *h = *(u8 **)(quest_seen + HUD_HUNTER);
  if (!rf_in_ram_words(h) || *(s16 *)(m + UNIT_HP) <= 0 || rf_monster_is_siege(m) || captured(m)) return 0;
  const u16 goal = *(u16 *)(h + UNIT_AREA);
  /* The hunter between areas: as it was, held or not, until they're in the next. */
  if (goal >= MAX_AREA) return 1;
  u16 camp;
  if (!map_areas(&camp) || goal == camp) return 0;
  if (sought[slot] != goal || *(u16 *)(m + UNIT_AREA) == goal) {
    sought[slot] = goal;
    apart[slot] = 0;
  }
  if (apart[slot] >= HUNT_GIVE_UP) return 0;
  m[MONSTER_MOVE_CALL] = 0;
  m[MONSTER_MOVE_REASON] = 0;
  m[MONSTER_MOVE_PRIORITY] = MOVE_HELD;
  if (*(u16 *)(m + UNIT_AREA) != goal) apart[slot]++;
  const u32 hi = *(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1);
  const u8 *chunk = rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
  if (m[MONSTER_AWARE] != 1) {
    *(s16 *)(m + AWARE_TIMER) = *(const s16 *)(chunk + CHUNK_AWARE);
    m[MONSTER_AWARE] = 1;
    m[MONSTER_RESUME_FLAGS] &= 0xc0;
  }
  m[MONSTER_ENGAGED] |= (u8)(1u << hi);
  *(s16 *)(m + MONSTER_ENGAGE_TIMER + hi * 2) = *(const s16 *)(chunk + EM_CHUNK_ENGAGE);
  s16 *stay = (s16 *)(m + MONSTER_AREA_TIMER);
  if (*(u16 *)(m + UNIT_AREA) == goal) {
    if (*stay < HUNT_STAY) *stay = HUNT_STAY;
    rf_monster_to_floor(m, h);
    return 1;
  }
  if (*stay > 0) *stay = 0;
  const u16 mode = *(u16 *)(m + MONSTER_ROUTE_MODE);
  const u8 group = m[UNIT_ACTION_GROUP];
  /* Only on the way: moves with a speed of their own (attacks, flinches) keep it. */
  if ((mode == MODE_STEP || mode == MODE_AREA) && (group == 1 || group == 2) &&
      m[MONSTER_SPEED_BONUS] < HUNT_SPEED) {
    m[MONSTER_SPEED_BONUS] = HUNT_SPEED;
  }
  if (mode == MODE_AREA && *(u16 *)(m + MONSTER_ROUTE_AREA) != goal) {
    *(u16 *)(m + MONSTER_ROUTE_AREA) = goal;
    *(u16 *)(m + MONSTER_ROUTE_AREA2) = goal;
    *(u16 *)(m + MONSTER_DEST_AREA) = goal;
    *(u16 *)(m + MONSTER_ROUTE_GOAL) = 0xffff;
  }
  return 1;
}

/* The calls to move on given back to the game (its own never reach MOVE_HELD). */
static void let_go(u8 *m) {
  if (m[MONSTER_MOVE_PRIORITY] == MOVE_HELD) m[MONSTER_MOVE_PRIORITY] = 0;
}

/* Hunted, each frame: after the hunter, or the calls to move on given back. */
static void hunt(u8 *m, u32 slot) {
  if (!pursue(m, slot)) let_go(m);
}

/*
 * Frenzied: the rage meter fills sooner and the rage lasts longer, as an
 * elite's does (elite.c): the species' threshold (from its game_task entry)
 * is cut once, where the monster still holds the original, and the frames
 * of rage left are stretched when it starts.
 */
static void frenzy(u8 *m, u32 slot) {
  if (slot >= 32 || *(s16 *)(m + UNIT_HP) <= 0) return;
  if (rf_monster_is_new(slot)) frenzy_seen &= ~BIT(slot);
  const u8 *rage = *(const u8 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_RAGE);
  if (!rage) return;
  /*
   * Only ever lower it, from a value at most the species': an elite's cut
   * (elite.c) may have come first, and the lower of the two stands.
   */
  const s16 needed = *(const s16 *)rage;
  const s16 now = *(s16 *)(m + MONSTER_RAGE_NEEDED);
  const s16 goal = (s16)(needed * frenzy_needs / 100);
  if (needed > 0 && now <= needed && now > goal) *(s16 *)(m + MONSTER_RAGE_NEEDED) = goal;
  const u32 on = (*(u32 *)(m + MONSTER_FLAGS) & MONSTER_ENRAGED) != 0;
  /* A rage already under way when first seen isn't stretched: its start is unknown. */
  if (on && (frenzy_seen & BIT(slot)) && !(frenzied & BIT(slot))) {
    const s32 left = *(s16 *)(m + MONSTER_RAGE_LEFT);
    if (left > 0) {
      const s32 more = left * frenzy_longer / 100;
      *(s16 *)(m + MONSTER_RAGE_LEFT) = (s16)(more > 0x7fff ? 0x7fff : more);
    }
  }
  frenzy_seen |= BIT(slot);
  if (on) frenzied |= BIT(slot);
  else frenzied &= ~BIT(slot);
}

/* Why the quest is failing, on the notice strip. */
static void say(const char *why) {
  notice = why;
  noticed = NOTICE_FRAMES;
}

/*
 * Ends the quest: its clock is run down to its last tick, so it fails as time
 * over does. The time played so far (the limit less what's left) is kept for
 * Quest Info's time spent, which the clock no longer shows.
 */
static void run_out(void) {
  s32 *clock = (s32 *)(quest_seen + HUD_QUEST + QUEST_TIME);
  if (*clock <= 1) return;
  u8 *header = header_of(quest_seen);
  const s32 limit = header ? *(s32 *)(header + QFILE_TIME) : 0;
  if (failed_spent < 0 && limit > 0) failed_spent = limit > *clock ? limit - *clock : 0;
  *clock = 1;
}

s32 rf_pact_spent(void) { return failed_spent; }

/*
 * Break: its monster is down, slain or captured, and the part still whole.
 * The game can't complete the quest without it (the second goal), so it
 * fails.
 */
static void watch_break(u8 *m) {
  if (m[UNIT_TYPE] != break_em || (*(s16 *)(m + UNIT_HP) > 0 && !captured(m))) return;
  if ((quest_seen[HUD_QUEST + QUEST_BROKEN + break_em] >> break_bit) & 1) {
    breaking = 0;
    return;
  }
  /* A moment first, for a break the last hit brings; then the notice, while there's a HUD to show it. */
  if (++whole_for == BREAK_GRACE) say(NOTICE_RED "It fell unbroken: the pact fails the quest");
  if (whole_for >= BREAK_WAIT) {
    breaking = 0;
    run_out();
  }
}

/*
 * Unseen: a large monster engaged with the hunter (it has seen them, or
 * been hit) ends the quest: its clock is run down to its last tick, so it
 * fails as time over does.
 */
static void watch(u8 *m) {
  u8 *h = *(u8 **)(quest_seen + HUD_HUNTER);
  if (!rf_in_ram_words(h) || *(s16 *)(m + UNIT_HP) <= 0 || captured(m)) return;
  if (!(m[MONSTER_ENGAGED] & (1u << (*(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1))))) return;
  unseen = 0;
  say(NOTICE_RED "You were noticed: the pact fails the quest");
  run_out();
}

/*
 * Winded, Exhausted and Bloodthirst: a living large monster engaged with the
 * hunter (as Unseen's), or a siege monster in their area (whether one ever
 * engages a hunter isn't known), holds the stamina recovery back, or lets the
 * drain run, for a few frames.
 */
static void seen_watch(u8 *m) {
  u8 *h = *(u8 **)(quest_seen + HUD_HUNTER);
  if (!rf_in_ram_words(h) || *(s16 *)(m + UNIT_HP) <= 0 || captured(m)) return;
  const int engaged = m[MONSTER_ENGAGED] & (1u << (*(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1)));
  const int siege = rf_monster_is_siege(m) && *(u16 *)(m + UNIT_AREA) == *(u16 *)(h + UNIT_AREA);
  if (engaged || siege) hunter_seen = SEEN_FRAMES;
}

/*
 * Brawl: a living large monster in the hunter's area, on the ground (not
 * flying, nor under sand or lava) that has spotted the hunter keeps the drain
 * going for a frame or two (brawl_frame); any of its joints within reach of the hunter along the
 * ground holds it off. A siege monster, fought from where the map puts the
 * hunter, always holds it off, as does one whose joints can't be read.
 */
static void brawl_watch(u8 *m) {
  u8 *h = *(u8 **)(quest_seen + HUD_HUNTER);
  /* The boosters see only large monsters. */
  if (!rf_in_ram_words(h) || *(u16 *)(m + UNIT_AREA) != *(u16 *)(h + UNIT_AREA)) return;
  if (*(s16 *)(m + UNIT_HP) <= 0 || captured(m)) return;
  if (!m[MONSTER_POSTURE] && (m[MONSTER_ENGAGED] & (1u << (*(u16 *)(h + HUNTER_INDEX) & (MAX_HUNTERS - 1)))))
    brawl_fight = BRAWL_FIGHT;
  const u8 *joints;
  const u32 count = rf_monster_joints(m, &joints);
  if (rf_monster_is_siege(m) || !count) {
    brawl_far = 0;
    return;
  }
  /* Whole units, without an FPU (rf_ftoi): a map is well within 2^15 of its middle, so the squares fit. */
  const s32 reach = h[HUNTER_WEAPON_KIND] == EQUIPMENT_MELEE ? BRAWL_REACH : 2 * BRAWL_REACH;
  const s32 x = rf_ftoi(*(const u32 *)(h + UNIT_X)), z = rf_ftoi(*(const u32 *)(h + UNIT_Z));
  for (u32 k = 0; k < count; k++) {
    const u32 *at = (const u32 *)(joints + k * JOINT_BYTES + JOINT_MATRIX);
    const s32 dx = rf_ftoi(at[12]) - x, dz = rf_ftoi(at[14]) - z;
    if (dx > -reach && dx < reach && dz > -reach && dz < reach && dx * dx + dz * dz <= reach * reach) {
      brawl_far = 0;
      return;
    }
  }
}

/*
 * RF_HOOK_HIT, Clean cuts: one of the hunter's hits on a living large
 * monster bounced, and the jackpot is lost (as to a faint). The hit
 * function grades a melee hit by hitzone × sharpness into the hunter's
 * HUNTER_HIT_QUALITY, a bounce at 0.25 or under, and takes it back to 0 where
 * Mind's Eye, or the weapon's own state (a charged swing), keeps it from
 * bouncing: so only a bounce the hunter sees counts. Shots never bounce.
 */
static void clean_hit(u8 *arg) {
  if (jackpot != CLEAN || jackpot_lost) return;
  const u8 *h = own_large_hit((const struct rf_hit *)arg);
  if (!h || h[HUNTER_HIT_QUALITY] != QUALITY_BOUNCE) return;
  say(NOTICE_RED "A hit bounced: the jackpot is lost");
  lose_jackpot(quest_seen);
}

/*
 * No Flash and No Traps: one fewer of them in the live pouch than the
 * frame before is one thrown or set, and ends the quest as Unseen does.
 * Every use takes the hunter's item in use (HUNTER_TOOL) from the pouch
 * (EU 0x09AA2074 and its like); a Melynx's steal, one thrown away for a
 * find and one handed over take another way and don't count.
 */
static void watch_items(const u8 *hunter) {
  int flashed = 0, trapped = 0;
  for (u32 k = 0; k < FLASH_ITEMS + TRAP_ITEMS; k++) {
    const u32 id = k < FLASH_ITEMS ? flash_items[k] : trap_items[k - FLASH_ITEMS];
    const s32 now = (s32)held_in(live_pouch(), pouch_slots(), id);
    /* Each item on its own: one gained the same frame doesn't hide one used. */
    if (item_seen[k] >= 0 && now < item_seen[k] && *(const u16 *)(hunter + HUNTER_TOOL) == id) {
      if (k < FLASH_ITEMS) flashed = no_flash;
      else trapped = no_traps;
    }
    item_seen[k] = (s16)now;
  }
  if (!flashed && !trapped) return;
  no_flash = no_traps = 0;
  say(flashed ? NOTICE_RED "A flash bomb was used: the pact fails the quest"
              : NOTICE_RED "A trap was set: the pact fails the quest");
  run_out();
}

/*
 * Whether `em` is one of the quest's hunts, in its goals as set (the Added
 * monster's too, once it's out): Capture or nothing's kills are of those
 * alone, not of a monster that wandered in.
 */
static int quest_target(u8 *q, u32 em) {
  for (u32 k = 0; k < GOALS; k++) {
    const u8 *g = q + Q_GOALS_SET + k * 8;
    if ((*(const u32 *)g & (GOAL_USED | 3)) == (GOAL_USED | GOAL_HUNT) && *(const u16 *)(g + 4) == em) return 1;
  }
  return 0;
}

/* The pact's share of the monster boosts (monsters.c). */
static void boost(u8 *m, u32 slot, rf_boost *b) {
  rf_boost_by(&b->attack, atk_up);
  if (state == SEALED && quest_seen) {
    /* Break's health, taken off its monster for the whole quest. */
    for (u32 k = 0; k < OFFERS; k++) {
      if (((sealed >> k) & 1) && offer[k].penalty == BREAK && m[UNIT_TYPE] == break_em) b->less = break_less;
    }
    if (breaking && !closing && !quest_seen[HUD_QUEST + QUEST_STATE]) watch_break(m);
  }
  /* Sealed, and the quest under way. */
  const int live = state == SEALED && quest_seen && !quest_seen[HUD_QUEST + QUEST_STATE];
  if (hunted && live) hunt(m, slot);
  else let_go(m); /* the quest over, or no Hunted: none held */
  if (frenzy_needs && live) frenzy(m, slot);
  /* Not while the sealing shows: the clock is held then, and would be put back. */
  if (unseen && live && !closing) watch(m);
  if ((rest || thirst) && live) seen_watch(m);
  if (jackpot == BRAWL && live) brawl_watch(m);
  cloak(m, slot);
  /*
   * Capture or nothing: one of the quest's targets seen alive while the
   * quest was under way, and now dead (a captured one keeps its health), is
   * a kill: no pay. The kill that completes the quest counts too, though
   * the quest is over by the frame its health is read at 0.
   */
  if (!capture_only || state != SEALED || !quest_seen || slot >= 32) return;
  if (rf_monster_is_new(slot)) seen_alive &= ~BIT(slot);
  if (!quest_target(quest_seen, m[UNIT_TYPE])) return;
  if (*(s16 *)(m + UNIT_HP) > 0) {
    if (!quest_seen[HUD_QUEST + QUEST_STATE]) seen_alive |= BIT(slot);
    else seen_alive &= ~BIT(slot); /* one left alive once the quest is over is no kill of the pact's */
  } else if (seen_alive & BIT(slot)) {
    capture_only = 0;
    no_pay(quest_seen, TOAST_KILLED);
  }
}
