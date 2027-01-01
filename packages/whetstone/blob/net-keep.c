/*
 * One login from place to place: the village, the list of Online Gathering
 * Halls and the halls each bring the ad hoc net up from nothing and take it all
 * down again, and PPSSPP logs out and in with it, as a PSP leaves its Wi-Fi.
 * Here a net that has left its group cleanly stays up behind the net code's
 * back: its calls that end the libraries (Terms) are answered, not made, and so
 * are the ones that start them (Inits) as the next net comes up, which then
 * scans or joins on the same login.
 *
 * The net code goes through its steps as ever, and its group, its handler and
 * everyone's sockets end with each place. Only these stay: sceNet,
 * sceNetAdhoc and sceNetAdhocctl.
 *
 * It's let go (end), all the way down, once nobody brings the net up again
 * in HOLD frames, on a village quest, and with Online off outside the halls.
 * And what went wrong isn't kept: a net that never got through to
 * Whetstone's server, one with an error, or one the village's Online takes
 * down by itself (a failure, silence, or the player).
 */
#include "beacon.h"
#include "game.h"
#include "net-keep.h"
#include "net.h"

/* Found per disc. Each has one call in the net code, which hook 8 takes. */
extern const u8 rf_keep_net_init[];   /* sceNetInit */
extern const u8 rf_keep_adhoc_init[]; /* sceNetAdhocInit */
extern const u8 rf_keep_ctl_init[];   /* sceNetAdhocctlInit */
extern const u8 rf_keep_up[];         /* up(connection): a step of the bring-up; 0 while it's under way */
extern const u8 rf_ghost_ctl_term[];
extern const u8 rf_ghost_adhoc_term[];
extern const u8 rf_ghost_net_term[];
/* The game doesn't import it (ADHOC_JOIN): 0 where it couldn't be added, and nothing is kept. */
__attribute__((weak)) s32 sceNetAdhocctlGetState(s32 *state);
__attribute__((weak)) u32 rf_hall_listed(void); /* hall-marks.c's: the last scan was Whetstone's server's */

/* The net code's state, past net.h's. */
#define NET_TYPE 4
#define NET_TYPE_AD_HOC 1
#define NET_CODE_ERROR 8 /* the last error, a word */

#define HOLD 600       /* frames a login is kept with no net on it, 20 s: a quest's end loads that long */
#define LEAVE_WAIT 60  /* frames for its last group to be left: PPSSPP takes about 4, as a PSP */
/*
 * Nets in a row on one login. PPSSPP remembers everyone met in one, 256 at
 * most, and then hears of nobody new.
 */
#define MOST 40

static u32 kept;      /* logged in, with the net code's state down */
static u32 hold;      /* frames left */
static u32 waited;    /* ... spent on its last group */
static u32 taking;    /* a bring-up has had its first answer: the login is its, until it's up or down */
static u32 nets;      /* on this login, after its first */
static u32 through;   /* this login got to Whetstone's server */

static s32 state(void) {
  s32 now = -1;
  if (!sceNetAdhocctlGetState || sceNetAdhocctlGetState(&now) < 0) return -1;
  return now;
}

static void call(const u8 *fn) { ((s32(*)(void))fn)(); }

static void down(void) {
  call(rf_ghost_ctl_term);
  call(rf_ghost_adhoc_term);
  call(rf_ghost_net_term);
}

u32 rf_keep_end(void) {
  if (!kept) return 0;
  kept = taking = nets = through = 0;
  down();
  return 1;
}

static void keep(void) {
  kept = 1;
  hold = HOLD;
  waited = 0;
  taking = 0;
}

u32 rf_keep_now(void) {
  if (nets >= MOST || state() < 0) {
    nets = through = 0;
    return 0;
  }
  through = 1;
  keep();
  return 1;
}

u32 rf_keep_used(void) { return nets != 0; }

/* Whether the net that's going down, out of its group, is kept: the game's own, with nothing wrong. */
static u32 keeps(void) {
  if (!rf_ghost_net_off() || rf_net_link[NET_TYPE] != NET_TYPE_AD_HOC) return 0;
  if (*(const s32 *)(rf_net_link + NET_CODE_ERROR) < 0 || nets >= MOST) return 0;
  if (state() != CTL_DISCONNECTED) return 0;
  return through || (rf_hall_listed && rf_hall_listed());
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  const u8 *fn = m->game;
  if (fn == rf_ghost_ctl_term) {
    if (!keeps()) {
      nets = through = 0;
      return;
    }
    through = 1;
    keep();
  } else if (!kept) {
    return;
  } else if (fn == rf_keep_up) {
    /* The bring-up starts once the last group is left, or PPSSPP refuses its scan or join as busy. */
    const s32 now = state();
    if (taking || now == CTL_DISCONNECTED) {
      if (rf_net_link[NET_TYPE] == NET_TYPE_AD_HOC) return;
      rf_keep_end(); /* infrastructure: not this net */
      return;
    }
    if (now < 0 || ++waited > LEAVE_WAIT) {
      rf_keep_end();
      return;
    }
  } else if (fn == rf_keep_net_init) {
    taking = 1;
  } else if (fn == rf_keep_ctl_init) {
    kept = taking = 0;
    nets++;
  } else if (fn == rf_ghost_net_term) {
    taking = 0; /* a bring-up that turned back: kept on */
  } else if (fn != rf_keep_adhoc_init && fn != rf_ghost_adhoc_term) {
    return;
  }
  m->handled = 1;
  m->result = 0;
}

void rf_keep_frame(u32 wanted) {
  if (!kept) {
    /* In a hall: its own net got through. */
    if (!through && rf_net_up() && rf_ghost_net_off() && state() == CTL_CONNECTED) through = 1;
    return;
  }
  if (taking) return;
  if (!wanted || !--hold) rf_keep_end();
}

void rf_keep_init(void) {
  kept = taking = nets = through = 0;
  /*
   * The blob is read in anew with each save, and what it kept is forgotten:
   * libraries that are up under a net code that's all down were kept.
   */
  if (!rf_net_link[NET_PROGRESS] && state() >= 0) down();
  rf_on(RF_HOOK_MENU, hook);
}
