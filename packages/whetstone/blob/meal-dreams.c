/*
 * The meal forecast: what the Felyne Kitchen's chefs make of the meal being picked, in bubbles over
 * their heads. Part of hall-meals.c, which #includes it and calls it as it draws the menu.
 *
 * A chef whose tastes the pair suits (its type's affinity for the two categories, what the game's
 * roll goes by) dreams of a kind of skill: an icon. One the pair hardly suits is lost for words,
 * and one it doesn't suit at all, who can't trigger a skill, is asleep. It says who's keen and what
 * about, never how likely: levels change the odds, and show nowhere here.
 *
 * A dream is the kind of one of the chef's skills, picked from all of them alike, so another can
 * still come. It stays the same until a meal's eaten (meal_turn, in the save): opening the menu
 * again, or loading the save, shows no more of the chef.
 *
 * In the kitchen the chefs stand on the counter as the menu opens, right behind the picks' windows:
 * those go to the left edge, and the chefs a little closer together, clear of the ingredients.
 * The Gathering Hall's table has no chefs: the bubbles are a row under the meal's
 * effects, in the order hired.
 */
extern const s8 rf_kitchen_tastes[];   /* 32 chef types x 8: the affinity (0-3) for each category, then BBQ */
extern const u8 rf_kitchen_check[];    /* a chef's check(town, npc, bubble), each frame until the chef has a bubble */
/* Damage numbers' finds; without them the kitchen has no bubbles. */
extern u8 *const rf_camera[] __attribute__((weak));
extern const u8 rf_project[] __attribute__((weak)); /* project(camera, out vec4, in vec3): screen x, y, z, w */

#define CHEF_TYPES 32
#define TASTES 8
#define KEEN 2      /* affinity from which a chef dreams: 15% and up at level 1, against 8% for 1 */
#define NO_PAIR 0xff /* pointing at the first pick itself */
#define NO_PICK 0xfe /* nothing picked yet */
#define SKILL_COUNT 50

/* A chef's record, past game.h's. */
#define CHEF_SKILLS 7 /* u8[3], 0 for none */
#define CHEF_SKILL_SLOTS 3

enum { ASLEEP, LISTENING, DREAMING };
enum { BATTLE, GUARD, AGILITY, HARVEST, CRAFT, FORTUNE, KINDS };

/* Each kitchen skill's kind, by its ID. */
static const u8 kinds[SKILL_COUNT] = {
    0,
    HARVEST, HARVEST, /* Dismantle */
    FORTUNE,          /* Negotiations */
    CRAFT,            /* Culinary Arts */
    CRAFT,            /* Medicine */
    GUARD, GUARD,     /* Martial Arts: evades and guards */
    BATTLE,           /* Gunpowder */
    BATTLE,           /* Special Attack */
    GUARD, GUARD,     /* Defense */
    CRAFT,            /* Woodwinds */
    CRAFT,            /* Frugality */
    FORTUNE,          /* Charisma */
    CRAFT, CRAFT,     /* Combine */
    HARVEST,          /* Gathering */
    BATTLE,           /* Aim */
    FORTUNE, FORTUNE, /* Mega and Ultra Lucky Cat */
    BATTLE,           /* Heroics */
    BATTLE,           /* Blunt Force */
    BATTLE,           /* Great Break */
    AGILITY,          /* Escape */
    BATTLE,           /* Throw */
    GUARD,            /* Courage */
    AGILITY,          /* Supercat */
    AGILITY,          /* Strongcat */
    GUARD,            /* Fear Factor */
    FORTUNE,          /* Ballooner */
    HARVEST,          /* Explorer */
    FORTUNE,          /* Exchanger */
    CRAFT,            /* Gastronomy */
    GUARD, GUARD,     /* Resilience */
    BATTLE,           /* Temper */
    BATTLE,           /* Kickboxer */
    BATTLE,           /* Fighter */
    AGILITY,          /* Vine Climber */
    AGILITY,          /* Vine Master */
    HARVEST,          /* Supercarver */
    AGILITY,          /* Landing */
    BATTLE,           /* Constructor */
    BATTLE,           /* Dance */
    BATTLE,           /* Bulldozer */
    HARVEST,          /* Scavenger */
    GUARD,            /* Bonus Skills */
    BATTLE,           /* Knock-Out */
    FORTUNE,          /* Crazy Lucky Cat */
};

/* A kind's icon, one of the game's own: a piece of equipment's (its box type and ID) or an item's. */
#define ITEM 0xff
static const struct {
  u8 type;
  u16 id;
} kind_icons[KINDS] = {
    [BATTLE] = {EQUIPMENT_MELEE, 3}, /* a great sword */
    [GUARD] = {2, 1},                /* a plate */
    [AGILITY] = {0, 1},              /* leggings */
    [HARVEST] = {ITEM, 145},         /* a pickaxe */
    [CRAFT] = {ITEM, 1},             /* a book of combos */
    [FORTUNE] = {ITEM, 890},         /* a coin */
};

static u8 *chef_record(u32 i) { return *rf_hall_save + SAVE_CHEFS + i * FELYNE_BYTES; }

/* What chef `i` makes of a meal of categories `a` and `b`, as the game's roll reads it. */
static u32 mood_of(u32 i, u32 a, u32 b) {
  const u8 *chef = chef_record(i);
  if (rf_felyne_always_cook && rf_felyne_always_cook()) return DREAMING;
  if (chef[CHEF_TYPE] >= CHEF_TYPES) return ASLEEP;
  const s8 *taste = rf_kitchen_tastes + chef[CHEF_TYPE] * TASTES;
  const s32 liked = taste[a] + (a == b ? 0 : taste[b]);
  return liked >= KEEN ? DREAMING : liked > 0 ? LISTENING : ASLEEP;
}

/* The kind of skill chef `i` dreams of until the next meal, or KINDS for a chef with no skills. */
static u32 dream_of(u32 i) {
  const u8 *chef = chef_record(i);
  u8 has[CHEF_SKILL_SLOTS];
  u32 n = 0;
  for (u32 k = 0; k < CHEF_SKILL_SLOTS; k++) {
    const u8 skill = chef[CHEF_SKILLS + k];
    if (skill && skill < SKILL_COUNT) has[n++] = kinds[skill];
  }
  if (!n) return KINDS;
  u32 h = (rf_save_more()->meal_turn >> 1) * 0x9e3779b1u + chef[CHEF_NAME] * 0x85ebca6bu + i;
  h = (h ^ h >> 15) * 0x2c1b3c6du;
  return has[(h ^ h >> 13) % n];
}

/* Once a frame: a meal eaten, and its wearing off, each count one. */
static void count_meal(void) {
  const u8 *save = *rf_hall_save;
  if (!save) return;
  u8 *turn = &rf_save_more()->meal_turn;
  if ((save[(u32)rf_hall_eaten_flag] != 0) != (*turn & 1)) (*turn)++;
}

/* ---- the bubbles ---- */

struct part {
  s8 x, y;
  u8 w, h;
  u32 rgb;
};
#define INK 0x141414

static void paint(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb) {
  rf_call9(rf_fill, (u32)hud, (u32)x & 0xffff, (u32)y & 0xffff, (u32)w, (u32)h, rgb >> 16,
           (rgb >> 8) & 0xff, rgb & 0xff, 0xff);
}
static void paint_all(u8 *hud, s32 x, s32 y, const struct part *p, u32 n) {
  for (; n--; p++) paint(hud, x + p->x, y + p->y, p->w, p->h, p->rgb);
}
#define PAINT(hud, x, y, parts) paint_all(hud, x, y, parts, sizeof(parts) / sizeof((parts)[0]))

/* A box w by h with its corners off, a dark line round it. */
static void bubble_box(u8 *hud, s32 x, s32 y, s32 w, s32 h, u32 rgb) {
  paint(hud, x + 1, y - 1, w - 2, h + 2, INK);
  paint(hud, x - 1, y + 1, w + 2, h - 2, INK);
  paint(hud, x, y, w, h, INK);
  paint(hud, x + 1, y, w - 2, h, rgb);
  paint(hud, x, y + 1, w, h - 2, rgb);
}

/* From the bubble's left top: "...", and "zz". */
static const struct part dots[] = {{4, 5, 2, 2, INK}, {7, 5, 2, 2, INK}, {10, 5, 2, 2, INK}};
static const struct part zs[] = {
    {3, 2, 5, 1, INK},  {6, 3, 1, 1, INK},  {5, 4, 1, 1, INK},  {4, 5, 1, 1, INK}, {3, 6, 5, 1, INK},
    {9, 5, 4, 1, INK},  {11, 6, 1, 1, INK}, {10, 7, 1, 1, INK}, {9, 8, 4, 1, INK},
};
#define SMALL_W 16
#define SMALL_H 11
#define DREAM 20
#define TAIL 4
#define DREAM_EDGE 0xe8d8b0
#define DREAM_FILL 0x4a4038

/* A dream's icon at (x, y), in its box, DREAM square. */
static void dream_icon(u8 *hud, u32 dream, s32 x, s32 y) {
  bubble_box(hud, x - 2, y - 2, DREAM, DREAM, DREAM_EDGE);
  paint(hud, x - 1, y - 1, DREAM - 2, DREAM - 2, DREAM_FILL);
  if (kind_icons[dream].type == ITEM)
    rf_call8(rf_item_icon, (u32)hud, kind_icons[dream].id, (u32)x, (u32)y, ICON, ICON, 0, 0xff);
  else
    rf_call9(rf_equipment_icon, (u32)hud, kind_icons[dream].type, kind_icons[dream].id, (u32)x,
             (u32)y, ICON, ICON, 0xff, 0);
}

/* "zz" or "...", SMALL_W by SMALL_H from (x, y), with a tail or without. */
static void small_bubble(u8 *hud, u32 mood, s32 x, s32 y, int tail) {
  const u32 rgb = mood == ASLEEP ? 0x8c96af : 0xe1e1e1;
  const s32 middle = x + SMALL_W / 2;
  if (tail) paint(hud, middle - 2, y + SMALL_H, 5, 3, INK);
  bubble_box(hud, x, y, SMALL_W, SMALL_H, rgb);
  if (tail) paint(hud, middle - 1, y + SMALL_H, 3, 2, rgb);
  if (mood == ASLEEP) PAINT(hud, x, y, zs);
  else PAINT(hud, x, y, dots);
}

/* A chef's bubble, its tail's tip at (x, y). */
static void bubble(u8 *hud, u32 i, u32 mood, s32 x, s32 y) {
  const u32 dream = mood == DREAMING ? dream_of(i) : KINDS;
  if (rf_ratio_about) rf_ratio_about(x, y);
  if (dream < KINDS) {
    /* A puff up to it, as a thought has. */
    paint(hud, x - 2, y - 3, 4, 4, INK);
    paint(hud, x - 1, y - 2, 2, 2, DREAM_EDGE);
    dream_icon(hud, dream, x - ICON / 2, y - TAIL - DREAM + 2);
  } else {
    small_bubble(hud, mood, x - SMALL_W / 2, y - TAIL - SMALL_H, 1);
  }
  if (rf_ratio_done) rf_ratio_done();
}

/* ---- the chefs, in the kitchen ---- */

/*
 * While the menu's open the chefs stand in a row on the counter, in the order hired, held by their
 * script in this action: from x 4900, 65 apart. LINE_CLOSER brings the fifth clear of the list.
 */
#define LINE_ACTION 150
#define LINE_X 4900.0f
#define LINE_CLOSER 0.83f
#define HEAD 106.0f /* over the hat */
#define M_STAND 1001
#define M_CHEER 1091 /* a leap, a paw in the air: chef-duel.c's "ready to cook" */
#define CHEER_FRAMES 100.0f /* to the end of its first leap; it has two, 214 long */
#define CHEER_BLEND 8
#define STAND_BLEND 16
#define DOZE 0.35f  /* the speed a sleeping chef breathes at */

static u8 *actors[CHEF_COUNT];
static u8 moods[CHEF_COUNT]; /* each chef's last, + 1 */
static u8 cheering[CHEF_COUNT];
static float homes[CHEF_COUNT]; /* where in the row the game put them; 0 out of it */
static u8 open_for; /* pad reads until the menu counts as closed */
#define OPEN_FOR 4

static u8 *actor_at(u32 i) {
  u8 *a = actors[i];
  return rf_in_ram_words(a) && a[PERSON] == PERSON_CHEF && *(u16 *)(a + WHICH_CHEF) == i ? a : 0;
}

/* The chefs' actors, from the game's check of one, through the town's links. */
static void meet_chefs(u8 *npc) {
  if (!rf_in_ram_words(npc) || npc[PERSON] != PERSON_CHEF) return;
  const u16 self = *(u16 *)(npc + WHICH_CHEF);
  if (self < CHEF_COUNT && actors[self] == npc) return;
  for (u32 dir = 0; dir < 2; dir++) {
    u8 *a = npc;
    for (u32 n = 0; n < 16 && rf_in_ram_words(a); n++) {
      const u16 i = *(u16 *)(a + WHICH_CHEF);
      if (a[PERSON] == PERSON_CHEF && i < CHEF_COUNT) actors[i] = a;
      a = *(u8 **)(a + (dir ? PREV : NEXT));
    }
  }
}

static void stand_at(u8 *a, float x) {
  *(float *)(a + POS_A) = x;
  *(float *)(a + UNIT_POSITION) = x;
  *(float *)(a + POS_C) = x;
}

/* A chef in the menu's row; none, on their way there or elsewhere. */
static u8 *in_line(u32 i) {
  u8 *a = actor_at(i);
  return a && a[UNIT_ACTION] == LINE_ACTION ? a : 0;
}

/* A chef's mood with no pair to have one about: not a change of heart. */
#define NO_MOOD 0xff

/* The chef's part in it: a cheer as the pair wins them over, a slow breath asleep. */
static void act_out(u32 i, u8 *a, u32 mood) {
  if (mood == DREAMING && moods[i] != DREAMING + 1 && !cheering[i]) {
    felyne_play(a, M_CHEER, CHEER_BLEND);
    cheering[i] = 1;
  } else if (cheering[i] && *(u16 *)(a + UNIT_MOTION) == M_CHEER &&
             *(const float *)(a + UNIT_MOTION_FRAME) >= CHEER_FRAMES) {
    felyne_play(a, M_STAND, STAND_BLEND);
    cheering[i] = 0;
  }
  if (mood != NO_MOOD) moods[i] = (u8)(mood + 1);
  *(float *)(a + RATE) = mood == ASLEEP && !cheering[i] ? DOZE : 1.0f;
}

/*
 * Each frame, from the pad: once the menu's gone, the chefs are the game's again. On a meal chosen it
 * has them cheer (1090) at once, still in the row, so only our own cheer is stopped. They keep
 * their places: the game sets them anew as they leave the row, and moving them back would show.
 */
static void close_menu(void) {
  for (u32 i = 0; i < CHEF_COUNT; i++)
    if (homes[i] != 0.0f && !in_line(i)) homes[i] = 0.0f;
  if (!open_for || --open_for) return;
  for (u32 i = 0; i < CHEF_COUNT; i++) {
    u8 *a = actor_at(i);
    if (a && moods[i]) *(float *)(a + RATE) = 1.0f;
    if (a && cheering[i] && *(u16 *)(a + UNIT_MOTION) == M_CHEER) felyne_play(a, M_STAND, STAND_BLEND);
    moods[i] = cheering[i] = 0;
  }
}

/* Where a chef's bubble goes on the screen: over the hat. */
static int over_head(const u8 *a, s32 *x, s32 *y) {
  u8 *camera = *rf_camera;
  if (!camera) return 0;
  const float *at = (const float *)(a + UNIT_POSITION);
  float head[4] __attribute__((aligned(16))) = {at[0], at[1] + HEAD, at[2], 1.0f};
  float out[4] __attribute__((aligned(16)));
  if (rf_ratio_hold) rf_ratio_hold();
  ((void (*)(u8 *, float *, const float *))rf_project)(camera, out, head);
  if (rf_ratio_done) rf_ratio_done();
  if (!(out[3] > 0.0f) || !(out[2] >= 0.0f)) return 0;
  *x = (s32)out[0];
  *y = (s32)out[1];
  return *x > 0 && *x < 480 && *y > 0 && *y < 272;
}

/* ---- the bubbles alone, at the table ---- */

/* The first's icon, and how far apart: a row under the effects, in hall-meals.c's table_effect_rect. */
#define ROW_X 12
#define ROW_Y 197
#define ROW_APART 26

/* Over the effects' window, once it's drawn. */
static void draw_table_dreams(u8 *hud, u32 a, u32 b) {
  s32 x = ROW_X;
  for (u32 i = 0; i < CHEF_COUNT; i++) {
    if (chef_record(i)[CHEF_STATE] != CHEF_HIRED) continue;
    const u32 mood = mood_of(i, a, b), dream = mood == DREAMING ? dream_of(i) : KINDS;
    if (dream < KINDS) dream_icon(hud, dream, x, ROW_Y);
    else small_bubble(hud, mood, x, ROW_Y + (ICON - SMALL_H) / 2, 0);
    x += ROW_APART;
  }
}

/* In the kitchen, as the menu draws, each frame: `a` and `b` are the pair's categories, or `a` is
 * NO_PAIR or NO_PICK. */
static void draw_dreams(u8 *hud, u32 a, u32 b) {
  open_for = OPEN_FOR;
  for (u32 i = 0; i < CHEF_COUNT; i++) {
    u8 *chef = in_line(i);
    if (!chef) continue;
    if (homes[i] == 0.0f) homes[i] = *(const float *)(chef + UNIT_POSITION);
    stand_at(chef, LINE_X + (homes[i] - LINE_X) * LINE_CLOSER);
    const u32 mood = a >= NO_PICK ? NO_MOOD : mood_of(i, a, b);
    if (a == NO_PICK) moods[i] = 0;
    act_out(i, chef, mood);
    s32 x, y;
    if (mood != NO_MOOD && rf_project && rf_camera && over_head(chef, &x, &y)) bubble(hud, i, mood, x, y);
  }
}
