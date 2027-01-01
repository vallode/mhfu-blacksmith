/*
 * Hide helmet (the hunter.hideHelmet option, and a setting in Whetstone's
 * START menu entry): the hunter is drawn with their hair instead of the head
 * armor they wear. Only the model changes: the helmet stays equipped, with
 * its defense and skills. See src/patches/helmet.ts, which finds the game's
 * addresses below on each disc.
 *
 * The game builds the hunter's model a part at a time, asking for each
 * part's model ID and whether the piece has a model at all; a head without
 * one is no helmet, its ID the hunter's hairstyle. In a quest, the EBOOT's
 * part loader asks model(players, n, part); in town, lobby_task's builder
 * asks saved_model(save, part), from the save. Both, and the rest of the
 * game, ask has_model(players, part, ...) too, through two getters: one for
 * hunter n's equipped piece, one for the save's own. Parts are numbered 0
 * the legs, 1 the face, 2 the head, 3 the chest, 4 the arms, 5 the waist.
 * Hook 8 takes all three: the model() calls (the loader's, rf_helmet_site,
 * first), the town builder's saved_model() calls and has_model()'s two
 * (the equipped piece's getter's first). While the helmet is
 * hidden, they answer for the head as with nothing on it. All of model()'s
 * callers have to agree: the hunter keeps the head's ID, and without a model
 * the game looks up that hairstyle's moving strands and meshes by it.
 *
 * Only the local hunter's helmet is hidden: players is the save, whose
 * SAVE_HUNTER byte is that hunter's index. model() is asked for hunter n;
 * has_model() isn't told, but the equipped piece's getter keeps hunter n's
 * record in $s0 when it asks (m->s0). Under a look (wardrobe.c) both are of a
 * copy of that record alone, so the index is read from the game's players, never
 * from has_model()'s. The saved piece is always the save's
 * own hunter, as is saved_model()'s.
 *
 * A change in the window takes effect when town next builds the hunter. Until
 * then the hooks keep answering as before: the hunter on screen has that
 * build's head file and head ID.
 * In town (the village's START menu) the blob asks for that at once, with
 * lobby_task's reload(queue), as Change Clothing does; in a quest, the next
 * build is back in town.
 *
 * The character select screen builds its hunters with the same calls, a
 * record a save slot, before any save has loaded: each one's head goes by the
 * setting in their own slot (save-preview.h).
 */
#include "save-preview.h"

/* Found per disc (src/patches/helmet.ts). */
extern const u8 rf_helmet_site[];    /* hook 8's site of the part loader's model() call, the first */
extern const u8 rf_helmet_models[];  /* a count: the model() calls */
extern const u8 rf_helmet_calls[];   /* a count: those and the town builder's saved_model() calls after them */
/* has_model()'s HAS_MODEL_CALLS calls come after those: the equipped piece's getter's, then the saved one's. */
extern u8 *const rf_helmet_players[]; /* the players table's global (the save) */
extern const u8 rf_helmet_reload[];  /* reload(queue): rebuild the hunter from the save */
extern u8 *const rf_helmet_queue[];  /* 8 requests of 0x84 bytes, each 0 while free */
/* A constant, not an address: the disc's default, shown 0 or hidden 1, + 1 (an extern's address is never 0). */
extern const u8 rf_helmet_mode[];

#define MODES 2 /* shown, hidden */
#define HEAD 2  /* model()'s parts: 0 legs, 1 face, 2 head, 3 chest, 4 arms, 5 waist */
#define HAS_MODEL_CALLS 2
/* The hairstyle: in players' record of hunter n (model()), and in the save's character (saved_model()). */
#define PLAYER_HAIR (PLAYERS_FIRST + 20)
#define SAVED_HAIR (SAVE_FILE + 23)

/* Shown 0 or hidden 1: as chosen in game (kept in Whetstone's save data), else the disc's. */
static u32 hidden_in(const struct rf_save_data *d) {
  const u32 chosen = d ? d->helmet : 0;
  return chosen && chosen <= MODES ? chosen - 1 : (u32)rf_helmet_mode - 1;
}
static u32 hidden(void) { return hidden_in(rf_save_data()); }

/* 1 while a change in the window waits for the hunter to be rebuilt. */
static u8 pending;
/* What the built hunter was answered, + 1, while the setting has changed since; else 0. */
static u8 built;

static u32 drawn(void) { return built ? (u32)built - 1 : hidden(); }
/* Whether the local hunter is drawn without their helmet, for photo mode's gear card. */
u32 rf_helmet_hidden(void) { return rf_save_data() ? drawn() : 0; }

/* Whether reload() has a free request to queue the rebuild in. */
static int room(void) {
  const u8 *queue = *rf_helmet_queue;
  if (!queue) return 0;
  for (u32 k = 0; k < LOBBY_QUEUE_SLOTS; k++)
    if (!*(const u32 *)(queue + k * LOBBY_QUEUE_BYTES)) return 1;
  return 0;
}

/*
 * A question about one of the character select screen's hunters: 1 when it is
 * one, answered here if their own save hides the helmet.
 */
static int preview(struct rf_menu *m, u32 k) {
  const u8 *from = (const u8 *)m->args[0];
  u32 n;
  if (k < (u32)rf_helmet_models) {
    n = m->args[1];
  } else if (k == (u32)rf_helmet_calls) {
    /* Hunter n's record, or its copy under a look: `from` reaches either by n. */
    n = (u32)(m->s0 - from - PLAYERS_FIRST) / PLAYER_BYTES;
  } else {
    return 0; /* the loaded save's */
  }
  const u8 *save = rf_save_preview(n);
  if (!save) return 0;
  if (!hidden_in(rf_preview_data(save))) return 1;
  m->result = k < (u32)rf_helmet_models ? from[n * PLAYER_BYTES + PLAYER_HAIR] : 0;
  m->handled = 1;
  return 1;
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 k = m->site - (u32)rf_helmet_site;
  if (k < (u32)rf_helmet_calls + HAS_MODEL_CALLS) {
    /* model(players, n, part), then saved_model(save, part) and has_model(players, part, ...) */
    const int model = k < (u32)rf_helmet_models;
    const u32 part = model ? m->args[2] : m->args[1];
    if (!model && k < (u32)rf_helmet_calls) built = 0; /* town is building the hunter */
    if (part != HEAD || preview(m, k)) return;
    if (!rf_save_data() || !drawn()) return; /* no save yet: a new character's, being made */
    const u8 *from = (const u8 *)m->args[0];
    if (model) {
      const u32 own = from[SAVE_HUNTER];
      if (m->args[1] != own) return; /* another hunter's: the game's */
      m->result = from[own * PLAYER_BYTES + PLAYER_HAIR];
    } else if (k < (u32)rf_helmet_calls) {
      m->result = from[SAVED_HAIR];
    } else {
      /*
       * The equipped piece's getter: its $s0 is the hunter's record. With a look
       * worn, `from` is only good for reaching that record's copy.
       */
      if (k == (u32)rf_helmet_calls) {
        const u8 *players = *rf_helmet_players;
        if (!players || m->s0 != from + PLAYERS_FIRST + players[SAVE_HUNTER] * PLAYER_BYTES) return;
      }
      m->result = 0;
    }
    m->handled = 1;
    return;
  }
  /* The START menus' own calls: the village's is lobby_task's, where reload() is. */
  if (!pending || m->site >= RF_CALL_REWARD_LABEL) return;
  if (m->site >> 2 != RF_MENU_VILLAGE) {
    pending = 0; /* a quest's: the model is built again back in town */
    return;
  }
  if (!room()) return; /* the next call tries again */
  ((void (*)(u8 *))rf_helmet_reload)(*rf_helmet_queue);
  pending = 0;
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const mode_names[MODES] = {"OFF", "ON"};
static void set_mode(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (!d || choice >= MODES) return;
  if (choice != hidden()) {
    if (!built) built = (u8)(hidden() + 1);
    pending = 1;
  }
  d->helmet = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Hide helmet",
    "Show or hide your helmet.\nIt's still worn: defense\nand skills stay. In a\nquest, it changes when\nyou're back in town.",
    mode_names,
    MODES,
    hidden,
    set_mode,
    RF_GROUP_HUNTER,
    .kind = RF_ROW_SWITCH,
};

/* At boot too (runtime.c), for the character select screen. */
void rf_helmet_init(u32 reason, u8 *save) {
  (void)save;
  pending = 0;
  built = 0;
  rf_on(RF_HOOK_MENU, call);
  if (reason != RF_BOOT && rf_add_setting) rf_add_setting(&setting);
}
