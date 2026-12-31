/*
 * Paint Coating primer (weapons.paintPrimer). src/patches/primer.ts says what
 * the game does, docs/paint-coating.md has the rules.
 *
 * - Choosing Paint Coating loads it at once: the game's own load on scrolling,
 *   which it keeps for Auto-Reload, by its answer to that skill's check.
 * - A bow's paint hit, arrow or slash, marks the part of the large monster it
 *   lands on: one mark a monster, the last to land. It lasts LASTS frames, a
 *   new one's from its start.
 * - Every poison, paralysis or sleep coating to land on that part meanwhile,
 *   any hunter's, builds a third more of its status (rf_primed_more).
 * - Once the hunter's own paint has marked one, the coating loaded before it
 *   is loaded again.
 *
 * Online the console that runs the monster builds its status, so it keeps the
 * marks that count; the others follow the same hits for what they show.
 */
#include "rf.h"
#include "rf-util.h"
#include "hit-sum.h"
#include "pouch.h"

/* Found per disc (src/patches/primer.ts). */
extern const u8 rf_em_chunks[];          /* game_task's per-species table */
extern const u8 rf_primer_scroll_site[]; /* Auto-Reload's checks: when another coating is chosen, */
extern const u8 rf_primer_start_site[];  /* and as a quest starts */
extern const u8 rf_primer_scroll[];      /* scroll(hunter): what follows a new choice of coating */

#define ATTACK_COATING_SLOT 6 /* an attack's vtable: coating(attack), its seventh */

#define HUNTER_CHOOSING 0x688 /* u8: L was held, and the game hasn't yet settled what was chosen (it waits out some actions) */
#define NO_SLOT 0xff
enum { /* HUNTER_SHOT, a bow's */ COATING_POISON = 2, COATING_PARALYSIS, COATING_SLEEP, COATING_PAINT = 6 };
#define ITEM_PAINT_COATING 135
#define ITEM_NO_COATING 128 /* in the slot past the pouch's */

/* The rules. */
#define VOLLEY 83            /* frames from one volley's charge to the next's, shot at level 2 (docs/paint-coating.md) */
#define LASTS (20 * VOLLEY)  /* a mark: as long as a pouch's whole 20 of a status coating take to shoot */
#define FADING (4 * VOLLEY)  /* the end of it, which its splat fades over, */
#define FRESH 10             /* a mark this new: its monster is still where it was hit */
#define FAINTEST 64          /* to this of 256: it's seen while it counts */

static struct mark {
  u8 *monster; /* 0: free */
  u8 part;
  u16 left;    /* frames of it left */
  u32 seed;
  float from[3]; /* where the painter stood */
} marks[MANAGER_SLOTS];
static u8 *save;
static u32 count; /* marks made: each one's seed */
static const u8 *primed_monster, *primed_attack; /* the last hit, if it was primed */

static u32 before;   /* the item loaded before the paint was, 0 for none */
static u8 painting;  /* the paint is loaded, or its last was shot and nothing's chosen since */
static u8 swap;      /* the hunter's paint has marked a monster: `before` goes back in */
static u8 *swapping; /* the hunter whose coating is being put back, while the game does it */

static int own(const u8 *h) { return *(const u16 *)(h + HUNTER_INDEX) == save[SAVE_HUNTER]; }

static struct mark *mark_of(const u8 *m) {
  for (u32 k = 0; k < MANAGER_SLOTS; k++)
    if (marks[k].monster == m) return &marks[k];
  return 0;
}

/*
 * The mark to draw on a monster (wounds.c): its part, seed and where it was painted from, 0 once
 * the monster may have moved. How strong it is of 256, as its end nears; 0 for none.
 */
int rf_primer_mark(const u8 *m, u32 *part, u32 *seed, const float **from) {
  const struct mark *k = m ? mark_of(m) : 0;
  if (!k) return 0;
  *part = k->part;
  *seed = k->seed;
  *from = k->left > LASTS - FRESH ? k->from : 0;
  return k->left >= FADING ? 256 : FAINTEST + (int)k->left * (256 - FAINTEST) / FADING;
}

int rf_primed(const struct rf_hit *h) {
  return h->attack && h->attack == primed_attack && h->monster == primed_monster;
}

/* The status a coating builds, of the monster's. */
static const struct {
  u16 counter, threshold;
  u8 in; /* its MONSTER_STATUSES_IN bit, while the monster takes no more of it; 0 if it always does */
} coats[] = {
    {MONSTER_POISON, MONSTER_POISON_MOST, 0},
    {MONSTER_PARALYSIS, MONSTER_PARALYSIS_MOST, STATUS_PARALYSED},
    {MONSTER_SLEEP, MONSTER_SLEEP_MOST, STATUS_ASLEEP},
};

static void paint(const struct rf_hit *h, u32 part) {
  struct mark *k = mark_of(h->monster);
  if (!k) k = mark_of(0);
  if (!k) return;
  if (own(h->hunter)) swap = 1;
  const float *at = (const float *)(h->hunter + UNIT_PLACE);
  for (u32 i = 0; i < 3; i++) k->from[i] = at[i];
  const int again = k->monster == h->monster && k->part == part;
  k->left = LASTS;
  if (again) return; /* its splat stays as it is: a volley's arrows land over some frames */
  k->monster = h->monster;
  k->part = (u8)part;
  k->seed = ++count * 2654435761u;
}

/* A hit on a monster, on every console. How much status it builds over the game's, on the counter `*to`. */
static s32 land(const struct rf_hit *h, u16 *to) {
  primed_attack = primed_monster = 0;
  u8 *m = h->monster, *who = h->hunter;
  if (!m || !h->attack || !h->hitbox || !m[UNIT_KIND] || !rf_em_is_large(rf_em_chunks, m[UNIT_TYPE]) ||
      *(const s16 *)(m + UNIT_HP) <= 0) return 0;
  if (!rf_in_ram_words(who) || who[UNIT_KIND] || who[UNIT_TYPE] != BOW) return 0;
  const u32 part = *(const u16 *)(h->hitbox + RF_HITBOX_PART) & 7;
  const u32 coating = ((u32 (*const *)(u8 *)) * (u32 **)h->attack)[ATTACK_COATING_SLOT](h->attack) & 0xff;
  if (coating == COATING_PAINT) {
    paint(h, part);
    return 0;
  }
  const struct mark *k = mark_of(m);
  if (!k || k->part != part || coating < COATING_POISON || coating > COATING_SLEEP) return 0;
  const u32 c = coating - COATING_POISON;
  /* Not a status it takes none of now. */
  if (rf_status_paused(m) || *(const s16 *)(m + coats[c].threshold) <= 0 ||
      (m[MONSTER_STATUSES_IN] & coats[c].in))
    return 0;
  if (!(*(const u16 *)(h->attack + RF_ATTACK_STATUS) & RF_STATUS_BUILDS)) return 0;
  primed_attack = h->attack;
  primed_monster = m;
  *to = coats[c].counter;
  return rf_primed_more(h->attack[RF_ATTACK_STATUS_VALUE]);
}

/* On the console that runs the monster. */
static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u16 to;
  const s32 more = land(h, &to);
  if (more) *(s16 *)(h->monster + to) = (s16)(*(s16 *)(h->monster + to) + more);
}

static void hit_elsewhere(u8 *arg) {
  u16 to;
  land((const struct rf_hit *)arg, &to);
}

/* The live pouch's slot of an item, NO_SLOT for none. */
static u32 slot_of(u32 item) {
  const u16 *live = rf_pouch_live && rf_pouch_size ? rf_pouch_live() : 0;
  const u32 n = live ? rf_pouch_size() : POUCH_SLOTS;
  const slot_t *pouch = live ? (const slot_t *)live : (const slot_t *)(save + SAVE_LIVE_POUCH);
  for (u32 k = 0; k < n; k++)
    if (pouch[k].item == item && pouch[k].amount > 0) return k;
  return NO_SLOT;
}
static u32 item_in(u32 slot) {
  const u16 *live = rf_pouch_live ? rf_pouch_live() : 0;
  return (live ? (const slot_t *)live : (const slot_t *)(save + SAVE_LIVE_POUCH))[slot].item;
}

/* The hunter's own coating: what was loaded before the paint, and that back in once it has marked. */
static void coating(u8 *h) {
  if (!rf_in_ram_words(h) || h[UNIT_KIND] || h[UNIT_TYPE] != BOW || !own(h)) {
    before = painting = swap = 0;
    return;
  }
  /* L held: they're still choosing, and the game puts back what was loaded if it's chosen again. */
  if ((*(const u32 *)(h + UNIT_MOTION_FLAGS) & ITEM_BARRED) || h[HUNTER_CHOOSING]) return;
  const u32 loaded = h[HUNTER_SHOT_LOADED];
  const u32 item = loaded == NO_SLOT ? 0 : item_in(loaded);
  const u16 chosen = *(const u16 *)(h + HUNTER_SHOT_CHOSEN);
  /* The last of the paint empties the bow as it's shot, before it lands, and the game chooses No Coating. */
  const int spent = painting && !item && chosen != NO_SLOT && item_in(chosen) == ITEM_NO_COATING &&
                    slot_of(ITEM_PAINT_COATING) == NO_SLOT;
  painting = item == ITEM_PAINT_COATING || spent;
  if (!swap) {
    if (!painting) before = item;
    return;
  }
  swap = 0;
  if (!painting) return; /* another chosen since */
  const u32 slot = before ? slot_of(before) : NO_SLOT;
  if (slot == NO_SLOT) return;
  *(u16 *)(h + HUNTER_SHOT_CHOSEN) = (u16)slot;
  swapping = h;
  ((void (*)(u8 *))rf_primer_scroll)(h);
  swapping = 0;
}

/* A quest is accepted, or starts: nothing of the last one's is left, and its monsters may be where that one's were. */
static void fresh(u8 *arg) {
  (void)arg;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) marks[k].monster = 0;
  before = painting = swap = 0;
}

/* Every frame of a quest. */
static void frame(u8 *hud) {
  if (!rf_played(save)) return;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    struct mark *w = &marks[k];
    const u8 *m = w->monster;
    if (!m) continue;
    /*
     * The console that runs the monster sends the others the paint's flag, a while after the hit. It outlasts
     * a mark: each paint hit starts its ten minutes again (src/patches/paint.ts).
     */
    if (!rf_in_ram_words(m) || *(const s16 *)(m + UNIT_HP) <= 0 ||
        (m[MONSTER_CONTROLLED] && !m[MONSTER_PAINTED]) || !--w->left)
      w->monster = 0;
  }
  coating(*(u8 **)(hud + HUD_HUNTER));
}

/* Auto-Reload's checks: yes for the paint, and for the coating that's going back in. */
static void check(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->handled || (c->site != (u32)rf_primer_scroll_site && c->site != (u32)rf_primer_start_site)) return;
  const u8 *h = (const u8 *)c->args[0];
  if (!save || !rf_in_ram_words(h) || !own(h)) return;
  if (h != swapping && h[HUNTER_SHOT] != COATING_PAINT) return;
  c->result = 1;
  c->handled = 1;
}

void rf_primer_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_QUEST_LOAD, fresh);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_HIT, hit);
  rf_on(RF_HOOK_MENU, check);
  rf_on_hit_elsewhere(hit_elsewhere);
}
