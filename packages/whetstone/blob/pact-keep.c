/*
 * Sealing and keeping the pact (included by pact.c): the pouch and gathering
 * pacts, the blade pacts, sealing, the rewards paid at the end, and the
 * penalties held every quest frame.
 */
/* One pouch slot into the item box: onto stacks of it first, then a free slot; what doesn't fit stays. */
static void stash(u16 *slot) {
  u16 *box = (u16 *)(save + SAVE_ITEM_BOX);
  for (u32 pass = 0; pass < 2; pass++) {
    for (u32 s = 0; s < ITEM_BOX_SLOTS && slot[1]; s++) {
      u16 *b = box + s * 2;
      if (pass == 0 ? b[0] != slot[0] || b[1] >= STACK : b[0] != 0) continue;
      if (!b[0]) b[1] = 0;
      b[0] = slot[0];
      const u32 n = STACK - b[1] < slot[1] ? STACK - b[1] : slot[1];
      b[1] = (u16)(b[1] + n);
      slot[1] = (u16)(slot[1] - n);
    }
  }
  if (!slot[1]) slot[0] = 0;
}

/*
 * The live pouch's slots past 24, where pouch-slots.c is linked and has more
 * than the game's 24; else 0, so a loop over them does nothing. Slot N, the
 * bow's marker, is past them.
 */
static u16 *pouch_extra(void) {
  u16 *w = rf_pouch_live && rf_pouch_size ? rf_pouch_live() : 0;
  return w && rf_pouch_size() > POUCH_SLOTS ? w : 0;
}
/* The slots the pouch has: the live pouch's N where it has more than 24, else the game's 24. */
static u32 pouch_slots(void) { return pouch_extra() ? rf_pouch_size() : POUCH_SLOTS; }

/* The save's pouch slot `k` (a u16 index), as changed, into the hunter's copy and the live pouch: seal() saw all three agree. */
static void copy_slot(u8 *hunter, u32 k) {
  const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
  u16 *copies[2] = {(u16 *)(hunter + HUNTER_POUCH), live_pouch()};
  for (u32 c = 0; c < 2; c++) copies[c][k] = pouch[k], copies[c][k + 1] = pouch[k + 1];
}

/*
 * Lost pouch: everything in it goes to the item box, as if left at home,
 * from the save's pouch, the hunter's copy and the live pouch, which the
 * game uses in the quest; what doesn't fit stays in all three; then the
 * slots past 24 more pouch slots add, which only the live pouch has. A
 * bowgunner keeps their shots (keeps_shots).
 */
static void lose_pouch(u8 *hunter) {
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!pouch[k] || !pouch[k + 1]) pouch[k] = pouch[k + 1] = 0;
    else if (!(keeps_shots && is_shot(pouch[k]))) stash(pouch + k);
    copy_slot(hunter, k);
  }
  /* More pouch slots (pouch-slots.c): slots 24 on are only in its pouch. */
  u16 *w = pouch_extra();
  if (!w) return;
  for (u32 k = POUCH_SLOTS * 2; k < pouch_slots() * 2; k += 2) {
    if (!w[k] || !w[k + 1]) w[k] = w[k + 1] = 0;
    else if (!(keeps_shots && is_shot(w[k]))) stash(w + k);
  }
  if (rf_pouch_keep) rf_pouch_keep();
}

/* How many of `item` the pouch `p` of `slots` slots holds. */
static u32 held_in(const u16 *p, u32 slots, u32 item) {
  u32 n = 0;
  for (u32 k = 0; k < slots * 2; k += 2) n += p[k] == item ? p[k + 1] : 0;
  return n;
}

#define TALLY_FRAMES 90
static void toast(u32 kind, u32 item, u32 frames) {
  const int tally = kind == TOAST_COUNT || kind == TOAST_MET;
  /* The tally waits for a drop to have shown; a drop puts off one showing. */
  if (tally && toast_frames && toast_kind == TOAST_DROPPED) {
    tally_due = (u8)kind;
    return;
  }
  if (!tally && toast_frames && (toast_kind == TOAST_COUNT || toast_kind == TOAST_MET)) tally_due = toast_kind;
  toast_kind = (u8)kind;
  toast_item = (u16)item;
  toast_frames = (u8)frames;
}

/*
 * Dry: Potions of every kind, Herbal Medicine, Lifepowder, Health Flute, Herbs,
 * and First-Aid Meds can't be used. They stay where they are: the game's item
 * use asks for the slot in hand (item_use's `pouch_slot` call, hook 8), and
 * is answered with an empty one, so it refuses as it does an empty slot, and
 * the blob puts a notice up. Every icon of one is crossed out (rf_hook12).
 */
static const u16 healing[] = {7, 8, 30, 31, 32, 37, 157, 163, 864, 870};
static int is_healing(u32 item) {
  for (u32 k = 0; k < sizeof healing / sizeof healing[0]; k++) {
    if (healing[k] == item) return 1;
  }
  return 0;
}
static u16 dry_empty[2]; /* the empty slot the refused item is answered with */
/*
 * Whose attack is hurting the hunter: a hit waits for its reaction, and is its
 * attacker's, or for a bomb's blast, which has none (rf_hit_by, rf-util.h),
 * whoever set it. 0 for no hit, or nobody's.
 */
static const u8 *hitter(const u8 *hunter) {
  if (!hunter[UNIT_HIT]) return 0;
  const u8 *by = *(u8 *const *)(hunter + UNIT_HIT_BY);
  if (!by) {
    const u8 *attack = *(u8 *const *)(hunter + UNIT_HIT_ATTACK);
    if (rf_in_ram_words(attack)) by = *(u8 *const *)(attack + RF_ATTACK_OWNER);
  }
  return rf_in_ram_words(by) ? by : 0;
}
static int hit_by_monster(const u8 *hunter) {
  const u8 *by = hitter(hunter);
  return by && by[UNIT_KIND] != 0;
}

/*
 * What took the hunter's health to 0 last, for the hunt's record
 * (rf_faint_cause, rf.h). Numbers, not pointers: a unit can be gone by the
 * time it's read.
 */
static u32 faint_cause;
u32 rf_faint_cause(void) { return faint_cause; }
#define ATTACK_ROW 0x0d /* u8, a monster's attack object: which of its attacks */
/*
 * Under add_health's entry hook, the drain's caller's $ra: the hook's stub
 * (game-hooks.ts) puts `r` 16 bytes into its own frame of 64, and the drain
 * saved $ra at 0xc of the frame below it. So it's (64 - 16 + 0xc) / 4 words
 * past `r`, and only a drain's call may read it.
 */
#define DRAIN_CALLER 15

/* The drain's four calls, told apart by where each returns to. */
static u32 drain_cause(u32 from) {
  if (from == (u32)rf_pact_poison) return RF_FAINT_POISON;
  if (from == (u32)rf_pact_carried) return RF_FAINT_CARRIED;
  if (from == (u32)rf_pact_heat) return RF_FAINT_HEAT;
  if (from == (u32)rf_pact_lava) return RF_FAINT_LAVA;
  return RF_FAINT_OTHER;
}

/* The cause of the health change `r` (rf_hook13's), which takes `hunter` to 0. */
static u32 cause_of(const u8 *hunter, const u32 *r) {
  if ((u32)rf_pact_drain && r[5] == (u32)rf_pact_drain + DRAIN_RETURN) return drain_cause(r[DRAIN_CALLER]);
  const u8 *by = hitter(hunter);
  if (!by) return RF_FAINT_OTHER;
  if (!by[UNIT_KIND]) return RF_FAINT_BOMB; /* only their bombs hurt a hunter */
  const u32 em = by[UNIT_TYPE];
  if (!em || em >= EM_SPECIES || em == RF_EM_ROCKS || rf_em_is_npc(em)) return RF_FAINT_OTHER;
  const u8 *attack = *(u8 *const *)(hunter + UNIT_HIT_ATTACK);
  if (!rf_in_ram_words(attack) || *(u8 *const *)(attack + RF_ATTACK_OWNER) != by) return em;
  return em | (1u + attack[ATTACK_ROW]) << 8;
}

/*
 * The local hunter's loss, as add_health is to take it: one that leaves them
 * health forgets an older cause, and one while they're down already is none of
 * the faint's.
 */
static void note_faint(const u32 *r) {
  const s32 change = (s16)r[1];
  if (change >= 0 || !quest_seen) return;
  const u8 *hunter = *(u8 *const *)(quest_seen + HUD_HUNTER);
  if ((u32)hunter != r[0] || !rf_in_ram_words(hunter)) return;
  const s32 hp = *(const s16 *)(hunter + UNIT_HP);
  if (hp <= 0) return;
  faint_cause = hp + change > 0 ? 0 : cause_of(hunter, r);
}

/*
 * Entry hook on the hunter's health change (EU 0x088D6594, `add_health(hunter,
 * delta)`; `r` is the routine's saved registers, $ra at r[5], which it is run
 * with again): under Dry no positive change lands on the hunter, so neither
 * does a Hunting Horn's song, a Comrade's heal or another hunter's Health
 * Flute. A hunter at 0 health (a faint's own refill), every loss and the red
 * bar coming back (its two calls, rf_pact_refill and rf_pact_refill_more, told
 * by where they return to) are the game's.
 *
 * Under Glass a loss lands only from a monster's attack, large or small, or
 * from the game's drain (told by where its call returns to), which is then
 * poison's or lava's: drain_call has stopped the heat's. The hunter's own or
 * another's bombs, and items that hurt, take nothing.
 */
static void hold_health(u32 *r) {
  if ((u32)rf_pact_drain && glass_hunter && r[0] == (u32)glass_hunter && (s16)r[1] < 0) {
    if (r[5] != (u32)rf_pact_drain + DRAIN_RETURN && !hit_by_monster(glass_hunter)) r[1] = 0;
    return;
  }
  if (!dry || !dry_hunter || r[0] != (u32)dry_hunter || (s16)r[1] <= 0) return;
  if (*(s16 *)(dry_hunter + UNIT_HP) <= 0) return;
  if (r[5] == (u32)rf_pact_refill || r[5] == (u32)rf_pact_refill_more) return;
  r[1] = 0;
  toast(TOAST_DRY, 7, 60);
}
/* Dry's and Glass's say first: the cause is of what's left of the change. */
void rf_hook13(u32 *r) {
  hold_health(r);
  note_faint(r);
}
/*
 * Hook 8: the hunter's frame's stamina recovery, stamina_add(hunter, 2)
 * (src/patches/pact-rest.ts). While a large monster sees the hunter, Winded
 * gives half of it and Exhausted a fifth, what's held back of a point kept
 * for the next call (2 every five frames of the game's 2 a frame). Unseen,
 * on the way to the monster, it's the game's. A drink's or a rest's gain is
 * another call, left alone.
 */
static void rest_call(struct rf_menu *m) {
  if (m->handled || !rest || !hunter_seen || !(u32)rf_pact_rest || m->game != (const void *)rf_pact_rest) return;
  const s32 gain = (s32)m->args[1];
  if (gain <= 0) return;
  m->handled = 1;
  m->result = 0;
  const u32 owed = rest_owed + (u32)gain;
  const s32 give = (s32)(owed / rest);
  rest_owed = (u8)(owed % rest);
  if (give > 0) ((void (*)(u32, s32))m->game)(m->args[0], give);
}

/*
 * Hook 8: item_use's look at the slot in hand. The game's own call answers
 * it: the slot of the live pouch W (pouch-slots.c's, or save +0x6AEA6), which
 * the quest's pickups and uses change, and the save's pouch doesn't see
 * until the quest ends.
 */
static void dry_call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || !dry || !save || m->site != (u32)rf_pact_dry_site) return;
  const u16 *slot = (const u16 *)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  if (slot[1] && is_healing(slot[0])) {
    dry_empty[0] = slot[0];
    dry_empty[1] = 0;
    toast(TOAST_DRY, slot[0], 60);
    slot = dry_empty;
  }
  m->result = (s32)(u32)slot;
}

/*
 * Hook 8: the drain's calls for the heat and for a carried Powderstone or
 * Khezu Whelp (its others, poison's and lava's, aren't hooked). Under Glass
 * neither takes the hunter's last point: answered 0, not fainted.
 */
static void drain_call(struct rf_menu *m) {
  if (m->handled || !glass_hunter || !(u32)rf_pact_drain || m->game != (const void *)rf_pact_drain) return;
  if (m->args[0] != (u32)glass_hunter) return;
  m->handled = 1;
  m->result = 0;
}

#define ELDER_LEAVES 300 /* 10 seconds: time for the clear before the clock runs out */
/*
 * Online each game takes a lower clock from another's (EU 0x0887039C), so a
 * pact's cut, or a failed pact's run down, reaches a hunter whose own game
 * knows of neither: one without the pact, or not the one who failed it. The
 * clock then falls at once, by more than half the limit (a party votes as the
 * quest starts, when a cut takes two thirds of it or more) or to its end, and the limit stays; a quest that sets both
 * (cut_time, an endless hunt's next monster) isn't that. The limit is the
 * clock the quest started with, for a cut that came before the first look.
 */
static void see_clock(u8 *q) {
  const u8 *header = header_of(q);
  const s32 limit = header ? *(const s32 *)(header + QFILE_TIME) : 0;
  if (limit <= 0) return;
  const s32 left = *(const s32 *)(q + HUD_QUEST + QUEST_TIME);
  if (!limit_was) limit_was = clock_was = limit;
  if (limit == limit_was) {
    const s32 fell = clock_was - left;
    if (left <= 1 && fell >= ELDER_LEAVES) clock_taken = TAKEN_DOWN;
    else if (fell > limit / 2 && !clock_taken) clock_taken = TAKEN_CUT;
  }
  limit_was = limit;
  clock_was = left;
}

/*
 * Hook 8: an elder dragon's goal asking for the quest's limit,
 * quest_time(quest, 1). A dragon hurt enough leaves, and the quest is won,
 * once no more than half of it is left. Of a cut limit that's a few minutes
 * in, so under Time limit it stays to fight until ELDER_LEAVES is left. Where
 * a pact failed the quest, the clock run down is no half gone: it never
 * leaves. One game's goal met is the whole party's (EU 0x0886E130), so this
 * holds in every hunter's game, whoever's pact it is.
 */
static void elder_call(struct rf_menu *m) {
  if (m->handled || !(u32)rf_pact_elder_clock || m->game != (const void *)rf_pact_elder_clock) return;
  see_clock((u8 *)m->args[0] - HUD_QUEST); /* the clock may have come since the quest's frame */
  const int failed = failed_spent >= 0 || clock_taken == TAKEN_DOWN;
  if (!failed && !clock_taken && rf_pact_time_share() == 1) return;
  m->handled = 1;
  m->result = failed ? -2 : 2 * ELDER_LEAVES; /* the game halves it */
}

/* Hook 8, the sealed pact's calls: Dry's, the stamina recovery's, the health drain's and an elder's goal's. */
static void keep_calls(u8 *arg) {
  elder_call((struct rf_menu *)arg);
  drain_call((struct rf_menu *)arg);
  dry_call(arg);
  rest_call((struct rf_menu *)arg);
}

/*
 * Whether the pouch, or the quest's supply box, has a healing item (Dry's
 * cost): any of the pouch's slots, past the first 24 too.
 */
static int has_healing(u8 *header) {
  const u16 *pouch = live_pouch();
  for (u32 k = 0; k < pouch_slots() * 2; k += 2) {
    if (pouch[k + 1] && is_healing(pouch[k])) return 1;
  }
  u16 *sup = supplies(header);
  for (u32 k = 0; sup && k < MAX_SUPPLIES && sup[0]; k++, sup += 2) {
    if (is_healing(sup[0])) return 1;
  }
  return 0;
}

/* How many points' counts went down since last frame: a gather each (a refill, going up, isn't). */
static u32 see_points(void) {
  u32 took = 0;
  for (u32 k = 0; k < points; k++) {
    const u16 left = *(u16 *)(point[k] + NODE_COUNT);
    const u8 now = (u8)(left < NODE_ENDLESS ? left : NODE_ENDLESS);
    took += now < counts_seen[k];
    counts_seen[k] = now;
  }
  return took;
}

/*
 * Quota: a gather is a point's count going down, by one or (a mining or bug
 * point that runs dry, which the game empties at once) more.
 */
static void count_gathers(u32 took) {
  const u32 before = gathers;
  gathers = (u16)(gathers + took);
  if (gathers == before) return;
  if (before < quota && gathers >= quota) toast(TOAST_MET, 0, NOTICE_FRAMES);
  else if (gathers < quota) toast(TOAST_COUNT, 0, TALLY_FRAMES);
}

/* `n` of the quest rewards the pacts added taken back, before the roll; at most those there are. */
static void undraw(u32 n) {
  if (arena_draws) {
    arena_draws = (u8)(arena_draws > n ? arena_draws - n : 0);
    return;
  }
  if (n > draws_added) n = draws_added;
  if (!n || !rewards_main) return;
  draws_added = (u8)(draws_added - n);
  rewards_main[REWARDS_DRAWS] = (u8)(rewards_main[REWARDS_DRAWS] - n);
  if (rf_reward_pact_draws) rf_reward_pact_draws(((1u << draws_added) - 1) << draws_before);
  if (rf_elite_undrawn) rf_elite_undrawn(draws_before + draws_added, n);
}

/*
 * No pay: neither the quest's zenny nor any pact's reward, and no marks.
 * The toast `why` says which pact took it. An emergency's second hunt loses
 * its own alone: the first one's stake was won with the pact kept. Its
 * faints are counted by the zenny, so that goes once it's over.
 */
static void no_zenny(u8 *q) {
  const s32 was = *(s32 *)(q + HUD_QUEST + QUEST_REWARD);
  *(s32 *)(q + HUD_QUEST + QUEST_REWARD) = rf_emergency_stake ? (s32)rf_emergency_stake() : 0;
  *(s32 *)(q + HUD_QUEST + QUEST_PENALTY) = 0;
  if (rf_perks_zenny_lost) rf_perks_zenny_lost();
  if (rf_rejoin_zenny_moved) rf_rejoin_zenny_moved(was);
}
static void no_pay(u8 *q, u32 why) {
  if (rf_emergency_second && rf_emergency_second() && !q[HUD_QUEST + QUEST_STATE]) no_pay_due = 1;
  else no_zenny(q);
  undraw(MAX_DRAWS);
  paying = 0;
  sealed = 0;
  jackpot_lost = RF_JACKPOT_LOST_UNPAID;
  toast(why, 0, 0xff);
}

/* The quest ended (completed, or time over), short of the quota: no pay. */
static void judge_quota(u8 *q) {
  quota_judged = 1;
  if (gathers < quota) no_pay(q, TOAST_MISSED);
}

/*
 * Butterfingers: a hit (health down FUMBLE_HIT or more in a frame) drops a
 * find: the delivery's item where there's more of it than at the seal, else
 * one of the others gathered here that there's more of.
 */
static void fumbles(u8 *q, u8 *hunter) {
  const s16 hp = *(s16 *)(hunter + UNIT_HP);
  if (fumble_wait) fumble_wait--;
  const int hit = hp_seen >= 0 && hp_seen - hp >= FUMBLE_HIT;
  hp_seen = hp;
  if (!hit || fumble_wait) return;
  u8 *header = header_of(q);
  const u32 target = header ? *(u16 *)(header + QFILE_TARGET) : 0;
  /* The live pouch: a find reaches the save's only as the quest ends. */
  u16 *w = live_pouch();
  const u32 slots = pouch_slots();
  u32 pick = slots, n = 0;
  for (u32 k = 0; k < slots; k++) {
    const u32 item = w[k * 2];
    if (!item || !w[k * 2 + 1] || !is_gathered(item)) continue;
    if (held_in(w, slots, item) <= held_in(sealed_pouch, RF_POUCH_MAX, item)) continue;
    if (item == target) {
      pick = k;
      break;
    }
    if (!random(++n)) pick = k;
  }
  if (pick == slots) return;
  fumble_wait = FUMBLE_WAIT;
  u16 *at = w + pick * 2;
  toast(TOAST_DROPPED, at[0], 60);
  if (!--at[1]) at[0] = 0;
}

static void watch_items(const u8 *hunter);

/* The gathering pacts and the item pacts, every quest frame once the others have had their say (Glass's and Frail's caps). */
static void keep_gathering(u8 *q) {
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!rf_in_ram_words(hunter)) hunter = 0;
  const int under_way = !q[HUD_QUEST + QUEST_STATE];
  const u32 took = under_way ? see_points() : 0;
  if (quota_on && under_way) count_gathers(took);
  if (quota_on && !under_way && !quota_judged) judge_quota(q);
  if (no_pay_due && !under_way) no_pay_due = 0, no_zenny(q);
  if (!save || !hunter || !under_way) return;
  if (fumble) fumbles(q, hunter);
  if (no_flash || no_traps) watch_items(hunter);
}

/*
 * The gunner pacts. A bowgun's shots are items in the pouch (SHOT_ITEM on),
 * and its clip is the
 * hunter's CLIP, which the game sets from the weapon's shot table whenever
 * the shot changes or the gun reloads.
 */

/*
 * Light pack: each stack of shots keeps its upper half; the lower half goes
 * to the item box (what the box has no room for stays). The save's pouch,
 * the hunter's copy and the live pouch all hold the result.
 */
static void light_pack(u8 *hunter) {
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_shot(pouch[k]) || pouch[k + 1] < 2) continue;
    const u16 half = (u16)(pouch[k + 1] / 2);
    u16 away[2] = {pouch[k], half};
    stash(away);
    pouch[k + 1] = (u16)(pouch[k + 1] - (half - away[1]));
    copy_slot(hunter, k);
  }
  /* Slots past 24 are only in the live pouch (pouch-slots.c). */
  u16 *w = pouch_extra();
  for (u32 k = POUCH_SLOTS * 2; w && k < pouch_slots() * 2; k += 2) {
    if (!is_shot(w[k]) || w[k + 1] < 2) continue;
    const u16 half = (u16)(w[k + 1] / 2);
    u16 away[2] = {w[k], half};
    stash(away);
    w[k + 1] = (u16)(w[k + 1] - (half - away[1]));
  }
  if (w && rf_pouch_keep) rf_pouch_keep();
}

/* The Crag and Clust S of the pouch `p` of `slots` slots, gone. */
static void drop_spread(u16 *p, u32 slots) {
  for (u32 k = 0; k < slots * 2; k += 2) {
    if (is_crag_clust(p[k])) p[k] = p[k + 1] = 0;
  }
}

/* No rapid fire, Crag or Clust: the weapon's rapid fire off, and those shots to the item box. */
static void no_shots_seal(u8 *hunter) {
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_crag_clust(pouch[k])) continue;
    if (pouch[k + 1]) stash(pouch + k);
    else pouch[k] = 0;
    copy_slot(hunter, k);
  }
  /* Slots past 24 are only in the live pouch (pouch-slots.c). */
  u16 *w = pouch_extra();
  for (u32 k = POUCH_SLOTS * 2; w && k < pouch_slots() * 2; k += 2) {
    if (!is_crag_clust(w[k])) continue;
    if (w[k + 1]) stash(w + k);
    else w[k] = 0;
  }
  if (w && rf_pouch_keep) {
    /* Without what had no room, which the next frame drops: an abandoned
     * quest gives that back in no slot. */
    drop_spread(w, pouch_slots());
    rf_pouch_keep();
  }
  u32 *flags = rapid_at ? 0 : rapid_flags(hunter);
  if (flags) {
    rapid_at = flags;
    rapid_was = *flags;
    *flags = 0;
  }
  no_shots = 1;
}

/* Each frame: what's picked up or handed out is gone, and so is a loaded Crag or Clust S. */
static void no_shots_frame(u8 *hunter) {
  if (!bowgun(hunter)) return;
  drop_spread((u16 *)(save + SAVE_POUCH), POUCH_SLOTS);
  drop_spread((u16 *)(hunter + HUNTER_POUCH), POUCH_SLOTS);
  drop_spread(live_pouch(), pouch_slots());
  if (hunter[HUNTER_SHOT] >= CRAG_FIRST && hunter[HUNTER_SHOT] <= CLUST_LAST) {
    hunter[HUNTER_SHOTS_IN] = 0;
    *(s16 *)(hunter + HUNTER_SHOTS_LEFT) = 0;
  }
}

/*
 * Jammed: the clip one shot short, down to one. The game sets the clip when
 * the shot changes and at a reload, so a value other than the one set here
 * is the game's, and loses a shot in its turn.
 */
static void jam_frame(u8 *hunter) {
  if (!bowgun(hunter)) return;
  if (hunter[CLIP] != jam_clip) {
    jam_clip = hunter[CLIP] > 1 ? (u8)(hunter[CLIP] - 1) : 1;
    hunter[CLIP] = jam_clip;
  }
  if (hunter[HUNTER_SHOTS_IN] > hunter[CLIP]) hunter[HUNTER_SHOTS_IN] = hunter[CLIP];
}

/* A blade pact's penalty, on a hunter that can be read. */
static void blade_penalty(u8 *hunter, u32 p) {
  if (!blade(hunter)) return;
  if (p == DULL) {
    /* Sharpness held at the top of the colour under the bar's best. */
    const u32 best = colour(hunter, *(s16 *)(hunter + HUNTER_SHARPNESS_MAX));
    if (best) {
      edge_cap = top_below(hunter, best);
      edge_capped = 1;
    }
  }
  if (p == BRITTLE) {
    brittle = 1;
    edge_seen = *(s16 *)(hunter + HUNTER_SHARPNESS);
  }
}

/*
 * Time limit (cut to a third or a fifth): the loaded file's time limit
 * becomes that share of itself, and the clock that share less the time
 * played before the seal (the window holds the clock, so little). What the
 * game measures from the limit then holds: the quest card in Quest Info
 * shows the share, and the time played (the limit less what's left: Quest
 * Info's time spent, and the game's own reads of the two) counts only the
 * time played. The file is read again next time. With no limit to read,
 * the clock keeps that share of what's left; so does it where that share of
 * the limit is already played, and the limit loses the same ticks. Online
 * the clock may be cut already: the hunters' games each take a lower clock
 * from another's, so one that seals after another has theirs. It's left.
 */
static void cut_time(u8 *q, u8 *header, u32 by) {
  s32 *clock = (s32 *)(q + HUD_QUEST + QUEST_TIME);
  const s32 left = *clock;
  s32 *limit = header ? (s32 *)(header + QFILE_TIME) : 0;
  if (!limit || *limit <= 0) {
    *clock = left / (s32)by;
    return;
  }
  const s32 played = *limit > left ? *limit - left : 0;
  const s32 cut = *limit / (s32)by;
  if (voted && left <= cut) {
    *limit = cut;
    return;
  }
  if (played < cut) {
    *limit = cut;
    *clock = cut - played;
  } else {
    *clock = left / (s32)by;
    *limit -= left - *clock;
  }
}

/* a * b / c, without the product passing 32 bits (the ratio keeps to within a part in 2^16). */
static u32 scale(u32 a, u32 b, u32 c) {
  while (b && a > 0xFFFFFFFFu / b) {
    a >>= 1;
    c >>= 1;
  }
  return c ? a * b / c : 0;
}

static void seal(u8 *q) {
  state = SEALED;
  if (!taken) return; /* no pact: nothing changes */
  u8 *header = header_of(q);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!rf_in_ram_words(hunter)) hunter = 0;
  u32 zenny = 0, draws = 0, one_cart = 0, stock = 0;
  at = listed_at = 0;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!(taken & (1u << k))) continue;
    /*
     * A blade pact on a hunter without a blade: neither its penalty nor its
     * reward. One the hunter can't be read for yet (it was a blade when
     * offered) holds, and its penalty waits for the hunter (keep).
     */
    if ((penalty[offer[k].penalty].needs & NEEDS_BLADE) && hunter && !blade(hunter)) continue;
    /*
     * Nor Lost pouch's, where the pouch the game uses isn't the one that was
     * offered for, or it no longer costs enough: it goes by the weapon held
     * now (keeps_shots), which the card may have been drawn before.
     */
    if (offer[k].penalty == LOST_POUCH) {
      keeps_shots = hunter && bowgun(hunter);
      if (!pouches_agree(hunter) || !lost_pouch_fits()) continue;
    }
    /* The gunner pacts on a hunter who isn't a bowgunner: neither. Light pack and No rapid fire need the hunter's pouch. */
    if (offer[k].penalty == LIGHT_PACK || offer[k].penalty == JAMMED || offer[k].penalty == NO_SHOTS) {
      if (hunter && !bowgun(hunter)) continue;
      if (offer[k].penalty != JAMMED && !pouches_agree(hunter)) continue;
    }
    /* Nor Break's or the Added monster's, where the goal it would take is no longer free. */
    if ((offer[k].penalty == BREAK || offer[k].penalty == ADDED || offer[k].penalty == ADDED2) &&
        *(u32 *)(q + HUD_QUEST + QUEST_GOALS + 8))
      continue;
    /* Nor the Added monster's, where it isn't held for the pact any more. */
    if ((offer[k].penalty == ADDED || offer[k].penalty == ADDED2) && (added.phase != ADDED_HELD || !added_track(q + HUD_QUEST)))
      continue;
    /* Nor Infested where the quest's file isn't there to copy. */
    if (offer[k].penalty == INFESTED && !infest_ready(q)) continue;
    /* Nor a curse that names no skill. */
    if (is_curse(offer[k].penalty) && curse == NO_CURSE) continue;
    sealed |= (u8)(1u << k);
    list_offer(q, &offer[k]);
    switch (offer[k].penalty) {
    case ATK_UP: atk_up = 30; break;
    case ATK_UP2: atk_up = 60; break;
    case ATK_UP3: atk_up = 100; break;
    case THIRD_TIME: cut_time(q, header, 3); break;
    case FIFTH_TIME: cut_time(q, header, 5); break;
    case ONE_CART: one_cart = 1; break;
    case NO_SUPPLIES: strip_supplies(header); break;
    case DELIVER_MORE:
      if (header) deliver_more(q, header, 50);
      break;
    case DELIVER_DOUBLE:
      if (header) deliver_more(q, header, 100);
      break;
    case FRAIL: frail = 1; break;
    case THIRST: thirst = 1; break;
    case INSTINCT: instinct = 1; break;
    case NO_MEAL: meal_due = 1; break;
    case HUNTED: hunted = 1; break;
    case UNSEEN: unseen = 1; break;
    case CLOAKED:
    case CLOAKED2:
    case CLOAKED3: cloaking = 1; break;
    case FRENZY: frenzy_needs = 50; frenzy_longer = 150; break;
    case FRENZY2: frenzy_needs = 25; frenzy_longer = 200; break;
    case BREAK:
      for (u32 g = HUD_QUEST + QUEST_GOALS; g <= Q_GOALS_SET; g += Q_GOALS_SET - (HUD_QUEST + QUEST_GOALS)) {
        *(u32 *)(q + g + 8) = GOAL_USED | GOAL_BREAK;
        *(u16 *)(q + g + 12) = break_em;
        *(s16 *)(q + g + 14) = break_bit;
      }
      q[Q_GOAL_COUNT] = 2;
      breaking = 1;
      break;
    case QUOTA:
      quota_on = 1;
      toast(TOAST_COUNT, 0, 120);
      break;
    case FUMBLE: fumble = 1; break;
    case DRY:
      dry = 1;
      break;
    case NO_FLASH: no_flash = 1; break;
    case NO_TRAPS: no_traps = 1; break;
    case NO_COMBINE: no_combine = 1; break;
    case LIGHT_PACK: light_pack(hunter); break;
    case JAMMED: jammed = 1; break;
    case NO_SHOTS: no_shots_seal(hunter); break;
    case SOLO: home_due = 1; break;
    case SOULLINK:
    case SOULLINK2: soul_seal(offer[k].penalty); break;
    case ADDED:
    case ADDED2: added_release(q); break;
    case INFESTED: infest_seal(q); break;
    case CURSE:
    case CURSE2: cursed = curse != NO_CURSE ? curses[curse].skill : 0; break;
    case GLASS: one_cart = 1; break;
    case EXHAUSTED: rest = EXHAUSTED_SHARE; break;
    case LOST_POUCH:
      lose_pouch(hunter);
      if (header && capture_goal(header)) stock = 1;
      break;
    case CAPTURE_ONLY:
      capture_only = 1;
      stock = 1;
      break;
    case DULL:
    case BRITTLE:
      if (hunter) blade_penalty(hunter, offer[k].penalty);
      else blade_due |= BIT(offer[k].penalty - DULL);
      break;
    case WEARY:
      if (rest < WINDED_SHARE) rest = WINDED_SHARE;
      break;
    }
    switch (offer[k].reward) {
    case R_ZENNY:
      zenny += bonus(q, &offer[k]);
      if (offer[k].penalty == SOULLINK2) soul_zenny = bonus(q, &offer[k]);
      break;
    case R_DRAWS:
      draws += offer[k].value;
      if (offer[k].penalty == SOULLINK2) soul_draws = (u8)offer[k].value;
      break;
    case R_JACKPOT:
      jackpot = offer[k].penalty;
      jackpot_zenny = bonus(q, &offer[k]);
      zenny += jackpot_zenny;
      if (offer[k].value != NO_ITEM) paying |= (u8)(1u << k);
      break;
    default: paying |= (u8)(1u << k); break;
    }
  }
  /* After No supply box: a capture still has its traps. */
  if (stock && header) stock_capture(header);
  /*
   * The game pays the reward zenny only for a completed quest. A
   * faint costs the same share of the new reward as of the old.
   */
  const s32 reward = *(s32 *)(q + HUD_QUEST + QUEST_REWARD);
  /* Six digits at most, with the jackpot's and another zenny pact's together. */
  if (reward >= 0 && (u32)reward + zenny > ZENNY_MAX) {
    zenny = (u32)reward < ZENNY_MAX ? ZENNY_MAX - (u32)reward : 0;
  }
  /* What a faint costs without the jackpot, for when it's lost. */
  if (jackpot_zenny > zenny) jackpot_zenny = zenny; /* the cap above took some of it */
  const s32 plain = reward + (s32)(zenny - jackpot_zenny);
  jackpot_base = plain;
  if (soul_zenny > zenny - jackpot_zenny) soul_zenny = zenny - jackpot_zenny;
  jackpot_penalty = one_cart ? plain : reward > 0 ? (s32)rf_scale_up((u32) * (s32 *)(q + HUD_QUEST + QUEST_PENALTY), (u32)plain, (u32)reward) : 0;
  if (zenny && reward > 0) {
    *(s32 *)(q + HUD_QUEST + QUEST_PENALTY) = (s32)rf_scale_up((u32) * (s32 *)(q + HUD_QUEST + QUEST_PENALTY), (u32)reward + zenny, (u32)reward);
  }
  *(s32 *)(q + HUD_QUEST + QUEST_REWARD) = reward + (s32)zenny;
  reward_seen = *(s32 *)(q + HUD_QUEST + QUEST_REWARD);
  if (one_cart) *(s32 *)(q + HUD_QUEST + QUEST_PENALTY) = *(s32 *)(q + HUD_QUEST + QUEST_REWARD);
  /* More draws from the main reward table (offered only where they fit). */
  u8 *main = draws ? rewards_main : 0;
  /* An arena quest's roll doesn't read the byte: the rewards hook draws them (arena_rewards). */
  if (main && header && *(u32 *)(header + QFILE_ARENA)) {
    arena_draws = (u8)draws;
  } else if (main) {
    const u32 before = draws_before = main[REWARDS_DRAWS];
    u32 n = before + draws;
    if (n > MAX_DRAWS) n = MAX_DRAWS;
    main[REWARDS_DRAWS] = (u8)n;
    draws_added = (u8)(n > before ? n - before : 0);
    /* The draws added are the table's next: the reward screen tags them Pact. */
    if (rf_reward_pact_draws && n > before) rf_reward_pact_draws((1u << n) - (1u << before));
  }
  jackpot_time = *(s32 *)(q + HUD_QUEST + QUEST_TIME); /* the clock as the pacts left it: Time limit cuts it first */
  /* What the gathering pacts measure from: the points' counts, the pouch (after Lost pouch). */
  see_points();
  for (u32 k = 0; k < RF_POUCH_MAX * 2; k++) sealed_pouch[k] = save && k < pouch_slots() * 2 ? live_pouch()[k] : 0;
  if (header) list_in_text(header);
  /* The quest file changed: have the loader read it again next time. */
  if (header || main) *(u16 *)(q + Q_LAST_FILE) = 0xffff;
}

/* The hunt's reward now, where only a faint can have taken from it since it was last seen: it's counted. */
static void see_reward(s32 now) {
  if (now < reward_seen && carts < 255) ++carts;
  reward_seen = now;
}

/*
 * The party's Soullink isn't held after all (soul_void): its zenny comes off
 * the reward, and off a faint's penalty in the same share, and its draws off
 * the main table. The jackpot keeps its own.
 */
static void soul_unpay(u8 *q) {
  s32 *reward = (s32 *)(q + HUD_QUEST + QUEST_REWARD), *penalty = (s32 *)(q + HUD_QUEST + QUEST_PENALTY);
  if (soul_zenny && jackpot_base > 0 && *reward > 0) {
    const u32 plain = (u32)jackpot_base, left = plain - soul_zenny;
    const u32 whole = plain + (jackpot && !jackpot_lost ? jackpot_zenny : 0);
    const s32 paid = *reward, cost = *penalty;
    see_reward(paid);
    /* Never a zenny over: the faint that should take the last of it would leave that. */
    *reward = paid - (s32)rf_scale_up((u32)paid, soul_zenny, whole);
    *penalty = (s32)rf_scale_up((u32)*penalty, whole - soul_zenny, whole);
    jackpot_penalty = (s32)rf_scale_up((u32)jackpot_penalty, left, plain);
    jackpot_base = (s32)left;
    reward_seen = *reward;
    if (rf_perks_zenny_cut) rf_perks_zenny_cut(paid - *reward, cost - *penalty);
    if (rf_elite_zenny_moved) rf_elite_zenny_moved(paid);
    if (rf_rejoin_zenny_moved) rf_rejoin_zenny_moved(paid);
  }
  undraw(soul_draws);
  soul_zenny = 0;
  soul_draws = 0;
}

/*
 * The quest was completed: its pacts are kept. Each adds its weight to the
 * marks the pact's Guild perks are gated by (perks-pact.c); a jackpot not
 * lost adds JACKPOT_MARKS and one to the jackpots kept.
 */
static void count_kept(void) {
  counted = 1;
  struct rf_save_data *d = rf_save_data();
  u32 marks = d->pact_marks, jackpots = d->pact_jackpots;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!((sealed >> k) & 1)) continue;
    if (offer[k].reward != R_JACKPOT) marks += penalty[offer[k].penalty].weight;
    else if (!jackpot_lost) marks += JACKPOT_MARKS, jackpots++;
  }
  d->pact_marks = (u16)(marks > 0xffff ? 0xffff : marks);
  d->pact_jackpots = (u16)(jackpots > 0xffff ? 0xffff : jackpots);
}

/*
 * An arena quest's more quest rewards, which its roll doesn't make: drawn
 * from its main table as the roll draws (each item by its chance, item 0
 * nothing), into the quest's own slots after its rewards.
 */
static void arena_rewards(void) {
  const u32 n = arena_draws;
  arena_draws = 0;
  u8 *file = quest_seen ? *(u8 **)(quest_seen + HUD_QUEST + QUEST_FILE) : 0;
  if (!rf_in_ram_words(file) || !rf_in_ram_words(rewards_main)) return;
  const u16 *items = (const u16 *)(file + *(u32 *)(rewards_main + REWARDS_ITEMS));
  if (!rf_in_ram_words(items)) return;
  u32 total = 0, count = 0;
  for (; count < TABLE_ITEMS_MAX && items[count * 3] != 0xffff; count++) total += items[count * 3];
  if (!total) return;
  u16 *box = (u16 *)(save + SAVE_REWARDS);
  u32 s = 0;
  for (u32 d = 0; d < n; d++) {
    const u32 r = random(total);
    u32 k = 0, sum = items[0];
    while (r >= sum) sum += items[++k * 3];
    const u16 *e = items + k * 3;
    if (!e[1]) continue;
    while (s < QUEST_SLOTS && box[s * 2]) s++;
    if (s == QUEST_SLOTS) return;
    box[s * 2] = e[1];
    box[s * 2 + 1] = e[2];
    if (rf_reward_tag) rf_reward_tag(s, RF_REWARD_PACT);
  }
}

/* offer[k]'s equipment into the equipment box, if it has the room. */
static void give_equipment(u32 k) {
  const rf_entry e = entry(offer[k].value);
  const u32 s = free_slot();
  if (s == NO_SLOT) return;
  u8 *box = save + SAVE_EQUIPMENT + s * EQUIPMENT_BYTES;
  for (u32 b = 0; b < EQUIPMENT_BYTES; b++) box[b] = 0;
  box[0] = 1;
  box[1] = e.type;
  box[2] = (u8)e.id;
  box[3] = (u8)(e.id >> 8);
  paid |= (u8)(1u << k);
}

void rf_pact_owed(u32 times) {
  for (u32 k = 0; k < OFFERS; k++) {
    for (u32 n = 0; ((owed >> k) & 1) && n < times; n++) give_equipment(k);
  }
  owed = 0;
}

/* The completed quest's rewards are in the box: add the pact's. */
static void rewards(u8 *arg) {
  (void)arg;
  /* A quest cleared, where the village's roll isn't found (round_turn): the next one deals anew. */
  if (!(u32)rf_pact_village_roll) next_round();
  if (state != SEALED) return;
  if (!counted) count_kept();
  if (arena_draws && save) arena_rewards();
  if (!paying || !save) return;
  for (u32 k = 0; k < OFFERS; k++) {
    if (!(paying & (1u << k))) continue;
    const rf_entry e_at = entry(offer[k].value), *e = &e_at;
    if (e->type == ITEM) {
      u16 *box = (u16 *)(save + SAVE_REWARDS);
      for (u32 s = 0; s < REWARD_SLOTS; s++, box += 2) {
        if (box[0]) continue;
        box[0] = e->id;
        box[1] = (u16)(offer[k].reward == R_JACKPOT ? jackpot_amount(&offer[k], e) : item_amount(&offer[k], e));
        if (rf_reward_tag) rf_reward_tag(s, RF_REWARD_PACT);
        paid |= (u8)(1u << k);
        break;
      }
    } else if (rf_emergency_holding && rf_emergency_holding()) {
      owed |= (u8)(1u << k);
    } else {
      give_equipment(k);
    }
  }
  paying = 0;
}

u32 rf_pact_time_share(void) {
  for (u32 k = 0; state == SEALED && k < OFFERS; k++) {
    if (!((sealed >> k) & 1)) continue;
    if (offer[k].penalty == THIRD_TIME) return 3;
    if (offer[k].penalty == FIFTH_TIME) return 5;
  }
  return 1;
}

/*
 * An emergency's second hunt starts under the same pacts. What was about the
 * first hunt's monster is over: Break's part is broken, and Capture or
 * nothing lets go of one that can't be captured, or has what `count` of it
 * need put in the supply box. The quest's zenny is put
 * back as the hunt left it, and its draws from the file, so the pact's go on
 * again.
 */
void rf_pact_again(u8 *q, u32 em, u32 count) {
  if (state != SEALED) return;
  breaking = whole_for = break_less = 0;
  /* A pact that failed as the first hunt was won doesn't fail this one, whose clock is its own. */
  failed_spent = -1;
  clock_was = limit_was = clock_taken = 0;
  for (u32 k = 0; k < OFFERS && curse != NO_CURSE; k++) {
    /* The first hunt's end took it out of the list. */
    if (((sealed >> k) & 1) && (offer[k].penalty == CURSE || offer[k].penalty == CURSE2)) cursed = curses[curse].skill;
  }
  if (!capturable(em)) capture_only = 0;
  if (capture_only) stock_second(q, header_of(q), em, count);
  seen_alive = 0;
  see_reward(*(s32 *)(q + HUD_QUEST + QUEST_REWARD)); /* or a faint was cut as the first hunt ended */
  thirst_clock = -1;
  infest_undue(); /* due by the first hunt's clock */
  for (u32 k = 0; k < FLASH_ITEMS + TRAP_ITEMS; k++) item_seen[k] = -1; /* nor what was used between the two */
  hp_seen = -1;
  const u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (rf_in_ram_words(hunter)) soul_again(hunter);
  jackpot_timed = 0; /* its speed bonus is this hunt's, of the 20 minutes */
  jackpot_time = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
  for (u32 k = 0; k < MANAGER_SLOTS; k++) apart[k] = 0, decided[k] = 0;
  if (!draws_added || !rewards_main) return;
  draws_before = rewards_main[REWARDS_DRAWS];
  rewards_main[REWARDS_DRAWS] = (u8)(draws_before + draws_added);
  if (rf_reward_pact_draws) rf_reward_pact_draws(((1u << draws_added) - 1) << draws_before);
}

/*
 * The jackpot is lost: its item isn't paid and its zenny comes off the
 * reward. The faint's penalty falls back to what it is without the jackpot
 * (it was a third of the reward with it), and the reward is rebuilt from
 * what the quest paid without it, less one such penalty for each the game
 * has taken so far (the reward's drops), so a cart doesn't cost the
 * jackpot's share of it too.
 */
static void lose_jackpot(u8 *q, u32 why) {
  if (!jackpot || jackpot_lost) return;
  jackpot_lost = (u8)why;
  for (u32 k = 0; k < OFFERS; k++) {
    if (offer[k].reward == R_JACKPOT) paying &= (u8) ~(1u << k);
  }
  s32 *reward = (s32 *)(q + HUD_QUEST + QUEST_REWARD), *penalty = (s32 *)(q + HUD_QUEST + QUEST_PENALTY);
  see_reward(*reward);
  s32 left = jackpot_base;
  for (u32 n = 0; n < carts && left > 0; n++) left = left > jackpot_penalty ? left - jackpot_penalty : 0;
  if (rf_perks_zenny_cut) rf_perks_zenny_cut(*reward - left, *penalty - jackpot_penalty);
  const s32 was = *reward;
  *reward = reward_seen = left;
  *penalty = jackpot_penalty;
  if (rf_elite_zenny_moved) rf_elite_zenny_moved(was);
  if (rf_rejoin_zenny_moved) rf_rejoin_zenny_moved(was);
}

/*
 * An elite moved the quest's reward from `was` to `now` (elite.c), and the
 * faint's penalty by the same share: so does what's kept to rebuild the reward
 * from when the jackpot is lost. Its zenny isn't a share of the faints before it
 * came, so the base is put where those, at the new penalty, leave it whole.
 */
void rf_pact_reward_moved(s32 was, s32 now) {
  if (state != SEALED || !taken) return;
  see_reward(was);
  reward_seen = now;
  s32 left = jackpot_base;
  for (u32 n = 0; n < carts && left > 0; n++) left -= jackpot_penalty;
  if (left <= 0) return;
  const s32 next = left + now - was;
  if (next <= 0) return;
  jackpot_penalty = (s32)rf_scale_up((u32)jackpot_penalty, (u32)next, (u32)left);
  jackpot_base = next + (s32)carts * jackpot_penalty;
}

/* Connections raised the whole reward (perks-starter.c), a sealed pact's part of it too. */
void rf_pact_reward_raised(s32 was, s32 now) {
  if (state != SEALED || !taken || was <= 0) return;
  see_reward(was);
  reward_seen = now;
  jackpot_base = (s32)rf_scale_up((u32)jackpot_base, (u32)now, (u32)was);
  jackpot_penalty = (s32)rf_scale_up((u32)jackpot_penalty, (u32)now, (u32)was);
  jackpot_zenny = scale(jackpot_zenny, (u32)now, (u32)was);
  soul_zenny = scale(soul_zenny, (u32)now, (u32)was);
}

static void clamp(u8 *e, u32 field, s16 cap) {
  if (*(s16 *)(e + field) > cap) *(s16 *)(e + field) = cap;
}

/*
 * Bloodthirst, every quest frame it's sealed: while the quest is under way
 * and a large monster sees the hunter (seen_watch), its clock's ticks take a
 * point of health each THIRST_FRAMES, down to 1 (never a faint of its own:
 * at 1, the next hit is one). Unseen, the drain stops where it is. The clock
 * stands still in a pause, a cut scene and the pact's window, and so does
 * the drain. The red health goes with it, as Bleeding's does: a wound heals by
 * hits on a monster (thirst_hit), or items, not by itself.
 */
static void thirst_frame(u8 *q, u8 *hunter) {
  const s32 t = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
  /*
   * A tick or two a frame: the clock running, not set at once (by a "Time
   * limit" pact) or refilled.
   */
  const s32 ticks = thirst_clock >= 0 && t < thirst_clock && thirst_clock - t <= 2 ? thirst_clock - t : 0;
  thirst_clock = t;
  if (q[HUD_QUEST + QUEST_STATE]) return;
  s16 *hp = (s16 *)(hunter + UNIT_HP);
  if (hunter_seen) thirst_ticks = (u8)(thirst_ticks + ticks);
  if (thirst_ticks >= THIRST_FRAMES) {
    thirst_ticks -= THIRST_FRAMES;
    if (*hp > 1) --*hp;
  }
  if (*hp > 0) clamp(hunter, UNIT_HP_RED, *hp);
}

/*
 * The HP raw part damage n takes off monster m, as the monster's update
 * works it out (rf_damage_taken, damage numbers' too); n where its defense
 * isn't a number (an infinity, NaN), and as if 0 where it's negative.
 */
static u32 thirst_taken(const u8 *m, u32 n) {
  const u32 f = *(const u32 *)(m + MONSTER_DEFENSE);
  if (((f >> 23) & 0xff) == 0xff) return n > 0x7fff ? 0x7fff : n;
  return rf_damage_taken(n, (f >> 31) ? 0 : f);
}

/* The monster's part damage this frame, all its parts (RF_HIT_PART_DAMAGE). */
static s32 part_damage(const u8 *m) {
  s32 sum = 0;
  for (u32 k = 0; k < 8; k++) sum += *(const s16 *)(m + RF_HIT_PART_DAMAGE + k * 2);
  return sum;
}

/* RF_HOOK_HIT, first of the hit callbacks: the part damage before the others add to the hit. */
static void thirst_seen(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  thirst_parts = thirst && rf_in_ram_words(h->monster) ? part_damage(h->monster) : 0;
}

/*
 * RF_HOOK_HIT: the quest's hunter, where this hit is theirs on a living
 * large monster while a pact is sealed and the quest under way; else 0.
 */
static u8 *own_large_hit(const struct rf_hit *h) {
  if (state != SEALED || !quest_seen || quest_seen[HUD_QUEST + QUEST_STATE]) return 0;
  u8 *hunter = *(u8 **)(quest_seen + HUD_HUNTER);
  const u8 *m = h->monster;
  if (!h->hunter || h->hunter != hunter || !rf_in_ram_words(hunter) || !rf_in_ram_words(m)) return 0;
  return *(const s16 *)(m + UNIT_HP) > 0 && rf_monster_is_large(m) ? hunter : 0;
}

/* An eighth of the health a hit took, to the hunter, up to their health's top; the rest of a point waits for the next. */
static void thirst_heal(u8 *hunter, u32 took) {
  s16 *hp = (s16 *)(hunter + UNIT_HP);
  const s16 top = *(s16 *)(hunter + UNIT_HP_MAX);
  if (*hp <= 0 || *hp >= top) return;
  const u32 owed = thirst_owed + took;
  const u32 heal = owed / THIRST_SHARE;
  thirst_owed = (u8)(owed % THIRST_SHARE);
  if (!heal) return;
  *hp = (s16)((u32)(top - *hp) < heal ? top : *hp + (s16)heal);
  if (*(s16 *)(hunter + UNIT_HP_RED) < *hp) *(s16 *)(hunter + UNIT_HP_RED) = *hp;
}

/*
 * RF_HOOK_HIT, last of the hit callbacks (rf_pact_hits_init), Bloodthirst:
 * the hunter's own hits on a living large monster heal them an eighth of what
 * they take off it, up to their health's top; the rest of a point is kept
 * for the next hit, so a pellet's few HP count as much as a big hit's. What
 * a hit takes is its damage, with what the other callbacks added to it since
 * thirst_seen (a Guild perk's, an open wound's), as the game takes it off,
 * and no more than the monster had left once this frame's earlier hits are
 * taken. Not on small monsters, which would be a way round it.
 */
static void thirst_hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  if (!thirst || h->damage <= 0) return;
  u8 *hunter = own_large_hit(h);
  if (!hunter) return;
  const u8 *m = h->monster;
  /* The frame's damage before this hit (the game added it before thirst_seen), and what came after. */
  const s32 before = thirst_parts - h->damage;
  const s32 added = part_damage(m) - thirst_parts;
  const s32 queued = before > 0 ? (s32)thirst_taken(m, (u32)before) : 0;
  const s32 left = *(s16 *)(m + UNIT_HP) - queued;
  if (left <= 0) return;
  u32 took = thirst_taken(m, (u32)h->damage + (u32)(added > 0 ? added : 0));
  if (took > (u32)left) took = (u32)left;
  thirst_heal(hunter, took);
}

/*
 * The same online, for a hit on a monster another console runs, which thirst_hit
 * never gets (rf_on_hit_elsewhere): this console has none of the monster's part
 * damage, so what's left of its health is as that console last sent it, less
 * what the hunter's hits took since.
 */
static void thirst_elsewhere(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  if (!thirst || h->damage <= 0) return;
  u8 *hunter = own_large_hit(h);
  if (!hunter) return;
  const s16 hp = *(const s16 *)(h->monster + UNIT_HP);
  if (thirst_far != h->monster || thirst_far_hp != hp) {
    thirst_far = h->monster;
    thirst_far_hp = hp;
    thirst_far_took = 0;
  }
  const u32 left = (u32)hp - thirst_far_took;
  u32 took = thirst_taken(h->monster, (u32)h->damage + (u32)(h->added > 0 ? h->added : 0));
  if (took > left) took = left;
  thirst_far_took += took;
  thirst_heal(hunter, took);
}

/*
 * Brawl, every quest frame it's sealed and the quest is under way: with a
 * large monster on the ground in the hunter's area that has spotted them
 * (brawl_watch) and none in
 * reach for BRAWL_GRACE frames, a point of health every BRAWL_FRAMES, down
 * to 1 (never a faint of its own), and the red health with it, so the drain
 * doesn't heal back. One in the air, under the ground or in another area
 * stops the drain, and the grace starts over when it's back: chasing it
 * costs nothing.
 */
static void brawl_frame(u8 *hunter) {
  const int fight = brawl_fight != 0;
  if (brawl_fight) brawl_fight--;
  /* With none to fight here, the grace waits: being spotted, or its landing, starts it over. */
  if (!fight) {
    brawl_far = 0;
    return;
  }
  if (brawl_far < BRAWL_GRACE) {
    brawl_far++;
    return;
  }
  if (++brawl_far < BRAWL_GRACE + BRAWL_FRAMES) return;
  brawl_far = BRAWL_GRACE;
  s16 *hp = (s16 *)(hunter + UNIT_HP);
  if (*hp <= 1) return;
  --*hp;
  s16 *red = (s16 *)(hunter + UNIT_HP_RED);
  if (*red > *hp) --*red;
}

/* The health the sealed pact holds the hunter to (Frail's 50, Glass's 1), or 0: lost-stamina.c's health track stops there. */
s32 rf_pact_health_cap(void) {
  if (state != SEALED) return 0;
  if (jackpot == GLASS) return 1;
  return frail ? 50 : 0;
}

/* Instinct: the HUD's own off switch as it was, once the HUD is shown again. */
static void hud_back(void) {
  if (hud_was >= 0 && quest_seen) quest_seen[HUD_OFF] = (u8)hud_was;
  hud_was = -1;
}

/*
 * Instinct, every quest frame it's sealed: the HUD is off (the game's own
 * switch, set again each frame so its Options can't turn it back on) from
 * the window's close until the quest is over, when the game's banner and
 * what follows show again. What the HUD's hook draws goes with it (the
 * pact's own strips too: theirs wait for the end, rather than show late).
 */
static void instinct_frame(u8 *q) {
  if (!instinct) return;
  if (closing || q[HUD_QUEST + QUEST_STATE]) {
    hud_back();
    return;
  }
  if (hud_was < 0) hud_was = q[HUD_OFF];
  q[HUD_OFF] = 1;
  toast_frames = tally_due = 0;
}

/* The health the armor's Health skill adds, by its activation (EU 0x08828658: 0x11 on). */
#define HEALTH_SKILL 0x11
static s32 armor_health(u8 *hunter) {
  static const s8 adds[] = {20, 30, 50, -10, -20, -30};
  const u8 *list = skill_list(hunter);
  for (u32 k = 0; list && k < sizeof adds; k++) {
    if (skill_slot(list, HEALTH_SKILL + k) >= 0) return adds[k];
  }
  return 0;
}

#define HEALTH_START 100
#define HEALTH_MOST 150
/* The most health the meal in the save adds: with the armor's, none past HEALTH_MOST. */
static s32 meal_health(u8 *hunter) {
  const s32 plain = HEALTH_START + armor_health(hunter);
  const s32 fed = plain + *(const s8 *)(save + SAVE_MEAL_HEALTH);
  return (fed < HEALTH_MOST ? fed : HEALTH_MOST) - plain;
}

/*
 * Empty stomach: the meal's buffs are lost, its drawbacks stay. The game
 * reads the resistances every frame and a Felyne skill as each is due from the
 * save's record of the meal, and after a faint the rest of it again with
 * Felyne Bonus Skills: the buffs come out of that. What the quest's start set
 * on the hunter from it (EU 0x09A654F0) and the game goes by from there comes
 * off here: the most health and stamina, and the attack and defense, in the
 * bytes a drink sets too, unless one has.
 *
 * It never comes back: the game spends the meal as any quest ends, abandoned
 * ones too, and Leftovers has none to keep, as the eaten flag is off.
 */
#define SAVE_PARTY_MEAL_SKILLS 0xa9 /* the players table's copy of the meal's skills: offline, the hunter's is the first */
static void lose_meal(u8 *hunter) {
  meal_due = 0;
  if (!save || !save[SAVE_EATEN]) return;
  const s32 health = meal_health(hunter);
  if (health > 0) {
    s16 *most = (s16 *)(hunter + UNIT_HP_MAX), *own = (s16 *)(hunter + UNIT_HP_MAX_OWN);
    *most = (s16)(*most - health);
    *own = (s16)(*own - health);
    clamp(hunter, UNIT_HP, *most);
    clamp(hunter, UNIT_HP_RED, *most);
    if (rf_lost_health_anew) rf_lost_health_anew();
  }
  s16 *stamina = (s16 *)(save + SAVE_MEAL_STAMINA);
  if (*stamina > 0) {
    s16 *most = (s16 *)(hunter + HUNTER_STAMINA_MAX);
    *most = (s16)(*most - *stamina);
    clamp(hunter, HUNTER_STAMINA, *most);
    *stamina = 0;
  }
  const s8 attack = *(const s8 *)(save + SAVE_MEAL_ATTACK), defense = *(const s8 *)(save + SAVE_MEAL_DEFENSE);
  if (attack > 0 && *(s8 *)(hunter + HUNTER_DEMONDRUG) == attack) hunter[HUNTER_DEMONDRUG] = 0;
  if (defense > 0 && *(s8 *)(hunter + HUNTER_ARMORSKIN) == defense) hunter[HUNTER_ARMORSKIN] = 0;
  for (u32 k = SAVE_MEAL_ATTACK; k < SAVE_MEAL_SKILLS; k++) {
    if (*(const s8 *)(save + k) > 0) save[k] = 0;
  }
  for (u32 k = 0; k < CHEF_COUNT; k++) save[SAVE_MEAL_SKILLS + k] = save[SAVE_PARTY_MEAL_SKILLS + k] = 0;
  save[SAVE_EATEN] = 0;
}

/* The sealed pact, every quest frame. */
static void keep(u8 *q) {
  infest_frame(q);
  instinct_frame(q);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!rf_in_ram_words(hunter)) return;
  if (meal_due) lose_meal(hunter);
  dry_hunter = dry ? hunter : 0;
  glass_hunter = jackpot == GLASS ? hunter : 0;
  if (frail) {
    clamp(hunter, UNIT_HP_MAX, 50);
    clamp(hunter, UNIT_HP, 50);
    clamp(hunter, UNIT_HP_RED, 50);
  }
  if (jammed) jam_frame(hunter);
  if (no_shots && save && !q[HUD_QUEST + QUEST_STATE]) no_shots_frame(hunter);
  if (hunter_seen) hunter_seen--;
  if (blade_due & BIT(0)) blade_penalty(hunter, DULL);
  if (blade_due & BIT(1)) blade_penalty(hunter, BRITTLE);
  blade_due = 0;
  /*
   * Brittle blade: what the hits took since last frame, taken again (a
   * whetstone's sharpening, and the cart's refill, aren't). Then the cap:
   * the bar ends at it, so a whetstone sharpens up to it and no further.
   */
  s16 *edge = (s16 *)(hunter + HUNTER_SHARPNESS);
  if (brittle && *edge < edge_seen) {
    const s32 v = 2 * *edge - edge_seen;
    *edge = (s16)(v > 0 ? v : 0);
  }
  if (edge_capped) {
    clamp(hunter, HUNTER_SHARPNESS_MAX, edge_cap);
    clamp(hunter, HUNTER_SHARPNESS, edge_cap);
  }
  edge_seen = *edge;
  if (cursed) curse_frame(q, hunter);
  if (thirst) thirst_frame(q, hunter);
  const int under_way = !q[HUD_QUEST + QUEST_STATE];
  if (souled && under_way) soul_frame(hunter);
  else if (souled) soul_over(hunter);
  if (under_way) see_reward(*(s32 *)(q + HUD_QUEST + QUEST_REWARD));
  if (!jackpot) return;
  if (jackpot == GLASS) {
    clamp(hunter, UNIT_HP_MAX, 1);
    clamp(hunter, UNIT_HP, 1);
    clamp(hunter, UNIT_HP_RED, 1);
  }
  if (jackpot == BLEEDING && under_way) {
    /* Down to 1, never to a faint: and wounds don't heal by themselves (no red health). */
    s16 *hp = (s16 *)(hunter + UNIT_HP);
    if (++bleed >= BLEED_FRAMES) {
      bleed = 0;
      if (*hp > 1) --*hp;
    }
    clamp(hunter, UNIT_HP_RED, *hp);
  }
  if (jackpot == BRAWL && under_way) brawl_frame(hunter);
  /*
   * A faint (health at 0) while the quest is under way loses the jackpot,
   * whether or not one cart fails the quest. Once the quest is completed, a
   * faint costs nothing.
   */
  const int out = *(s16 *)(hunter + UNIT_HP) <= 0;
  if (under_way && out && !down) {
    /* Second Wind: the first faint costs the speed bonus, not the jackpot. */
    if (HAS(RF_PACT_WIND) && !jackpot_lost && !winded) winded = 1;
    else lose_jackpot(q, RF_JACKPOT_LOST_FAINT);
  }
  down = (u8)out;
  /*
   * The quest ended (completed, or timed out with no time left): the speed
   * bonus, its zenny again times the share of the time that's left.
   */
  if (!under_way && !jackpot_timed) {
    jackpot_timed = 1;
    const s32 t = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
    if (jackpot_lost || winded || t <= 0 || jackpot_time <= 0) return;
    const u32 share = (u32)(t < jackpot_time ? t : jackpot_time) * 100u / (u32)jackpot_time;
    u32 extra = jackpot_zenny / 100 * share;
    s32 *reward = (s32 *)(q + HUD_QUEST + QUEST_REWARD);
    if (*reward < 0) return;
    if ((u32)*reward + extra > ZENNY_MAX) extra = (u32)*reward < ZENNY_MAX ? ZENNY_MAX - (u32)*reward : 0;
    *reward += (s32)extra;
  }
}
