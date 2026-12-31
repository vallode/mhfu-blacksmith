/*
 * Reading the quest (included by pact.c): the loaded quest file, its supplies,
 * monsters and rewards, the hunter's pouch and blade, and the items a quest
 * ties its rewards to.
 */
/* The loaded quest file, if it's there. */
/* An offset into the loaded quest file. */
static int in_file(u32 off) { return off >= 0x80 && off < QUEST_BYTES; }

static u8 *header_of(u8 *q) {
  u8 *header = *(u8 **)(q + HUD_QUEST + QUEST_HEADER);
  return rf_in_ram_words(header) ? header : 0;
}

/* The supply box's list: { u16 item, u16 amount } up to an item of 0. */
#define MAX_SUPPLIES 64
static u16 *supplies(u8 *header) {
  const u32 at = *(u32 *)(header + QFILE_SUPPLIES);
  return at >= 0x80 && at < 0x10000 && !(at & 3) ? (u16 *)(header + at) : 0;
}

static int in_supplies(u8 *header, u32 item) {
  u16 *s = supplies(header);
  for (u32 k = 0; s && k < MAX_SUPPLIES && s[0]; k++, s += 2) {
    if (s[0] == item) return 1;
  }
  return 0;
}

/* Whether the quest has a large monster: its tables (16 bytes, until a u16 0) list them. */
static int has_large(u8 *header) {
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  for (u32 i = 0; i < n; i++) {
    const u8 *m = r[i];
    if (*(const u16 *)m) return 1;
  }
  return 0;
}

/* The quest's main reward table, if it has one. */
static u8 *main_table(u8 *q) {
  u8 *t = *(u8 **)(q + HUD_QUEST + QUEST_REWARDS);
  if (!rf_in_ram(t) || ((u32)t & 1)) return 0;
  for (u32 k = 0; k < MAX_TABLES && *(u16 *)t != 0xffff; k++, t += REWARDS_BYTES) {
    if (*(u16 *)t == REWARDS_MAIN) return t;
  }
  return 0;
}

/* rf_pact_capturable: 12 bytes of bits by emID: can be captured, then a pitfall trap works, then a shock trap. */
static int capturable(u32 em) { return em < 96 && (rf_pact_capturable[em >> 3] >> (em & 7)) & 1; }
static int trap_works(u32 em, u32 kind) { return em < 96 && (rf_pact_capturable[12 * (kind + 1) + (em >> 3)] >> (em & 7)) & 1; }

/* Whether a goal asks for a capture: a kill fails the quest. */
static int capture_goal(u8 *header) {
  for (u32 k = 0; k < GOALS; k++) {
    if (*(u32 *)(header + QFILE_GOAL + k * 8) & GOAL_CAPTURE) return 1;
  }
  return 0;
}

/* The monster the file's goal `k` is to hunt or slay, or 0. */
static u32 goal_em(u8 *header, u32 k) {
  const u8 *g = header + QFILE_GOAL + k * 8;
  return (*(const u32 *)g & 3) == GOAL_HUNT ? *(const u16 *)(g + 4) : 0;
}

/*
 * Whether the quest's goals hunt a large monster, and every large monster
 * they name can be captured: Capture or nothing's kills are of those alone,
 * so a quest with none would pay it for nothing.
 */
static int targets_capturable(u8 *header) {
  int any = 0;
  for (u32 k = 0; k < GOALS; k++) {
    const u32 em = goal_em(header, k);
    if (!em || !rf_em_is_large(rf_em_chunks, em)) continue;
    if (!capturable(em)) return 0;
    any = 1;
  }
  return any;
}

/* How many of `em` the file's goals hunt. */
static u32 goal_count(u8 *header, u32 em) {
  u32 n = 0;
  for (u32 k = 0; k < GOALS; k++) {
    const s32 count = *(const s16 *)(header + QFILE_GOAL + k * 8 + 6);
    if (goal_em(header, k) == em && count > 0) n += (u32)count;
  }
  return n;
}

/*
 * What a capture needs in the supply box, which a pouch lost or a supply box
 * taken away must not cost: a trap that works for each of the quest's large
 * monsters (the box's own, as a capture quest gives) and tranquilizer bombs.
 *
 * It goes in slots the box has empty, from the last back, and nowhere else
 * (but for an emergency's, stock_second).
 * The party shares which slots were taken, by number alone (save +0x410), so
 * what's in a slot has to be the same in every game: one that seals late, as
 * a hunter gets back in, sees slots taken that weren't at the party's seal,
 * and one whose hunter the pact spares adds nothing. And a slot is taken
 * once, whatever it held past what the hunter carries (EU 0x08847B74), or
 * not at all where it holds more than fits beside the pouch's (0x088479D4):
 * a trap, carried one of a kind, has its own, and bombs come a few in each.
 */
#define PRTBL_SHOCK_TRAP 868
#define SPLY_PITFALL_TRAP 871
#define TRANQ_BOMB 74
#define TRANQ_PER_MONSTER 2
#define TRANQ_PER_SLOT 4 /* 8 are carried */
#define CAPTURES_MAX 20 /* of a species, stocked for: the monster manager's slots, which a Server Quest's swarm can fill */

/* Puts `amount` of `item` in the supply copy's last empty slot, if there is one. */
static void add_supply(u32 item, u32 amount) {
  u16 *box = (u16 *)(save + SAVE_REWARDS);
  for (u32 s = REWARD_SLOTS; s--;) {
    if (box[s * 2]) continue;
    box[s * 2] = (u16)item;
    box[s * 2 + 1] = (u16)amount;
    return;
  }
}

/* What captures need: monsters only a pitfall works on, only a shock trap, or either; and the bombs. */
struct captures {
  u32 traps[2], either, bombs;
};

static void want_captures(struct captures *w, u32 em, u32 count) {
  if (count > CAPTURES_MAX) count = CAPTURES_MAX;
  w->bombs += TRANQ_PER_MONSTER * count;
  if (trap_works(em, 0) && trap_works(em, 1)) w->either += count;
  else if (trap_works(em, 0)) w->traps[0] += count;
  else if (trap_works(em, 1)) w->traps[1] += count;
}

static void stock(const struct captures *w) {
  u32 traps[2] = {w->traps[0], w->traps[1]}, either = w->either, bombs = w->bombs;
  /* Neither works on a monster the table doesn't know: both. */
  if (!traps[0] && !traps[1] && !either) either = 1;
  /* The kind some monster can't do without goes in first; where both work, the kind there are fewer of, and one of each at least. */
  const u32 first = !traps[0] && traps[1];
  for (u32 j = 0; j < either; j++) traps[traps[1] < traps[0]]++;
  for (u32 k = 0; either && k < 2; k++) {
    if (!traps[k]) traps[k] = 1;
  }
  /* The box's own bombs count. */
  const u16 *box = (const u16 *)(save + SAVE_REWARDS);
  for (u32 s = 0; s < REWARD_SLOTS; s++) {
    if (box[s * 2] == TRANQ_BOMB) bombs -= box[s * 2 + 1] < bombs ? box[s * 2 + 1] : bombs;
  }
  /* In turn, so that a box with few slots left has some of each. */
  while (bombs || traps[0] || traps[1]) {
    for (u32 j = 0; j < 2; j++) {
      const u32 k = j ^ first;
      if (traps[k]) traps[k]--, add_supply(k ? PRTBL_SHOCK_TRAP : SPLY_PITFALL_TRAP, 1);
      if (j || !bombs) continue;
      const u32 some = bombs < TRANQ_PER_SLOT ? bombs : TRANQ_PER_SLOT;
      add_supply(TRANQ_BOMB, some);
      bombs -= some;
    }
  }
}

static int key_item(u8 *header, u32 item);

/*
 * An emergency's second hunt, which is offline only: nobody else's game goes
 * by the slots, so what was taken and the first hunt's traps make way, then
 * from the last back what the box has another of (most are there four times,
 * once a hunter), until `count` traps and the bombs fit. The box opens too:
 * most of these quests' supplies come late, and nothing can be taken before.
 */
static void stock_second(u8 *q, u8 *header, u32 em, u32 count) {
  struct captures w = {{0, 0}, 0, 0};
  if (!save || !header) return;
  u32 *box = (u32 *)(save + SAVE_REWARDS), *gone = (u32 *)(save + SAVE_SUPPLIES); /* box: u16 item, u16 amount */
  u32 empty = 0;
  for (u32 s = 0; s < REWARD_SLOTS; s++) {
    const u32 item = box[s] & 0xffff;
    if ((gone[s >> 5] >> (s & 31) & 1) || item == SPLY_PITFALL_TRAP || item == PRTBL_SHOCK_TRAP) box[s] = 0;
    gone[s >> 5] &= ~BIT(s & 31);
    if (!(box[s] & 0xffff)) empty++;
  }
  if (!count) count = 1;
  /* The bombs' slots, two at most for a pack of four, and one monster's other trap. */
  for (u32 s = REWARD_SLOTS; s-- && empty < count + 2;) {
    const u32 item = box[s] & 0xffff;
    if (!item || item == TRANQ_BOMB || key_item(header, item)) continue;
    u32 k = 0;
    while (k < s && (box[k] & 0xffff) != item) k++;
    if (k < s) box[s] = 0, empty++;
  }
  q[HUD_QUEST + QUEST_LATE] = 0;
  want_captures(&w, em, count);
  stock(&w);
}

static void stock_capture(u8 *header) {
  if (!save) return;
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  struct captures w = {{0, 0}, 0, 0};
  u32 seen[3] = {0, 0, 0};
  for (u32 i = 0; i < n; i++) {
    const u32 em = *(const u16 *)r[i];
    if (!em || em >= 96 || (seen[em >> 5] >> (em & 31) & 1)) continue;
    seen[em >> 5] |= 1u << (em & 31);
    /*
     * A species counts as often as the goals hunt it, however often it's listed. One no goal hunts counts too: Hunt
     * all of the Large Monsters (2126, 60024) has the last for its only goal.
     */
    u32 count = goal_count(header, em);
    if (!count) count = 1;
    if (!i && rf_swarm_extras) count += rf_swarm_extras(); /* a swarm's are the first's species, and not in the file's goals */
    want_captures(&w, em, count);
  }
  if (!w.bombs) return;
  stock(&w);
}

/* The colour `sharpness` is on the hunter's weapon's bar. */
static u32 colour(u8 *hunter, s32 sharpness) {
  return ((u32(*)(u8 *, s32))rf_pact_level_fn[0])(hunter, sharpness) & 0xff;
}

/* Whether the hunter's weapon has sharpness, and the level function was found. */
static int blade(u8 *hunter) { return hunter && rf_pact_level_fn[0] && hunter[HUNTER_WEAPON_KIND] == EQUIPMENT_MELEE; }

/* The most sharpness may be and still be below colour `below`: the top of the colour under it. */
static s16 top_below(u8 *hunter, u32 below) {
  s32 lo = 0, hi = *(s16 *)(hunter + HUNTER_SHARPNESS_MAX);
  if (hi < 0) hi = 0;
  while (lo < hi) { /* colour rises with sharpness; colour(lo) < below */
    const s32 mid = (lo + hi + 1) / 2;
    if (colour(hunter, mid) < below) lo = mid;
    else hi = mid - 1;
  }
  return (s16)lo;
}

/* Whether the quest's large monster tables list `em`. */
static int lists_large(u8 *header, u32 em) {
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  for (u32 i = 0; i < n; i++) {
    const u8 *m = r[i];
    if (*(const u16 *)m == em) return 1;
  }
  return 0;
}

/*
 * The quest map's areas: how many it lists, and its first, the Base Camp.
 * 0 where Hunted's externs weren't found, or the map has no list.
 */
static u32 map_areas(u16 *camp) {
  if ((u32)rf_pact_hunt < 2) return 0;
  return rf_map_stages(rf_quest_map(rf_pact_stage_manager), rf_pact_stage_lists, camp);
}

/* Whether any large monster the quest's tables list is one that can follow: no fortress siege's, nor Yama Tsukami. */
static int has_follower(u8 *header) {
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  for (u32 i = 0; i < n; i++) {
    const u8 *m = r[i];
    const u32 em = *(const u16 *)m;
    if (em && !rf_em_is_siege(em) && em != EM_YAMA_TSUKAMI) return 1;
  }
  return 0;
}

/* The siege maps (header +0x68). */
#define MAP_FORTRESS 1
#define MAP_TOWER_2 14

/*
 * Whether the quest is a siege's: on the Fortress or Tower 2, or a large
 * monster its tables list is Lao-Shan Lung (and Ashen), Shen Gaoren or Yama
 * Tsukami. No time limit pact there (the time is what a siege is against),
 * nor Infested (a siege map has small monsters in one area at most).
 */
static int is_siege(u8 *header) {
  if (header[QFILE_MAP] == MAP_FORTRESS || header[QFILE_MAP] == MAP_TOWER_2) return 1;
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  for (u32 i = 0; i < n; i++) {
    const u32 em = *(const u16 *)r[i];
    if (rf_em_is_siege(em) || em == EM_YAMA_TSUKAMI) return 1;
  }
  return 0;
}

/* Whether any large monster the quest's tables list is of a species that enrages (a rage chunk). */
static int has_enrager(u8 *header) {
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  for (u32 i = 0; i < n; i++) {
    const u8 *m = r[i];
    const u32 em = *(const u16 *)m;
    if (em && *(const u32 *)(rf_em_chunks + em * EM_CHUNK_BYTES + EM_CHUNK_RAGE)) return 1;
  }
  return 0;
}

/*
 * Cloaked's weight on this quest: its hardest large monster's. Easy (1): the
 * dromes, Yian Kut-Ku, Bulldrome, King Shakalaka, Vespoid Queen, Daimyo
 * Hermitaur, Gypceros, Hypnocatrice, Congalala and Blangonga. Hard (3):
 * Rajang (and Furious), Tigrex, Nargacuga, Akantor, Ukanlos, Yian Garuga
 * (and Scarred), Gold Rathian, Silver Rathalos, Black Diablos, White
 * Monoblos and the elder dragons. The rest, 2. By emID, a bit each.
 */
#define CLOAK_EMS 96
#define EM_BIT(em) (1u << ((em) & 31))
static const u32 cloak_easy[CLOAK_EMS / 32] = {
    EM_BIT(6) | EM_BIT(8) | EM_BIT(20) | EM_BIT(27) | EM_BIT(28) | EM_BIT(31),
    EM_BIT(48) | EM_BIT(51) | EM_BIT(52),
    EM_BIT(68) | EM_BIT(77) | EM_BIT(79) | EM_BIT(80) | EM_BIT(82),
};
static const u32 cloak_hard[CLOAK_EMS / 32] = {
    EM_BIT(2) | EM_BIT(7),
    EM_BIT(33) | EM_BIT(36) | EM_BIT(40) | EM_BIT(41) | EM_BIT(42) | EM_BIT(43) | EM_BIT(44) | EM_BIT(50) |
        EM_BIT(53) | EM_BIT(54) | EM_BIT(55) | EM_BIT(58) | EM_BIT(59) | EM_BIT(60),
    EM_BIT(64) | EM_BIT(65) | EM_BIT(71) | EM_BIT(75) | EM_BIT(76) | EM_BIT(78) | EM_BIT(81) | EM_BIT(88) |
        EM_BIT(89),
};
/* A monster's: 1 easy, 3 hard, else 2 (the Added monster's tiers too). */
static u32 tier_of(u32 em) {
  if (em >= CLOAK_EMS) return 2;
  if (cloak_hard[em / 32] & EM_BIT(em)) return 3;
  return cloak_easy[em / 32] & EM_BIT(em) ? 1 : 2;
}
static u32 cloak_weight(u8 *header) {
  const u8 *r[LARGE_MAX];
  const u32 n = large_records(header, r);
  if (!n) return 2;
  u32 weight = 1;
  for (u32 i = 0; i < n; i++) {
    const u32 em = *(const u16 *)r[i];
    if (em && tier_of(em) > weight) weight = tier_of(em);
  }
  return weight;
}

/*
 * Whether the quest is to slay small monsters: something none of its large
 * monsters is, by its goals (QFILE_GOAL). H_TRIGGERS won't do: many of these
 * leave it empty, and the Vespoid Queen's quests have her Vespoids there.
 */
static int slays_small(u8 *header) {
  if (header[QFILE_TYPE] != SLAY || !goal_em(header, 0)) return 0;
  for (u32 k = 0; k < GOALS; k++) {
    const u32 em = goal_em(header, k);
    if (em && lists_large(header, em)) return 0;
  }
  return 1;
}
/*
 * Whether the quest can be won without a large monster: a delivery (but one
 * time over wins can't be failed by it), or a slaying of small monsters.
 */
static int sneakable(u8 *header, needs_t kinds) {
  return header[QFILE_TYPE] == DELIVERY ? (kinds & NEEDS_DELIVERY) != 0 : slays_small(header);
}
/*
 * The supply box's key items, which No supply box leaves: the items the
 * quest's goals ask for, the Paw Passes, and the siege weapons' shot.
 */
#define PAW_PASS 927
#define LIMITED_PAW_PASS 928
#define BALLISTA_S 873
#define CANNON_S 874
static int paw_pass(u32 item) { return item == PAW_PASS || item == LIMITED_PAW_PASS; }
/* Whether the quest's first goal is a Paw Pass's delivery: time over wins it, as on the gathering and horde quests. */
static int pass_goal(u8 *header) {
  return (*(u32 *)(header + QFILE_GOAL) & 3) == GOAL_DELIVERY_FILE && paw_pass(*(u16 *)(header + QFILE_TARGET));
}
static int key_item(u8 *header, u32 item) {
  if (item == PAW_PASS || item == LIMITED_PAW_PASS || item == BALLISTA_S || item == CANNON_S) return 1;
  for (u32 k = 0; k < GOALS; k++) {
    const u8 *g = header + QFILE_GOAL + k * 8;
    if ((*(const u32 *)g & 3) == GOAL_DELIVERY_FILE && *(const u16 *)(g + 4) == item) return 1;
  }
  return 0;
}

/*
 * Whether the supply box has something No supply box would take. Not where
 * the game hands out supplies later (SupplyCond) and the box has key items:
 * keeping them moves them up the list, and which part of it comes later
 * isn't known.
 */
static int has_supplies(u8 *header) {
  u16 *s = supplies(header);
  int take = 0, keep = 0;
  for (u32 k = 0; s && k < MAX_SUPPLIES && s[0]; k++, s += 2) {
    if (key_item(header, s[0])) keep = 1;
    else take = 1;
  }
  return take && !(keep && header[H_SUPPLY_COND]);
}

/*
 * The supply box's slots `{ item, amount }` up to `slots` (or, with
 * `to_end`, an item of 0), keeping key items in order at the front and
 * emptying the rest; returns how many were kept.
 */
static u32 filter_box(u8 *header, u16 *s, u32 slots, int to_end) {
  u32 kept = 0, k = 0;
  for (; k < slots && (!to_end || s[k * 2]); k++) {
    if (!s[k * 2]) continue;
    if (!key_item(header, s[k * 2])) continue;
    s[kept * 2] = s[k * 2];
    s[kept * 2 + 1] = s[k * 2 + 1];
    kept++;
  }
  for (u32 j = kept; j < k; j++) s[j * 2] = s[j * 2 + 1] = 0;
  return kept;
}

/* Strip the supply box's copy in the save and the quest's own list (preserving its end marker). */
static void strip_supplies(u8 *header) {
  if (!header) return;
  if (save) filter_box(header, (u16 *)(save + SAVE_REWARDS), REWARD_SLOTS, 0);
  /* The list ends at an item of 0, whose amount is the quest's ID. */
  u16 *s = supplies(header);
  if (!s) return;
  u16 *end = s;
  for (u32 n = 0; n < MAX_SUPPLIES && end[0]; n++) end += 2;
  if (end[0]) return;
  const u16 id = end[1];
  const u32 kept = filter_box(header, s, MAX_SUPPLIES, 1);
  s[kept * 2] = 0;
  s[kept * 2 + 1] = id;
}

/* Whether the pouch at `at` (u16-aligned) holds what the save's does. */
static int same_pouch(const u16 *at) {
  const u16 *b = (const u16 *)(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS * 2; k++) {
    if (at[k] != b[k]) return 0;
  }
  return 1;
}
/* The pouch the game uses in the quest (W): its slots are pouch_slots(). */
static u16 *live_pouch(void) {
  u16 *w = rf_pouch_live ? rf_pouch_live() : 0;
  return w ? w : (u16 *)(save + SAVE_LIVE_POUCH);
}
/*
 * Whether the save's pouch, the hunter's copy and the live pouch still hold
 * the same, and the slots past 24 what they left with: nothing used or found
 * since departure. What moves the pouch's items to the box works from the
 * save's, and writes all three.
 */
static int pouches_agree(u8 *hunter) {
  return save && hunter && same_pouch((const u16 *)(hunter + HUNTER_POUCH)) && same_pouch(live_pouch()) &&
         (!rf_pouch_unchanged || rf_pouch_unchanged());
}

static u32 held_in(const u16 *p, u32 slots, u32 item);

/* Flash bombs (and the supply box's), and traps (pitfall, shock, and theirs). */
static const u16 flash_items[] = {65, 869};
static const u16 trap_items[] = {78, 79, 868, 871};

static u32 pouch_slots(void);

/* How many of `items` the live pouch holds. */
static u32 held_of(const u16 *items, u32 n) {
  u32 total = 0;
  for (u32 i = 0; i < n; i++) total += held_in(live_pouch(), pouch_slots(), items[i]);
  return total;
}

static int is_shot(u32 item) { return item >= SHOT_ITEM && item < SHOT_ITEM + SHOT_ITEMS; }
static int is_crag_clust(u32 item) { return item >= SHOT_ITEM + CRAG_FIRST && item <= SHOT_ITEM + CLUST_LAST; }
static int bowgun(u8 *hunter) { return hunter && hunter[HUNTER_WEAPON_KIND] == BOWGUN; }
/*
 * Lost pouch leaves a bowgunner's shots in the pouch, which a gun can't hunt
 * without (a bow fires without its coatings): set with the offers, from the
 * hunter they were made for, for its card; the seal reads the hunter's
 * weapon again and goes by that (seal).
 */
static u8 keeps_shots;
/* What a bowgunner must lose besides shots for Lost pouch to cost them a jackpot's worth: stacks. */
#define LOST_GUN_STACKS 3
static u16 *pouch_extra(void);
/*
 * Whether the item box takes some of a stack of `item`, as stash() would put
 * it: onto a stack of it with room, else into a free slot, `free` of which
 * are left (one used up here).
 */
static int box_takes(u32 item, u32 *free) {
  const u16 *box = (const u16 *)(save + SAVE_ITEM_BOX);
  for (u32 s = 0; s < ITEM_BOX_SLOTS; s++) {
    if (box[s * 2] == item && box[s * 2 + 1] < STACK) return 1;
  }
  if (!*free) return 0;
  --*free;
  return 1;
}
/* Whether Lost pouch takes the stack at `slot`: a bowgunner's shots stay, and so does what the box can't take. */
static int losable(const u16 *slot, u32 *free) {
  return slot[0] && slot[1] && !(keeps_shots && is_shot(slot[0])) && box_takes(slot[0], free);
}
/* The stacks Lost pouch would take; past slot 24 too, where the live pouch has more. */
static u32 losable_items(void) {
  const u16 *box = (const u16 *)(save + SAVE_ITEM_BOX);
  u32 free = 0;
  for (u32 s = 0; s < ITEM_BOX_SLOTS; s++) free += !box[s * 2];
  const u16 *p = (const u16 *)(save + SAVE_POUCH);
  u32 n = 0;
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) n += losable(p + k, &free);
  const u16 *w = pouch_extra();
  if (w) {
    for (u32 k = POUCH_SLOTS * 2; k < pouch_slots() * 2; k += 2) n += losable(w + k, &free);
  }
  return n;
}
/* Whether Lost pouch would cost this hunter enough: a stack, or LOST_GUN_STACKS for a bowgunner. */
static int lost_pouch_fits(void) { return losable_items() >= (keeps_shots ? LOST_GUN_STACKS : 1); }

/* Cursed (its skills are `curses` in pact.c): the window's draw, and what the seal wrote. */
static u8 curse = NO_CURSE; /* the window's curse (one at most: they share a group), an index into curses */
static u8 cursed;           /* sealed: the skill written into the hunter's list, until the quest is over */
static u8 *cursed_list;     /* the list it was written into */
static int comrade_along(void);

static int is_curse(u32 p) { return p == CURSE || p == CURSE2; }

/* The hunter's active skills, where the list is known and the hunter can be read. */
static u8 *skill_list(u8 *hunter) {
  return rf_pact_skill_list[0] && rf_in_ram_words(hunter) ? hunter + rf_pact_skill_list[0] : 0;
}
static int skill_slot(const u8 *list, u32 skill) {
  for (u32 k = 0; k < SKILL_SLOTS; k++) {
    if (list[k] == skill) return (int)k;
  }
  return -1;
}

/*
 * Curse c means something for this hunter and quest, and nothing else drawn
 * makes it moot: Glass, Bleeding and Bloodthirst leave no red health to recover, and Solo
 * no Comrade to turn from.
 */
static int curse_fits(u32 c, u8 *hunter, u32 k) {
  const u8 *list = skill_list(hunter);
  if (!list || skill_slot(list, 0) < 0 || skill_slot(list, curses[c].skill) >= 0) return 0;
  for (u32 b = 0; b < CURSE_BLOCKS && curses[c].blocks[b]; b++) {
    if (skill_slot(list, curses[c].blocks[b]) >= 0) return 0;
  }
  const u32 needs = curses[c].needs;
  if ((needs & CURSE_LARGE) && !(kinds & NEEDS_LARGE)) return 0;
  if ((needs & CURSE_BLADE) && hunter[HUNTER_WEAPON_KIND] != EQUIPMENT_MELEE) return 0;
  if ((needs & CURSE_BOWGUN) && !bowgun(hunter)) return 0;
  if ((needs & CURSE_COMRADE) && !comrade_along()) return 0;
  for (u32 j = 0; j < OFFERS; j++) {
    if (j == k || !((drawn_mask >> j) & 1)) continue;
    const u32 p = offer[j].penalty;
    if (curses[c].skill == RECOVERY_DOWN && (p == GLASS || p == BLEEDING || p == THIRST)) return 0;
    if ((needs & CURSE_COMRADE) && p == SOLO) return 0;
  }
  return 1;
}

/* NEEDS_CURSE1 and 2: a curse of each weight fits offer k. */
static u32 curse_kinds(u8 *hunter, u32 k) {
  u32 fit = 0;
  for (u32 c = 0; c < CURSES; c++) {
    if (curse_fits(c, hunter, k)) fit |= NEEDS_CURSE1 << (curses[c].weight - 1);
  }
  return fit;
}

/*
 * Penalty p can still be drawn for offer k beside the cards drawn: a curse
 * has a skill of its weight that fits, Solo isn't beside a Taunt, and
 * Bloodthirst isn't beside a Recovery Speed curse, which it makes moot.
 */
static int curse_allows(u32 p, u8 *hunter, u32 k) {
  if (is_curse(p)) return (curse_kinds(hunter, k) & penalty[p].needs) != 0;
  if (p != SOLO && p != THIRST) return 1;
  const u32 barred_skill = p == SOLO ? TAUNT : RECOVERY_DOWN;
  for (u32 j = 0; j < OFFERS; j++) {
    if (j != k && ((drawn_mask >> j) & 1) && is_curse(offer[j].penalty) && curse != NO_CURSE &&
        curses[curse].skill == barred_skill)
      return 0;
  }
  return 1;
}

/* Offer k is curse p: one of its weight's skills that fit, at random. */
static void draw_curse(u32 p, u8 *hunter, u32 k) {
  u8 fits[CURSES];
  u32 n = 0;
  for (u32 c = 0; c < CURSES; c++) {
    if (curses[c].weight == penalty[p].weight && curse_fits(c, hunter, k)) fits[n++] = (u8)c;
  }
  curse = n ? fits[random(n)] : NO_CURSE;
}

/*
 * The sealed curse, every quest frame: in the hunter's list while the quest
 * is under way (written again if the game rebuilt the list), and out of it
 * once the quest is over.
 */
static void curse_frame(u8 *q, u8 *hunter) {
  u8 *list = skill_list(hunter);
  if (!list) return;
  const int at = skill_slot(list, cursed);
  if (q[HUD_QUEST + QUEST_STATE]) {
    if (at >= 0) list[at] = 0;
    cursed = 0;
    return;
  }
  const int free = skill_slot(list, 0);
  if (at < 0 && free >= 0) list[free] = cursed;
  cursed_list = list;
}

/*
 * The quest left before it was over (abandoned): the curse comes out of the
 * list it was written into, where it's still there. The armor gives nothing
 * of its tree (curse_fits), so the ID there is the curse's. The hunter is
 * the EBOOT's own object (EU 0x090B3440, below game_task), the same in the
 * village, so the list is still the hunter's once game_task is gone.
 */
static void uncurse(void) {
  if (cursed && cursed_list) {
    const int at = skill_slot(cursed_list, cursed);
    if (at >= 0) cursed_list[at] = 0;
  }
  cursed = 0;
  cursed_list = 0;
}

/* The flags of the rapid fire table's entry for the hunter's weapon, where it has one that does something. */
static u32 *rapid_flags(u8 *hunter) {
  u32 *e = (u32 *)rf_pact_rapid_fire[0];
  if (!e) return 0;
  const u32 id = *(u16 *)(hunter + HUNTER_WEAPON_ID);
  for (u32 k = 0; k < RAPID_ENTRIES && e[0] != RAPID_END; k++, e += 2) {
    if (e[0] == id) return e[1] ? e + 1 : 0;
  }
  return 0;
}

/* Whether the save's pouch holds shots to halve (a stack of two or more), and Crag or Clust S. */
static void pouch_shots(u32 *halvable, u32 *spread) {
  const u16 *p = (const u16 *)(save + SAVE_POUCH);
  *halvable = *spread = 0;
  for (u32 k = 0; k < POUCH_SLOTS * 2; k += 2) {
    if (!p[k + 1]) continue;
    *halvable |= is_shot(p[k]) && p[k + 1] > 1;
    *spread |= is_crag_clust(p[k]);
  }
}

static u32 rank_band(u8 *header);
static int infest_fits(u8 *header);
static needs_t kinds_of(u8 *header) {
  needs_t k = 0;
  /* Low Rank only: later ranks bring their own loadout, and the box costs them next to nothing. */
  if (!rank_band(header) && has_supplies(header)) k |= NEEDS_SUPPLIES;
  if (has_large(header)) k |= NEEDS_LARGE;
  /* Not where a goal asks for a capture already: a kill fails that quest. */
  if ((k & NEEDS_LARGE) && targets_capturable(header) && !capture_goal(header)) k |= NEEDS_CAPTURE;
  if ((k & NEEDS_LARGE) && has_enrager(header)) k |= NEEDS_RAGE;
  if ((k & NEEDS_LARGE) && (u32)rf_pact_cloak == 2) k |= NEEDS_CLOAK1 << (cloak_weight(header) - 1);
  if ((k & NEEDS_LARGE) && (u32)rf_pact_thirst == 2) k |= NEEDS_HIT;
  u16 camp;
  /* Two areas are a camp and an arena: nowhere to follow to. */
  if (has_follower(header) && map_areas(&camp) > 2) k |= NEEDS_ROAM;
  if (header[QFILE_TYPE] == DELIVERY && *(u16 *)(header + H_TARGET_NUM)) k |= NEEDS_DELIVERY;
  /* A horde quest is a hunt by its type, but a Paw Pass's delivery by its goal: time over wins it too. */
  if ((header[QFILE_TYPE] != DELIVERY || ((k & NEEDS_DELIVERY) && !paw_pass(*(u16 *)(header + QFILE_TARGET)))) && !pass_goal(header) && !is_siege(header)) k |= NEEDS_CLOCK;
  if ((k & NEEDS_ROAM) && header[H_SPAWN] == SPAWN_BASE_CAMP && sneakable(header, k)) k |= NEEDS_SNEAK;
  /* The gathering pacts (tie_gathered has read the points). */
  if (points) {
    k |= NEEDS_GATHER;
    if (quota >= QUOTA_LEAST) k |= NEEDS_QUOTA;
  }
  if (infest_fits(header)) k |= NEEDS_INFEST;
  return k;
}

static int find_break(u8 *q);
static int has_healing(u8 *header);
static const char *penalty_name(u32 p);

static u32 rank_band(u8 *header) {
  const u32 rank = header[QFILE_RANK];
  return rank == 2 ? 1 : rank == 5 ? 2 : 0;
}

static void tie(u32 item) {
  if (item && item < TIED_ITEMS) tied[item >> 5] |= 1u << (item & 31);
}
static int is_tied(u32 item) { return item < TIED_ITEMS && (tied[item >> 5] >> (item & 31)) & 1; }
static int is_token(u32 item) { return item < TIED_ITEMS && (rf_pact_tokens[item >> 3] >> (item & 7)) & 1; }

static int is_gathered(u32 item) { return item < TIED_ITEMS && (gathered[item >> 5] >> (item & 31)) & 1; }

/* A gathering quest's own items: what the points on its map can give. */
static void tie_gathered(u8 *header) {
  for (u32 w = 0; w < TIED_ITEMS / 32; w++) gathered[w] = 0;
  gathering = 0;
  points = quota = 0;
  u32 total = 0;
  const u32 areas = *(u32 *)(header + H_GATHER_AREAS), tables = *(u32 *)(header + H_GATHER_ITEMS);
  if (header[QFILE_TYPE] != DELIVERY || header[QFILE_MAP] >= GATHER_MAPS) return;
  if (!in_file(areas) || (areas & 3) || !in_file(tables) || (tables & 3)) return;
  for (u32 a = 0; a < rf_pact_areas[header[QFILE_MAP]]; a++) {
    u32 at = *(u32 *)(header + areas + a * 4);
    if (at & 3) continue;
    for (; in_file(at) && *(u32 *)(header + at) != 0xbf800000u; at += 24) {
      const u32 left = *(u16 *)(header + at + NODE_COUNT);
      if (points < MAX_POINTS) {
        point[points++] = header + at;
        if (left < NODE_ENDLESS) total += left;
      }
      const u32 table = tables + (*(u16 *)(header + at + 16) & 0x7fff) * 4;
      if (!in_file(table)) continue;
      u32 i = *(u32 *)(header + table);
      if (i & 1) continue;
      for (u32 j = 0; j < 64 && in_file(i) && *(u16 *)(header + i) != 0xffff; j++, i += 4) {
        const u32 item = *(u16 *)(header + i + 2);
        if (!item || item >= TIED_ITEMS) continue;
        gathered[item >> 5] |= 1u << (item & 31);
        tie(item);
        gathering = 1;
      }
    }
  }
  if (!gathering) points = 0;
  else quota = (u16)(total * QUOTA_SHARE / 100 / 5 * 5);
}

/* Whether this card pays only what the gathering quest's points give, and pieces made from it. */
static int only_gathered(void) { return gathering && from != FROM_ANY; }
/* Whether the pool's item entry `v` is the quest's to pay. */
static int item_fits(u32 v) {
  const rf_entry e = entry(v);
  if (e.amount > MOST_RARE && !piles && v >= span(band, 2)->first) return 0;
  if (is_token(e.id) != tokens) return 0;
  return only_gathered() ? is_gathered(e.id) : is_tied(e.id);
}

/*
 * What the quest is about: what its large monsters drop at its rank, and
 * what its own reward tables give, as the shuffles left them. A Tigrex hunt
 * pays Tigrex parts, where the pool has any that fit (pick()).
 */
static void tie_quest(u8 *header) {
  for (u32 w = 0; w < TIED_ITEMS / 32; w++) tied[w] = own[w] = 0;
  tie_gathered(header);
  piles = gathering;
  /* A slaying of something else isn't about the large monster that happens to be there. */
  slaying = slays_small(header);
  const int hunt = header[QFILE_TYPE] != DELIVERY && !slaying;
  /* A training quest's are its rewards alone: what it's played for, not its monster's parts. */
  if (!training) {
    const u8 *r[LARGE_MAX];
    const u32 n = large_records(header, r);
    for (u32 i = 0; i < n; i++) {
      const u32 em = *(const u16 *)r[i];
      if (!em || em >= SPECIES) continue;
      const rf_span *s = (const rf_span *)rf_pact_drops + band * SPECIES + em;
      const u16 *items = (const u16 *)(rf_pact_drops + BANDS * SPECIES * sizeof(rf_span));
      for (u32 j = 0; j < s->count; j++) {
        const u32 item = items[s->first + j] & ~OWN;
        tie(item);
        if (hunt && (items[s->first + j] & OWN)) own[item >> 5] |= 1u << (item & 31);
      }
    }
  }
  const u32 rewards = *(u32 *)(header + QFILE_TABLES);
  if (!in_file(rewards) || (rewards & 3)) return;
  const u8 *t = header + rewards;
  for (u32 k = 0; k < MAX_TABLES && *(const u16 *)t != 0xffff; k++, t += REWARDS_BYTES) {
    const u32 items = *(const u32 *)(t + REWARDS_ITEMS);
    if (!in_file(items) || (items & 1)) continue;
    /* { u16 chance, u16 item, u16 amount }, until a chance of 0xFFFF */
    const u16 *i = (const u16 *)(header + items);
    for (u32 j = 0; j < TABLE_ITEMS_MAX && in_file(items + j * 6 + 6) && i[0] != 0xffff; j++, i += 3) {
      tie(i[1]);
    }
  }
}
