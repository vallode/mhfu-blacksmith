/*
 * Reward screen categories (baked in): tints each occupied quest reward cell's
 * 22x22 background by where it came from (Quest, Bonus, Capture, Break, Pact,
 * Elite) and draws a matching source label above the reward box for the
 * hovered slot.
 * See src/patches/reward-colors.ts, which finds every address per disc.
 *
 * Hooks (hook 8):
 * - rewardRoll's per-draw rand() call: distinguishes the quest's main table
 *   (0x8000, Quest) from its extra and conditional tables (Bonus), independent
 *   of whether Poogie's luck is enabled.
 * - cap_break's picker() call (shared with perks-fortune.c when Guild perks
 *   are linked): distinguishes Capture ($s2 in the capture probability tables)
 *   from Break ($s2 in the break table) for slots 16..31.
 * - rewardRoll's call to cap_break: runs cap_break, then mirrors the game's
 *   two selection sorts (0..15 and 16..31) on a snapshot of the item IDs so
 *   the 32 category tags follow the sorted slots exactly.
 * - reward_grid's call right between the 32 black cell fills and the 32 item
 *   icons: draws the tinted cell backgrounds underneath the icons and the
 *   source label box beside the Zenny box for the hovered slot.
 * - reward_grid's last call, after the icons and the cursor (the same
 *   function with 0): stamps a snout over the rewards Poogie's luck made
 *   rarer (rf_reward_picked, from poogie.c's picker), and a purple gem over
 *   an elite's draws (rf_reward_elite_draws, from elite.c).
 *   The main table's draws the Hunter's Pact added are tagged Pact
 *   (rf_reward_pact_draws, from pact.c).
 *
 * Mod-added rewards (Elder Hoard in perks-fortune.c, Hunter's Pact in pact.c)
 * run in RF_HOOK_REWARDS after the sort and tag their slots via rf_reward_tag.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/reward-colors.ts). */
extern u8 *const rf_reward_quest[];         /* global holding the quest object */
extern const u8 rf_reward_cap_prob[];       /* cap_break's capture probability tables */
extern const u8 rf_reward_roll_site[];      /* hook 8 site: rewardRoll's draw-chance rand() */
extern const u8 rf_reward_cap_break_site[]; /* hook 8 site: rewardRoll's call to cap_break */
extern const u8 rf_reward_cap_pick_site[];  /* hook 8 site: cap_break's call to picker */
extern const u8 rf_reward_grid_site[];      /* hook 8 site: reward_grid's call before icons */
extern const u8 rf_reward_grid_end_site[];  /* hook 8 site: reward_grid's last call, after them */

/* Save's reward box: 32 slots of { u16 item, s16 amount }. */
#define SLOTS 32
#define QUEST_SLOTS 16

/* HUD object fields for the reward screen (send-all.c). */
#define STATE_TAKE 1
#define STATE_SWAP 3

/* Reward grid layout (4 rows x 8 cols, 22x22 cells, 28x24 pitch). */
#define GRID_X 0xe8
#define GRID_Y 0x2c
#define GRID_STEP_X 0x1c
#define GRID_STEP_Y 0x18
#define GRID_CELL 0x16

/* Cell background tint alpha (over the game's solid black 22x22 cell). */
#define TINT_ALPHA 0x68
#define TINT_ALPHA_DIM 0x28
#define LABEL_ALPHA 0xff
#define LABEL_ALPHA_DIM 0x60

/* Source label box above the reward grid, matching the Zenny box (x=360, y=4, h=24). */
#define LABEL_X 216
#define LABEL_Y 4
#define LABEL_W 140
#define LABEL_H 24
#define SWATCH_X 224
#define SWATCH_Y 12
#define SWATCH_SIZE 8

static const rf_rect label_rect = {
    LABEL_X, LABEL_Y, LABEL_W, LABEL_H, 14, 14, 0, 0, LABEL_X + 20, 10, 16, {0},
};

/* Indexed by the colour-blind mode (colour-blind.c), then RF_REWARD_* (0 unused). */
static const u8 tints[3][7][3] = {
    {
        {0, 0, 0},
        {0x40, 0x80, 0xd0}, /* Quest: steel blue */
        {0xd8, 0xa8, 0x20}, /* Bonus: gold */
        {0x30, 0xb8, 0x60}, /* Capture: emerald green */
        {0xe0, 0x68, 0x20}, /* Break: orange */
        {0xb0, 0x00, 0x40}, /* Pact: crimson */
        {0xb8, 0x38, 0xd8}, /* Elite: purple */
    },
    /* Red-green: the same six, further apart in lightness. */
    {{0, 0, 0}, {0x20, 0x58, 0xe8}, {0xff, 0xe0, 0x40}, {0x58, 0xa8, 0x88}, {0xa0, 0x3c, 0x00}, {0x90, 0x08, 0x70}, {0xf0, 0xa8, 0xff}},
    /* Blue-yellow. */
    {{0, 0, 0}, {0x2c, 0x58, 0xe0}, {0xff, 0xd8, 0x50}, {0x50, 0xc8, 0x70}, {0xe0, 0x40, 0x10}, {0x88, 0x30, 0x58}, {0xc8, 0x78, 0xf0}},
};

/*
 * Poogie's snout, stamped on a cell's bottom-right corner over the icon: an
 * 8x6 wide oval with two nostrils, as runs of one colour {x, y, width, colour}:
 *
 *   .OOOOOO.
 *   OHHPPPPO
 *   OPNPPNPO
 *   OPNPPNPO
 *   OSPPPPSO
 *   .OOOOOO.
 */
#define STAMP_W 8
#define STAMP_H 6
#define STAMP_X (GRID_CELL - STAMP_W)
#define STAMP_Y (GRID_CELL - STAMP_H)
enum { SNOUT_OUTLINE, SNOUT_PINK, SNOUT_LIGHT, SNOUT_NOSTRIL, SNOUT_SHADE };
static const u8 snout_colours[5][3] = {
    {0x50, 0x1c, 0x2c}, {0xf0, 0x90, 0xa8}, {0xff, 0xd0, 0xdc}, {0x6c, 0x24, 0x38}, {0xc8, 0x68, 0x84},
};
#define O SNOUT_OUTLINE
#define P SNOUT_PINK
#define H SNOUT_LIGHT
#define N SNOUT_NOSTRIL
#define S SNOUT_SHADE
static const u8 snout[][4] = {
    {1, 0, 6, O},                                                                 /* .OOOOOO. */
    {0, 1, 1, O}, {1, 1, 2, H}, {3, 1, 4, P}, {7, 1, 1, O},                       /* OHHPPPPO */
    {0, 2, 1, O}, {1, 2, 1, P}, {2, 2, 1, N}, {3, 2, 2, P}, {5, 2, 1, N}, {6, 2, 1, P}, {7, 2, 1, O},
    {0, 3, 1, O}, {1, 3, 1, P}, {2, 3, 1, N}, {3, 3, 2, P}, {5, 3, 1, N}, {6, 3, 1, P}, {7, 3, 1, O},
    {0, 4, 1, O}, {1, 4, 1, S}, {2, 4, 4, P}, {6, 4, 1, S}, {7, 4, 1, O},         /* OSPPPPSO */
    {1, 5, 6, O},                                                                 /* .OOOOOO. */
};
#undef O
#undef P
#undef H
#undef N
#undef S

/*
 * An elite's gem, stamped on a cell's top-left corner over the icon, clear of
 * the snout: a 7x7 purple diamond, as runs as the snout's:
 *
 *   ...O...
 *   ..OLO..
 *   .OLCCO.
 *   OLCCCSO
 *   .OCCSO.
 *   ..OSO..
 *   ...O...
 */
#define GEM_X 1
#define GEM_Y 1
enum { GEM_OUTLINE, GEM_LIGHT, GEM_FACE, GEM_SHADE };
static const u8 gem_colours[4][3] = {
    {0x2c, 0x0c, 0x40}, {0xe0, 0xb8, 0xff}, {0xa8, 0x48, 0xe8}, {0x70, 0x28, 0xa8},
};
#define O GEM_OUTLINE
#define L GEM_LIGHT
#define C GEM_FACE
#define S GEM_SHADE
static const u8 gem[][4] = {
    {3, 0, 1, O},                                                     /* ...O... */
    {2, 1, 1, O}, {3, 1, 1, L}, {4, 1, 1, O},                         /* ..OLO.. */
    {1, 2, 1, O}, {2, 2, 1, L}, {3, 2, 2, C}, {5, 2, 1, O},           /* .OLCCO. */
    {0, 3, 1, O}, {1, 3, 1, L}, {2, 3, 3, C}, {5, 3, 1, S}, {6, 3, 1, O}, /* OLCCCSO */
    {1, 4, 1, O}, {2, 4, 2, C}, {4, 4, 1, S}, {5, 4, 1, O},           /* .OCCSO. */
    {2, 5, 1, O}, {3, 5, 1, S}, {4, 5, 1, O},                         /* ..OSO.. */
    {3, 6, 1, O},                                                     /* ...O... */
};
#undef O
#undef L
#undef C
#undef S

static const char *const labels[7] = {
    0,
    "~C22Quest Reward~C00",
    "~C05Bonus Reward~C00",
    "~C03Capture Reward~C00",
    "~C11Break Reward~C00",
    "~C13Pact Reward~C00",
    "~C16Elite Reward~C00",
};

static u8 *save;
static u8 cat[SLOTS];
static u8 lucky[SLOTS]; /* Poogie's luck made the slot's reward rarer */
static u16 slot_item[SLOTS];
/* The main table's first draw: its slot's pick is replaced by the list's forced first entry. */
#define NO_SLOT 0xff
static u8 forced_first; /* the quest has a main table whose forced pick isn't made yet */
static u8 forced_slot;  /* that pick's slot, once its draw passed; else NO_SLOT */
static u8 pending_lucky; /* the last pick into no slot was lucky, for rf_reward_tag_pick */
static u16 pending_item;
static u8 active;
static u8 rolling;
static u8 main_done;
static u8 main_draw;    /* the main table's draws so far in this roll */
static u16 elite_draws; /* bit k: the main table's kth draw is an elite's (elite.c) */
static u16 pact_draws;  /* and the Hunter's Pact's (pact.c) */

static void reset_roll(void) {
  for (u32 k = 0; k < SLOTS; k++) {
    cat[k] = 0;
    lucky[k] = 0;
    slot_item[k] = 0;
  }
  rolling = 1;
  main_done = 1;
  main_draw = 0;
  pending_lucky = 0;
  if (rf_in_ram(rf_reward_quest)) {
    const u8 *q = *rf_reward_quest;
    if (rf_in_ram(q)) {
      const u16 *tables = *(const u16 *const *)(q + QUEST_REWARDS);
      if (rf_in_ram(tables) && tables[0] == REWARDS_MAIN) main_done = 0;
    }
  }
  forced_first = !main_done;
  forced_slot = NO_SLOT;
}

/* Matches rewardRoll's exact selection sort (EU 0x0887004C..0x08870160). */
static void mirror_sort(u16 *items, u32 from, u32 to) {
  for (u32 i = from; i + 1 < to; i++) {
    for (u32 j = i + 1; j < to; j++) {
      if (items[j] == 0) continue;
      if (items[j] < items[i]) {
        const u16 ti = items[i];
        items[i] = items[j];
        items[j] = ti;
        const u8 tc = cat[i];
        cat[i] = cat[j];
        cat[j] = tc;
        const u8 tl = lucky[i];
        lucky[i] = lucky[j];
        lucky[j] = tl;
      }
    }
  }
}

static void tag(u32 slot, u8 category, int take_luck) {
  if (slot >= SLOTS || category > RF_REWARD_ELITE || !save) return;
  cat[slot] = category;
  slot_item[slot] = *(const u16 *)(save + SAVE_REWARDS + slot * 4);
  lucky[slot] = take_luck && pending_lucky && pending_item == slot_item[slot];
  pending_lucky = 0;
  active = 1;
}

void rf_reward_tag(u32 slot, u8 category) { tag(slot, category, 0); }
void rf_reward_tag_pick(u32 slot, u8 category) { tag(slot, category, 1); }

void rf_reward_picked(const u16 *quantity, u32 item, u32 is_lucky) {
  if (!save) return;
  const u32 base = (u32)save + SAVE_REWARDS + 2;
  const u32 addr = (u32)quantity;
  const int found = item && item != 0xffff;
  pending_lucky = 0;
  if (addr < base || addr >= base + SLOTS * 4 || ((addr - base) & 3)) {
    /* Into no slot: a carve, or a mod's reward that rf_reward_tag places next. */
    pending_lucky = found && is_lucky;
    pending_item = (u16)item;
    return;
  }
  if (!rolling) reset_roll();
  const u32 slot = (addr - base) >> 2;
  /* The main table's first entry replaces its first pick, so that pick's luck doesn't count. */
  const int forced = forced_first && slot == forced_slot;
  if (forced) forced_first = 0;
  lucky[slot] = found && is_lucky && !forced;
}

u32 rf_reward_lucky(u32 slot) { return slot < SLOTS && lucky[slot]; }

u8 rf_reward_category(u32 slot) { return slot < SLOTS ? cat[slot] : 0; }

const char *rf_reward_label(u32 c) { return labels[c && c <= RF_REWARD_ELITE ? c : RF_REWARD_QUEST]; }

const u8 *rf_reward_rgb(u32 c) {
  return tints[rf_colour_blind ? rf_colour_blind() : 0][c && c <= RF_REWARD_ELITE ? c : RF_REWARD_QUEST];
}

void rf_reward_elite_draws(u32 draws) { elite_draws = (u16)draws; }

void rf_reward_pact_draws(u32 draws) { pact_draws = (u16)draws; }

static const struct rf_reward_grid stock_grid = {GRID_X, GRID_Y, GRID_STEP_X, GRID_STEP_Y, GRID_CELL, 8};

void rf_reward_tint(u8 *hud, const struct rf_reward_grid *g, const u8 *cats, const u16 *slots, u32 n,
                    s32 hovered) {
  const u8(*tint_rgb)[3] = tints[rf_colour_blind ? rf_colour_blind() : 0];
  const u32 state = hud[HUD_STATE];
  const int dim = state == STATE_SWAP;
  const u32 alpha = dim ? TINT_ALPHA_DIM : TINT_ALPHA;
  for (u32 k = 0; k < n; k++) {
    const u8 c = cats[k];
    if (!slots[k * 2] || !c || c > RF_REWARD_ELITE) continue;
    const u32 x = g->x + (k % g->cols) * g->step_x;
    const u32 y = g->y + (k / g->cols) * g->step_y;
    rf_call9(rf_fill, (u32)hud, x, y, g->cell, g->cell, tint_rgb[c][0], tint_rgb[c][1],
             tint_rgb[c][2], alpha);
  }
  if (hovered < 0 || (u32)hovered >= n || state < STATE_TAKE || state > STATE_SWAP) return;
  const u8 c = cats[hovered];
  if (!slots[hovered * 2] || !c || c > RF_REWARD_ELITE || !labels[c]) return;
  const u32 la = dim ? LABEL_ALPHA_DIM : LABEL_ALPHA;
  rf_draw_window(hud, &label_rect, labels[c], la);
  rf_call9(rf_fill, (u32)hud, SWATCH_X, SWATCH_Y, SWATCH_SIZE, SWATCH_SIZE, tint_rgb[c][0],
           tint_rgb[c][1], tint_rgb[c][2], la);
}

/*
 * The reward box, while the hunter's own reward screen shows tags; else 0.
 * A tag (and a snout) holds while its slot keeps the item it was given.
 */
static const u16 *shown_box(const u8 *hud) {
  if (!active || !save || !hud) return 0;
  if (!rf_game_task_loaded()) {
    active = 0;
    return 0;
  }
  if (hud[HUD_COMRADE]) return 0;
  const u16 *box = (const u16 *)(save + SAVE_REWARDS);
  for (u32 k = 0; k < SLOTS; k++) {
    if (box[k * 2] && slot_item[k] && box[k * 2] != slot_item[k]) {
      cat[k] = 0;
      lucky[k] = 0;
    }
  }
  return box;
}

static void draw_grid(u8 *hud) {
  const u16 *box = shown_box(hud);
  if (!box) return;
  rf_reward_tint(hud, &stock_grid, cat, box, SLOTS, hud[HUD_CURSOR]);
}

/* Draws a stamp's runs ({x, y, width, colour}) at (x, y). */
static void stamp(u8 *hud, u32 x, u32 y, const u8 (*runs)[4], u32 n, const u8 (*colours)[3], u32 alpha) {
  for (u32 r = 0; r < n; r++) {
    const u8 *run = runs[r];
    const u8 *rgb = colours[run[3]];
    rf_call9(rf_fill, (u32)hud, x + run[0], y + run[1], run[2], 1, rgb[0], rgb[1], rgb[2], alpha);
  }
}

/*
 * Over the icons and the cursor: Poogie's snout on each reward its luck made
 * rarer, and an elite's gem on each of its draws.
 */
static void draw_stamps(u8 *hud) {
  const u32 alpha = hud[HUD_STATE] == STATE_SWAP ? LABEL_ALPHA_DIM : LABEL_ALPHA;
  const u16 *box = shown_box(hud);
  if (box) {
    for (u32 k = 0; k < SLOTS; k++) {
      if (!box[k * 2]) continue;
      const u32 x = GRID_X + (k % 8) * GRID_STEP_X;
      const u32 y = GRID_Y + (k / 8) * GRID_STEP_Y;
      if (cat[k] == RF_REWARD_ELITE) {
        stamp(hud, x + GEM_X, y + GEM_Y, gem, sizeof gem / sizeof gem[0], gem_colours, alpha);
      }
      if (lucky[k]) {
        stamp(hud, x + STAMP_X, y + STAMP_Y, snout, sizeof snout / sizeof snout[0], snout_colours,
              alpha);
      }
    }
  }
  if (rf_wishlist_draw_rewards && save && hud && rf_game_task_loaded() && !hud[HUD_COMRADE]) {
    rf_wishlist_draw_rewards(hud, (const u16 *)(save + SAVE_REWARDS), hud[HUD_CURSOR], alpha);
  }
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 site = m->site;

  if (site == (u32)rf_reward_roll_site) {
    if (m->handled) return;
    if (!rolling) reset_roll();
    const u32 r = ((u32 (*)(u32, u32))m->game)(m->args[0], m->args[1]);
    m->result = (s32)r;
    m->handled = 1;
    const s32 threshold = (s32)(s8)(u32)m->s0;
    const s32 roll = (s32)(r & 0x1f);
    if (roll < threshold) {
      const u32 slot = m->s2 >> 2;
      if (slot < QUEST_SLOTS) {
        const int elite = !main_done && main_draw < 16 && ((elite_draws >> main_draw) & 1);
        const int pact = !main_done && main_draw < 16 && ((pact_draws >> main_draw) & 1);
        cat[slot] = main_done ? RF_REWARD_BONUS
                    : elite   ? RF_REWARD_ELITE
                    : pact    ? RF_REWARD_PACT
                              : RF_REWARD_QUEST;
      }
      if (!main_done) main_draw++;
      /* The main table's first passing draw is its forced pick's. */
      if (forced_first && forced_slot == NO_SLOT && !main_done && slot < QUEST_SLOTS) {
        forced_slot = (u8)slot;
      }
    } else {
      main_done = 1;
      /* Over before any draw passed: no forced pick to wait for. */
      if (forced_slot == NO_SLOT) forced_first = 0;
    }
    return;
  }

  if (site == (u32)rf_reward_cap_pick_site) {
    /* Observe without handling so perks-fortune.c (or the stub) makes the call. */
    if (save) {
      const u32 addr = m->args[1];
      const u32 base = (u32)save + SAVE_REWARDS + 2;
      if (addr >= base && ((addr - base) & 3) == 0) {
        const u32 slot = (addr - base) >> 2;
        if (slot >= QUEST_SLOTS && slot < SLOTS) {
          if (!rolling) reset_roll();
          cat[slot] = m->s2 >= (u32)rf_reward_cap_prob ? RF_REWARD_CAPTURE : RF_REWARD_BREAK;
          active = 1;
        }
      }
    }
    return;
  }

  if (site == (u32)rf_reward_cap_break_site) {
    if (m->handled) return;
    if (!rolling) reset_roll();
    m->result = (s32)((u32 (*)(u32))m->game)(m->args[0]);
    m->handled = 1;
    if (save) {
      const u16 *box = (const u16 *)(save + SAVE_REWARDS);
      for (u32 k = 0; k < SLOTS; k++) slot_item[k] = box[k * 2];
      mirror_sort(slot_item, 0, QUEST_SLOTS);
      mirror_sort(slot_item, QUEST_SLOTS, SLOTS);
      active = 1;
    }
    rolling = 0;
    /* The quest's one roll is made: the next quest's elites and pacts start afresh. */
    elite_draws = 0;
    pact_draws = 0;
    return;
  }

  if (site == (u32)rf_reward_grid_site) {
    if (m->handled) return;
    draw_grid((u8 *)m->args[0]);
    /* Let the stub make the game's 0x08832b98(hud, 1) call right after. */
    return;
  }

  if (site == (u32)rf_reward_grid_end_site) {
    if (m->handled) return;
    /* The game's 0x08832b98(hud, 0) first, then the stamps over what it finished. */
    m->result = (s32)((u32 (*)(u32, u32))m->game)(m->args[0], m->args[1]);
    m->handled = 1;
    draw_stamps((u8 *)m->args[0]);
  }
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  if ((active || rolling || elite_draws || pact_draws) && !rf_game_task_loaded()) {
    active = 0;
    rolling = 0;
    elite_draws = 0;
    pact_draws = 0;
  }
}

void rf_reward_colors_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  active = 0;
  rolling = 0;
  main_done = 0;
  forced_first = 0;
  forced_slot = NO_SLOT;
  pending_lucky = 0;
  main_draw = 0;
  elite_draws = 0;
  pact_draws = 0;
  for (u32 k = 0; k < SLOTS; k++) {
    cat[k] = 0;
    lucky[k] = 0;
    slot_item[k] = 0;
  }
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
