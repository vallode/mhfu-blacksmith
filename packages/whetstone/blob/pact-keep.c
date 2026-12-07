/*
 * Sealing and keeping the pact (included by pact.c): the pouch and gathering
 * pacts, the blade pacts, sealing, the rewards paid at the end, and the
 * penalties held every quest frame.
 */
/* One pouch slot into the item box: onto stacks of it first, then a free slot; what doesn't fit stays. */
static void stash(u16 *slot) {
  u16 *box = (u16 *)(save + SAVE_BOX);
  for (u32 pass = 0; pass < 2; pass++) {
    for (u32 s = 0; s < BOX_SLOTS && slot[1]; s++) {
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
 * Lost pouch: everything in it goes to the item box, as if left at home,
 * from the save's pouch, the hunter's copy, which the game uses in the
 * quest, and the HUD's, where it holds the same; what doesn't fit stays in
 * all three. Only where the hunter's copy is found (new_quest).
 */
static void lose_pouch(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter); /* there: seal() checked */
  /* The HUD's copy is found only on EU: trusted where enough slots match that it isn't chance. */
  u16 *bar = (u16 *)(q + HUD_POUCH);
  if (pouch_items() < BAR_MATCH || !same_pouch(bar)) bar = 0;
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!pouch[k] || !pouch[k + 1]) pouch[k] = pouch[k + 1] = 0;
    else stash(pouch + k);
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
  }
}

/* How many of `item` the pouch `p` holds. */
static u32 held_in(const u16 *p, u32 item) {
  u32 n = 0;
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) n += p[k] == item ? p[k + 1] : 0;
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
 * Dry: Potions of every kind, Herbs and Lifepowder. At the seal they go to
 * the item box as Lost pouch's do; what the box has no room for stays, as
 * much as there was in that slot (dry_keep), and no more. After it, whatever
 * the hunter picks up or is handed from the supply box is gone as soon as
 * it's in the pouch, with a notice.
 */
static const u16 healing[] = {7, 8, 31, 32, 37, 163, 870};
static int is_healing(u32 item) {
  for (u32 k = 0; k < sizeof healing / sizeof healing[0]; k++) {
    if (healing[k] == item) return 1;
  }
  return 0;
}
static u16 dry_last; /* the item the sweep last deleted this frame, for the notice */
/* The pouch `p`'s healing items beyond what stayed at the seal, gone. */
static void dry_slots(u16 *p) {
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_healing(p[k])) continue;
    if (p[k] == dry_keep[k] && dry_keep[k + 1]) {
      if (p[k + 1] <= dry_keep[k + 1]) continue;
      dry_last = p[k];
      p[k + 1] = dry_keep[k + 1];
      continue;
    }
    dry_last = p[k];
    p[k] = p[k + 1] = 0;
  }
}
static void dry_seal(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter); /* there: seal() checked */
  u16 *bar = (u16 *)(q + HUD_POUCH);
  dry_bar = pouch_items() >= BAR_MATCH && same_pouch(bar);
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_healing(pouch[k])) continue;
    if (pouch[k + 1]) stash(pouch + k);
    else pouch[k] = 0;
    dry_keep[k] = pouch[k], dry_keep[k + 1] = pouch[k + 1];
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (dry_bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
  }
}
static void dry_frame(u8 *q, u8 *hunter) {
  dry_last = 0;
  dry_slots((u16 *)(save + SAVE_POUCH));
  dry_slots((u16 *)(hunter + HUNTER_POUCH));
  if (dry_bar) dry_slots((u16 *)(q + HUD_POUCH));
  if (dry_last) toast(TOAST_DRY, dry_last, 60);
}

/* Whether the pouch, or the quest's supply box, has a healing item (Dry's cost). */
static int has_healing(u8 *header) {
  const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (pouch[k + 1] && is_healing(pouch[k])) return 1;
  }
  u16 *sup = supplies(header);
  for (u32 k = 0; sup && k < MAX_SUPPLIES && sup[0]; k++, sup += 2) {
    if (is_healing(sup[0])) return 1;
  }
  return 0;
}

/*
 * One of the pouch's slot `s` gone: from the save's pouch, the hunter's
 * copy where it holds the same item, and the item bar's where it holds the
 * same slot (as lose_pouch).
 */
static void take_one(u8 *q, u8 *hunter, u32 s) {
  u16 *pouch = (u16 *)(save + SAVE_POUCH) + s * 2, *bar = (u16 *)(q + HUD_POUCH) + s * 2;
  u16 *live = hunter ? (u16 *)(hunter + HUNTER_POUCH) + s * 2 : 0;
  const u16 item = pouch[0], n = pouch[1];
  if (!item || !n) return;
  u16 *copies[3] = {pouch, live, bar[0] == item && bar[1] == n ? bar : 0};
  for (u32 c = 0; c < 3; c++) {
    u16 *at = copies[c];
    if (!at || at[0] != item || !at[1]) continue;
    if (!--at[1]) at[0] = 0;
  }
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

/*
 * The quest ended (completed, or time over), short of the quota: no pay.
 * Neither the quest's zenny nor any pact's reward, and no marks.
 */
static void judge_quota(u8 *q) {
  quota_judged = 1;
  if (gathers >= quota) return;
  *(s32 *)(q + Q_REWARD) = 0;
  *(s32 *)(q + Q_PENALTY) = 0;
  paying = 0;
  sealed = 0;
  jackpot_lost = 1;
  toast(TOAST_MISSED, 0, 0xff);
}

/*
 * Butterfingers: a hit (health down FUMBLE_HIT or more in a frame) drops a
 * find: the delivery's item where there's more of it than at the seal, else
 * one of the others gathered here that there's more of.
 */
static void fumbles(u8 *q, u8 *hunter) {
  const s16 hp = *(s16 *)(hunter + HP);
  if (fumble_wait) fumble_wait--;
  const int hit = hp_seen >= 0 && hp_seen - hp >= FUMBLE_HIT;
  hp_seen = hp;
  if (!hit || fumble_wait) return;
  u8 *header = header_of(q);
  const u32 target = header ? *(u16 *)(header + H_TARGET_ID) : 0;
  const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
  u32 pick = POUCH_SLOTS, n = 0;
  for (u32 k = 0; k < POUCH_SLOTS; k++) {
    const u32 item = pouch[k * 2];
    if (!item || !pouch[k * 2 + 1] || !is_gathered(item)) continue;
    if (held_in(pouch, item) <= held_in(sealed_pouch, item)) continue;
    if (item == target) {
      pick = k;
      break;
    }
    if (!random(++n)) pick = k;
  }
  if (pick == POUCH_SLOTS) return;
  fumble_wait = FUMBLE_WAIT;
  toast(TOAST_DROPPED, pouch[pick * 2], 60);
  take_one(q, hunter, pick);
}

/*
 * No combines: the START menu's Combine (entry 1 of the quest menu, the only
 * way to combine in a quest) is sent back to the list as it opens.
 */
#define SOUND_REFUSED 21
static void sound(u32 id);
#define MENU_OPEN 0x52d
#define MENU_STATE 0x57c
#define MENU_CURSOR 0x57d
#define MENU_COMBINE 1
static void refuse_combine(u8 *q) {
  if (!q[MENU_OPEN] || q[MENU_STATE] != 1 || q[MENU_CURSOR] != MENU_COMBINE) return;
  q[MENU_STATE] = 0;
  sound(SOUND_REFUSED);
}

static void watch_items(u8 *q, u8 *hunter);

/* The gathering pacts and the item pacts, every quest frame once the others have had their say (Glass's and Frail's caps). */
static void keep_gathering(u8 *q) {
  if (no_combine) refuse_combine(q);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!valid(hunter)) hunter = 0;
  const int under_way = !q[Q_STATE];
  const u32 took = under_way ? see_points() : 0;
  if (quota_on && under_way) count_gathers(took);
  if (quota_on && !under_way && !quota_judged) judge_quota(q);
  if (!save || !hunter || !under_way) return;
  if (fumble) fumbles(q, hunter);
  if (no_flash || no_traps) watch_items(q, hunter);
}

/* Sharpness held at the top of the colour under `below` (Dull and Broken blade). */
static void cap_edge(u8 *hunter, u32 below) {
  if (!blade(hunter) || !below) return;
  edge_cap = top_below(hunter, below);
  edge_capped = 1;
}

/*
 * The gunner pacts. A bowgun's shots are items in the pouch (SHOT_ITEM on),
 * read from the hunter's copy of it (HUNTER_POUCH), and its clip is the
 * hunter's CLIP, which the game sets from the weapon's shot table whenever
 * the shot changes or the gun reloads.
 */

/* The HUD's copy of the pouch where it holds what the save's does (Lost pouch's rule), else 0. */
static u16 *bar_copy(u8 *q) {
  u16 *bar = (u16 *)(q + HUD_POUCH);
  return pouch_items() >= BAR_MATCH && same_pouch(bar) ? bar : 0;
}

/*
 * Light pack: each stack of shots keeps its upper half; the lower half goes
 * to the item box (what the box has no room for stays). The save's pouch,
 * the hunter's copy and the HUD's all hold the result.
 */
static void light_pack(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter); /* there: seal() checked */
  u16 *bar = bar_copy(q);
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_shot(pouch[k]) || pouch[k + 1] < 2) continue;
    const u16 half = (u16)(pouch[k + 1] / 2);
    u16 away[2] = {pouch[k], half};
    stash(away);
    pouch[k + 1] = (u16)(pouch[k + 1] - (half - away[1]));
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
  }
}

/* The pouch `p`'s Crag and Clust S, gone. */
static void drop_spread(u16 *p) {
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (is_crag_clust(p[k])) p[k] = p[k + 1] = 0;
  }
}

/* No rapid fire, Crag or Clust: the weapon's rapid fire off, and those shots to the item box. */
static void no_shots_seal(u8 *q, u8 *hunter) {
  u16 *live = live_pouch(hunter);
  u16 *bar = bar_copy(q);
  shots_bar = bar != 0;
  u16 *pouch = (u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!is_crag_clust(pouch[k])) continue;
    if (pouch[k + 1]) stash(pouch + k);
    else pouch[k] = 0;
    live[k] = pouch[k], live[k + 1] = pouch[k + 1];
    if (bar) bar[k] = pouch[k], bar[k + 1] = pouch[k + 1];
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
static void no_shots_frame(u8 *q, u8 *hunter) {
  if (!bowgun(hunter)) return;
  drop_spread((u16 *)(save + SAVE_POUCH));
  drop_spread((u16 *)(hunter + HUNTER_POUCH));
  if (shots_bar) drop_spread((u16 *)(q + HUD_POUCH));
  if (hunter[SHOT] >= CRAG_FIRST && hunter[SHOT] <= CLUST_LAST) {
    hunter[LOADED] = 0;
    *(s16 *)(hunter + RESERVE) = 0;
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
  if (hunter[LOADED] > hunter[CLIP]) hunter[LOADED] = hunter[CLIP];
}

/* A blade pact's penalty, on a hunter that can be read. */
static void blade_penalty(u8 *hunter, u32 p) {
  if (!blade(hunter)) return;
  if (p == DULL) cap_edge(hunter, colour(hunter, *(s16 *)(hunter + SHARPNESS_MAX)));
  if (p == BROKEN) cap_edge(hunter, 1); /* red */
  if (p == BRITTLE) {
    brittle = 1;
    edge_seen = *(s16 *)(hunter + SHARPNESS);
  }
}

static void seal(u8 *q) {
  state = SEALED;
  if (!taken) return; /* no pact: nothing changes */
  u8 *header = header_of(q);
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!valid(hunter)) hunter = 0;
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
    /* Nor Lost pouch's, where the pouch the game uses isn't the one that was offered for. */
    if ((offer[k].penalty == LOST_POUCH || offer[k].penalty == DRY) && !live_pouch(hunter)) continue;
    /* The gunner pacts on a hunter who isn't a bowgunner: neither. Light pack and No rapid fire need the hunter's pouch. */
    if (offer[k].penalty == LIGHT_PACK || offer[k].penalty == JAMMED || offer[k].penalty == NO_SHOTS) {
      if (hunter && !bowgun(hunter)) continue;
      if (offer[k].penalty != JAMMED && !live_pouch(hunter)) continue;
    }
    /* Nor Break's, where the goal it would take is no longer free. */
    if (offer[k].penalty == BREAK && *(u32 *)(q + Q_GOALS_LEFT + 8)) continue;
    sealed |= (u8)(1u << k);
    list_offer(q, &offer[k]);
    switch (offer[k].penalty) {
    case HP_UP: hp_up = 30; break;
    case HP_UP2: hp_up = 60; break;
    case HP_UP3: hp_up = 100; break;
    case ATK_UP: atk_up = 30; break;
    case ATK_UP2: atk_up = 60; break;
    case ATK_UP3: atk_up = 100; break;
    case HALF_TIME: *(s32 *)(q + Q_TIME) /= 2; break;
    case ONE_CART: one_cart = 1; break;
    case NO_SUPPLIES: {
      if (!header) break;
      /*
       * The supplies go and the key items stay (key_item). The game copies
       * the list into the save's reward box (all 32 slots, EU 0x08851078;
       * the reward roll fills them later) when the quest loads, and the
       * supply box hands out that copy, so it goes too.
       */
      if (save) keep_key_items(header, (u16 *)(save + SAVE_REWARDS), REWARD_SLOTS, 0);
      /* The list ends at an item of 0, whose amount is the quest's ID. */
      u16 *s = supplies(header);
      if (!s) break;
      u16 *end = s;
      for (u32 n = 0; n < MAX_SUPPLIES && end[0]; n++) end += 2;
      if (end[0]) break;
      const u16 id = end[1];
      const u32 kept = keep_key_items(header, s, MAX_SUPPLIES, 1);
      s[kept * 2] = 0;
      s[kept * 2 + 1] = id;
      break;
    }
    case DELIVER_MORE:
      if (header) deliver_more(q, header, 50);
      break;
    case DELIVER_DOUBLE:
      if (header) deliver_more(q, header, 100);
      break;
    case FRAIL: frail = 1; break;
    case HUNTED: hunted = 1; break;
    case UNSEEN: unseen = 1; break;
    case FRENZY: frenzy_needs = 50; frenzy_longer = 150; break;
    case FRENZY2: frenzy_needs = 25; frenzy_longer = 200; break;
    case BREAK:
      for (u32 g = Q_GOALS_LEFT; g <= Q_GOALS_SET; g += Q_GOALS_SET - Q_GOALS_LEFT) {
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
      dry_seal(q, hunter);
      dry = 1;
      break;
    case NO_FLASH: no_flash = 1; break;
    case NO_TRAPS: no_traps = 1; break;
    case NO_COMBINE: no_combine = 1; break;
    case LIGHT_PACK: light_pack(q, hunter); break;
    case JAMMED: jammed = 1; break;
    case NO_SHOTS: no_shots_seal(q, hunter); break;
    case SOLO: bench(); break;
    case GLASS: one_cart = 1; break;
    case EXHAUSTED: {
      if (!hunter) break;
      s16 a = *(s16 *)(hunter + STAMINA), b = *(s16 *)(hunter + STAMINA_MAX);
      weary = (s16)((a > b ? a : b) / 4);
      break;
    }
    case LOST_POUCH:
      lose_pouch(q, hunter);
      if (header && capture_goal(header)) stock = 1;
      break;
    case CAPTURE_ONLY: stock = 1; break;
    case DULL:
    case BROKEN:
    case BRITTLE:
      if (hunter) blade_penalty(hunter, offer[k].penalty);
      else blade_due |= BIT(offer[k].penalty);
      break;
    case WEARY: {
      if (!hunter) break;
      s16 a = *(s16 *)(hunter + STAMINA), b = *(s16 *)(hunter + STAMINA_MAX);
      weary = (s16)((a > b ? a : b) / 2);
      break;
    }
    }
    switch (offer[k].reward) {
    case R_ZENNY: zenny += bonus(q, &offer[k]); break;
    case R_DRAWS: draws += offer[k].value; break;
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
  const s32 reward = *(s32 *)(q + Q_REWARD);
  /* Six digits at most, with the jackpot's and another zenny pact's together. */
  if (reward >= 0 && (u32)reward + zenny > ZENNY_MAX) {
    zenny = (u32)reward < ZENNY_MAX ? ZENNY_MAX - (u32)reward : 0;
  }
  if (zenny && reward > 0) {
    *(s32 *)(q + Q_PENALTY) = (s32)((u32) * (s32 *)(q + Q_PENALTY) * (reward + zenny) / reward);
  }
  *(s32 *)(q + Q_REWARD) = reward + (s32)zenny;
  if (one_cart) *(s32 *)(q + Q_PENALTY) = *(s32 *)(q + Q_REWARD);
  /* More draws from the main reward table (offered only where they fit). */
  u8 *main = draws ? rewards_main : 0;
  if (main) {
    const u32 n = main[TABLE_DRAWS] + draws;
    main[TABLE_DRAWS] = (u8)(n > MAX_DRAWS ? MAX_DRAWS : n);
  }
  jackpot_time = *(s32 *)(q + Q_TIME); /* after Half the time */
  /* What the gathering pacts measure from: the points' counts, the pouch (after Lost pouch). */
  see_points();
  if (save) {
    const u16 *pouch = (const u16 *)(save + SAVE_POUCH);
    for (u32 k = 0; k < POUCH_SLOTS * 2; k++) sealed_pouch[k] = pouch[k];
  }
  if (header) list_in_text(header);
  /* The quest file changed: have the loader read it again next time. */
  if (header || main) *(u16 *)(q + Q_LAST_FILE) = 0xffff;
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

/* The completed quest's rewards are in the box: add the pact's. */
static void rewards(u8 *arg) {
  (void)arg;
  if (state != SEALED) return;
  if (!counted) count_kept();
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
        break;
      }
    } else {
      const u32 s = free_slot();
      if (s == NO_SLOT) continue;
      u8 *box = save + SAVE_EQUIPMENT + s * EQUIPMENT_SLOT;
      for (u32 b = 0; b < EQUIPMENT_SLOT; b++) box[b] = 0;
      box[0] = 1;
      box[1] = e->type;
      box[2] = (u8)e->id;
      box[3] = (u8)(e->id >> 8);
    }
  }
  paying = 0;
}

/*
 * The jackpot is lost: its item isn't paid and its zenny comes off the
 * reward, and off the faint's penalty, so One cart's stays the whole reward.
 */
static void lose_jackpot(u8 *q) {
  if (!jackpot || jackpot_lost) return;
  jackpot_lost = 1;
  for (u32 k = 0; k < OFFERS; k++) {
    if (offer[k].reward == R_JACKPOT) paying &= (u8) ~(1u << k);
  }
  s32 *reward = (s32 *)(q + Q_REWARD), *penalty = (s32 *)(q + Q_PENALTY);
  *reward = *reward > (s32)jackpot_zenny ? *reward - (s32)jackpot_zenny : 0;
  *penalty = *penalty > (s32)jackpot_zenny ? *penalty - (s32)jackpot_zenny : 0;
}

static void clamp(u8 *e, u32 field, s16 cap) {
  if (*(s16 *)(e + field) > cap) *(s16 *)(e + field) = cap;
}

/* The sealed pact, every quest frame. */
static void keep(u8 *q) {
  u8 *hunter = *(u8 **)(q + HUD_HUNTER);
  if (!valid(hunter)) return;
  if (frail) {
    clamp(hunter, HP_MAX, 50);
    clamp(hunter, HP, 50);
    clamp(hunter, HP_RED, 50);
  }
  if (dry && save && !q[Q_STATE]) dry_frame(q, hunter);
  if (jammed) jam_frame(hunter);
  if (no_shots && save && !q[Q_STATE]) no_shots_frame(q, hunter);
  if (weary) {
    clamp(hunter, STAMINA_MAX, weary);
    clamp(hunter, STAMINA, weary);
  }
  for (u32 p = 0; blade_due; p++) {
    if (blade_due & BIT(p)) blade_penalty(hunter, p);
    blade_due &= ~BIT(p);
  }
  /*
   * Brittle blade: what the hits took since last frame, taken again (a
   * whetstone's sharpening, and the cart's refill, aren't). Then the cap:
   * the bar ends at it, so a whetstone sharpens up to it and no further.
   */
  s16 *edge = (s16 *)(hunter + SHARPNESS);
  if (brittle && *edge < edge_seen) {
    const s32 v = 2 * *edge - edge_seen;
    *edge = (s16)(v > 0 ? v : 0);
  }
  if (edge_capped) {
    clamp(hunter, SHARPNESS_MAX, edge_cap);
    clamp(hunter, SHARPNESS, edge_cap);
  }
  edge_seen = *edge;
  if (!jackpot) return;
  const int under_way = !q[Q_STATE];
  if (jackpot == GLASS) {
    clamp(hunter, HP_MAX, 1);
    clamp(hunter, HP, 1);
    clamp(hunter, HP_RED, 1);
  }
  if (jackpot == BLEEDING && under_way) {
    /* Down to 1, never to a faint: and wounds don't heal by themselves (no red health). */
    s16 *hp = (s16 *)(hunter + HP);
    if (++bleed >= BLEED_FRAMES) {
      bleed = 0;
      if (*hp > 1) --*hp;
    }
    clamp(hunter, HP_RED, *hp);
  }
  /*
   * A faint (health at 0) while the quest is under way loses the jackpot,
   * whether or not one cart fails the quest. Once the quest is completed, a
   * faint costs nothing.
   */
  const int out = *(s16 *)(hunter + HP) <= 0;
  if (under_way && out && !down) {
    /* Second Wind: the first faint costs the speed bonus, not the jackpot. */
    if (HAS(RF_PACT_WIND) && !winded) winded = 1;
    else lose_jackpot(q);
  }
  down = (u8)out;
  /*
   * The quest ended (completed, or timed out with no time left): the speed
   * bonus, its zenny again times the share of the time that's left.
   */
  if (!under_way && !jackpot_timed) {
    jackpot_timed = 1;
    const s32 t = *(s32 *)(q + Q_TIME);
    if (jackpot_lost || winded || t <= 0 || jackpot_time <= 0) return;
    const u32 share = (u32)(t < jackpot_time ? t : jackpot_time) * 100u / (u32)jackpot_time;
    u32 extra = jackpot_zenny / 100 * share;
    s32 *reward = (s32 *)(q + Q_REWARD);
    if (*reward < 0) return;
    if ((u32)*reward + extra > ZENNY_MAX) extra = (u32)*reward < ZENNY_MAX ? ZENNY_MAX - (u32)*reward : 0;
    *reward += (s32)extra;
  }
}
