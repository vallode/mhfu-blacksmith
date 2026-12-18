/*
 * Cloaked (included by pact.c): every large monster of the quest fades to a
 * faint shimmer, as Chameleos does, and stays so all quest. It shows again
 * while it's down: asleep, paralysed, knocked out, held in a trap, dead or
 * captured.
 * While cloaked it's off the map (painted or not), the HUD's monster gauges
 * (monster-hp.c) and the target camera (target-camera.c), which ask
 * rf_pact_cloaked().
 *
 * Chameleos's own cloak can't be lent to the others: it's in its model,
 * meshes whose draw callback (vtable +0x68) scrolls their texture by a fade
 * counter (em59 +0x7EC). So the fade here is the GE's: each cloaked monster
 * is drawn by an object of ours that takes its place in the scene (the
 * silhouette's way, silhouette.c), has it draw itself, and then rewrites
 * the commands it made, in the frame's list, before the GE reads them:
 *
 *   - Material alpha (0x58), which the model's material sets per mesh (its
 *     diffuse colour's alpha byte), is scaled down to the cloak's. Lit or
 *     not, a monster's mesh takes its colour, and its alpha, from it.
 *   - Blending is on for every mesh, by the game's alpha blend for one that
 *     drew without (each "blending off" becomes "blend by alpha"; the next
 *     "on" puts the mesh's own blend back), so the alpha shows.
 *   - The alpha test's reference is scaled the same, so fur and membranes
 *     cut out by it keep their shape instead of vanishing.
 *   - It writes no depth, so what the game draws after it and behind it (the
 *     rest of the solid things, water, effects, the silhouette) still shows
 *     through it rather than leaving a hole of its shape.
 *
 * After it, the blend, its mode, the depth writes and the alpha test are put
 * back as the monster's own commands left them, or as the game usually has
 * them where it set none (silhouette.c's usual values), for whatever the
 * game draws next. Commands it can't rewrite (a jump among them, or too many)
 * are drawn as they are, with ours before them made nothing.
 */

/* Its externs (rf_pact_cloak, rf_pact_ge_list, rf_pact_scene_draw, rf_pact_map_test) are in pact.c. */

/* Its alpha, of 0xFF: shown, and cloaked (12%), with a shimmer of up to this much over it. */
#define CLOAK_SHOWN 0xff
#define CLOAK_LOW 0x20
#define CLOAK_SHIMMER 0x10
/* Frames a fade takes, either way: Chameleos's (its +0x7EC counts to 32). */
#define CLOAK_FADE 32
#define CLOAK_STEP ((CLOAK_SHOWN - CLOAK_LOW + CLOAK_FADE - 1) / CLOAK_FADE)

/*
 * Monster fields for "down". The frames a Shock Trap has left (+0x414) aren't
 * one: every timed move counts there, and one cut short, as by a stagger,
 * leaves what it had left.
 */
#define MONSTER_AILMENT 0x521 /* u8: 2 asleep, 4 paralysed, 5 knocked out (1 tranquilized) */
#define AILMENT_ASLEEP 2
#define AILMENT_PARALYSED 4
#define AILMENT_OUT 5
/*
 * s8: in a trap. Being held sets them to 5 each frame (falling in a pitfall,
 * 50 once), and they count down by themselves after. The game's own "already
 * in a trap" test (EU 0x09AD8588) is either.
 */
#define MONSTER_IN_PIT 0x5f0
#define MONSTER_IN_SHOCK 0x5f2 /* a capture's collapse too */
/* s16: frames a pitfall has left, and a Diablos stuck in the ground by a Sonic Bomb, which is in no trap. */
#define MONSTER_STUCK 0x77a
#define GROUP_REACTION 4 /* UNIT_ACTION_GROUP: flinches, traps and ailments */

static u8 cloak_level[MANAGER_SLOTS];
static u8 cloak_hidden[MANAGER_SLOTS]; /* it's cloaked now (fading out or faded), not down */
static u8 *cloak_who[MANAGER_SLOTS];

static void cloak_forget(void) {
  cloaking = 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    cloak_level[k] = CLOAK_SHOWN;
    cloak_hidden[k] = 0;
    cloak_who[k] = 0;
  }
}

/* Down: asleep, paralysed, knocked out, held, dead or captured. */
static int cloak_down(u8 *m) {
  if (*(s16 *)(m + UNIT_HP) <= 0 || captured(m)) return 1;
  const u8 ailment = m[MONSTER_AILMENT];
  if (ailment == AILMENT_ASLEEP || ailment == AILMENT_OUT) return 1;
  if (*(s8 *)(m + MONSTER_IN_PIT) > 0 || *(s8 *)(m + MONSTER_IN_SHOCK) > 0) return 1;
  return m[UNIT_ACTION_GROUP] == GROUP_REACTION &&
         (ailment == AILMENT_PARALYSED || *(s16 *)(m + MONSTER_STUCK) > 0);
}

/* From the pact's booster, every quest frame, for each active large monster. */
static void cloak(u8 *m, u32 slot) {
  if (slot >= MANAGER_SLOTS) return;
  if (rf_monster_is_new(slot) || cloak_who[slot] != m) cloak_level[slot] = CLOAK_SHOWN;
  cloak_who[slot] = m;
  const int on = cloaking && state == SEALED && quest_seen && !quest_seen[HUD_QUEST + QUEST_STATE];
  cloak_hidden[slot] = (u8)(on && !cloak_down(m));
  const u32 level = cloak_level[slot];
  if (cloak_hidden[slot]) cloak_level[slot] = (u8)(level > CLOAK_LOW + CLOAK_STEP ? level - CLOAK_STEP : CLOAK_LOW);
  else cloak_level[slot] = (u8)(level < CLOAK_SHOWN - CLOAK_STEP ? level + CLOAK_STEP : CLOAK_SHOWN);
}

/* The slot `m` is in, while it's still there and active, or MANAGER_SLOTS. */
static u32 cloak_slot(const u8 *m) {
  u8 *manager = *rf_monsters;
  if (!m || !rf_in_ram_words(manager)) return MANAGER_SLOTS;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    if (cloak_who[k] != m) continue;
    if (*(const u8 **)(manager + MANAGER_MONSTERS + k * 4) != m || !(m[UNIT_FLAGS] & 1)) return MANAGER_SLOTS;
    return k;
  }
  return MANAGER_SLOTS;
}

/* Whether `monster` is cloaked: the map, the monster gauges and the target camera leave it out. */
int rf_pact_cloaked(const u8 *monster) {
  if (!cloaking) return 0;
  const u32 k = cloak_slot(monster);
  return k < MANAGER_SLOTS && cloak_hidden[k];
}

/* --- The draw. --- */

/* An object of the scene (silhouette.c's): its draw is its vtable's fourth. */
struct cloak_node {
  const void *const *vtable;
  u32 flags;
  struct cloak_node *next;
  float depth;
};
#define CLOAK_DRAW 3
#define CLOAK_SOLID 5 /* the layer of solid things that move: 32 buckets */
#define CLOAK_BUCKETS 32
#define CLOAK_MAX_OBJECTS 256
/* Cloaked monsters drawn a frame, at most: one per object of ours. */
#define CLOAK_WRAPS 4
/* A large monster's commands, at most; more, and it's drawn as it is. */
#define CLOAK_MAX_WORDS 0x4000

#define GE_NOTHING 0x00000000
#define GE_JUMP 0x08
#define GE_BRANCH 0x09 /* a jump if the bounding box test failed */
#define GE_BLEND 0x21000000
#define GE_MATERIAL_ALPHA 0x58
#define GE_ALPHA_TEST 0xdb
#define GE_BLEND_MODE 0xdf000000
#define GE_BY_ALPHA 0x32 /* source alpha, one minus source alpha: the game's */
#define GE_DEPTH_KEEP 0xe7000000 /* 1: depth isn't written; the game's is 0 */
#define CLOAK_BEFORE 3        /* our commands before the monster's */

static u8 *cloak_drawn[CLOAK_WRAPS]; /* the monster each object of ours draws, */
static u8 cloak_alpha[CLOAK_WRAPS];  /* and how much of it */
static u32 cloak_tick;               /* frames, for the shimmer */

/* Whether the commands from `from` to `to` are ones it can rewrite: no jump or list end among them. */
static int cloak_plain(const u32 *from, const u32 *to) {
  if (to <= from || (u32)(to - from) > CLOAK_MAX_WORDS) return 0;
  for (const u32 *c = from; c < to; c++) {
    const u32 command = *c >> 24;
    if (command == GE_JUMP || command == GE_BRANCH || (command >= 0x0b && command <= 0x0f)) return 0;
  }
  return 1;
}

/* Its commands, from `from` to `to`, as the cloak's alpha `level` makes them. */
static void cloak_rewrite(u32 *from, u32 *to, u32 level) {
  u32 blend = 0, mode = 0, test = 0, depth = 0; /* the last of each it set, as it set it (0: none) */
  int forced = 0; /* a "blending off" became the game's blend since its last mode */
  for (u32 *c = from; c < to; c++) {
    const u32 w = *c, command = w >> 24;
    if (command == GE_BLEND >> 24) {
      blend = w;
      if (!(w & 1)) {
        *c = GE_BLEND_MODE | GE_BY_ALPHA;
        forced = 1;
      } else if (forced) {
        /* Blending was on all along: "on" brings back the mode this mesh would have had. */
        *c = mode ? mode : GE_BLEND_MODE | GE_BY_ALPHA;
        forced = 0;
      }
    } else if (command == GE_BLEND_MODE >> 24) {
      mode = w;
      forced = 0;
    } else if (command == GE_MATERIAL_ALPHA) {
      *c = (w & ~0xffu) | ((w & 0xff) * level / CLOAK_SHOWN);
    } else if (command == GE_ALPHA_TEST) {
      test = w;
      *c = (w & ~0xff00u) | ((((w >> 8) & 0xff) * level / CLOAK_SHOWN) << 8);
    } else if (command == GE_DEPTH_KEEP >> 24) {
      depth = w;
      *c = GE_DEPTH_KEEP | 1;
    }
  }
  u32 *out = to;
  if (test) *out++ = test; /* untouched where it set none */
  *out++ = mode ? mode : GE_BLEND_MODE | GE_BY_ALPHA;
  *out++ = blend ? blend : GE_BLEND;
  *out++ = depth ? depth : GE_DEPTH_KEEP;
  *rf_pact_ge_list = out;
}

static void cloak_draw(u32 k) {
  u8 *m = cloak_drawn[k];
  if (!m) return;
  u32 *ours = *rf_pact_ge_list, *out = ours;
  *out++ = GE_BLEND | 1;
  *out++ = GE_BLEND_MODE | GE_BY_ALPHA;
  *out++ = GE_DEPTH_KEEP | 1;
  *rf_pact_ge_list = out;
  u32 *from = out;
  ((void (*)(u8 *))(*(const void *const **)m)[CLOAK_DRAW])(m);
  u32 *to = *rf_pact_ge_list;
  if (cloak_plain(from, to)) cloak_rewrite(from, to, cloak_alpha[k]);
  else for (u32 n = 0; n < CLOAK_BEFORE; n++) ours[n] = GE_NOTHING; /* drawn as it is */
}

/*
 * Each object's own draw: they take no arguments, as the game's caller has no
 * room for an O32 callee's (silhouette.c), so there's one per object.
 */
static void cloak_draw0(void) { cloak_draw(0); }
static void cloak_draw1(void) { cloak_draw(1); }
static void cloak_draw2(void) { cloak_draw(2); }
static void cloak_draw3(void) { cloak_draw(3); }
static const void *const cloak_vtables[CLOAK_WRAPS][CLOAK_DRAW + 1] = {
    {0, 0, 0, (const void *)cloak_draw0},
    {0, 0, 0, (const void *)cloak_draw1},
    {0, 0, 0, (const void *)cloak_draw2},
    {0, 0, 0, (const void *)cloak_draw3},
};
static struct cloak_node cloak_nodes[CLOAK_WRAPS];

/* Its alpha this frame: the fade, with a slow shimmer over it while it's faint. */
static u32 cloak_shimmer(u32 level) {
  if (level >= CLOAK_SHOWN) return CLOAK_SHOWN;
  const u32 t = cloak_tick & 63, wave = t < 32 ? t : 63 - t; /* 0 to 31 and back, two seconds */
  const u32 faint = CLOAK_SHOWN - level;                       /* the shimmer is all there once faded */
  return level + wave * CLOAK_SHIMMER * faint / (32 * (CLOAK_SHOWN - CLOAK_LOW));
}

/* Which of our objects `n` is, or CLOAK_WRAPS. */
static u32 cloak_ours(const struct cloak_node *n) {
  for (u32 k = 0; k < CLOAK_WRAPS; k++)
    if (n == &cloak_nodes[k]) return k;
  return CLOAK_WRAPS;
}

/* The scene's draw (hook 8): our objects take the faded monsters' places among the solid things. */
static void cloak_scene(struct rf_menu *c) {
  if (rf_played(save)) cloak_tick++; /* the shimmer stills under a pause and photo mode */
  struct cloak_node **buckets = *(struct cloak_node ***)(c->args[0] + SCENE_BUCKETS + CLOAK_SOLID * 4);
  if (!rf_in_ram_words(buckets)) {
    for (u32 k = 0; k < CLOAK_WRAPS; k++) cloak_drawn[k] = 0;
    return;
  }
  /* Ours still in the buckets (drawn again without the game making them anew): the monsters back first. */
  u32 count = CLOAK_MAX_OBJECTS;
  for (u32 b = 0; b < CLOAK_BUCKETS; b++) {
    for (struct cloak_node **at = &buckets[b]; *at && count; at = &(*at)->next, count--) {
      const u32 k = cloak_ours(*at);
      if (k >= CLOAK_WRAPS || !cloak_drawn[k]) continue;
      struct cloak_node *n = (struct cloak_node *)cloak_drawn[k];
      n->next = (*at)->next;
      *at = n;
    }
  }
  for (u32 k = 0; k < CLOAK_WRAPS; k++) cloak_drawn[k] = 0;
  u32 used = 0;
  count = CLOAK_MAX_OBJECTS;
  for (u32 b = 0; b < CLOAK_BUCKETS && used < CLOAK_WRAPS; b++) {
    for (struct cloak_node **at = &buckets[b]; *at && count && used < CLOAK_WRAPS; at = &(*at)->next, count--) {
      const u32 k = cloak_slot((const u8 *)*at);
      if (k >= MANAGER_SLOTS || cloak_level[k] >= CLOAK_SHOWN) continue;
      struct cloak_node *n = *at, *w = &cloak_nodes[used];
      cloak_drawn[used] = (u8 *)n;
      cloak_alpha[used] = (u8)cloak_shimmer(cloak_level[k]);
      w->vtable = cloak_vtables[used];
      w->flags = n->flags;
      w->next = n->next;
      w->depth = n->depth;
      *at = w;
      used++;
    }
  }
}

static void cloak_call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (!cloaking || (u32)rf_pact_cloak != 2) return;
  if (c->game == rf_pact_scene_draw) {
    cloak_scene(c);
  } else if (c->game == rf_pact_map_test && !c->handled && rf_pact_cloaked((const u8 *)c->args[1])) {
    c->result = 0;
    c->handled = 1;
  }
}
