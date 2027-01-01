/*
 * The blob's runtime, linked into every feature build: rf_init, and the game
 * hooks' callbacks (see rf.h). Features are linked in when chosen; each has a
 * weak init (inits.h), which is 0 when it isn't linked.
 */
#include "rf.h"
#include "rf-util.h"
#include "hit-sum.h"

/*
 * Callbacks a hook can take, hook 8's (RF_HOOK_MENU, the last) apart, which
 * nearly every feature takes: test/blob-link.test.ts checks the features'
 * rf_on calls fit.
 */
#define PER_HOOK 68
#define PER_MENU 112
#define HOOK_SLOTS ((RF_HOOKS - 1) * PER_HOOK + PER_MENU)
_Static_assert(RF_HOOK_MENU == RF_HOOKS - 1, "hook 8's room is the pool's last");

/* Every hook's callbacks, hook after hook. Zeroed data comes zeroed from the file, so every load starts empty. */
static rf_hook_fn hooks[HOOK_SLOTS];
/* The init that registered each (its place in inits.h), and the one running. */
static u8 orders[HOOK_SLOTS];
static u32 order;
/*
 * The town features' callbacks (src/patches/town-bank.ts' TOWN_OBJECTS), whose
 * code is in the town bank: of hook 8 and the pad only, apart from the rest, as
 * they're there only while the town is. test/town-bank.test.ts checks they fit.
 */
#define PER_TOWN 32
enum { TOWN_MENU, TOWN_PAD, TOWN_LISTS };
static rf_hook_fn town_hooks[TOWN_LISTS][PER_TOWN];
static u8 town_orders[TOWN_LISTS][PER_TOWN];
static u32 town_count[TOWN_LISTS];
/* A hit's readers (rf_on_hit_taken): test/blob-link.test.ts checks they fit. */
#define HIT_TAKEN 8
static rf_hook_fn hit_taken[HIT_TAKEN];
/* And of the hits on a monster another console runs (rf_on_hit_elsewhere), likewise. */
static rf_hook_fn hit_elsewhere[HIT_TAKEN];

/* The linker's (src/blob/link.ts): the town bank's address, bytes from the file and in all, and their place in the file. */
__attribute__((weak)) extern const u8 rf_town_at[], rf_town_stored[], rf_town_bytes[], rf_town_file[];

/* A hook's room: its callbacks from `hook`'s first slot, `*room` of them at most. */
static rf_hook_fn *slots(u32 hook, u32 *room) {
  *room = hook == RF_HOOK_MENU ? PER_MENU : PER_HOOK;
  return hooks + hook * PER_HOOK;
}

/* Which of the town features' lists a hook has; TOWN_LISTS for none. */
static u32 town_list(u32 hook) {
  return hook == RF_HOOK_MENU ? TOWN_MENU : hook == RF_HOOK_PAD ? TOWN_PAD : TOWN_LISTS;
}

/* Whether code is in the town bank: only with the town. */
static u32 in_bank(const void *code) { return (u32)code - (u32)rf_town_at < (u32)rf_town_stored; }

static u32 town_here(void);

void rf_on(u32 hook, rf_hook_fn fn) {
  if (hook >= RF_HOOKS) return;
  if (in_bank((const void *)fn)) {
    const u32 list = town_list(hook);
    if (list == TOWN_LISTS || town_count[list] == PER_TOWN) return;
    town_orders[list][town_count[list]] = (u8)order;
    town_hooks[list][town_count[list]++] = fn;
    return;
  }
  u32 room;
  rf_hook_fn *at = slots(hook, &room);
  for (u32 k = 0; k < room; k++) {
    if (!at[k]) {
      at[k] = fn;
      orders[at + k - hooks] = (u8)order;
      return;
    }
  }
}

/*
 * A hook's callbacks, in their inits' order: the town features' among the
 * rest while the town bank is there. A callback's own call may load an
 * overlay over the bank (load-pacing.c's), so each looks again; and one that
 * loads the town leaves its features for the next call.
 */
static void run(u32 hook, u8 *arg) {
  u32 room;
  rf_hook_fn *at = slots(hook, &room);
  const u32 list = town_list(hook);
  u32 n = list != TOWN_LISTS && town_count[list] && rf_town_ready() ? town_count[list] : 0;
  for (u32 k = 0, t = 0;;) {
    const u32 more = k < room && at[k];
    if (t < n && (!more || town_orders[list][t] < orders[at + k - hooks])) {
      if (town_here()) town_hooks[list][t++](arg);
      else n = 0;
    } else if (more) {
      at[k++](arg);
    } else {
      return;
    }
  }
}

static void add_reader(rf_hook_fn *readers, rf_hook_fn fn) {
  for (u32 k = 0; k < HIT_TAKEN; k++) {
    if (!readers[k]) {
      readers[k] = fn;
      return;
    }
  }
}
void rf_on_hit_taken(rf_hook_fn fn) { add_reader(hit_taken, fn); }
void rf_on_hit_elsewhere(rf_hook_fn fn) { add_reader(hit_elsewhere, fn); }

/* The monster's part damage this frame, all its parts. */
static s32 part_damage(const u8 *m) {
  if (!rf_in_ram_words(m)) return 0;
  s32 sum = 0;
  for (u32 k = 0; k < 8; k++) sum += *(const s16 *)(m + RF_HIT_PART_DAMAGE + k * 2);
  return sum;
}

void rf_hook0(u8 *arg) { run(RF_HOOK_QUEST_FRAME, arg); }
/* The game draws the bars just before it and the sharpness just after: ratio.c places each. */
void rf_hook1(u8 *arg) {
  if (rf_ratio_bars_drawn) rf_ratio_bars_drawn();
  run(RF_HOOK_HUD, arg);
  if (rf_ratio_blade_next) rf_ratio_blade_next();
}

static void town_pad(u8 *arg);
static void town_call(u8 *arg);
/* The blob's header, from rf_init once a save has loaded: 0 before, when no town is. */
static const u8 *blob_header;

/* The town bank's before any feature's, without taking a callback's place: it's read before the town's first frame. */
void rf_hook2(u8 *arg) {
  if (blob_header && (u32)rf_town_bytes) town_pad(arg);
  run(RF_HOOK_PAD, arg);
}
void rf_hook3(u8 *arg) { run(RF_HOOK_QUEST_LOAD, arg); }
/* emergency.c's: the end of a quest whose clear the callbacks have had already. */
__attribute__((weak)) u32 rf_emergency_rewards(u8 *q);
void rf_hook4(u8 *arg) {
  if (rf_emergency_rewards && rf_emergency_rewards(arg)) return;
  run(RF_HOOK_REWARDS, arg);
}
void rf_hook6(u8 *arg) { run(RF_HOOK_QUEST_CARD, arg); }
/*
 * A hit: the callbacks that add to it, then its readers, with all they added
 * however they added it, so damage numbers can't miss a feature's extra.
 */
void rf_hook7(u8 *arg) {
  struct rf_hit *h = (struct rf_hit *)arg;
  const s32 before = part_damage(h->monster);
  run(RF_HOOK_HIT, arg);
  h->added = part_damage(h->monster) - before;
  for (u32 k = 0; k < HIT_TAKEN && hit_taken[k]; k++) hit_taken[k](arg);
}
/* wounds.c's: the open wound's extra on a hit, before defense. */
__attribute__((weak)) s32 rf_wound_added(const struct rf_hit *h);
/* Online, a hit on a monster another console runs: its readers, with the damage the hit function stops short of. */
void rf_hook16(u8 *arg) {
  struct rf_hit_elsewhere *e = (struct rf_hit_elsewhere *)arg;
  struct rf_hit *h = &e->hit;
  if (!h->monster || !h->attack || (e->spent & 0xff)) return;
  h->damage = rf_damage_elsewhere(e);
  h->added = rf_wound_added ? rf_wound_added(h) : 0;
  for (u32 k = 0; k < HIT_TAKEN && hit_elsewhere[k]; k++) hit_elsewhere[k]((u8 *)h);
}
/*
 * Counts of what the hunter has, answered ahead of the callbacks, which none of them needs: the
 * smithy asks for thousands at once, and each took longer to go through them all than to count.
 * Each says whether the call was its own. pouch-slots.c's, and smithy-fill.c's.
 */
__attribute__((weak)) int rf_pouch_counted(struct rf_menu *m);
__attribute__((weak)) int rf_smithy_fill(struct rf_menu *m);
/* can_wear(hud, piece), as Change Equipment's grid asks it (wardrobe.ts); 0 where the Wardrobe isn't in. */
extern const u8 rf_wardrobe_change_wearable[] __attribute__((weak));
void rf_hook8(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  /* Asked of up to 100 pieces a frame, on the game's own screen too: no callback is run for it. A look takes any. */
  if ((u32)rf_wardrobe_change_wearable && m->game == rf_wardrobe_change_wearable) {
    if (rf_box_view) m->result = 1, m->handled = 1;
    return;
  }
  if (rf_pouch_counted && rf_pouch_counted(m)) return;
  if (rf_smithy_fill && rf_town_ready() && rf_smithy_fill(m)) return; /* in the town bank */
  if (blob_header && (u32)rf_town_bytes) town_call(arg);
  run(RF_HOOK_MENU, arg);
}

#define INIT(name) __attribute__((weak)) void rf_##name##_init(u32 reason, u8 *save);
#include "inits.h"
#undef INIT
/* In their order; 0 for one not linked. */
#define INIT(name) rf_##name##_init,
static void (*const inits[])(u32 reason, u8 *save) = {
#include "inits.h"
};
#undef INIT
#define INITS (sizeof inits / sizeof *inits)
_Static_assert(INITS <= 256, "orders are bytes");
__attribute__((weak)) void rf_button_icons_boot(void);

static struct rf_save_data *save_data;

struct rf_save_data *rf_save_data(void) { return save_data; }

/* rf.h: a menu's mask as the player presses it, × and ○ traded while Swap × and ○ is on. */
u32 rf_swap_mask(u32 mask) {
  if (!rf_swap_confirm_on || !rf_swap_confirm_on()) return mask;
  return (mask & ~(u32)(RF_BUTTON_CIRCLE | RF_BUTTON_CROSS)) | ((mask & RF_BUTTON_CIRCLE) << 1) |
         ((mask & RF_BUTTON_CROSS) >> 1);
}
static struct rf_save_more *save_more;
struct rf_save_more *rf_save_more(void) { return save_more; }

/*
 * Received Guild Cards: 96 slots at save +0x4A58, each with a summary and a
 * table entry the compaction moves with it (src/patches/guild-card-space.ts).
 */
#define CARDS 0x4A58
#define CARD_BYTES 4216
#define CARD_SUMMARIES 0x687D0
#define CARD_SUMMARY_BYTES 40
#define CARD_TABLE 0x6A384
/* Discs from before 2026.12.03.12 kept 3 cards and loaded the blob into the rest, from slot 3. */
#define OLD_KEPT 3
#define OLD_SLOTS_END ((RF_SAVE_DATA - CARDS) / CARD_BYTES)
#define BLOB_MAGIC 0x31554652 /* "RFU1" */
/*
 * The save data slot's last word: "RFC1" once one of those discs has loaded
 * the save (the last of them; the first left only the blob's header).
 */
#define CARDS_LAYOUT (RF_SAVE_DATA + RF_SAVE_DATA_BYTES - 4)
#define CARDS_LAYOUT_MAGIC 0x31434652 /* "RFC1" */
_Static_assert(RF_SAVE_MORE == CARDS + RF_SAVE_MORE_CARD * CARD_BYTES, "the card RF_SAVE_MORE is");
_Static_assert(sizeof(struct rf_save_data) <= RF_SAVE_DATA_BYTES - 4,
               "the save data's last word is the cards layout mark");

static void clear_words(u8 *from, u32 bytes) {
  volatile u32 *word = (volatile u32 *)from;
  for (u32 k = 0; k < bytes / 4; k++) word[k] = 0;
}

/*
 * The game would list the old blob's bytes in a save played on such a disc as
 * cards. The mark says they're there (or, from discs before the mark, the
 * blob's header at slot 3): those slots never held a card then, so they're
 * cleared with their summaries and table entries. A load that failed there
 * leaves the bytes without the header, so the mark is what finds them.
 */
static void clear_old_blob(u8 *save) {
  volatile u32 *mark = (volatile u32 *)(save + CARDS_LAYOUT);
  const struct rf_save_data *data = (const struct rf_save_data *)(save + RF_SAVE_DATA);
  int marked = data->magic == RF_SAVE_DATA_MAGIC && *mark == CARDS_LAYOUT_MAGIC;
  if (!marked && *(volatile u32 *)(save + CARDS + OLD_KEPT * CARD_BYTES) != BLOB_MAGIC) return;
  u32 slots = OLD_SLOTS_END - OLD_KEPT;
  clear_words(save + CARDS + OLD_KEPT * CARD_BYTES, slots * CARD_BYTES);
  clear_words(save + CARD_SUMMARIES + OLD_KEPT * CARD_SUMMARY_BYTES, slots * CARD_SUMMARY_BYTES);
  clear_words(save + CARD_TABLE + OLD_KEPT * 4, slots * 4);
  *mark = 0;
}

/*
 * The town bank (rf.h): read in each time lobby_task.ovl loads, from after
 * the blob in its file (src/patches/town-bank.ts says where it goes, and
 * why that memory is free while the town is loaded).
 */

__attribute__((weak)) extern const u8 rf_town_region[];   /* overlay region 1's base: lobby_task's and game_task's */
__attribute__((weak)) extern const u8 rf_overlay_ready[]; /* ready(base, size): the end of every overlay's load */
__attribute__((weak)) extern const u8 rf_town_lseek[];    /* sceIoLseek */
/* Weak, as the runtime of a blob without a bank (a test's) needn't be given them. */
__attribute__((weak)) void sceKernelDcacheWritebackAll(void);
__attribute__((weak)) void sceKernelIcacheInvalidateAll(void);
__attribute__((weak)) s32 sceIoOpen(const char *path, s32 flags, s32 mode);
__attribute__((weak)) s32 sceIoRead(s32 fd, void *data, u32 size);
__attribute__((weak)) s32 sceIoClose(s32 fd);

#define TOWN_PATH "disc0:/WHTSTN.BIN" /* code-loader.ts' BLOB_DEVICE_PATH */
#define TOWN_NAME 0x20                /* an overlay's name, from its base */
#define TOWN_MAGIC 0x31544652         /* "RFT1": link.ts' TOWN_MAGIC */
#define TOWN_BUILD 4                  /* the bank's header: the main image's build id, as the blob's own */
/* A read that fails (a PSP's disc spinning up) is tried again this many frames later, this many times in all. */
#define TOWN_RETRY 300
#define TOWN_TRIES 3

u8 rf_stage_room[RF_STAGE_ROOM_BYTES] __attribute__((aligned(64)));

static const char lobby_name[16] __attribute__((aligned(4))) = "lobby_task.ovl";
static u32 town_loaded; /* the bank holds what was read for this load of lobby_task */
static u32 town_tries, town_wait;

static const char arcade_name[16] __attribute__((aligned(4))) = "arcade_task.ovl";
/* The Training School's quests (dlc-quests.c), the one thing arcade_task reads of the bank. */
__attribute__((weak)) extern const u8 rf_dlc_quests[];

static u32 region_named(const char *wanted) {
  const volatile u32 *name = (const volatile u32 *)(rf_town_region + TOWN_NAME);
  const u32 *want = (const u32 *)wanted;
  for (u32 k = 0; k < sizeof lobby_name / 4; k++) {
    if (name[k] != want[k]) return 0;
  }
  return 1;
}

/* Whether lobby_task is the overlay at the region: another's load overwrites its name first. */
static u32 town_named(void) { return region_named(lobby_name); }

/*
 * Whether the region has an overlay the bank is read for: lobby_task, or with
 * the bundled quests arcade_task, which leaves the bank's memory alone too.
 * A Training School quest goes back to it without lobby_task loading.
 */
static u32 bank_named(void) {
  return town_named() || ((u32)rf_dlc_quests && region_named(arcade_name));
}

/*
 * Once another overlay's name is there, the bank is gone until lobby_task's
 * next load reads it again: its name comes back with that load's first bytes,
 * before the bank is read.
 */
static void town_gone(void) {
  town_loaded = 0;
  town_tries = TOWN_TRIES;
}

int rf_town_held(void) {
  if (!(u32)rf_town_bytes) return 1;
  if (town_loaded && !bank_named()) town_gone();
  return town_loaded;
}

/* rf_town_ready(), quicker: the name's first word is the first to go. */
static u32 town_here(void) {
  return town_loaded && *(const volatile u32 *)(rf_town_region + TOWN_NAME) == *(const u32 *)lobby_name;
}

int rf_town_ready(void) {
  if (!(u32)rf_town_bytes) return 1;
  return rf_town_held() && town_named();
}

/* The bank's stored bytes from the file, the rest zeroed: 1 if they're all there, from this build. */
static u32 town_read(void) {
  u8 *bank = (u8 *)rf_town_at;
  const u32 stored = (u32)rf_town_stored;
  u32 ok = 0;
  s32 fd = sceIoOpen(TOWN_PATH, 1, 0);
  if (fd >= 0) {
    /* The offset is 64 bits, which the PSP passes in $a2 and $a3. */
    rf_call8(rf_town_lseek, (u32)fd, 0, (u32)rf_town_file, 0, 0, 0, 0, 0);
    ok = sceIoRead(fd, bank, stored) == (s32)stored;
    sceIoClose(fd);
  }
  clear_words(bank + stored, (u32)rf_town_bytes - stored);
  /* The GE draws from the bank, past the data cache; and it holds code, where a quest's was. */
  sceKernelDcacheWritebackAll();
  if (sceKernelIcacheInvalidateAll) sceKernelIcacheInvalidateAll();
  const volatile u32 *header = (const volatile u32 *)bank;
  return ok && header[0] == TOWN_MAGIC &&
         header[TOWN_BUILD / 4] == *(const u32 *)(blob_header + TOWN_BUILD);
}

/* rf_init's, for the town features' inits. */
static u32 init_reason;
static u8 *init_save;

/* The inits in the town bank (`banked`), or those that aren't, in inits.h's order. */
static void run_inits(u32 banked) {
  for (u32 k = 0; k < INITS; k++) {
    if (!inits[k] || in_bank((const void *)inits[k]) != banked) continue;
    order = k;
    inits[k](init_reason, init_save);
  }
}

/* The town features start afresh with each read: their data came with it. */
static void town_try(void) {
  town_tries++;
  town_wait = TOWN_RETRY;
  town_loaded = town_read();
  if (!town_loaded) return;
  for (u32 k = 0; k < TOWN_LISTS; k++) town_count[k] = 0;
  /* Only with lobby_task there: they find the town's code where it's loaded. */
  if (town_named()) run_inits(1);
}

/* Hook 8: the overlay loader's ready() for whatever loaded at the region; the bank is read after lobby_task's. */
static void town_call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->game != rf_overlay_ready) return;
  c->handled = 1;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  if (c->args[0] != (u32)rf_town_region) return;
  town_loaded = 0;
  town_tries = 0;
  if (bank_named()) town_try();
}

/* Each frame: a failed read is tried again while lobby_task is still there. */
static void town_pad(u8 *p) {
  (void)p;
  if (!bank_named()) {
    town_gone();
    return;
  }
  if (town_loaded || !town_tries || town_tries >= TOWN_TRIES) return;
  if (town_wait && --town_wait) return;
  town_try();
}

/* In the loader's status words, from rf_init once a save has loaded: RF_KEPT_* (rf.h). */
u32 *rf_kept;

void rf_init(u32 reason, u8 *save, u8 *blob, u32 *kept) {
  /*
   * The game's calls reach the hooks from here on, with nothing registered until a save is
   * loaded, but Swap × and ○'s pad callback, which the title's menus need and which follows the
   * build's choice until there is a save, the button icons that follow it, Last played's, which
   * marks a card of Load Game's, 60 FPS, which goes by the character last saved until then, and
   * Hide helmet's and the Wardrobe's, for Load Game's hunters, each by their own slot.
   */
  if (reason == RF_BOOT) {
    if (rf_swap_confirm_init) rf_swap_confirm_init(reason, save);
    if (rf_swap_confirm_init && rf_button_icons_boot) rf_button_icons_boot();
    if (rf_last_played_init) rf_last_played_init(reason, save);
    if (rf_frames60_init) rf_frames60_init(reason, save);
    if (rf_save_preview_init) rf_save_preview_init(reason, save);
    if (rf_helmet_init) rf_helmet_init(reason, save);
    if (rf_wardrobe_init) rf_wardrobe_init(reason, save);
    return;
  }
  blob_header = blob;
  rf_kept = kept;
  for (u32 k = 0; k < HOOK_SLOTS; k++) hooks[k] = 0;
  for (u32 k = 0; k < HIT_TAKEN; k++) hit_taken[k] = hit_elsewhere[k] = 0;
  for (u32 k = 0; k < TOWN_LISTS; k++) town_count[k] = 0;
  town_loaded = town_tries = 0;
  clear_old_blob(save);
  save_data = (struct rf_save_data *)(save + RF_SAVE_DATA);
  if (save_data->magic != RF_SAVE_DATA_MAGIC) {
    volatile u32 *word = (volatile u32 *)save_data;
    for (u32 k = 0; k < RF_SAVE_DATA_BYTES / 4; k++) word[k] = 0;
    save_data->magic = RF_SAVE_DATA_MAGIC;
    /* A save new to Whetstone: the welcome window shows (intro.c). */
    save_data->intro = RF_INTRO_DUE;
  }
  save_more = (struct rf_save_more *)(save + RF_SAVE_MORE);
  if (save_more->magic != RF_SAVE_MORE_MAGIC) {
    /*
     * What the slots held were received cards (the game kept more before): this one and the
     * hunts' three before it, each with its summary and table entry.
     */
    const u32 slots = RF_SAVE_MORE_CARD + 1 - RF_HUNTS_CARD;
    clear_words(save + CARDS + RF_HUNTS_CARD * CARD_BYTES, slots * CARD_BYTES);
    clear_words(save + CARD_SUMMARIES + RF_HUNTS_CARD * CARD_SUMMARY_BYTES, slots * CARD_SUMMARY_BYTES);
    clear_words(save + CARD_TABLE + RF_HUNTS_CARD * 4, slots * 4);
    save_more->magic = RF_SAVE_MORE_MAGIC;
  }
  init_reason = reason;
  init_save = save;
  run_inits(0);
  /* The save loads before the town, but if the town is already there its bank is read now. */
  if ((u32)rf_town_bytes && town_named()) town_try();
}

/* --- A list window, as the game's: box() from a template like its menus'. --- */

__attribute__((weak)) extern const u8 rf_box[]; /* box(hud, list, title, cursor, alpha, names) */

void rf_list_window(u8 *hud, u32 x, u32 y, u32 w, u32 tall, u32 rows, const char *const *names,
                    const char *title, u32 cursor) {
  const u16 line = RF_LIST_GLYPH + 2;
  rf_list l;
  l.x = (u16)x, l.y = (u16)y, l.w = (u16)w;
  l.h = (u16)(line * (tall + 1) + 0x10);
  l.glyph_w = l.glyph_h = RF_LIST_GLYPH;
  l.colour = 5, l.style = 3;
  l.text_x = (s16)(x + 8), l.text_y = (s16)(y + 0x19);
  l.line_height = line, l.rows = (u16)rows;
  l.names = names;
  l.flags = 0x8000c040;
  l.bar_x = (u16)(x + 6), l.bar_y = (u16)(l.text_y - 2), l.bar_w = (u16)(w - 12);
  l.bar_h = (u16)(line + 1);
  l.title_x = (u16)(x + 8), l.title_y = (u16)(y + RF_LIST_TITLE_Y);
  /* 3: the names are string pointers; 0xff opaque. */
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, cursor, 0xff, 3, 0, 0);
}

__attribute__((weak)) extern const u8 rf_print[]; /* print(printer, x, y, format, ...) */

void rf_button_hint(u8 *printer, u32 x, u32 y, const char *icon, u32 text_x, const char *text) {
  printer[PRINTER_GLYPH_W] = 14, printer[PRINTER_GLYPH_H] = 16;
  rf_call8(rf_print, (u32)printer, x, y, (u32)"%s", (u32)icon, 0, 0, 0);
  printer[PRINTER_GLYPH_H] = 14;
  rf_call8(rf_print, (u32)printer, x + text_x, y, (u32)"%s", (u32)text, 0, 0, 0);
}

#define HINT_LINE 16
#define HINT_ADVANCE 7
void rf_hints(u8 *printer, u32 right, u32 y, const char *text) {
  static char line[96];
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  for (const char *s = text; *s; s++) y -= *s == '\n' ? HINT_LINE : 0;
  printer[PRINTER_GLYPH_W] = printer[PRINTER_GLYPH_H] = 14;
  printer[PRINTER_COLOUR] = 0;
  while (*text) {
    u32 n = 0;
    for (; *text && *text != '\n'; text++)
      if (n < sizeof line - 1) line[n++] = *text;
    line[n] = 0;
    if (*text) text++;
    rf_call8(rf_print, (u32)printer, right - rf_columns(line) * HINT_ADVANCE, y, (u32)"%s", (u32)line, 0, 0, 0);
    y += HINT_LINE;
  }
  printer[PRINTER_GLYPH_W] = w, printer[PRINTER_GLYPH_H] = h, printer[PRINTER_COLOUR] = colour;
}

const char *rf_answers(u32 no) { return no ? " Yes    ~C02[No]~C00" : "~C02[Yes]~C00    No "; }

u32 rf_answer_step(u32 no, u32 b) {
  if (b & (RF_BUTTON_RIGHT | RF_BUTTON_DOWN)) return 1;
  return b & (RF_BUTTON_LEFT | RF_BUTTON_UP) ? 0 : no;
}

/*
 * A box grid's cursor after a press, in a list of `last` + 1 cells, 10 a row
 * and 100 a page: → and ← wrap through the list, ↓ and ↑ go a row (to the
 * last cell, or round to the first row's column), L and R a page, round too, as
 * in the game's.
 */
u32 rf_grid_step(u32 view, u32 last, u32 b) {
  const u32 col = view % 10;
  if (b & RF_BUTTON_RIGHT) return view < last ? view + 1u : 0;
  if (b & RF_BUTTON_LEFT) return view ? view - 1u : last;
  if (b & RF_BUTTON_DOWN) {
    if (view + 10 <= last) return view + 10;
    return view / 10 == last / 10 ? col : last;
  }
  if (b & RF_BUTTON_UP) {
    if (view >= 10) return view - 10;
    return last / 10 * 10 + col <= last ? last / 10 * 10 + col : last;
  }
  if (b & RF_BUTTON_L) {
    if (view >= 100) return view - 100;
    return last / 100 * 100 + view <= last ? last / 100 * 100 + view : last;
  }
  if (b & RF_BUTTON_R) {
    if (view + 100 <= last) return view + 100;
    return view / 100 < last / 100 ? last : view % 100;
  }
  return view;
}

u8 rf_box_page[RF_BOX_PAGE_BYTES];
const struct rf_box_view *rf_box_view;
