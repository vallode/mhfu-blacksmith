/*
 * Guild perks: the starter perks round the Guild Hall, and Early Delivery
 * on the Field Pouch's island (guild.perks). Its perks are owned by their
 * bit in starter_perks (rf.h), found in the chart by name, as the Felyne
 * island's are. Here too: Guild Points for a cleared Village quest.
 *
 * - Guild Provisions, Early Delivery, Connections and Guild Insurance act on
 *   the quest each quest frame (the argument is the HUD; the quest object is
 *   HUD + 0x1220). A quest is new when the quest loader departs or the clock
 *   goes up (it counts down); STARTER_SETTLE frames later, under way:
 *   - The game copies the quest's supply list into the save's reward box
 *     (save + 0x390, 32 slots of item and amount; EU 0x08851078) when the
 *     quest loads, and the supply box hands out that copy. Guild Provisions
 *     adds 2 Rations (865) and 2 First-aid Meds (864) to it, to the slot
 *     that has them or the first free one, where the box has anything. A
 *     pact's No supply box seals later and takes them too.
 *   - The quest's SupplyCond (header + 0x46) is copied to quest + 0x12D at
 *     quest start (EU 0x08869E20). The supply box shows nothing and refuses
 *     to hand out while it isn't 0, and the deliver code (EU 0x0886B940)
 *     clears it when its condition (time, a monster) is met. Early Delivery
 *     clears it at the start, but not where the quest is won by delivering
 *     what the box holds (the horde quests' Paw Pass Ticket).
 *   - The reward zenny (quest + 0x14) is what a cleared quest pays; a faint
 *     takes the penalty (quest + 0x18) off it, and at 0 the quest fails.
 *     Connections raises the reward a tenth, and the penalty by the same
 *     share, as the pacts' zenny does.
 *   - Guild Insurance: there is no faint counter. Each frame under way, a
 *     drop of the reward by more than the penalty dropped is a faint; what a
 *     lost pact or jackpot takes back isn't one, and the pact says how much
 *     that was (rf_perks_zenny_cut). The first one's cut goes back on the
 *     reward when the quest ends with some left, so three faints still fail
 *     it: what a faint costs then, without what a pact lost since had added.
 * - Pack Mule takes the three stamina calls of the carry drain (game_task,
 *   EU 0x09A99264, 0x09A9928C and 0x09A9929C, after its Felyne Supercat
 *   check) through hook 8 and skips one in five.
 * - Resilience is in the hurt code's call that Hold the Line takes
 *   (perks-tactician-moves.c): once a quest, damage that would take the last
 *   of the hunter's health leaves 1. Damage over time doesn't pass there.
 * - Careful Hand is in perks-tools-pouch.c, Efficient Carving in
 *   perks-carves-rewards.c, Field Sharpening in perks-motion.c.
 * - A cleared Village quest (IDs 10000 to 11999) pays half its Pokke points
 *   (header + 0x3C, u32) in Guild Points too, at RF_HOOK_REWARDS.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/perks-starter.ts). */
extern const u8 rf_perks_starter[];      /* 1 when the carry drain's calls were found */
extern const u8 rf_perks_starter_site[]; /* the first of the three */
#define STARTER_CALLS 3

static const char *const starter_names[STARTER_PERKS] = {
    [ST_PROVISIONS] = "Guild Provisions", [ST_PACK_MULE] = "Pack Mule",
    [ST_CAREFUL] = "Careful Hand",         [ST_CARVING] = "Efficient Carving",
    [ST_SHARPENING] = "Field Sharpening",  [ST_CONNECTIONS] = "Connections",
    [ST_INSURANCE] = "Guild Insurance",    [ST_RESILIENCE] = "Resilience",
    [ST_EARLY] = "Early Delivery",
    /* The Apothecary's (perks-apothecary.c) */
    [ST_AP_HUB] = "Apothecary",          [ST_AP_SWIG] = "Quick Swig",
    [ST_AP_SWIG_ROLL] = "Swig and Roll", [ST_AP_DOWN_IN_ONE] = "Down in One",
    [ST_AP_POTIONS] = "Quick Potions",   [ST_AP_POTION_ROLL] = "Potion Roll",
    [ST_AP_BOTTOMS_UP] = "Bottoms Up",
};

static s8 starter_at[PERKS];
static u8 starter_mapped;
static int starter_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}
static s32 starter_perk(u32 p) {
  if (p == ROOT || p >= PERKS) return -1;
  if (!starter_mapped) {
    starter_mapped = 1;
    for (u32 q = 0; q < PERKS; q++) {
      starter_at[q] = -1;
      for (u32 k = 0; k < STARTER_PERKS; k++) {
        if (q != ROOT && starter_same(perks[q].name, starter_names[k])) starter_at[q] = (s8)k;
      }
    }
  }
  return starter_at[p];
}
/* A starter perk owned, by its bit. */
static int starter_has(u32 bit) { return data && (data->starter_perks >> bit) & 1; }

static int starter_built(u32 p) {
  switch (starter_perk(p)) {
  case ST_PROVISIONS:
  case ST_CONNECTIONS:
  case ST_INSURANCE:
  case ST_EARLY: return 1;
  case ST_PACK_MULE: return (u32)rf_perks_starter == 1;
  case ST_CAREFUL: return (u32)rf_perks_tools_pouch != 0;
  case ST_CARVING: return (u32)rf_perks_carves_rewards == 1;
  case ST_SHARPENING: return (u32)rf_perks_motion == 1 && (u32)rf_perks_motion_camera != 0;
  case ST_RESILIENCE: return (u32)rf_perks_tactician == 1;
  default: return 0;
  }
}

/* The HUD-relative quest fields (the quest object is HUD + 0x1220). */
#define ST_SUPPLY_COND 0x46
#define ST_DELIVERY 2
#define ST_SUPPLIES_MAX 64
#define ST_BOX_SLOTS 32
#define ST_RATION 865
#define ST_FIRST_AID 864
#define ST_SETTLE 10

static s32 st_time;
static u8 st_new, st_settle, st_done, st_ended, st_saved;
static s32 st_reward, st_penalty, st_insured;
static u8 st_spared; /* Resilience used this quest */
static u8 st_mule;

/* Adds `n` of `item` to the supply box's copy: its slot, else the first free one. */
static void st_supply(u32 item, u32 n) {
  u16 *box = (u16 *)(save + SAVE_REWARDS);
  u32 free = ST_BOX_SLOTS;
  for (u32 k = 0; k < ST_BOX_SLOTS; k++) {
    if (box[k * 2] == item) {
      const u32 a = box[k * 2 + 1] + n;
      box[k * 2 + 1] = (u16)(a > 99 ? 99 : a);
      return;
    }
    if (!box[k * 2] && free == ST_BOX_SLOTS) free = k;
  }
  if (free == ST_BOX_SLOTS) return;
  box[free * 2] = (u16)item;
  box[free * 2 + 1] = (u16)n;
}

/*
 * Whether the quest is won by delivering something its supply box holds: the
 * horde quests' Paw Pass Ticket, which comes with the rest once enough of the
 * monsters are down. Early Delivery would hand it out at the start, a quest
 * won as it begins.
 */
static int st_won_by_supply(const u8 *header) {
  if ((*(const u32 *)(header + QFILE_GOAL) & 3) != ST_DELIVERY) return 0;
  const u32 at = *(const u32 *)(header + QFILE_SUPPLIES), item = *(const u16 *)(header + QFILE_TARGET);
  if (at < 0x80 || at >= 0x10000 || (at & 3)) return 0;
  const u16 *s = (const u16 *)(header + at);
  for (u32 k = 0; k < ST_SUPPLIES_MAX && s[0]; k++, s += 2) {
    if (s[0] == item) return 1;
  }
  return 0;
}

/* elite.c's and pact-keep.c's: Connections raises the elites' zenny too, those yet to come included, and a sealed pact's. */
__attribute__((weak)) void rf_elite_zenny_raised(s32 was, s32 now);
__attribute__((weak)) void rf_pact_reward_raised(s32 was, s32 now);

/*
 * This game's supplies came by its hunter's own perk, not the quest's doing: hunt-rejoin.c tells the
 * others. Its game waits for no condition then, so whether that was met too isn't known.
 */
u32 rf_supplies_early;

/* Once, STARTER_SETTLE frames into a quest. */
static void st_start(u8 *hud) {
  u8 *header = *(u8 **)(hud + HUD_QUEST + QUEST_HEADER);
  if (starter_has(ST_PROVISIONS) && save) {
    const u16 *box = (const u16 *)(save + SAVE_REWARDS);
    u32 any = 0;
    for (u32 k = 0; k < ST_BOX_SLOTS; k++) any |= box[k * 2];
    if (any) {
      st_supply(ST_RATION, 2);
      st_supply(ST_FIRST_AID, 2);
    }
  }
  rf_supplies_early = 0;
  if (starter_has(ST_EARLY) && hud[HUD_QUEST + QUEST_LATE] && rf_in_ram(header) && header[ST_SUPPLY_COND] && !st_won_by_supply(header)) {
    hud[HUD_QUEST + QUEST_LATE] = 0;
    rf_supplies_early = 1;
  }
  if (starter_has(ST_CONNECTIONS)) {
    s32 *reward = (s32 *)(hud + HUD_QUEST + QUEST_REWARD), *penalty = (s32 *)(hud + HUD_QUEST + QUEST_PENALTY);
    const s32 r = *reward;
    if (r > 0 && r < ZENNY_MAX) {
      u32 add = (u32)r / 10;
      if ((u32)r + add > ZENNY_MAX) add = ZENNY_MAX - (u32)r;
      /* The penalty by the same share, rounded up: one short leaves a zenny, and another faint. */
      if (*penalty > 0) *penalty = (s32)rf_scale_up((u32)*penalty, (u32)r + add, (u32)r);
      *reward = r + (s32)add;
      if (rf_elite_zenny_raised) rf_elite_zenny_raised(r, *reward);
      if (rf_pact_reward_raised) rf_pact_reward_raised(r, *reward);
    }
  }
}

/* The pact took these off the quest's reward and its faint penalty itself (an elite adds: below 0): no faint. */
void rf_perks_zenny_cut(s32 reward, s32 penalty);
void rf_perks_zenny_cut(s32 reward, s32 penalty) {
  st_reward -= reward;
  st_penalty -= penalty;
}

/* A pact took the quest's whole pay: Guild Insurance has nothing to give back. */
void rf_perks_zenny_lost(void);
void rf_perks_zenny_lost(void) { st_insured = 0; }

static void starter_frame(u8 *hud) {
  if (!hud || !data) return;
  const s32 t = *(s32 *)(hud + HUD_QUEST + QUEST_TIME);
  if (st_new || rf_clock_restarted(t, st_time)) {
    st_new = 0;
    st_settle = 0;
    st_done = 0;
    st_ended = 0;
    st_saved = 0;
    st_insured = 0;
    st_spared = 0;
  }
  st_time = t;
  const int under_way = !hud[HUD_QUEST + QUEST_STATE];
  if (!st_done) {
    if (!under_way || !rf_played(save) || ++st_settle < ST_SETTLE) return;
    st_done = 1;
    st_start(hud);
    st_reward = *(s32 *)(hud + HUD_QUEST + QUEST_REWARD);
    st_penalty = *(s32 *)(hud + HUD_QUEST + QUEST_PENALTY);
    st_saved = 1;
    return;
  }
  s32 *reward = (s32 *)(hud + HUD_QUEST + QUEST_REWARD);
  const s32 penalty = *(s32 *)(hud + HUD_QUEST + QUEST_PENALTY);
  if (under_way) {
    st_ended = 0; /* an emergency's second hunt goes on after the first's end */
    const s32 cut = (st_reward - *reward) - (st_penalty - penalty);
    /* A pact's seal raises the penalty alone (One cart's to the whole reward). */
    if (st_saved && *reward < st_reward && cut > 0 && !st_insured && starter_has(ST_INSURANCE)) st_insured = cut;
    st_reward = *reward;
    st_penalty = penalty;
    return;
  }
  /* The quest ended: the first faint's cut back on a reward that's left. */
  if (st_ended) return;
  st_ended = 1;
  if (st_insured > st_penalty) st_insured = st_penalty;
  if (st_insured > 0 && *reward > 0) {
    const s32 r = *reward + st_insured;
    *reward = r > ZENNY_MAX ? ZENNY_MAX : r;
  }
}

static void starter_loaded(u8 *arg) {
  const struct rf_load *load = (const struct rf_load *)arg;
  if (load && load->phase == RF_LOAD_DEPART) st_new = 1;
}

/* Resilience, from Hold the Line's call: once a quest, a blow that would kill leaves 1. */
static void starter_resilience(u8 *h, s16 *dmg) {
  if (st_spared || !starter_has(ST_RESILIENCE) || *dmg <= 0) return;
  const s16 hp = *(const s16 *)(h + UNIT_HP);
  if (hp <= 1 || hp - *dmg > 0) return;
  *dmg = (s16)(hp - 1);
  st_spared = 1;
}

/* Hook 8: the carry drain's stamina calls; Pack Mule skips one in five. */
static int starter_call(struct rf_menu *m) {
  if ((u32)rf_perks_starter != 1) return 0;
  const u32 at = m->site - (u32)rf_perks_starter_site;
  if (at >= STARTER_CALLS) return 0;
  if (m->handled || !starter_has(ST_PACK_MULE)) return 1;
  if (++st_mule >= 5) {
    st_mule = 0;
    m->result = 0;
    m->handled = 1;
  }
  return 1;
}

/* A cleared Village quest pays half its Pokke points in Guild Points. */
#define ST_QUEST_HEADER 0x68 /* the quest object's pointer to header + 0x4C */
#define ST_QUEST_ID 0x18     /* header + 0x64 */
#define ST_CLEAR_POINTS -0x10 /* header + 0x3C */
void rf_perks_village_points(const u8 *quest) {
  if (!save || !quest) return;
  const u8 *h = *(u8 *const *)(quest + ST_QUEST_HEADER);
  if (!rf_in_ram(h)) return;
  const u32 id = *(const u16 *)(h + ST_QUEST_ID);
  if (id < 10000 || id >= 12000) return;
  const u32 pokke = *(const u32 *)(h + ST_CLEAR_POINTS);
  u32 *points = guild_points();
  const u32 add = pokke / 2;
  if (!add || pokke > 100000) return;
  *points = *points + add > ST_POINTS_MAX ? ST_POINTS_MAX : *points + add;
}

/* RF_HOOK_REWARDS: emergency.c asks for them itself once it pays the rewards it holds. */
static void starter_rewards(u8 *quest) {
  if (!rf_emergency_holding || !rf_emergency_holding()) rf_perks_village_points(quest);
}

static void starter_init(void) {
  st_new = 1;
  st_mule = 0;
  rf_on(RF_HOOK_QUEST_FRAME, starter_frame);
  rf_on(RF_HOOK_QUEST_LOAD, starter_loaded);
  rf_on(RF_HOOK_REWARDS, starter_rewards);
}
