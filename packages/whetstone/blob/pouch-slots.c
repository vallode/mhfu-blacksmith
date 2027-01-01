/*
 * More pouch slots: the item pouch grows from 24 slots by 8 with each of the
 * Guild perks Belt Pouch, Field Satchel and Bottomless Pouch (perks-pouch.c,
 * rf_save_data's pouch_perks), up to 48; for testing in game,
 * ModsOptions.pouchSlots (rf_pouch_slots) gives every save that many.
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
 * rest stay as they are. An abandoned quest gives the departure's first 24 back
 * from the hunter's copy (rf_pouch_restore), so slots 24 on are kept from the
 * quest's start and given back with them. A quest that hands out a pouch of its own stashes
 * P in S (`lends`) and gives it back at its end; this stashes slots 24 on
 * with it, and gives them back as the game does (rf_pouch_unlend), so the
 * save the quest's end offers has them, or else once game_task has gone.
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
 * there. The START menu's Items and Combine have the window at 0 and the
 * bounds at the slots while they run, as a quest does: both hold a slot's
 * number across pages (Items' Exchange, Combine's first ingredient), which a
 * moving window would give to another slot. What a shop sells, the town gives
 * or the Item Box's Take Out takes goes where the pouch has it or room:
 * lobby_task's calls to the game's room and has_free, and Take Out's box
 * slot check, move the window to the pouch's first slot with the item, or
 * its first free one, before the game's own search of P. The game's sort of
 * the pouch (SELECT on a list) sorts
 * every slot: lobby_task's and the EBOOT's calls to it sort them all first.
 * A count the town makes with the box's after it (the item panels' "Amount",
 * the smithy's materials, which `creatable` and Improve's check count, and a
 * material line's "pouch (box)") is of every slot, and the smithy's spend of
 * a material takes what the save's 24 don't have from the other slots before
 * the box. Taking a quest with a bowgun, the game warns of no bullets it can fire
 * from P alone: its check is asked of each window of the pouch.
 */
#include "rf.h"
#include "rf-util.h"

/*
 * Constant, not an address: the pouch's slots for testing, 24 to RF_POUCH_MAX; 0 for the perks'.
 * Weak, so the compiler keeps the test against 0 (it takes a plain extern's address to be nonzero).
 */
extern const u8 rf_pouch_slots[] __attribute__((weak));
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
/* lobby_task's check of a box slot the Item Box's Take Out takes from, `check(menu, slot)`. */
extern const u8 rf_pouch_take[];
/*
 * The game's tidy and sort of the pouch, `sort(menu, from_save)`: 24 slots of W through
 * pouch_slot (from_save 0: the START menu's Items list, Combine) or of P (lobby_task's lists),
 * empties squeezed out, then by item and the bigger stack first. Its calls come through hook 8.
 */
extern const u8 rf_pouch_sort[];
/*
 * lobby_task's `spend(menu, item, amount)`, the smithy's take of a material: from the save's
 * first stack of it (count, then add), and the rest from the box. Its calls come through hook 8.
 */
extern const u8 rf_pouch_spend[];
/*
 * The game's "no bullets" check as a quest is taken: nonzero for a bowgun with none it can
 * fire in P. lobby_task's calls to it come through hook 8.
 */
u32 rf_pouch_no_bullets(u32 hunter);
/*
 * The game's copy of the hunter's slots, as they left with them, back to P: only an abandoned
 * quest's ending calls it, and through hook 8.
 */
extern const u8 rf_pouch_restore[];
/*
 * The game's stash back to P as a quest that lent a pouch ends, any quest's and the Training
 * School's: once each, before the game asks to save, and through hook 8.
 */
extern const u8 rf_pouch_unlend[];
extern const u8 rf_pouch_unlend_school[];
/* The game's: nonzero when the quest starting hands out a pouch of its own, but for the Training School's. */
u32 rf_pouch_stashing(void);

void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define GAME_PAGES 3 /* of 8 slots */
/* pouch_slot's `ori $at, $at, …` (its whole code is matched), less its offset. */
#define ORI_AT 0x34210000

static u16 stash[RF_POUCH_MAX - POUCH_SLOTS][2];
static u8 stashed; /* slots 24 on are in `stash`: until the quest's end gives them back, or game_task goes */
static u16 departed[RF_POUCH_MAX - POUCH_SLOTS][2]; /* slots 24 on as the quest began */
static u8 departed_slots;                           /* the pouch's slots then, 0 for none kept */
static u8 checked; /* this quest's stash test is done */
static u8 *save_at;
static u8 off;        /* the town's window: W's first slot that P holds (and the save's copy) */
static u8 page;       /* the page of the window the last list header showed */
static u8 shown;      /* a list header was drawn since the last pad read */
static u8 roaming;       /* the town's frame last saw the hunter free */
static u32 prev;      /* the buttons last frame */
static u8 had;        /* the slots when last seen */
static u8 *hud_at;    /* the quest's HUD, from its frame */
static u32 eaten;     /* a button kept from the game until it's let go */
static u8 in_menu; /* the START menu's Items or Combine ran since the last pad read */
static u8 wide;    /* the EBOOT's bounds are the slots in town, for them */
static u32 eboot_at; /* the slots and the pages the EBOOT's bounds have, 0 for not known */
static u32 quest_at; /* the same for game_task's, this time it's in */

/* A stack's most. */
#define STACK 99

/* The START menus' Combine entry (combine.c's), after Items, the first. */
#define COMBINE_ENTRY 1

static u32 slots(void) {
  u32 n = (u32)rf_pouch_slots;
  if (!n) {
    const u8 owned = rf_save_data()->pouch_perks;
    n = POUCH_SLOTS + 8 * ((owned & 1) + ((owned >> 1) & 1) + ((owned >> 2) & 1));
  }
  return n < POUCH_SLOTS ? POUCH_SLOTS : n > RF_POUCH_MAX ? RF_POUCH_MAX : n;
}

/*
 * A word PPSSPP's JIT put in the game's code: before 2026-10-11 (every Android build players
 * run) it writes one over the first word of each block it compiles, so a bound at a loop's head
 * or a function's start reads back as one once the game has run it.
 */
static int emuhack(u32 word) { return (word & 0xfc000000) == 0x68000000; }

/* Whether a site holds the game's instruction, with its bound or one this wrote. */
static int is_bound(const u32 *site) {
  const u32 now = *(const u32 *)site[0], game = site[1];
  const u32 bound = game & 0xffff, imm = now & 0xffff;
  return (now & 0xffff0000) == (game & 0xffff0000) && imm >= bound && imm <= bound + RF_POUCH_MAX - POUCH_SLOTS;
}

/*
 * Writes each site's bound for `n` slots (the pages are always the slots'), unless `*done`
 * says they're written already; whether any word changed. A JIT's word stands for whatever
 * is under it, so that site is written from the game's, and counts as changed.
 */
static int write_bounds(const u32 *site, u32 n, u32 *done) {
  const u32 key = n | slots() << 8;
  if (*done == key) return 0;
  *done = key;
  int changed = 0;
  for (; site[0]; site += 2) {
    u32 *w = (u32 *)site[0];
    if (!is_bound(site) && !emuhack(*w)) continue;
    const u32 bound = site[1] & 0xffff;
    const u32 want = bound == GAME_PAGES ? slots() / 8 : bound + n - POUCH_SLOTS;
    const u32 word = (site[1] & 0xffff0000) | want;
    if (*w == word) continue;
    *w = word;
    changed = 1;
  }
  return changed;
}

static void flush(void) {
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

/*
 * Whether game_task's code is in (lobby_task's shares its address): each site the game's or
 * a JIT's word, and one at least the game's.
 */
static int quest_in(void) {
  if (!rf_pouch_quest[0]) return 0;
  int seen = 0;
  for (const u32 *site = rf_pouch_quest; site[0]; site += 2) {
    if (is_bound(site)) seen = 1;
    else if (!emuhack(*(const u32 *)site[0])) return 0;
  }
  return seen;
}

/* W: rf_init sets the save data up before any feature's init. */
static u16 (*live(void))[2] { return rf_save_data()->pouch; }

/* P: the save's pouch. */
static u16 (*saved(void))[2] { return (u16(*)[2])(save_at + SAVE_POUCH); }

/* Points pouch_slot at W's slot `k`: `lui 6` and this `ori`. */
static void point(u32 k) {
  const u32 low = (u32)((u8 *)live() - save_at) - 0x60000 + k * 4;
  *rf_pouch_ori = ORI_AT | (low & 0xffff);
}

/* Moves the town's window to slot `to`: P's 24 back into W, then W's from `to` into P. */
static void shift(u32 to) {
  u16(*w)[2] = live(), (*p)[2] = saved();
  for (u32 k = 0; k < POUCH_SLOTS; k++) w[off + k][0] = p[k][0], w[off + k][1] = p[k][1];
  off = to;
  rf_save_data()->pouch_window = (u8)off;
  for (u32 k = 0; k < POUCH_SLOTS; k++) p[k][0] = w[off + k][0], p[k][1] = w[off + k][1];
  point(off);
  flush();
}

/* The window back at 0, for code that takes P as the first 24 slots (item-sets.c). */
void rf_pouch_home(void) {
  if (off) shift(0);
}

/* W, for Whetstone's code that walks the whole pouch (combine.c, gather.c, the pact and others). */
u16 *rf_pouch_live(void) { return save_at ? &live()[0][0] : 0; }

/* The pouch's slots, for the same code: rf_pouch_live's first rf_pouch_size() slots are the pouch. */
u32 rf_pouch_size(void) { return slots(); }

/* A slot that holds items: an item and 1 to a stack (not the bow's marker, 0x80 with 255). */
static int holds(const u16 *s) { return s[0] && (s16)s[1] > 0 && s[1] <= STACK; }

/* In town, the pouch's slot `k` as the town has it: P for the window's, W for the rest. */
static u16 *town_slot(u32 k) {
  return k >= off && k < off + POUCH_SLOTS ? saved()[k - off] : live()[k];
}

/* In town, how many of `item` every slot of the pouch holds. */
static u32 total(u32 item) {
  u32 n = 0;
  for (u32 k = 0; k < slots(); k++) {
    const u16 *s = town_slot(k);
    if (s[0] == item && (s16)s[1] > 0) n += s[1];
  }
  return n;
}

/*
 * The smithy's spend of `amount` of `item`: the game takes what the save's first stack of it
 * has, then the box. What that stack lacks comes out of the pouch's other slots first; the
 * game's call then takes the rest.
 */
static u32 spend(u32 item, u32 amount) {
  s32 first = -1;
  for (u32 k = 0; k < POUCH_SLOTS && first < 0; k++) {
    if (saved()[k][0] == item) first = (s32)(off + k);
  }
  const u32 has = first < 0 ? 0 : (u32)(s16)town_slot((u32)first)[1];
  if (has >= amount) return amount;
  u32 left = amount - has;
  for (u32 k = 0; k < slots() && left; k++) {
    u16 *s = town_slot(k);
    if ((s32)k == first || s[0] != item || (s16)s[1] <= 0) continue;
    const u32 took = s[1] < left ? s[1] : left;
    s[1] = (u16)(s[1] - took);
    if (!s[1]) s[0] = 0;
    left -= took;
  }
  return has + left;
}

/* One slot into the Item Box: onto stacks of it first, then a free slot; what doesn't fit stays. */
static void to_box(u16 *slot) {
  u16(*box)[2] = (u16(*)[2])(save_at + SAVE_ITEM_BOX);
  for (u32 pass = 0; pass < 2; pass++) {
    for (u32 s = 0; s < ITEM_BOX_SLOTS && slot[1]; s++) {
      if (pass == 0 ? box[s][0] != slot[0] || box[s][1] >= STACK : box[s][0] != 0) continue;
      if (!box[s][0]) box[s][1] = 0;
      box[s][0] = slot[0];
      const u32 n = STACK - box[s][1] < slot[1] ? STACK - box[s][1] : slot[1];
      box[s][1] = (u16)(box[s][1] + n);
      slot[1] = (u16)(slot[1] - n);
    }
  }
  if (!slot[1]) slot[0] = 0;
}

/*
 * Items in W past the pouch's `n` slots (it had more when they went there): into the pouch's
 * free slots, then the Item Box. What fits nowhere stays where it is, past the pouch, until
 * it grows again; anything else there (the bow's marker past slot `n`) is cleared.
 */
static void fold(u32 n) {
  u16(*w)[2] = live();
  for (u32 k = n; k < RF_POUCH_ROOM; k++) {
    if (!holds(w[k])) {
      if (k != n) w[k][0] = w[k][1] = 0;
      continue;
    }
    for (u32 s = 0; s < n && w[k][0]; s++) {
      if (w[s][0]) continue;
      w[s][0] = w[k][0], w[s][1] = w[k][1];
      w[k][0] = w[k][1] = 0;
    }
    if (w[k][0]) to_box(w[k]);
  }
}

/* The first slot of W's `n` holding `item`, or `n`. */
static u32 slot_of(u16 (*w)[2], u32 n, u32 item) {
  for (u32 k = 0; k < n; k++) {
    if (w[k][0] == item) return k;
  }
  return n;
}

/*
 * The whole pouch tidied and sorted as the game sorts its 24 (empties last, then by item and
 * the bigger stack first), before the game's call, which then finds its slots in order. In
 * town P is the window (W's from `off`): from P first when the game sorts P, and back to P
 * after. In a quest the hunter's selected slots move with their items, as the game's sort
 * keeps them (it reads each slot's item, then finds it again after).
 */
static void sort_all(int from_p) {
  const u32 n = slots();
  if (n == POUCH_SLOTS) return;
  u16(*w)[2] = live(), (*p)[2] = saved();
  const int town = !quest_in();
  if (town && from_p) {
    for (u32 k = 0; k < POUCH_SLOTS; k++) w[off + k][0] = p[k][0], w[off + k][1] = p[k][1];
  }
  u8 *h = 0;
  u32 items[3] = {0, 0, 0};
  if (!town && hud_at && rf_in_ram_words(hud_at)) h = *(u8 **)(hud_at + HUD_HUNTER);
  if (h && !rf_in_ram_words(h)) h = 0;
  if (h) {
    const u32 at[3] = {*(u16 *)(h + HUNTER_POUCH_SLOT), *(u16 *)(h + HUNTER_SHOT_CHOSEN) & 0xff, h[HUNTER_SHOT_LOADED]};
    for (u32 k = 0; k < 3; k++) items[k] = at[k] < n ? w[at[k]][0] : 0;
  }
  u32 kept = 0;
  for (u32 k = 0; k < n; k++) {
    /* Empty as the game's tidy has it: no item, or none of it. */
    if (!w[k][0] || (s16)w[k][1] <= 0) {
      w[k][0] = w[k][1] = 0;
      continue;
    }
    const u16 item = w[k][0], amount = w[k][1];
    w[k][0] = w[k][1] = 0;
    w[kept][0] = item, w[kept][1] = amount;
    kept++;
  }
  for (u32 k = 1; k < kept; k++) {
    const u16 item = w[k][0], amount = w[k][1];
    u32 j = k;
    while (j && (w[j - 1][0] > item || (w[j - 1][0] == item && (s16)w[j - 1][1] < (s16)amount))) {
      w[j][0] = w[j - 1][0], w[j][1] = w[j - 1][1];
      j--;
    }
    w[j][0] = item, w[j][1] = amount;
  }
  /*
   * The game's sort then reads these slots' items and finds them again, over the slots in a
   * quest (its bounds are this pouch's there), so it keeps them.
   */
  if (h) {
    const u32 slot = items[0] ? slot_of(w, n, items[0]) : n;
    const u32 bar = items[1] ? slot_of(w, n, items[1]) : n;
    const u32 pick = items[2] ? slot_of(w, n, items[2]) : n;
    if (slot < n) *(u16 *)(h + HUNTER_POUCH_SLOT) = (u16)slot;
    if (bar < n) *(u16 *)(h + HUNTER_SHOT_CHOSEN) = (u16)bar;
    if (pick < n) h[HUNTER_SHOT_LOADED] = (u8)pick;
  }
  if (town) {
    for (u32 k = 0; k < POUCH_SLOTS; k++) p[k][0] = w[off + k][0], p[k][1] = w[off + k][1];
  }
}

/*
 * The slots changed (a perk bought or refunded in the Guild Hall). Fewer: the window comes back
 * inside the pouch, and what was past it goes into the pouch's free slots or the box (a refund
 * waits for its slots to be empty, perks-pouch.c, so there's only the bow's marker). More: the
 * new slots were past the pouch, where only the marker is, so it's cleared, going where the
 * next quest puts it; items left there by `fold` stay.
 */
static void resized(void) {
  const u32 n = slots();
  if (n == had) return;
  if (n < had) {
    if (off + POUCH_SLOTS > n) shift(n - POUCH_SLOTS);
    fold(n);
  } else {
    u16(*w)[2] = live();
    for (u32 k = had; k < n; k++) {
      if (!holds(w[k])) w[k][0] = w[k][1] = 0;
    }
  }
  had = (u8)n;
}

/* The pouch's first slot holding `item` (0: an empty one), or -1. */
static s32 find(u32 item) {
  for (u32 k = 0; k < slots(); k++) {
    if (town_slot(k)[0] == item) return (s32)k;
  }
  return -1;
}

/*
 * Moves the window to the pouch's first slot with `item` in it (0: the first free
 * one), unless it's in the window already: what the town asks about it (a shop's
 * room, then its buy) sees all the slots.
 */
static void seek(u32 item) {
  if (wide || slots() == POUCH_SLOTS || quest_in()) return;
  s32 at = find(item);
  if (at < 0 && item) at = find(0);
  if (at < 0 || (at >= off && at < off + POUCH_SLOTS)) return;
  /* The nearest window with it: from its page down, or up to end with it. */
  const u32 to = at < off ? (u32)at / 8 * 8 : ((u32)at - POUCH_SLOTS + 8) / 8 * 8;
  shift(to);
}

/*
 * Whether the hunter's bowgun has no bullets it can fire in any slot: the game's check of P,
 * with each 24 of the pouch in the window in turn, which then goes back where it was.
 */
static u32 no_bullets(u32 hunter) {
  const u32 was = off, last = slots() - POUCH_SLOTS;
  u32 none = 1;
  for (u32 to = 0; none; to += POUCH_SLOTS) {
    if (to > last) to = last;
    if (to != off) shift(to);
    none = rf_pouch_no_bullets(hunter);
    if (to == last) break;
  }
  if (off != was) shift(was);
  return none;
}

/* A quest's bounds, the window back at 0 for it, when game_task is in. */
static void quest_bounds(void) {
  if (!quest_in()) {
    quest_at = 0;
    return;
  }
  if (off) shift(0);
  const int eboot = write_bounds(rf_pouch_eboot, slots(), &eboot_at);
  if (write_bounds(rf_pouch_quest, slots(), &quest_at) | eboot) flush();
}

/* Moves slots 24 on to `stash`, empty, unless they're there already. */
static void stash_extra(void) {
  if (stashed) return;
  u16(*w)[2] = live();
  for (u32 k = POUCH_SLOTS; k < slots(); k++) {
    stash[k - POUCH_SLOTS][0] = w[k][0], stash[k - POUCH_SLOTS][1] = w[k][1];
    w[k][0] = w[k][1] = 0;
  }
  stashed = 1;
}

static void unstash_extra(void) {
  u16(*w)[2] = live();
  for (u32 k = POUCH_SLOTS; k < slots(); k++) {
    w[k][0] = stash[k - POUCH_SLOTS][0], w[k][1] = stash[k - POUCH_SLOTS][1];
  }
  stashed = 0;
}

/*
 * Slots 24 on as they are, to give back if the quest is abandoned: on its first frame, and
 * again after a pact takes from the pouch (pact-keep.c), as the game's copy of the first 24
 * is changed too.
 */
void rf_pouch_keep(void) {
  u16(*w)[2] = live();
  departed_slots = (u8)slots();
  for (u32 k = POUCH_SLOTS; k < departed_slots; k++) {
    departed[k - POUCH_SLOTS][0] = w[k][0], departed[k - POUCH_SLOTS][1] = w[k][1];
  }
}

/*
 * Whether slots 24 on still hold that: a pact takes from the pouch only where nothing has been
 * used, found or moved since (pact-quest.c's pouches_agree), so what it keeps is what left.
 */
int rf_pouch_unchanged(void) {
  u16(*w)[2] = live();
  for (u32 k = POUCH_SLOTS; k < departed_slots; k++) {
    if (departed[k - POUCH_SLOTS][0] != w[k][0] || departed[k - POUCH_SLOTS][1] != w[k][1]) return 0;
  }
  return 1;
}

/* Abandoned: the game gives back its 24 slots as they left, and so do these. */
static void give_back(void) {
  u16(*w)[2] = live();
  for (u32 k = POUCH_SLOTS; k < departed_slots; k++) {
    w[k][0] = departed[k - POUCH_SLOTS][0], w[k][1] = departed[k - POUCH_SLOTS][1];
  }
}

/*
 * Whether this quest hands out a pouch of its own, by the two tests its end picks how to give the
 * hunter's back by: the quest's own flag (the Challenge quests), and the Training School's, whose
 * menus stash the pouch before the quest starts.
 */
static int lends(void) {
  return rf_pouch_stashing() || (*(const u32 *)(save_at + SAVE_PLAYERS) & IN_SCHOOL);
}

static void load(u8 *arg) {
  const struct rf_load *l = (const struct rf_load *)arg;
  if (off) shift(0);
  if (l->phase == RF_LOAD_DEPART) checked = departed_slots = 0;
  /* game_task's code may be new from the disc, with the game's bounds. */
  if (l->phase != RF_LOAD_ACCEPT) {
    quest_at = 0;
    quest_bounds();
  }
}

static void frame(u8 *hud) {
  hud_at = hud;
  quest_bounds();
  if (checked) return;
  checked = 1;
  /* A quest with its own pouch has its own way back (stash_extra). */
  departed_slots = 0;
  if (lends()) stash_extra();
  else rf_pouch_keep();
}

/*
 * A count of the pouch, for runtime.c ahead of hook 8's callbacks: every slot's in town, and the
 * game's own with 24 slots or in a quest. Whether the call was one.
 */
int rf_pouch_counted(struct rf_menu *m) {
  if (m->game != rf_pouch_count) return 0;
  if (!save_at || slots() == POUCH_SLOTS || quest_in()) return 1;
  m->result = (s32)total(m->args[1] & 0xffff);
  m->handled = 1;
  return 1;
}

/* The pouch list's page header: notes its page, and counts the window's in. */
static void header(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->site >> 2 <= RF_MENU_VILLAGE && (m->site & 3) == RF_MENU_RUN && (m->args[1] & 0xff) <= COMBINE_ENTRY) {
    in_menu = 1;
  }
  if (m->handled) return;
  if (m->game == rf_pouch_spend) {
    if (slots() == POUCH_SLOTS || quest_in()) return;
    m->args[2] = spend(m->args[1] & 0xffff, (u32)(s16)m->args[2]);
    return;
  }
  if (m->game == rf_pouch_room_of) {
    seek(m->args[1] & 0xffff);
    return;
  }
  if (m->game == (const void *)rf_pouch_no_bullets) {
    if (slots() == POUCH_SLOTS || quest_in()) return;
    m->result = (s32)no_bullets(m->args[0]);
    m->handled = 1;
    return;
  }
  if (m->game == rf_pouch_free) {
    seek(0);
    return;
  }
  if (m->game == rf_pouch_restore) {
    give_back();
    return;
  }
  if (m->game == rf_pouch_unlend || m->game == rf_pouch_unlend_school) {
    if (stashed) unstash_extra();
    return;
  }
  if (m->game == rf_pouch_sort) {
    sort_all(m->args[1] & 0xff);
    return;
  }
  if (m->game == rf_pouch_take) {
    const u16 item = *(const u16 *)(save_at + SAVE_ITEM_BOX + (m->args[1] & 0xffff) * 4);
    if (item) seek(item);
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
  const u8 menu = in_menu;
  in_menu = 0;
  if (eaten) {
    if (now & eaten) *buttons &= ~eaten;
    else eaten = 0;
  }
  if (quest_in()) return;
  quest_at = 0;
  if (stashed) unstash_extra();
  resized();
  const u32 last = slots() - POUCH_SLOTS;
  /*
   * The START menu's Items and Combine reach the pouch through pouch_slot alone, as in a
   * quest: the window at 0 and the bounds at the slots while they run, so an item can be
   * exchanged with any slot, and ingredients and their result can be anywhere.
   */
  wide = menu && last;
  if (wide && off) shift(0);
  if (write_bounds(rf_pouch_eboot, wide ? slots() : POUCH_SLOTS, &eboot_at)) flush();
  if (!last || wide) {
    shown = 0;
    return;
  }
  const u8 listed = shown;
  shown = 0;
  if (!listed) {
    if (off && roaming) shift(0);
    return;
  }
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
}

void rf_pouch_slots_init(u32 reason, u8 *save) {
  (void)reason;
  stashed = 0;
  checked = 0;
  departed_slots = 0;
  save_at = save;
  shown = roaming = 0;
  prev = eaten = 0;
  in_menu = wide = 0;
  hud_at = 0;
  /*
   * A save loads in town, where P holds W's window (its slots from pouch_window, which a
   * menu that saves may have left moved): copy it, as rf_init may have just cleared
   * rf_save_data (a save new to Whetstone) after the game's own copy. Then the window
   * at 0.
   */
  struct rf_save_data *d = rf_save_data();
  /*
   * P's slots go back where they came from, even past the pouch (it had more slots when
   * saved): `fold` brings those in.
   */
  u32 at = d->pouch_window;
  if (at % 8 || at + POUCH_SLOTS > RF_POUCH_MAX) at = 0;
  u16(*w)[2] = live(), (*p)[2] = (u16(*)[2])(save + SAVE_POUCH);
  for (u32 k = 0; k < POUCH_SLOTS; k++) w[at + k][0] = p[k][0], w[at + k][1] = p[k][1];
  fold(slots());
  had = (u8)slots();
  off = 0;
  d->pouch_window = 0;
  for (u32 k = 0; k < POUCH_SLOTS; k++) p[k][0] = w[k][0], p[k][1] = w[k][1];
  point(0);
  /* Bounds in town (the game's), or a quest's. */
  eboot_at = quest_at = 0;
  write_bounds(rf_pouch_eboot, POUCH_SLOTS, &eboot_at);
  flush();
  quest_bounds();
  rf_on(RF_HOOK_QUEST_LOAD, load);
  rf_on(RF_HOOK_MENU, header);
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_PAD, pad);
}
