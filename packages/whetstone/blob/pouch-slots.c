/*
 * More pouch slots (for testing in game, ModsOptions.pouchSlots; the Guild
 * perks later): the item pouch grows from 24 slots to rf_pouch_slots.
 *
 * src/patches/pouch-slots.ts moves the live pouch (W, save +0x6AEA6) into
 * rf_save_data's `pouch`, where it has room for RF_POUCH_MAX slots and the
 * bow's marker after them, and lists the bounds of the game's loops over it:
 * rf_pouch_eboot in the EBOOT, rf_pouch_quest in game_task, each an
 * (address, the game's word) pair. A bound is 0x18 (the slots), 0x17 (the
 * last one), 0x19 (the bow's bar, which takes the marker too) or 3 (the
 * START menu Items list's pages of 8); this writes the same bound for the
 * slots here. The EBOOT's are written once a
 * save loads; game_task's whenever it's in, as lobby_task shares its
 * address: each word is checked against the game's first.
 *
 * The game's other copies of the pouch (the save's P, the hunter's H, the
 * stash S) keep their 24. Slots 24 on live only here, which the save keeps:
 * departure and the quest's end copy the first 24 between P and W, and the
 * rest stay as they are. A quest that hands out a pouch of its own stashes
 * P in S (the game's test is rf_pouch_stashing) and gives it back at its
 * end; this stashes slots 24 on with it, and gives them back once game_task
 * has gone.
 *
 * In town the game keeps 24 slots: its screens reach P by slot, and P has no
 * room for more. They see a window of W instead: pouch_slot's `ori`
 * (rf_pouch_ori) gives W from slot `off` on, and P holds those 24. A list of
 * the pouch with a page header (the Item Box's Put In, the Items page)
 * pages through all of them: ▶ on its third page moves the window on by 8
 * where there are more, ◀ on its first back, and the header (rf_pouch_header_site,
 * hook 8) counts the window's pages in. The EBOOT's bounds are the game's
 * there; a quest has them at the slots, with the window back at 0, which it
 * is again once the hunter is free in town, or Item Sets opens. A save
 * keeps where the window was (pouch_window), so loading puts P's slots back
 * there. Combine's first ingredient moves with the window while it's in it;
 * the game drops it otherwise. What a shop sells, or the town gives, goes
 * where the pouch has it or room: lobby_task's calls to the game's room,
 * has_free and (in the item panels) count move the window to the item's
 * slot, or a free one, first.
 */
#include "rf.h"
#include "rf-util.h"

/* Constant, not an address: the pouch's slots, 24 to RF_POUCH_MAX. */
extern const u8 rf_pouch_slots[];
extern const u32 rf_pouch_eboot[];
extern const u32 rf_pouch_quest[];
/* pouch_slot's `ori`, the low half of W's offset from the save past 0x60000. */
extern u32 rf_pouch_ori[];
/* Hook 8's site of the pouch list's page header (`print(window, rect, page, pages, …)`). */
extern const u8 rf_pouch_header_site[];
/* The town's frame, `tick(town)`: the town object, whose state (s32 at 0) is 0 with the hunter free. */
extern const u8 rf_pouch_town[];
/*
 * The game's count(save, item), room(save, item) and has_free(save) over P: lobby_task's
 * calls to room (a shop's "How many?", a gift), to has_free (a shop's Buy list opening)
 * and its item panels' to count ("Amount", then the box's) come through hook 8.
 */
extern const u8 rf_pouch_count[];
extern const u8 rf_pouch_room_of[];
extern const u8 rf_pouch_free[];
/* The game's: nonzero when the quest starting hands out a pouch of its own. */
u32 rf_pouch_stashing(void);

void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define GAME_SLOTS 24
#define GAME_PAGES 3 /* of 8 slots */
#define TOWN_FREE 0

static u16 stash[RF_POUCH_MAX - GAME_SLOTS][2];
static u8 stashed; /* slots 24 on are in `stash` until game_task goes */
static u8 checked; /* this quest's stash test is done */
static u8 *save_at;
static u8 off;        /* the town's window: W's first slot that P holds (and the save's copy) */
static u8 page;       /* the page of the window the last list header showed */
static u8 shown;      /* a list header was drawn since the last pad read */
static u8 roaming;       /* the town's frame last saw the hunter free */
static u32 prev;      /* the buttons last frame */
static u32 eaten;     /* a button kept from the game until it's let go */
static u8 *combining; /* the START menu's HUD while its Combine ran since the last pad read */
static u8 sought;     /* seek moved the window since the last pad read */

/* The START menus' Combine (combine.c's): its state, 1 with the first ingredient picked, and that slot. */
#define COMBINE_ENTRY 1
#define COMBINE_STATE 0x5b8
#define COMBINE_PICKED 1
#define COMBINE_SLOT1 0x5b0

static u32 slots(void) {
  const u32 n = (u32)rf_pouch_slots;
  return n < GAME_SLOTS ? GAME_SLOTS : n > RF_POUCH_MAX ? RF_POUCH_MAX : n;
}

/* Whether a site holds the game's instruction, with its bound or one this wrote. */
static int is_bound(const u32 *site) {
  const u32 now = *(const u32 *)site[0], game = site[1];
  const u32 bound = game & 0xffff, imm = now & 0xffff;
  return (now & 0xffff0000) == (game & 0xffff0000) && imm >= bound && imm <= bound + RF_POUCH_MAX - GAME_SLOTS;
}

/* Writes each site's bound for `n` slots (the pages are always the slots'); whether any word changed. */
static int write_bounds(const u32 *site, u32 n) {
  int changed = 0;
  for (; site[0]; site += 2) {
    if (!is_bound(site)) continue;
    u32 *w = (u32 *)site[0];
    const u32 bound = site[1] & 0xffff;
    const u32 want = bound == GAME_PAGES ? slots() / 8 : bound + n - GAME_SLOTS;
    if ((*w & 0xffff) == want) continue;
    *w = (*w & 0xffff0000) | want;
    changed = 1;
  }
  return changed;
}

static void flush(void) {
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/* Whether game_task's code is in (lobby_task's shares its address). */
static int quest_in(void) {
  if (!rf_pouch_quest[0]) return 0;
  for (const u32 *site = rf_pouch_quest; site[0]; site += 2) {
    if (!is_bound(site)) return 0;
  }
  return 1;
}

/* W: rf_init sets the save data up before any feature's init. */
static u16 (*live(void))[2] { return rf_save_data()->pouch; }

/* P: the save's pouch. */
static u16 (*saved(void))[2] { return (u16(*)[2])(save_at + SAVE_POUCH); }

/* Points pouch_slot at W's slot `k`: `lui 6` and this `ori`. */
static void point(u32 k) {
  const u32 low = (u32)((u8 *)live() - save_at) - 0x60000 + k * 4;
  *rf_pouch_ori = (*rf_pouch_ori & 0xffff0000) | (low & 0xffff);
}

/* Moves the town's window to slot `to`: P's 24 back into W, then W's from `to` into P. */
static void shift(u32 to) {
  u16(*w)[2] = live(), (*p)[2] = saved();
  for (u32 k = 0; k < GAME_SLOTS; k++) w[off + k][0] = p[k][0], w[off + k][1] = p[k][1];
  /* Combine's first ingredient, by its slot: the same item's, where the window still has it. */
  if (combining && combining[COMBINE_STATE] == COMBINE_PICKED && combining[COMBINE_SLOT1] < GAME_SLOTS) {
    const u32 at = off + combining[COMBINE_SLOT1];
    if (at >= to && at < to + GAME_SLOTS) combining[COMBINE_SLOT1] = (u8)(at - to);
  }
  off = to;
  rf_save_data()->pouch_window = (u8)off;
  for (u32 k = 0; k < GAME_SLOTS; k++) p[k][0] = w[off + k][0], p[k][1] = w[off + k][1];
  point(off);
  flush();
}

/* The window back at 0, for code that takes P as the first 24 slots (item-sets.c). */
void rf_pouch_home(void) {
  if (off) shift(0);
}

/* The slot holding `item` (0: an empty one), the window's first; or -1. */
static s32 find(u32 item) {
  const u16(*w)[2] = live(), (*p)[2] = saved();
  for (u32 k = 0; k < GAME_SLOTS; k++) {
    if (p[k][0] == item) return (s32)(off + k);
  }
  for (u32 k = 0; k < slots(); k++) {
    if ((k < off || k >= off + GAME_SLOTS) && w[k][0] == item) return (s32)k;
  }
  return -1;
}

/*
 * Moves the window to where `item` is, or failing that to a free slot (`item` 0: only
 * that), unless it's in the window already: what the town asks about it (a shop's
 * count and room, then its buy) sees all the slots. Once a frame at most, so two
 * asks can't pull the window to and fro.
 */
static void seek(u32 item) {
  if (sought || slots() == GAME_SLOTS || quest_in()) return;
  s32 at = find(item);
  if (at < 0 && item) at = find(0);
  if (at < 0 || (at >= off && at < off + GAME_SLOTS)) return;
  /* The nearest window with it: from its page down, or up to end with it. */
  const u32 to = at < off ? (u32)at / 8 * 8 : ((u32)at - GAME_SLOTS + 8) / 8 * 8;
  shift(to);
  sought = 1;
}

/* A quest's bounds, the window back at 0 for it, when game_task is in. */
static void quest_bounds(void) {
  if (!quest_in()) return;
  if (off) shift(0);
  const int eboot = write_bounds(rf_pouch_eboot, slots());
  if (write_bounds(rf_pouch_quest, slots()) | eboot) flush();
}

/* Moves slots 24 on to `stash`, empty, unless they're there already. */
static void stash_extra(void) {
  if (stashed) return;
  u16(*w)[2] = live();
  for (u32 k = GAME_SLOTS; k < slots(); k++) {
    stash[k - GAME_SLOTS][0] = w[k][0], stash[k - GAME_SLOTS][1] = w[k][1];
    w[k][0] = w[k][1] = 0;
  }
  stashed = 1;
}

static void unstash_extra(void) {
  u16(*w)[2] = live();
  for (u32 k = GAME_SLOTS; k < slots(); k++) {
    w[k][0] = stash[k - GAME_SLOTS][0], w[k][1] = stash[k - GAME_SLOTS][1];
  }
  stashed = 0;
}

static void load(u8 *arg) {
  const struct rf_load *l = (const struct rf_load *)arg;
  if (off) shift(0);
  if (l->phase == RF_LOAD_DEPART) checked = 0;
  if (l->phase != RF_LOAD_ACCEPT) quest_bounds();
}

static void frame(u8 *hud) {
  (void)hud;
  quest_bounds();
  if (checked) return;
  checked = 1;
  if (rf_pouch_stashing()) stash_extra();
}

/* The pouch list's page header: notes its page, and counts the window's in. */
static void header(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site >> 2 <= RF_MENU_VILLAGE && (m->site & 3) == RF_MENU_RUN && (m->args[1] & 0xff) == COMBINE_ENTRY) {
    combining = (u8 *)m->args[0];
  }
  if (m->handled) return;
  if (m->game == rf_pouch_count || m->game == rf_pouch_room_of || m->game == rf_pouch_free) {
    seek(m->game == rf_pouch_free ? 0 : m->args[1] & 0xffff);
    return;
  }
  if (m->game == rf_pouch_town) {
    const u8 *town = (const u8 *)m->args[0];
    roaming = rf_in_ram_words(town) && *(const s32 *)town == TOWN_FREE;
    return;
  }
  if (m->site != (u32)rf_pouch_header_site) return;
  page = (u8)m->args[2];
  shown = 1;
  m->args[2] += off / 8;
}

static void pad(u8 *ctrl) {
  u32 *buttons = (u32 *)(ctrl + 4);
  const u32 now = *buttons, pressed = now & ~prev;
  prev = now;
  /* The Combine seen since the last read, for the shifts below only. */
  u8 *const hud = combining;
  combining = 0;
  sought = 0;
  if (eaten) {
    if (now & eaten) *buttons &= ~eaten;
    else eaten = 0;
  }
  if (quest_in()) return;
  if (stashed) unstash_extra();
  if (write_bounds(rf_pouch_eboot, GAME_SLOTS)) flush();
  const u32 last = slots() - GAME_SLOTS;
  if (!last) return;
  const u8 listed = shown;
  shown = 0;
  if (!listed) {
    if (off && roaming) shift(0);
    return;
  }
  combining = hud;
  if ((pressed & RF_BUTTON_RIGHT) && page == GAME_PAGES - 1) {
    /* On the last page the game goes round to the first. */
    if (off < last) {
      shift(off + 8);
      eaten = RF_BUTTON_RIGHT;
      *buttons &= ~eaten;
    } else {
      shift(0);
    }
  } else if ((pressed & RF_BUTTON_LEFT) && page == 0) {
    if (off) {
      shift(off - 8);
      eaten = RF_BUTTON_LEFT;
      *buttons &= ~eaten;
    } else {
      shift(last);
    }
  }
  combining = 0;
}

void rf_pouch_slots_init(u32 reason, u8 *save) {
  (void)reason;
  stashed = 0;
  checked = 0;
  save_at = save;
  shown = roaming = 0;
  prev = eaten = 0;
  combining = 0;
  sought = 0;
  /*
   * A save loads in town, where P holds W's window (its slots from pouch_window, which a
   * menu that saves may have left moved): copy it, as rf_init may have just cleared
   * rf_save_data (a save new to Whetstone) after the game's own copy. Then the window
   * at 0.
   */
  struct rf_save_data *d = rf_save_data();
  u32 at = d->pouch_window;
  if (at % 8 || at + GAME_SLOTS > slots()) at = 0;
  u16(*w)[2] = live(), (*p)[2] = (u16(*)[2])(save + SAVE_POUCH);
  for (u32 k = 0; k < GAME_SLOTS; k++) w[at + k][0] = p[k][0], w[at + k][1] = p[k][1];
  /* Past the marker: nothing, should the slots have been more before. */
  for (u32 k = slots() + 1; k < RF_POUCH_ROOM; k++) w[k][0] = w[k][1] = 0;
  off = 0;
  d->pouch_window = 0;
  for (u32 k = 0; k < GAME_SLOTS; k++) p[k][0] = w[k][0], p[k][1] = w[k][1];
  point(0);
  /* Bounds in town (the game's), or a quest's. */
  write_bounds(rf_pouch_eboot, GAME_SLOTS);
  flush();
  quest_bounds();
  rf_on(RF_HOOK_QUEST_LOAD, load);
  rf_on(RF_HOOK_MENU, header);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
