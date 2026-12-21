/*
 * Sharpening strokes (weapons.sharpenStrokes): each stroke of the whetstone
 * sharpens a little, and the finish the rest, so a sharpening cut short still
 * counts. src/patches/sharpen-strokes.ts says what the game does.
 *
 * The game sharpens once, at the motion's frame 260, by the whetstone's
 * amount. Here the first three of the motion's four strokes give a share of
 * what the blade is missing (a fifth, then a tenth and a tenth), as the motion
 * passes them, with the game's own sharpen(); the finish gives the amount less
 * what they gave, so a sharpening seen through sharpens exactly as much as the
 * game's. A blade missing little gets little from the strokes: a sharpening
 * cut short is never worth more than a fifth plus two tenths of what was
 * missing. What's missing is taken at the first stroke, and is never more
 * than the whetstone's amount. The first stroke uses up the whetstone, so the
 * finish doesn't use another.
 *
 * Its calls (hook 8's, each known by its site), all in the whetstone action:
 * - has_skill(hunter, 0x26), Speed Sharpening, every frame after the first:
 *   the strokes. With the skill the motion jumps past most of them, so its
 *   strokes come at the same points of its own shorter motion.
 * - use(hunter, item, -1, 0) at the finish: skipped once a stroke used it.
 * - sharpen(hunter, amount, 0) at the finish: the amount less the strokes'.
 *
 * sharpen() and use() do nothing for any hunter but the console's own, so
 * only the local hunter's sharpening is followed.
 */
#include "rf-util.h"

extern const u8 rf_sharpen_check_site[];  /* has_skill(hunter, 0x26)'s call number */
extern const u8 rf_sharpen_use_site[];    /* the finish's use(hunter, item, -1, 0) */
extern const u8 rf_sharpen_finish_site[]; /* the finish's sharpen(hunter, amount, 0) */
extern const u8 rf_sharpen_mode[];        /* the game's mode check (save, 1): nonzero, no sharpening */
extern const u8 rf_sharpen_use[];         /* use(hunter, item, count, 0) */
extern const u8 rf_sharpen_fn[];          /* sharpen(hunter, amount, flag) */

#define SPEED_SHARPENING 0x26
#define SHARPENING_HALF 0x27
#define MOTION 0x324           /* u16: the motion playing */
#define MOTION_SHARPEN 413
#define MOTION_FRAME 0x90      /* f32: its frame */

/* The items and their amounts, as the game has them (sharpen-strokes.ts checks them). */
#define MINI_WHETSTONE 0x363
#define WHETSTONE 0x99
#define WHETSTONE_OTHER 0xe5
#define MINI_AMOUNT 100
#define WHETSTONE_AMOUNT 150

/*
 * The strokes that sharpen: the motion frames they come at (as IEEE-754 words, the blob being
 * soft-float; frames are never negative, so the words compare) and their shares in percent. The
 * fourth stroke runs into the finish, which gives the rest.
 *
 * Without Speed Sharpening, where the first three pushes end. The hunter kneels until 65 and
 * the finish is at 260, so they come 43, 87 and 139 frames into its 195 frames of strokes. With
 * it, the motion jumps from 98 to 238: 55 frames of strokes (65 to 98, then 238 to 260), one
 * push cut to the end of the last. Its strokes come at the same points of those 55 frames, 12,
 * 24.5 and 39 frames in, so a sharpening cut short gives what the same part of a slower one
 * would.
 */
#define STROKES 3
static const u32 stroke_at[2][STROKES] = {
    {0x42d80000u, 0x43180000u, 0x434c0000u}, /* 108, 152, 204 */
    {0x429a0000u, 0x42b40000u, 0x43740000u}, /* with Speed Sharpening: 77, 90, 244 */
};
static const u8 stroke_share[STROKES] = {20, 10, 10};
#define PERCENT 100

static u8 *save;
/* The local hunter's sharpening: the strokes given, whether the whetstone is used, what the
 * strokes' shares are of (what the blade missed at the first, at most the amount) and how much
 * they gave. */
static u8 *sharpening;
static u8 strokes;
static u8 used;
static u16 base;
static u16 given;

/* Hunter h's sharpening from its start: `done`, one that gets no (more) strokes. */
static void forget(u8 *h, u32 done) {
  sharpening = h;
  strokes = done ? STROKES : 0;
  used = 0;
  base = 0;
  given = 0;
}

/* The whetstone's amount, halved with Sharpening Half; 0 for an item the game gives none. */
static u32 amount(const struct rf_menu *m, u8 *h) {
  u32 a;
  switch (*(u16 *)(h + HUNTER_TOOL)) {
    case MINI_WHETSTONE:
      a = MINI_AMOUNT;
      break;
    case WHETSTONE:
    case WHETSTONE_OTHER:
      a = WHETSTONE_AMOUNT;
      break;
    default:
      return 0;
  }
  /* m->game is has_skill, the call's own. */
  if ((u8)rf_forward(m, (u32)h, SHARPENING_HALF, m->args[2], m->args[3]) == 1) a /= 2;
  return a;
}

/* Each frame of a sharpening: the stroke the motion has passed, if it's next. */
static void stroke(struct rf_menu *m, u8 *h) {
  const u32 speed = (u8)rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  m->result = (s32)speed;
  const u32 frame = *(u32 *)(h + MOTION_FRAME);
  const u32 *at = stroke_at[speed == 1];
  /*
   * A new sharpening starts before the first stroke. Past it, one not seen from its start (or
   * after its finish, while the motion ends) is left to the game.
   */
  if (frame < at[0]) forget(h, 0);
  else if (h != sharpening) forget(h, 1);
  if (strokes >= STROKES || frame < at[strokes]) return;
  if (*(u16 *)(h + MOTION) != MOTION_SHARPEN) return;
  if ((u8)rf_call8(rf_sharpen_mode, (u32)save, 1, 0, 0, 0, 0, 0, 0)) return;
  const u32 a = amount(m, h);
  if (!a) return;
  if (!used) {
    rf_call8(rf_sharpen_use, (u32)h, *(u16 *)(h + HUNTER_TOOL), 0xffffffffu, 0, 0, 0, 0, 0);
    used = 1;
    const s32 missing = (s32) * (s16 *)(h + HUNTER_SHARPNESS_MAX) - *(s16 *)(h + HUNTER_SHARPNESS);
    base = (u16)(missing <= 0 ? 0 : (u32)missing < a ? (u32)missing : a);
  }
  const u32 share = (u32)base * stroke_share[strokes] / PERCENT;
  strokes++;
  if (!share) return; /* sharpen(0) would still show the game's message */
  given = (u16)(given + share);
  rf_call8(rf_sharpen_fn, (u32)h, share, 0, 0, 0, 0, 0, 0);
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  const u32 site = m->site;
  if (m->handled || (site != (u32)rf_sharpen_check_site && site != (u32)rf_sharpen_use_site &&
                     site != (u32)rf_sharpen_finish_site))
    return;
  u8 *h = (u8 *)m->args[0];
  if (!save || !rf_in_ram_words(h) || *(u16 *)(h + HUNTER_INDEX) != save[SAVE_HUNTER]) return;
  if (site == (u32)rf_sharpen_check_site) {
    stroke(m, h);
    return;
  }
  if (h != sharpening) return;
  if (site == (u32)rf_sharpen_use_site) {
    /* The first stroke used it. */
    if (used) {
      m->handled = 1;
      m->result = 0;
    }
    return;
  }
  /* The finish: what the strokes left. */
  const s32 rest = (s32)(s16)m->args[1] - given;
  if (given) {
    m->result = (s32)rf_forward(m, m->args[0], (u32)(rest > 0 ? rest : 0), m->args[2], m->args[3]);
    m->handled = 1;
  }
  forget(h, 1);
}

void rf_sharpen_strokes_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  forget(0, 1);
  rf_on(RF_HOOK_MENU, call);
}
