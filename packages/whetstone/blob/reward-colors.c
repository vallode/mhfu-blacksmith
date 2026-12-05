/*
 * Reward screen categories (baked in): tints each occupied quest reward cell's
 * 22x22 background by where it came from (Quest, Bonus, Capture, Break, Pact)
 * and draws a matching source label above the reward box for the hovered slot.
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
 *
 * Mod-added rewards (Elder Hoard in perks-fortune.c, Hunter's Pact in pact.c)
 * run in RF_HOOK_REWARDS after the sort and tag their slots via rf_reward_tag.
 */
#include "rf.h"

/* Found per disc (src/patches/reward-colors.ts). */
extern const u8 rf_game_task[];             /* game_task.ovl's load address */
extern const u8 rf_fill[];                  /* fill(hud, x, y, w, h, r, g, b, [sp] alpha) */
extern const u8 rf_window[];                /* window(hud, rect, text, alpha) */
extern u8 *const rf_reward_quest[];         /* global holding the quest object */
extern const u8 rf_reward_cap_prob[];       /* cap_break's capture probability tables */
extern const u8 rf_reward_roll_site[];      /* hook 8 site: rewardRoll's draw-chance rand() */
extern const u8 rf_reward_cap_break_site[]; /* hook 8 site: rewardRoll's call to cap_break */
extern const u8 rf_reward_cap_pick_site[];  /* hook 8 site: cap_break's call to picker */
extern const u8 rf_reward_grid_site[];      /* hook 8 site: reward_grid's call before icons */

/* Save's reward box: 32 slots of { u16 item, s16 amount }. */
#define REWARD_BOX 0x390
#define SLOTS 32
#define QUEST_SLOTS 16

/* Quest object's reward table pointer and main-table kind. */
#define QUEST_TABLES 0x5c
#define TABLE_MAIN 0x8000

/* HUD object fields for the reward screen (send-all.c). */
#define HUD_STATE 0x120a
#define HUD_CURSOR 0x120c
#define HUD_COMRADE 0x1218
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

typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_h;
  u8 pad[2];
} rf_rect;

static const rf_rect label_rect = {
    LABEL_X, LABEL_Y, LABEL_W, LABEL_H, 14, 14, 0, 0, LABEL_X + 20, 10, 16, {0},
};

/* Indexed by the colour-blind mode (colour-blind.c), then RF_REWARD_* (0 unused). */
static const u8 tints[3][6][3] = {
    {
        {0, 0, 0},
        {0x40, 0x80, 0xd0}, /* Quest: steel blue */
        {0xd8, 0xa8, 0x20}, /* Bonus: gold */
        {0x30, 0xb8, 0x60}, /* Capture: emerald green */
        {0xe0, 0x68, 0x20}, /* Break: orange */
        {0xb8, 0x38, 0xd8}, /* Pact: purple/magenta */
    },
    /* Red-green: the same five, further apart in lightness. */
    {{0, 0, 0}, {0x20, 0x58, 0xe8}, {0xff, 0xe0, 0x40}, {0x58, 0xa8, 0x88}, {0xa0, 0x3c, 0x00}, {0xf0, 0xa8, 0xff}},
    /* Blue-yellow. */
    {{0, 0, 0}, {0x2c, 0x58, 0xe0}, {0xff, 0xd8, 0x50}, {0x50, 0xc8, 0x70}, {0xe0, 0x40, 0x10}, {0xc8, 0x78, 0xf0}},
};

static const char *const labels[6] = {
    0,
    "~C22Quest Reward~C00",
    "~C05Bonus Reward~C00",
    "~C03Capture Reward~C00",
    "~C11Break Reward~C00",
    "~C16Pact Reward~C00",
};

static u8 *save;
static u8 cat[SLOTS];
static u16 slot_item[SLOTS];
static u8 active;
static u8 rolling;
static u8 main_done;

static int in_ram(const void *p) {
  const u32 a = (u32)p;
  return a >= 0x08800000 && a < 0x0a000000;
}

static int game_task_loaded(void) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  return name[0] == 0x656d6167 && name[1] == 0x7361745f; /* "game_tas" */
}

static void reset_roll(void) {
  for (u32 k = 0; k < SLOTS; k++) {
    cat[k] = 0;
    slot_item[k] = 0;
  }
  rolling = 1;
  main_done = 1;
  if (in_ram(rf_reward_quest)) {
    const u8 *q = *rf_reward_quest;
    if (in_ram(q)) {
      const u16 *tables = *(const u16 *const *)(q + QUEST_TABLES);
      if (in_ram(tables) && tables[0] == TABLE_MAIN) main_done = 0;
    }
  }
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
      }
    }
  }
}

void rf_reward_tag(u32 slot, u8 category) {
  if (slot >= SLOTS || category > RF_REWARD_PACT || !save) return;
  cat[slot] = category;
  slot_item[slot] = *(const u16 *)(save + REWARD_BOX + slot * 4);
  active = 1;
}

u8 rf_reward_category(u32 slot) { return slot < SLOTS ? cat[slot] : 0; }

static const struct rf_reward_grid stock_grid = {GRID_X, GRID_Y, GRID_STEP_X, GRID_STEP_Y, GRID_CELL, 8};

void rf_reward_tint(u8 *hud, const struct rf_reward_grid *g, const u8 *cats, const u16 *slots, u32 n,
                    s32 hovered) {
  const u8(*tint_rgb)[3] = tints[rf_colour_blind ? rf_colour_blind() : 0];
  const u32 state = hud[HUD_STATE];
  const int dim = state == STATE_SWAP;
  const u32 alpha = dim ? TINT_ALPHA_DIM : TINT_ALPHA;
  for (u32 k = 0; k < n; k++) {
    const u8 c = cats[k];
    if (!slots[k * 2] || !c || c > RF_REWARD_PACT) continue;
    const u32 x = g->x + (k % g->cols) * g->step_x;
    const u32 y = g->y + (k / g->cols) * g->step_y;
    rf_call9(rf_fill, (u32)hud, x, y, g->cell, g->cell, tint_rgb[c][0], tint_rgb[c][1],
             tint_rgb[c][2], alpha);
  }
  if (hovered < 0 || (u32)hovered >= n || state < STATE_TAKE || state > STATE_SWAP) return;
  const u8 c = cats[hovered];
  if (!slots[hovered * 2] || !c || c > RF_REWARD_PACT || !labels[c]) return;
  const u32 la = dim ? LABEL_ALPHA_DIM : LABEL_ALPHA;
  ((void (*)(u8 *, const rf_rect *, const char *, u32))rf_window)(hud, &label_rect, labels[c], la);
  rf_call9(rf_fill, (u32)hud, SWATCH_X, SWATCH_Y, SWATCH_SIZE, SWATCH_SIZE, tint_rgb[c][0],
           tint_rgb[c][1], tint_rgb[c][2], la);
}

static void draw_grid(u8 *hud) {
  if (!active || !save || !hud) return;
  if (!game_task_loaded()) {
    active = 0;
    return;
  }
  if (hud[HUD_COMRADE]) return;
  const u16 *box = (const u16 *)(save + REWARD_BOX);
  /* A tag holds while its slot keeps the item it was given. */
  for (u32 k = 0; k < SLOTS; k++) {
    if (box[k * 2] && slot_item[k] && box[k * 2] != slot_item[k]) cat[k] = 0;
  }
  rf_reward_tint(hud, &stock_grid, cat, box, SLOTS, hud[HUD_CURSOR]);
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
      if (slot < QUEST_SLOTS) cat[slot] = main_done ? RF_REWARD_BONUS : RF_REWARD_QUEST;
    } else {
      main_done = 1;
    }
    return;
  }

  if (site == (u32)rf_reward_cap_pick_site) {
    /* Observe without handling so perks-fortune.c (or the stub) makes the call. */
    if (save) {
      const u32 addr = m->args[1];
      const u32 base = (u32)save + REWARD_BOX + 2;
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
      const u16 *box = (const u16 *)(save + REWARD_BOX);
      for (u32 k = 0; k < SLOTS; k++) slot_item[k] = box[k * 2];
      mirror_sort(slot_item, 0, QUEST_SLOTS);
      mirror_sort(slot_item, QUEST_SLOTS, SLOTS);
      active = 1;
    }
    rolling = 0;
    return;
  }

  if (site == (u32)rf_reward_grid_site) {
    if (m->handled) return;
    draw_grid((u8 *)m->args[0]);
    /* Let the stub make the game's 0x08832b98(hud, 1) call right after. */
  }
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  if ((active || rolling) && !game_task_loaded()) {
    active = 0;
    rolling = 0;
  }
}

void rf_reward_colors_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  active = 0;
  rolling = 0;
  main_done = 0;
  for (u32 k = 0; k < SLOTS; k++) {
    cat[k] = 0;
    slot_item[k] = 0;
  }
  rf_on(RF_HOOK_MENU, menu);
  rf_on(RF_HOOK_PAD, pad);
}
